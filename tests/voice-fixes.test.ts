// Run with `npm test`. The four voice fixes and the All and Think-Alike helpers (Deovandski, Dec 18, 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL, asReply, better, buildMessages, closestInMeaning, isThin, judge, maxTokensFor, maxTokensForReply, protect,
  REPLY_MEANING_MIN, restore, runOrder, splitThinking, THIN_LINES, type Voice,
} from '../src/scripts/soundalike/voice.ts';

const voice: Voice = {
  id: 'gabiro', name: 'Gabiro', short: 'Gabiro', adult: true, crudeness: 2,
  author: { verbal: ['Curses a lot.'], action: [], traits: ['Loud'] },
  rules: ['Short sentences.'], swaps: [], lines: [],
};

test('protect sets aside links only: JIRA, #Dynamics and @names stay words', () => {
  const p = protect('File a JIRA ticket for #Dynamics at https://demo.123x.example.com/ and tag @Deovandski.');
  assert.deepEqual(p.kept, ['https://demo.123x.example.com/']);
  assert.equal(p.text, 'File a JIRA ticket for #Dynamics at [L1] and tag @Deovandski.');
});

test('restore puts back a bare L1 the model wrote without brackets, unless told not to', () => {
  const kept = ['https://demo.123x.example.com/'];
  assert.equal(restore('Go to L1 now.', kept), 'Go to https://demo.123x.example.com/ now.');
  assert.equal(restore('Go to L1 now.', kept, false, false), 'Go to L1 now.');
  assert.equal(restore('Go to L1 now.', []), 'Go to L1 now.');
  assert.equal(restore('Try L7.', kept), 'Try L7.');
});

test('better: a passing try wins; otherwise the one that covers more, then the closer one, never the shorter', () => {
  assert.equal(better({ ok: true, covered: 0.5, meaning: 0.5 }, { ok: false, covered: 1, meaning: 0.9 }), true);
  assert.equal(better({ ok: false, covered: 1, meaning: 0.4 }, { ok: false, covered: 0.2, meaning: 0.9 }), true);
  assert.equal(better({ ok: false, covered: 1, meaning: 0.6 }, { ok: false, covered: 1, meaning: 0.7 }), false);
  assert.equal(better({ ok: false, covered: 0, meaning: 0 }, undefined), true);
});

test('closestInMeaning skips empty tries', () => {
  assert.equal(closestInMeaning(['', 'a', 'b'], [[1, 0], [0.6, 0.8], [0.9, 0.1]], [1, 0]), 2);
  assert.equal(closestInMeaning(['', ' '], [[1, 0], [1, 0]], [1, 0]), -1);
});

test('a character with fewer than 10 real lines is thin', () => {
  assert.equal(THIN_LINES, 10);
  assert.equal(isThin(5), true);
  assert.equal(isThin(9), true);
  assert.equal(isThin(10), false);
});

test('runOrder: one character, every character for All, nothing for an unknown id', () => {
  const ids = ['eiri', 'eori', 'sinoi'];
  assert.deepEqual(runOrder('eori', ids), ['eori']);
  assert.deepEqual(runOrder(ALL, ids), ids);
  assert.deepEqual(runOrder('nobody', ids), []);
});

test('splitThinking separates the thought from the answer, and an unclosed thought leaves no answer', () => {
  assert.deepEqual(splitThinking('<think>\nHmm, a ticket.\n</think>\n\nFine, I’ll file it.'), { thought: 'Hmm, a ticket.', answer: 'Fine, I’ll file it.' });
  assert.deepEqual(splitThinking('<think></think>Ack.'), { thought: '', answer: 'Ack.' });
  assert.deepEqual(splitThinking('<think>Still going'), { thought: 'Still going', answer: '' });
  assert.deepEqual(splitThinking('Plain answer'), { thought: '', answer: 'Plain answer' });
});

test('Think-Alike messages ask for a reply, not a rewrite, and leave out the rewrite examples', () => {
  const msgs = buildMessages({ ...voice, gold: [['a', 'b']] }, [], 'We shipped the release.', 2, 'en', 'reply');
  assert.equal(msgs.length, 2);
  assert.match(msgs[0].content, /answering what someone just said to you/);
  assert.equal(msgs[1].content, asReply('We shipped the release.'));
  assert.ok(maxTokensForReply('We shipped the release.') > maxTokensFor('We shipped the release.'));
});

test('judge takes a looser meaning bar for a reply', () => {
  const strict = judge(['reply'], [[0.3, 0.95, 0]], [1, 0, 0], null, [], 'x', 0);
  const loose = judge(['reply'], [[0.3, 0.95, 0]], [1, 0, 0], null, [], 'x', 0, REPLY_MEANING_MIN);
  assert.equal(strict.ok, false);
  assert.equal(loose.ok, true);
});
