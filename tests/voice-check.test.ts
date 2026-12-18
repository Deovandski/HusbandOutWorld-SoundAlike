// The voice check, the crudeness slider and the line count every character needs (Deovandski, Dec 18, 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { buildMessages, judge, maxCrudeness, MEANING_MIN, voiceBar, type Voice } from '../src/scripts/soundalike/voice.ts';

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const ids = readdirSync(new URL('../content/characters/', import.meta.url)).map((f) => f.replace(/\.json$/, ''));
const voiceOf = (id: string): Voice => ({ id, ...read(`../content/characters/${id}.json`), gold: [], lines: read(`../src/data/lines/${id}.json`) });

test('every character on the site has at least 5 real lines, and a card for each line file', () => {
  for (const id of ids) assert.ok(voiceOf(id).lines.length >= 5, `${id} has too few lines`);
  const lineIds = readdirSync(new URL('../content/lines/', import.meta.url)).map((f) => f.replace(/\.json$/, '')).sort();
  assert.deepEqual(lineIds, [...ids].sort());
});

test('children: never past Mild, and told nothing sexual', () => {
  for (const id of ids) {
    const v = voiceOf(id);
    if (v.adult) continue;
    assert.ok(v.crudeness <= 1, `${id} crudeness`);
    assert.equal(maxCrudeness(v), 1);
    const sys = buildMessages(v, [], 'Hello there.', 3)[0].content;
    assert.match(sys, /minor: nothing sexual/);
    assert.doesNotMatch(sys, /Swear freely/);
  }
});

test('the reader’s crudeness level replaces the character’s own', () => {
  const v = voiceOf('neferteri');
  assert.match(buildMessages(v, [], 'Hi.')[0].content, /Keep it clean/);
  assert.match(buildMessages(v, [], 'Hi.', 3)[0].content, /Swear freely/);
  assert.match(buildMessages(v, [], 'Hi.', 1)[0].content, /Mild words only/);
});

test('the voice check passes a close, in-voice answer and fails one that lost the meaning or the voice', () => {
  const input = [1, 0, 0];
  const centre = [0, 1, 0];
  const bar = voiceBar([[0, 1, 0], [0.1, 0.9, 0], [0, 0.8, 0.2]], centre);
  assert.ok(bar > 0 && bar < 1);
  const good = judge(['good'], [[0.8, 0.6, 0]], input, centre, [], 'x', bar);
  assert.equal(good.ok, true);
  const lost = judge(['lost'], [[0.2, 0.98, 0]], input, centre, [], 'x', bar);
  assert.ok(lost.meaning < MEANING_MIN);
  assert.equal(lost.ok, false);
  const flat = judge(['flat'], [[1, 0, 0]], input, centre, [], 'x', bar);
  assert.equal(flat.ok, false);
  const none = judge([''], [[1, 0, 0]], input, centre, [], 'x', bar);
  assert.equal(none.index, -1);
});

test('for a character with an accent only the meaning is checked', () => {
  const v = judge(['plain words'], [[0.9, 0.1, 0]], [1, 0, 0], null, [], 'x', 0.5);
  assert.equal(v.voice, null);
  assert.equal(v.ok, true);
});
