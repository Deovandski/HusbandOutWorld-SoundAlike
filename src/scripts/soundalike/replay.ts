// Round ten: saved AI tries, replayed without the AI. The page keeps every try the AI writes during a run, and
// "Save the AI's tries" writes them to a file in this format. Put such a file in tests/replays/ and `npm test` runs
// every saved try through the same checks the page uses (cleanTry and rejectTry in voice.ts), so a change to a check is
// tested against real AI answers, with no model, browser or graphics card. No DOM here: the tests import it too.
import {
  applySwaps, checkCard, cleanOutput, cleanTry, joinSentences, limitDashes, rejectTry, type Mode, type Problem, type Voice,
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
}

/** One card a run made (the smoke test reads these). */
export interface Made {
  id: string;
  short: string;
  voice: Voice;
  text: string;
  note: string;
  parts?: { asWritten: number; total: number };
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

/** What the page's checks do with one saved try: what is left of it, and why it is thrown out ('' when it may be used). */
export function replayTry(raw: string, part: Recorded, voice: Voice, lang = 'en', reply = false): { kept: string; why: string } {
  const near = [part.before, part.after].filter((n): n is string => !!n);
  const own = cleanTry(applySwaps(cleanOutput(raw, voice), voice.swaps), part.piece, voice, lang, reply, near);
  let kept = joinSentences(own);
  if (voice.tics?.maxDashes !== undefined) kept = limitDashes(kept, voice.tics.maxDashes);
  return { kept, why: rejectTry(kept, raw, part.piece, lang, reply) };
}

/** The problems the replay test fails on: what the checks are meant to stop. The rest only shows in the smoke report. */
export const HARD: ReadonlySet<string> = new Set(['refuses', 'stray bits', 'lost names', 'yes or no', 'talks back', 'book line']);

/** The problems in a try the checks let through, counting only the ones they are meant to stop. */
export function hardProblems(kept: string, part: Recorded, voice: Voice, lang = 'en'): Problem[] {
  return checkCard(kept, part.piece, voice, lang).filter((p) => HARD.has(p.kind));
}
