// The replay runs the page's own checks (replayTry in replay.ts), and its kept results show what a changed check did
// (tools/replays.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayTry, type Recorded } from '../src/scripts/soundalike/replay.ts';
import type { NameGroup, Voice } from '../src/scripts/soundalike/voice.ts';
import { changed, resultsOf } from '../tools/replays.ts';

const voice = { id: 'kibe', name: 'Kibe', short: 'Kibe', adult: true, crudeness: 1, rules: [], swaps: [], gold: [], lines: [] } as unknown as Voice;
const groups: NameGroup[] = [['Harry']];
const part = (piece: string): Recorded => ({ character: 'kibe', piece, tries: [] });
const replay = (raw: string, piece: string, names?: NameGroup[]) => replayTry(raw, part(piece), voice, 'en', false, false, piece, names);

test('replay: like the page, only story names, capitals and names of two words have to be kept', () => {
  const piece = 'I put the good ones in the Links box for you.';
  const raw = 'The good ones went in that box, I put them there for you.';
  assert.match(replay(raw, piece).why, /^dropped 1 of your names$/);
  assert.equal(replay(raw, piece, groups).why, '');
});

test('replay: a story name still has to be kept', () => {
  assert.match(replay('I gave away the good box of fruit.', 'I gave Harry the good box of fruit.', groups).why, /^dropped 1 of your names$/);
});

test('replay: like the page, an aside in brackets goes before the checks', () => {
  assert.doesNotMatch(replay('I put the good fruit in the box. [His name is Harry.]', 'I put the good fruit in a box.', groups).kept, /Harry/);
});

test('replay results: one mark for each try, and only the tries that changed are listed', () => {
  const list = [
    { key: '1.1 kibe', n: 0, why: '' }, { key: '1.1 kibe', n: 1, why: 'talks back to you' }, { key: '1.2 nina', n: 0, why: '' },
  ];
  assert.deepEqual(resultsOf(list), { '1.1 kibe': 'ox', '1.2 nina': 'o' });
  assert.deepEqual(changed(list, resultsOf(list)), []);
  assert.deepEqual(changed(list, { '1.1 kibe': 'oo' }).map((c) => [c.now.key, c.now.n, c.was]), [['1.1 kibe', 1, 'o'], ['1.2 nina', 0, '']]);
});
