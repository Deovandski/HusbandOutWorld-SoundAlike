// Sinoi's rewrite (issue reported by Deovandski on Dec 18, 2026): the model copied two of his book lines instead of
// rewriting the reader's text. These tests use the real card and line bank, and the reader's exact text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applySwaps, buildMessages, copiesLine, pickCandidate, slur, type Line, type Voice } from '../src/scripts/soundalike/voice.ts';

const card = JSON.parse(readFileSync(new URL('../content/characters/sinoi.json', import.meta.url), 'utf8'));
const lines: Line[] = JSON.parse(readFileSync(new URL('../src/data/lines/sinoi.json', import.meta.url), 'utf8'));
const sinoi: Voice = { id: 'sinoi', ...card, gold: [], lines };

const READER = 'For some years now, we have been quietly working on a new recorded version of Helvegen. Not to replace the original, but to reflect what the song has gradually become. Helvegen has continued to evolve. More than any other song we have written, it has taken on a life of its own.';
const REPORTED = 'J\'ust\'idi\'ridg. I\'dro\'y\'off\'fathe\'away—jus\'relax.';

test('the output Deovandski saw counts as a copy of the book, so it is never picked', () => {
  assert.equal(copiesLine(REPORTED, lines), true);
  assert.equal(pickCandidate([REPORTED], [[1, 0]], [1, 0], null, lines), -1);
});

test('a real rewrite of the reader’s text is not a copy, even after the accent is added', () => {
  const plain = 'We been working on a new version of Helvegen for years. Not to replace the old one. Just to show what the song became.';
  assert.equal(copiesLine(plain, lines), false);
  assert.equal(copiesLine(slur(plain, sinoi.dialect!), lines), false);
});

test('Sinoi’s model prompt holds no book lines and asks for plain words; the reader’s text comes last', () => {
  const m = buildMessages(sinoi, lines.slice(0, 8), READER);
  for (const l of lines) assert.ok(!m[0].content.includes(l.text), `book line in prompt: ${l.text}`);
  assert.match(m[0].content, /plain, simple English words/);
  assert.match(m[0].content, /Keep every main point/);
  assert.equal(m.at(-1)!.content, `Rewrite this text:\n\n${READER}`);
});

test('slur says plain words the way Sinoi’s real lines do', () => {
  const d = sinoi.dialect!;
  assert.equal(slur('I have a contract to fill too.', d), 'I’ha’a’contract t’fill too.');
  assert.equal(slur('We can’t be stopping for too long.', d), 'W’can’t’b’stoppin fo’too lon.');
  assert.equal(slur('Just relax.', d), 'Jus relax.');
  assert.equal(slur('More than any song we wrote, it has a life.', d), 'More than any song’w’wrote, it’has’a’life.');
});

test('slur keeps sentences apart, keeps the author’s fixed phrases, and gives the same text every time', () => {
  const d = sinoi.dialect!;
  const plain = applySwaps('All right, will do. Get in the wagon.', sinoi.swaps);
  // Round nine: "Ah’wi’do" is a sentence of its own, as in his real line "Ah’wi’do!".
  assert.equal(slur(plain, d), 'Ah’wi’do. Get’in’th’wagon.');
  assert.equal(slur(READER, d), slur(READER, d));
  assert.equal(slur(READER, d).split('. ').length, READER.split('. ').length);
});

// Round 2 (Deovandski, Dec 18, 2026): every word was joined into one run, sentences started in lower case, and
// "we have been" became "w'work".
test('slur runs a few words together, not a whole sentence, and starts each sentence with a capital', () => {
  const out = slur('we have been quietly working on a new recorded version of Helvegen. not to replace the original.', sinoi.dialect!);
  for (const run of out.split(/\s+/)) assert.ok(run.split('’').length <= sinoi.dialect!.maxRun!, `run too long: ${run}`);
  assert.match(out, /^W’ha’been/);
  assert.match(out, /\. Not/);
});

test('slur keeps every word of the plain text, only shortened', () => {
  const plain = 'We have been working on a new recording of Helvegen for years now. Not to replace the old one, just to show what the song became.';
  const words = (t: string) => t.split(/[\s’,.]+/).filter(Boolean);
  assert.equal(words(slur(plain, sinoi.dialect!)).length, words(plain).length);
});
