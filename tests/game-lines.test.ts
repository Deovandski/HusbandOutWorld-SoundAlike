// Run with `npm test`. Sinoi's lines from the Sinoi the Fisherman game, which Deovandski accepts as canon
// (Dec 18, 2026: "You can also pull his lines from the game as they reviewed by me and accepts as canon").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bankFor, GAME_SOURCE, gameLines, hashOf, poStrings, translatedBank } from '../tools/linebank.ts';

/** A tiny copy of the game's two line files, in a folder of its own. */
function fakeGame(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinoi-game-'));
  fs.mkdirSync(path.join(dir, 'game/data'), { recursive: true });
  const write = (file: string, lines: Record<string, { say: string; means: string }[]>) =>
    fs.writeFileSync(path.join(dir, 'game/data', file), JSON.stringify({ _about: ['test'], lines }));
  write('sinoi_lines.json', { hook: [{ say: 'GOT’CHA’!', means: 'Got you!' }, { say: 'Hah’! Hoo’d’!', means: 'Hah! Hooked!' }] });
  write('road_lines.json', { start: [{ say: 'Ou’ya’go’', means: 'Out you go.' }, { say: 'GOT’CHA’!', means: 'Got you!' }] });
  return dir;
}

test('the game\'s lines are read once each, from both files', () => {
  const lines = gameLines(fakeGame());
  assert.deepEqual(lines.map((l) => l.text).sort(), ['GOT’CHA’!', 'Hah’! Hoo’d’!', 'Ou’ya’go’'].sort());
  assert.ok(lines.every((l) => l.src === GAME_SOURCE && l.h === hashOf(l.text)));
});

test('a reviewed game line goes into the bank with the game as its source', () => {
  const game = gameLines(fakeGame());
  const h = hashOf('GOT’CHA’!');
  assert.deepEqual(bankFor('sinoi', { [h]: '' }, [], game), [{ h, text: 'GOT’CHA’!', src: GAME_SOURCE, note: '', scene: '' }]);
  assert.throws(() => bankFor('sinoi', { [h]: '' }, []), /--game/, 'without the game, the build says how to add it');
});

test('the game\'s .po gives the translation; empty and fuzzy ones are left out', () => {
  const po = [
    'msgid ""', 'msgstr ""', '"Language: ja\\n"', '',
    '#. data/sinoi_lines.json: Sinoi mumbles (hook).', 'msgid "GOT’CHA’!"', 'msgstr "か’かっ’た’ぁ’！！"', '',
    '#, fuzzy', 'msgid "Hah’! Hoo’d’!"', 'msgstr "はっ’！"', '',
    'msgid "Ou’ya’go’"', 'msgstr ""', '',
  ].join('\n');
  const map = poStrings(po);
  assert.equal(map.get('GOT’CHA’!'), 'か’かっ’た’ぁ’！！');
  assert.ok(!map.has('Hah’! Hoo’d’!'), 'fuzzy');
  assert.ok(!map.has('Ou’ya’go’'), 'empty');
  const game = gameLines(fakeGame());
  const reviewed = Object.fromEntries(game.map((g) => [g.h, '']));
  assert.deepEqual(translatedBank(reviewed, [], [], 'ja', game, map), [{ h: hashOf('GOT’CHA’!'), text: 'か’かっ’た’ぁ’！！' }]);
});
