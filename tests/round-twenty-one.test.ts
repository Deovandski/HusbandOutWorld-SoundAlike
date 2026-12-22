// Round twenty-one (Deovandski, Dec 22, 2026: "All three"): a fair smoke test, and more room for Extra large on long
// texts like aviation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { keepForSmoke, LONG_PARAGRAPH, timeBudget, timeFor, triesFor, type Line, type NoteSources } from '../src/scripts/soundalike/voice.ts';

const from = JSON.parse(fs.readFileSync('src/data/voice-note-from.json', 'utf8')).notes as NoteSources;
const smoke = new Set((JSON.parse(fs.readFileSync('src/data/smoke-texts.json', 'utf8')).texts as { id: string }[]).map((t) => t.id));
const bank = (id: string) => JSON.parse(fs.readFileSync(`src/data/lines/${id}.json`, 'utf8')) as Line[];

test('every listed voice note points at a smoke text, and only voice notes are listed', () => {
  for (const [character, notes] of Object.entries(from)) {
    const lines = new Map(bank(character).map((l) => [l.h, l]));
    for (const [h, text] of Object.entries(notes)) {
      assert.ok(smoke.has(text), `${character} ${h}: ${text} is not a smoke text`);
      const line = lines.get(h);
      if (line) assert.equal(line.src, "Deovandski's voice notes", `${character} ${h} is a book line`);
    }
  }
});

test('a smoke run on pigs leaves out the pigs notes, and nothing else', () => {
  const lines = bank('aurora');
  const pigs = lines.filter((l, i) => !keepForSmoke('aurora', lines, from, 'pigs')[i]).map((l) => l.text);
  assert.ok(pigs.includes('Hon, I gotta tell you, never wrestle with pigs!'));
  assert.ok(pigs.length >= 3 && pigs.length < 10);
  assert.ok(keepForSmoke('aurora', lines, from).every(Boolean), 'outside a smoke run, every line stays');
  assert.ok(keepForSmoke('kibe', bank('kibe'), from, 'pigs').every(Boolean), 'a character with no notes keeps every line');
  const mantra = keepForSmoke('kaiana', bank('kaiana'), from, 'mantra');
  assert.ok(bank('kaiana').filter((_, i) => !mantra[i]).some((l) => l.text === "I'M NOT LETTING SHIT HAPPEN!"));
});

test('Extra large gets half as long again, and 2 tries on a long paragraph', () => {
  assert.equal(timeFor(11, 'large'), timeBudget(11));
  assert.equal(timeFor(11, 'xl'), 630_000);
  const long = 'x'.repeat(LONG_PARAGRAPH);
  assert.equal(triesFor(long, 'xl'), 2);
  assert.equal(triesFor(long, 'large'), 3);
  assert.equal(triesFor('Never wrestle with pigs.', 'xl'), 3);
});
