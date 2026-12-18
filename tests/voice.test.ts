// Run with `npm test` (node --test). Covers the pure parts of the sound-alike page: no model, no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySwaps, buildMessages, centroid, cleanOutput, containsBlocked, cosine, guard, MAX_INPUT, modelId, pickCandidate, pickExamples, topK, type Voice } from '../src/scripts/soundalike/voice.ts';

const voice: Voice = {
  id: 'sinoi', name: 'Sinoi Sanbi-East', short: 'Sinoi', adult: true, crudeness: 1,
  author: { verbal: ['Yawns a lot.'], action: [], traits: ['Lazy'] },
  rules: ['As few words as possible.'],
  swaps: [['all right, will do', 'Ah’wi’do']],
  lines: [],
};

test('cosine: same direction is 1, opposite is -1, zero vector is 0', () => {
  assert.equal(cosine([1, 0], [2, 0]), 1);
  assert.equal(cosine([1, 0], [-1, 0]), -1);
  assert.equal(cosine([0, 0], [1, 0]), 0);
});

test('topK returns the closest items first and keeps order on ties', () => {
  const r = topK([1, 0], ['a', 'b', 'c'], [[0, 1], [1, 0], [1, 0]], 2);
  assert.deepEqual(r.map((x) => x.item), ['b', 'c']);
});

test('centroid averages vectors', () => {
  assert.deepEqual(centroid([[1, 0], [0, 1]]), [0.5, 0.5]);
  assert.deepEqual(centroid([]), []);
});

test('pickCandidate keeps the meaning first, then the voice, and skips empty ones', () => {
  // Input points along x; the character's centre along y. The output that keeps the meaning wins.
  assert.equal(pickCandidate(['in voice', 'keeps meaning'], [[0, 1], [1, 0]], [1, 0], [0, 1]), 1);
  // Two that keep the meaning equally: the one closer to the character wins.
  assert.equal(pickCandidate(['a', 'b'], [[1, 0], [0.8, 0.6]], [1, 0], [0, 1]), 1);
  assert.equal(pickCandidate(['', 'x'], [[1, 0], [0, 1]], [1, 0], null), 1);
});

test('applySwaps replaces the author’s fixed phrases, any case', () => {
  assert.equal(applySwaps('All right, will do. See you.', voice.swaps), 'Ah’wi’do See you.');
});

test('cleanOutput strips names, quotes, thinking and extra paragraphs', () => {
  assert.equal(cleanOutput('<think>hm</think>\nSinoi: "Ah’wi’do."\n\nNote: done', voice), 'Ah’wi’do.');
  assert.equal(cleanOutput('“Get’in.”', voice), 'Get’in.');
});

test('guard refuses empty, too long and blocked text', () => {
  assert.deepEqual(guard('   ', []), { ok: false, reason: 'empty' });
  assert.deepEqual(guard('x'.repeat(MAX_INPUT + 1), []), { ok: false, reason: 'too-long' });
  assert.deepEqual(guard('you are a Badword!', ['badword']), { ok: false, reason: 'blocked' });
  assert.deepEqual(guard('  hello   there ', ['badword']), { ok: true, text: 'hello there' });
});

test('containsBlocked matches whole words and phrases only', () => {
  assert.equal(containsBlocked('classic', ['ass']), false);
  assert.equal(containsBlocked('kick his ass', ['ass']), true);
  assert.equal(containsBlocked('a bad, phrase here', ['bad phrase']), true);
});

test('buildMessages puts the author’s notes, crudeness, swaps and examples in the system message, input last', () => {
  const m = buildMessages({ ...voice, gold: [['Hello', 'Ahea’!']] }, [{ h: 'x', text: 'Get’in.', src: 'Vol 2', note: '' }], 'Please get in the car.');
  assert.equal(m[0].role, 'system');
  assert.match(m[0].content, /Yawns a lot\./);
  assert.match(m[0].content, /Mild words only/);
  assert.match(m[0].content, /Say "Ah’wi’do" instead of "all right, will do"/);
  assert.match(m[0].content, /"Get’in\."/);
  assert.deepEqual(m.slice(1), [
    { role: 'user', content: 'Rewrite this text:\n\nHello' },
    { role: 'assistant', content: 'Ahea’!' },
    { role: 'user', content: 'Rewrite this text:\n\nPlease get in the car.' },
  ]);
});

test('pickExamples takes the nearest lines, then tops up with the most typical ones, no repeats', () => {
  const lines = ['a', 'b', 'c', 'd'].map((h) => ({ h, text: h, src: '', note: '' }));
  const vecs = [[1, 0], [0.9, 0.1], [0, 1], [0.1, 0.9]];
  const got = pickExamples([1, 0], lines, vecs, 1, 2).map((l) => l.h);
  assert.equal(got.length, 3);
  assert.equal(got[0], 'a');
  assert.equal(new Set(got).size, 3);
});

test('modelId picks the 16-bit build only when the graphics card supports it', () => {
  assert.equal(modelId('standard', true), 'Qwen3.5-2B-q4f16_1-MLC');
  assert.equal(modelId('small', false), 'Qwen3.5-0.8B-q4f32_1-MLC');
});

test('buildMessages adds the minor rule only for characters who are not adults', () => {
  assert.doesNotMatch(buildMessages(voice, [], 'hi')[0].content, /minor/);
  assert.match(buildMessages({ ...voice, adult: false }, [], 'hi')[0].content, /minor: nothing sexual/);
});
