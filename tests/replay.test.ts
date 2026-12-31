// Replays the AI's saved tries (tests/replays/*.json) through the same checks the page runs, with no AI.
// A file comes from the page's "Save the AI's tries" button, or the smoke test's save button ({ runs: [...] }).
// To add one: save the file, put it in tests/replays/, run npm run replays -- --accept, then npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changed, describe, outcomes, problemsIn, readResults, replayNames, runsIn } from '../tools/replays.ts';

const files = replayNames();

test('there is at least one saved run to replay', () => {
  assert.ok(files.length > 0);
});

for (const f of files) {
  const runs = runsIn(f);
  const all = runs.map((run, r) => outcomes(run, r));
  runs.forEach((run, r) => {
    test(`replay ${f}${runs.length > 1 ? ` run ${r + 1}` : ''}: what the checks keep has none of the problems they stop`, () => {
      const used = all[r].filter((o) => !o.why);
      const bad: string[] = [];
      for (const o of used) {
        const problems = problemsIn(o);
        const never = (run.never?.[o.part.character] ?? []).filter((n) => o.kept.includes(n));
        if (problems.length || never.length) {
          bad.push(`${o.part.character}: ${[...problems.map((p) => p.kind + (p.detail ? ` (${p.detail})` : '')), ...never.map((n) => `has "${n}"`)].join(', ')}\n  piece: ${o.part.piece}\n  kept:  ${o.kept}`);
        }
      }
      assert.ok(used.length > 0, 'no try got through, so nothing was checked');
      assert.deepEqual(bad, []);
    });
  });

  // The test above only sees a bad try that gets through. This one sees a good try that a stricter check throws out.
  test(`replay ${f}: every try has the same result as before`, () => {
    const before = readResults(f);
    assert.ok(before, `${f} has no results yet: run npm run replays -- --accept`);
    const list = changed(all.flat(), before);
    assert.equal(list.length, 0, [
      `${list.length} tries have another result than before. If you changed a check on purpose and these look right, run npm run replays -- --accept.`,
      ...list.slice(0, 20).map(describe),
      ...(list.length > 20 ? [`and ${list.length - 20} more`] : []),
    ].join('\n'));
  });
}
