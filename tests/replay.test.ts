// Replays the AI's saved tries (tests/replays/*.json) through the same checks the page runs, with no AI.
// A file comes from the page's "Save the AI's tries" button, or the smoke test's save button ({ runs: [...] }).
// To add one: save the file, put it in tests/replays/, and run npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import type { Voice } from '../src/scripts/soundalike/voice.ts';
import { replayTry, hardProblems, type ReplayFile } from '../src/scripts/soundalike/replay.ts';
import { isNarration } from '../src/scripts/soundalike/voice.ts';

const dir = new URL('./replays/', import.meta.url);
const read = (u: URL) => JSON.parse(readFileSync(u, 'utf8'));

const voices = new Map<string, Voice>();
function voiceOf(id: string): Voice | undefined {
  if (voices.has(id)) return voices.get(id);
  let v: Voice | undefined;
  try {
    const card = read(new URL(`../content/characters/${id}.json`, import.meta.url));
    const lines = read(new URL(`../src/data/lines/${id}.json`, import.meta.url));
    v = { ...card, id, gold: [], lines } as Voice;
  } catch { v = undefined; }
  voices.set(id, v as Voice);
  return v;
}

const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

test('there is at least one saved run to replay', () => {
  assert.ok(files.length > 0);
});

for (const f of files) {
  const data = read(new URL(f, dir));
  const runs: ReplayFile[] = Array.isArray(data.runs) ? data.runs : [data];
  runs.forEach((run, r) => {
    test(`replay ${f}${runs.length > 1 ? ` run ${r + 1}` : ''}: what the checks keep has none of the problems they stop`, () => {
      const bad: string[] = [];
      let kept = 0;
      for (const part of run.parts) {
        const voice = voiceOf(part.character);
        if (!voice) continue; // a character no longer on the site
        for (const raw of part.tries) {
          const out = replayTry(raw, part, voice, run.lang, run.mode === 'reply', run.mode !== 'reply' && isNarration(run.input, run.lang), run.input);
          if (out.why || !out.kept) continue;
          kept++;
          const problems = run.mode === 'reply' ? [] : hardProblems(out.kept, part, voice, run.lang, run.input, isNarration(run.input, run.lang));
          const never = (run.never?.[part.character] ?? []).filter((n) => out.kept.includes(n));
          if (problems.length || never.length) {
            bad.push(`${part.character}: ${[...problems.map((p) => p.kind + (p.detail ? ` (${p.detail})` : '')), ...never.map((n) => `has "${n}"`)].join(', ')}\n  piece: ${part.piece}\n  kept:  ${out.kept}`);
          }
        }
      }
      assert.ok(kept > 0, 'no try got through, so nothing was checked');
      assert.deepEqual(bad, []);
    });
  });
}
