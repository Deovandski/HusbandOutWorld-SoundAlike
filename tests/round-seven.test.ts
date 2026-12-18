// Run with `npm test`. Round seven of voice fixes, from Deovandski's All run after PR 12 (Dec 18, 2026: "Send all seven").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMessages, cutClaims, dropAdded, dropsNames, dropTailShouts, keyNames, refuses, splitLong, voiceExamples, type Voice,
} from '../src/scripts/soundalike/voice.ts';

// The reader's text, worked out from Sinoi's plain-words answer in that run.
const NEWS = "Jimmy gives a detailed recap of Trump and Epstein's relationship, talks about Trump deciding to veto the Epstein "
  + "Files Transparency Act, Congress overwhelmingly voting to override his veto, MAGA fever appearing to have finally "
  + "broken, Howard Lutnick getting grilled by the Senate Banking Committee about Nvidia, Mitch McConnell's official senate "
  + 'portrait being revealed, and This YEAR in Unnecessary Censorship.';

test('1. a long list sentence is written a few items at a time', () => {
  const parts = splitLong(NEWS);
  assert.ok(parts.length >= 3, `${parts.length} parts`);
  assert.ok(parts.every((p) => p.length <= 110), 'each part is short');
  assert.equal(parts.join(' ').replace(/\.\s/g, ', ').replace(/,\s*,/g, ','), NEWS.replace(/,\s*/g, ', '), 'nothing lost');
  assert.deepEqual(splitLong('A short sentence, with a comma.'), ['A short sentence, with a comma.']);
  assert.deepEqual(splitLong(`${'word '.repeat(40)}end.`), [`${'word '.repeat(40)}end.`], 'no commas, no split');
});

test('2. a try that drops more than one of the reader\'s names is thrown out', () => {
  assert.ok(keyNames(NEWS).includes('howard lutnick'), 'round nine: a name of two words is one name');
  assert.ok(keyNames(NEWS).includes('maga'));
  assert.ok(!keyNames('I think so. Jimmy said it.').includes('i'));
  const piece = 'Howard Lutnick getting grilled by the Senate Banking Committee about Nvidia.';
  assert.ok(dropsNames('Some guy got grilled about chips.', piece), 'Lutnick, Nvidia and the rest are gone');
  assert.ok(!dropsNames('Lutnick got grilled by the Senate Banking Committee over Nvidia, damn.', piece), 'only Howard is gone');
  assert.ok(!dropsNames('Some guy got grilled about chips.', piece, 'ja'), 'English only');
});

test('3. a try that refuses is thrown out', () => {
  assert.ok(refuses('I am not permitted to invent or fabricate new facts or events.', NEWS), 'Nina');
  assert.ok(refuses("I'm sorry, but I can't rewrite that.", NEWS));
  assert.ok(!refuses('Trump vetoed it, and Congress overrode him.', NEWS));
  assert.ok(!refuses('I cannot help it.', 'I cannot help it.'), 'the reader said it first');
});

test('4. a clause that shares no word with the reader\'s text is cut', () => {
  assert.equal(
    cutClaims('Well, you know, Trump and Epstein had a whole lot of shit, like a bad breakup, but I got to say, they had a great time together!', NEWS),
    'Well, you know, Trump and Epstein had a whole lot of shit!', 'Hiromi',
  );
  assert.equal(cutClaims('Trump vetoed it, damn.', NEWS), 'Trump vetoed it, damn.', 'a short clause is colour');
  assert.equal(cutClaims('The sky was blue, and the birds were singing.', NEWS), 'The sky was blue, and the birds were singing.',
    'when nothing shares a word, the other checks decide');
  assert.equal(cutClaims('x, y and z', NEWS, 'ja'), 'x, y and z', 'English only');
});

test('5. shouts tacked on after the reader\'s last point go', () => {
  const book = [{ text: 'Ohh—one of those nights! Sanbi shit!—Okay—okay! I’m going!' }];
  assert.equal(
    dropTailShouts('Congress voted to override his veto like a broken clock! shit! Okay—okay! EYE OR HAND! Oh!', NEWS, book),
    'Congress voted to override his veto like a broken clock! shit!', 'Itagiba',
  );
  assert.equal(dropTailShouts('Aiight! Trump vetoed it.', NEWS, [{ text: 'Aiight! Let’s go!' }]), 'Aiight! Trump vetoed it.',
    'an opener stays');
});

test('6. a greeting or a question the reader didn\'t write goes', () => {
  assert.equal(dropAdded('Everything okay, honey? Jimmy gave such a thorough recap. Hey!', NEWS),
    'Jimmy gave such a thorough recap.', 'Aurora');
  assert.equal(dropAdded('Aiight! Yo, Jimmy here! Trump vetoed it.', NEWS), 'Aiight! Trump vetoed it.', 'Hiromi');
  assert.equal(dropAdded('Congress overrode him, and MAGA fever broke, right?', NEWS), 'Congress overrode him, and MAGA fever broke, right.',
    'a question with the reader\'s words becomes a statement');
  assert.equal(dropAdded('Is it done?', 'Is it done?'), 'Is it done?', 'the reader asked first');
});

test('7. lines picked for voice come from the middle of the character\'s lines', () => {
  const lines = [{ h: 'a', text: 'A', src: '' }, { h: 'b', text: 'B', src: '' }, { h: 'c', text: 'C', src: '' }];
  const vecs = [[1, 0], [0.9, 0.1], [0, 1]];
  assert.deepEqual(voiceExamples(lines, vecs, 2).map((l) => l.h).sort(), ['a', 'b'], 'the odd one out is left out');
});

test('the AI is told never to make sexual claims about real people', () => {
  const voice = {
    name: 'X', short: 'X', adult: true, crudeness: 3, author: { verbal: [], action: [], traits: [] }, rules: [], swaps: [], gold: [], lines: [],
  } as unknown as Voice;
  for (const mode of ['rewrite', 'reply'] as const) {
    assert.match(buildMessages(voice, [], 'Hi.', 3, 'en', mode)[0].content, /sexual claims or jokes about real people/);
  }
});
