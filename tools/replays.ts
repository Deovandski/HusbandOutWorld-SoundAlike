// What today's checks do with every saved AI try in tests/replays/, kept in tests/replays/results/ so that a change to
// a check shows which tries it changed. The replay test (tests/replay.test.ts) compares the two.
//
//   npm run replays               how many tries the checks use today, and the answers the page once showed that they
//                                 would throw out now
//   npm run replays -- --accept   writes today's results, after a check was changed on purpose or a file was added
//
// A results file has one line for each part of a run, "<run>.<part> <character>", with one mark for each try:
// "o" the page may use it, "x" it is thrown out.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { hardProblems, replayTry, type Recorded, type ReplayFile } from '../src/scripts/soundalike/replay.ts';
import { isNarration, type NameGroup, type Problem, type Voice } from '../src/scripts/soundalike/voice.ts';

const ROOT = new URL('../', import.meta.url);
const REPLAYS = new URL('tests/replays/', ROOT);
const RESULTS = new URL('tests/replays/results/', ROOT);
const read = (u: URL) => JSON.parse(readFileSync(u, 'utf8'));

/** One saved try and what today's checks do with it. */
export interface Outcome {
  /** "<run>.<part> <character>", counted from 1. */
  key: string;
  /** The try's place in its part, counted from 0. */
  n: number;
  part: Recorded;
  run: ReplayFile;
  raw: string;
  /** What the checks left of it. */
  kept: string;
  /** Why it is thrown out, '' when the page may use it. */
  why: string;
}
export type Results = Record<string, string>;

const voices = new Map<string, Voice | undefined>();
/** A character's card with their real lines, or undefined when they are no longer on the site. */
function voiceOf(id: string): Voice | undefined {
  if (!voices.has(id)) {
    const card = new URL(`content/characters/${id}.json`, ROOT);
    const lines = new URL(`src/data/lines/${id}.json`, ROOT);
    voices.set(id, existsSync(card) && existsSync(lines) ? { ...read(card), id, gold: [], lines: read(lines) } as Voice : undefined);
  }
  return voices.get(id);
}

const groups: NameGroup[] = Object.values(read(new URL('src/data/names.json', ROOT)));

/** The saved files, by name. */
export const replayNames = (): string[] => readdirSync(REPLAYS).filter((f) => f.endsWith('.json')).sort();

/** The runs in a saved file: a smoke test's log has several, "Save the AI's tries" one. */
export function runsIn(file: string): ReplayFile[] {
  const data = read(new URL(file, REPLAYS));
  return Array.isArray(data.runs) ? data.runs : [data];
}

/** Every try of a run through today's checks. A character no longer on the site is skipped. */
export function outcomes(run: ReplayFile, r = 0): Outcome[] {
  const reply = run.mode === 'reply';
  const story = !reply && isNarration(run.input, run.lang);
  return run.parts.flatMap((part, p) => {
    const voice = voiceOf(part.character);
    if (!voice) return [];
    return part.tries.map((raw, n) => {
      const { kept, why } = replayTry(raw, part, voice, run.lang, reply, story, run.input, groups);
      return { key: `${r + 1}.${p + 1} ${part.character}`, n, part, run, raw, kept, why: why || (kept ? '' : 'nothing was left of it') };
    });
  });
}

/** The problems left in a try the page may use, counting only the ones the checks are meant to stop. */
export function problemsIn(o: Outcome): Problem[] {
  const voice = voiceOf(o.part.character);
  if (!voice || o.run.mode === 'reply') return [];
  return hardProblems(o.kept, o.part, voice, o.run.lang, o.run.input, isNarration(o.run.input, o.run.lang), groups);
}

/** The results to keep for some tries. */
export function resultsOf(list: Pick<Outcome, 'key' | 'why'>[]): Results {
  const out: Results = {};
  for (const o of list) out[o.key] = (out[o.key] ?? '') + (o.why ? 'x' : 'o');
  return out;
}

/** The kept results of a saved file, or undefined when it has none yet. */
export function readResults(file: string): Results | undefined {
  const at = new URL(file, RESULTS);
  return existsSync(at) ? read(at) : undefined;
}

/** The tries whose result isn't the kept one, with what it was ('' when the kept results don't have the try). */
export function changed<O extends Pick<Outcome, 'key' | 'n' | 'why'>>(list: O[], before: Results): { now: O; was: string }[] {
  return list
    .map((now) => ({ now, was: before[now.key]?.[now.n] ?? '' }))
    .filter(({ now, was }) => was !== (now.why ? 'x' : 'o'));
}

const WAS: Record<string, string> = { o: 'was used', x: 'was thrown out', '': 'is new' };
/** One changed try in plain words. */
export function describe({ now, was }: { now: Outcome; was: string }): string {
  return `${now.key}, try ${now.n + 1}: ${WAS[was] ?? was}, now ${now.why ? `thrown out (${now.why})` : 'used'}\n  piece: ${now.part.piece}\n  try:   ${now.raw}`;
}

/** Was this the answer the page showed when the run was saved? (Runs saved since December 20 say so.) */
export const wasShown = (o: Outcome): boolean => o.part.chosen === o.n && !!o.part.passes;

function main(args: string[]): void {
  const accept = args.includes('--accept');
  const files = replayNames();
  if (accept) {
    mkdirSync(RESULTS, { recursive: true });
    for (const f of readdirSync(RESULTS)) if (!files.includes(f)) rmSync(new URL(f, RESULTS));
  }
  const gone: string[] = [];
  let shown = 0;
  for (const f of files) {
    const list = runsIn(f).flatMap((run, r) => outcomes(run, r));
    const then = list.filter(wasShown);
    shown += then.length;
    gone.push(...then.filter((o) => o.why).map((o) => `${f} ${o.key}: ${o.why}\n  piece: ${o.part.piece}\n  shown: ${o.kept || o.raw}`));
    const moved = changed(list, readResults(f) ?? {}).length;
    console.log(`${f}: ${list.filter((o) => !o.why).length} of ${list.length} tries used, ${moved} not as kept${accept && moved ? ' (now accepted)' : ''}`);
    if (accept) writeFileSync(new URL(f, RESULTS), `${JSON.stringify(resultsOf(list), null, 1)}\n`);
  }
  if (accept) return;
  console.log(`\nOf ${shown} answers the page showed when these runs were saved, today's checks would throw out ${gone.length}:\n`);
  console.log(gone.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
