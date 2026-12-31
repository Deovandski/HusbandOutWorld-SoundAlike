// Round ten: saved AI tries, replayed without the AI. The page keeps every try the AI writes during a run, and
// "Save the AI's tries" writes them to a file in this format. Put such a file in tests/replays/ and `npm test` runs
// every saved try through the same checks the page uses (cleanTry and rejectTry in voice.ts), so a change to a check is
// tested against real AI answers, with no model, browser or graphics card. No DOM here: the tests import it too.
import {
  applySwaps, checkCard, cleanOutput, cleanTry, dropAsides, joinSentences, limitDashes, namesFor, rejectTry, selfInStory, type Mode, type NameGroup, type Problem, type Voice,
} from './voice.ts';

/** One part of the reader's text and the AI's tries for it, as the model wrote them (before any check). */
export interface Recorded {
  /** The character's id (content/characters/<id>.json). */
  character: string;
  /** The part of the reader's text the tries rewrite, with links swapped for [L1], [L2]… as the AI saw it. */
  piece: string;
  /** The parts just before and after it, which the AI was shown and told not to rewrite. */
  before?: string;
  after?: string;
  tries: string[];
  // Round eleven, for the smoke test's log (the replay test reads only the fields above). One entry per round of tries.
  /** Which round of tries this was (1 or 2). */
  round?: number;
  /** What the page's checks left of each try ('' when nothing was left). */
  kept?: string[];
  /** Why each try was thrown out ('' when it could be used). */
  why?: string[];
  /** Each usable try's meaning score against the part, and its voice score against the character's lines. */
  meaning?: (number | null)[];
  voice?: (number | null)[];
  /** The try the page picked (-1 when none was usable), and whether it passed. */
  chosen?: number;
  passes?: boolean;
}

/** One card a run made (the smoke test reads these). */
export interface Made {
  id: string;
  short: string;
  voice: Voice;
  text: string;
  note: string;
  parts?: { leftOut: number; total: number };
  /** Round fifteen: the reader's names an answer has to keep (story names, capitals, two-word names). */
  names?: string[];
  /** Round sixteen: the character's own names when the reader's story is about them too (they may say I). */
  self?: string[];
  /** Round eleven, for the smoke test's log: how the answer was made and scored. */
  detail?: {
    level?: number;
    mode?: Mode;
    /** The whole answer against the reader's text, and against the character's lines (null with an accent). */
    meaning?: number;
    voice?: number | null;
    /** The voice score a character needs (null when only the meaning has to pass). */
    needs?: number | null;
    lineCount?: number;
    /** True when the answer came from the second go, with lines picked for how the character sounds. */
    secondGo?: boolean;
    /** The real line the answer sounds most like, and how close. */
    like?: { text: string; src: string; score: number };
    /** For a character with an accent: the answer in plain words, before the accent was added. */
    plain?: string;
    /** The real lines the AI was shown (none for an accent), and its instructions. */
    shown?: { text: string; src: string }[];
    brief?: string;
  };
}

export interface ReplayFile {
  about: string[];
  saved: string;
  lang: string;
  mode: Mode;
  model: string;
  /** The reader's whole text. */
  input: string;
  parts: Recorded[];
  /**
   * Bits a person said must never get through for a character, added by hand after a run (Kaiana's "[+]"). The replay
   * test fails if a try that passes the checks still has one.
   */
  never?: Record<string, string[]>;
}

/** The file "Save the AI's tries" downloads. */
export function replayFile(info: { input: string; model: string; mode: Mode }, parts: Recorded[], lang: string): ReplayFile {
  return {
    about: [
      'The AI\'s tries from one run of HusbandOutWorld-SoundAlike, saved with "Save the AI\'s tries".',
      'Put it in tests/replays/ and npm test runs every try through the page\'s checks, with no AI.',
    ],
    saved: new Date().toISOString(),
    lang,
    mode: info.mode,
    model: info.model,
    input: info.input,
    parts,
  };
}

/**
 * What the page's checks do with one saved try: what is left of it, and why it is thrown out ('' when it may be used).
 * `groups` are the story names (src/data/names.json), which the page gives its name check: without them every word with
 * a capital counts as a name that has to be kept, and the replay throws out tries that the page uses.
 */
export function replayTry(
  raw: string, part: Recorded, voice: Voice, lang = 'en', reply = false, story = false, text = part.piece, groups?: NameGroup[],
): { kept: string; why: string } {
  const near = [part.before, part.after].filter((n): n is string => !!n);
  const own = cleanTry(applySwaps(dropAsides(cleanOutput(raw, voice), part.piece), voice.swaps), part.piece, voice, lang, reply, near, true);
  let kept = joinSentences(own);
  if (voice.tics?.maxDashes !== undefined) kept = limitDashes(kept, voice.tics.maxDashes);
  return { kept, why: rejectTry(kept, raw, part.piece, lang, reply, story, namesFor(part.piece, text, groups), selfInStory(text, [voice.short], story)) };
}

/** The problems the replay test fails on: what the checks are meant to stop. The rest only shows in the smoke report. */
export const HARD: ReadonlySet<string> = new Set(['refuses', 'stray bits', 'lost names', 'yes or no', 'talks back', 'book line']);

