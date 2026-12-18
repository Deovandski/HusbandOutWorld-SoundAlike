// Run with `npm test`. Checks how tools/linebank.ts reads the novels, using small made-up snippets (no lore needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankFor, clean, guessSpeaker, hashOf, quotesIn, quotesInVolume, serialize } from '../tools/linebank.ts';

test('clean removes markdown escapes and bold, and collapses spaces', () => {
  assert.equal(clean('**Hey\\!**   you\\-there'), 'Hey! you-there');
});

test('hashOf is stable, and cleaned text hashes the same', () => {
  assert.equal(hashOf(clean('Hey\\!')), hashOf('Hey!'));
  assert.match(hashOf('Hey!'), /^[0-9a-f]{10}$/);
});

test('quotesIn finds curly-quoted speech, and an open quote runs to the end', () => {
  assert.deepEqual(quotesIn('“One.” She said. “Two').map((q) => q.text), ['One.', 'Two']);
});

test('guessSpeaker prefers a name right after the quote, then the last name before it', () => {
  const names = ['Eiri', 'Kibe', 'Gabiro'];
  assert.equal(guessSpeaker('“Move!” Gabiro yelled at Kibe.', names), 'Gabiro');
  assert.equal(guessSpeaker('Kibe looked away. Eiri sighed. “Fine.”', names), 'Eiri');
});

test('quotesInVolume tracks chapters and stops at the Afterword', () => {
  const md = '**Prologue**\n\n“A.” Eiri said.\n\n# **Chapter I \\- Start**\n\n“B.” Kibe said.\n\n# **Afterword**\n\n“C.” Eiri said.\n';
  const q = quotesInVolume(md, 1, ['Eiri', 'Kibe']);
  assert.deepEqual(q.map((x) => [x.text, x.chapter]), [['A.', 'Prologue'], ['B.', 'Chapter I']]);
});

test('bankFor keeps only reviewed lines, sorted by hash, and fails on a missing hash', () => {
  const md = '**Prologue**\n\n“Zed.” Eiri said.\n\n“Alpha.” Eiri said.\n';
  const quotes = quotesInVolume(md, 2, ['Eiri']);
  const reviewed = Object.fromEntries(quotes.map((q) => [hashOf(q.text), '']));
  const bank = bankFor('eiri', reviewed, quotes);
  assert.equal(bank.length, 2);
  assert.ok(bank[0].h < bank[1].h);
  assert.match(bank[0].src, /^Vol 2 · Prologue/);
  assert.throws(() => bankFor('eiri', { '0000000000': '' }, quotes));
  assert.equal(serialize(bank).split('\n').filter((l) => l.startsWith('  {')).length, 2);
});
