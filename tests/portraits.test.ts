// tools/portraits.ts cuts each character sheet down to the drawing, leaving out the height ruler (round three).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figureBox, SHEETS } from '../tools/portraits.ts';
import portraits from '../src/data/portraits.json' with { type: 'json' };
import fs from 'node:fs';

/** A white RGBA picture with a grey ruler line across it and a dark block standing for the drawing. */
function sheet(w: number, h: number, box: [number, number, number, number]): Uint8Array {
  const d = new Uint8Array(w * h * 4).fill(255);
  const paint = (x: number, y: number, v: number) => { const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; };
  for (let x = 0; x < w; x++) paint(x, 10, 200); // ruler line, light grey
  for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) paint(x, y, 40);
  for (let y = 30; y < 40; y++) for (let x = w - 8; x < w - 2; x++) paint(x, y, 120); // ruler label on the right
  return d;
}

test('figureBox finds the drawing and ignores the ruler and its labels', () => {
  const b = figureBox(sheet(100, 100, [30, 20, 60, 90]), 100, 100);
  assert.ok(b.left <= 30 && b.left >= 25, `left ${b.left}`);
  assert.ok(b.top <= 20 && b.top >= 15, `top ${b.top}`);
  assert.ok(b.left + b.width >= 60 && b.left + b.width <= 66, `right ${b.left + b.width}`);
  assert.ok(b.top + b.height >= 90 && b.top + b.height <= 96, `bottom ${b.top + b.height}`);
});

test('every character on the site has a picture and alt text', () => {
  const cards = fs.readdirSync('content/characters').filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  for (const id of cards) {
    const card = JSON.parse(fs.readFileSync(`content/characters/${id}.json`, 'utf8'));
    if (card.spoiler !== 'published') continue;
    assert.ok(SHEETS[id], `${id} has no sheet in tools/portraits.ts`);
    assert.ok(fs.existsSync(`src/assets/characters/${id}.webp`), `${id}.webp is missing`);
    assert.ok((portraits as Record<string, { alt: string }>)[id]?.alt, `${id} has no alt text`);
  }
});