/** The problems in a try the checks let through, counting only the ones they are meant to stop. */
export function hardProblems(kept: string, part: Recorded, voice: Voice, lang = 'en', text = part.piece, story = false, groups?: NameGroup[]): Problem[] {
  return checkCard(kept, part.piece, voice, lang, {}, namesFor(part.piece, text, groups), selfInStory(text, [voice.short], story)).filter((p) => HARD.has(p.kind));
}

// ---- Round eleven: the Smoke test tab's lights and its log ----------------------------------------------------------

/** A light on the smoke test's panel: green, yellow or red. */
export type Light = 'pass' | 'warn' | 'fail';

/**
 * The light for one answer. Red: no answer, or a problem the checks are meant to stop (HARD). Yellow: anything else
 * flagged, or a note on the card (it may not sound like the character, or parts were left out). Green: nothing.
 */
export function lightOf(made: Made, input: string, lang = 'en'): { light: Light; problems: Problem[] } {
  if (!made.text) return { light: 'fail', problems: [{ kind: 'no answer', detail: made.note }] };
  const problems = checkCard(made.text, input, made.voice, lang, made.parts ?? {}, made.names, made.self ?? []);
  if (made.note && !problems.some((p) => p.kind === 'left out')) problems.push({ kind: 'note on the card', detail: made.note });
  const light: Light = problems.some((p) => HARD.has(p.kind)) ? 'fail' : problems.length ? 'warn' : 'pass';
  return { light, problems };
}

/** One answer in the smoke test's log. */
export interface SmokeResult {
  /** The text's id (src/data/smoke-texts.json) and its number on the panel. */
  text: string;
  n: number;
  character: string;
  light: Light;
  problems: Problem[];
  answer: string;
  note: string;
  parts?: { leftOut: number; total: number };
  /** How long the character took, in seconds. */
  seconds: number;
  detail?: Made['detail'];
}

export interface SmokeText { id: string; name: string; from?: string; lines: string[] }

/** The file "Download the log" saves: every answer with its light and why, and every try in `runs` (tests/replays/ reads those). */
export interface SmokeLog {
  about: string[];
  kind: 'soundalike-smoke-log';
  saved: string;
  lang: string;
  model: string;
  texts: { n: number; id: string; name: string; from?: string; input: string }[];
  summary: { pass: number; warn: number; fail: number; notRun: number; byCharacter: Record<string, Record<Light, number>> };
  results: SmokeResult[];
  /** Each character's instructions to the AI, once (the same for every text). */
  briefs: Record<string, string>;
  runs: ReplayFile[];
  /** Anything that stopped the run early. */
  stopped?: string;
  /** Round nineteen: each restart of the AI model during the run, with why and how many seconds it took. */
  restarts?: { why: string; seconds: number }[];
}

/** Lines are joined with a line break; an empty line is a paragraph break. */
export const textOf = (s: Pick<SmokeText, 'lines'>) => s.lines.join('\n');

/** Puts a smoke test's log together. `planned` is how many answers the picked texts and characters called for. */
export function smokeLog(
  info: { model: string; lang: string; stopped?: string; restarts?: { why: string; seconds: number }[] }, texts: SmokeText[], results: SmokeResult[], runs: ReplayFile[], planned: number,
): SmokeLog {
  const count = (l: Light) => results.filter((r) => r.light === l).length;
  const byCharacter: SmokeLog['summary']['byCharacter'] = {};
  for (const r of results) {
    byCharacter[r.character] ??= { pass: 0, warn: 0, fail: 0 };
    byCharacter[r.character][r.light]++;
  }
  // The instructions are the same for every text, so the log keeps them once per character, not once per answer.
  const briefs: Record<string, string> = {};
  const slim = results.map((r) => {
    if (!r.detail?.brief) return r;
    const { brief, ...detail } = r.detail;
    briefs[r.character] ??= brief;
    return { ...r, detail };
  });
  return {
    about: [
      'A smoke test log from HusbandOutWorld-SoundAlike (the Smoke test tab), saved with "Download the log".',
      'results: one per character and text, with its light (pass green, warn yellow, fail red), why, the answer, its scores, the real lines the AI was shown and the one the answer sounds most like.',
      'briefs: what the AI was told about each character.',
      'runs: every try the AI wrote, with what the checks left of it, why it was thrown out and its meaning and voice scores. Put the file in tests/replays/ and npm test replays the tries.',
    ],
    kind: 'soundalike-smoke-log',
    saved: new Date().toISOString(),
    lang: info.lang,
    model: info.model,
    texts: texts.map((t, i) => ({ n: i + 1, id: t.id, name: t.name, from: t.from, input: textOf(t) })),
    summary: { pass: count('pass'), warn: count('warn'), fail: count('fail'), notRun: Math.max(0, planned - results.length), byCharacter },
    results: slim,
    briefs,
    runs,
    ...(info.stopped ? { stopped: info.stopped } : {}),
    ...(info.restarts?.length ? { restarts: info.restarts } : {}),
  };
}
