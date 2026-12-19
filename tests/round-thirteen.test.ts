// Run with `npm test`. Round thirteen, from Deovandski's full smoke test of Dec 19, 2026 ("Fix those two").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  askInOtherWords, buildMessages, checkCard, namesFor, rejectTry, repeatsAsk, TEMPERATURE, wordsToAvoid, type Voice,
} from '../src/scripts/soundalike/voice.ts';

const BREW = 'Feeling her purply eyes almost controlling his hands for him, Harry chowed down the last of his meat stick '
  + 'quickly, gulping it down half-eaten, and shoved the brew flask in his mouth.';
const PART = 'Harry chowed down the last of his meat stick quickly, gulping it down half-eaten.';

test('1. a part that starts with a name keeps the name', () => {
  assert.deepEqual(namesFor(PART, PART), [], 'on its own, "Harry" reads like any first word');
  assert.deepEqual(namesFor(PART, BREW), ['harry']);
  const dropped = 'meh that... meat stick. Such a waste even though it was just half-eaten...';
  assert.equal(rejectTry(dropped, dropped, PART, 'en', false, true, namesFor(PART, BREW)), 'dropped 1 of your names');
  assert.equal(rejectTry('Harry wolfed the meat stick down, half-eaten, tsk.', '', PART, 'en', false, true, namesFor(PART, BREW)), '');
  assert.equal(checkCard(dropped, PART, { lines: [] }, 'en', {}, namesFor(PART, BREW)).some((p) => p.kind === 'lost names'), true);
});

test('1. a word that is a name elsewhere is only a name with its capital', () => {
  const text = 'I love Mentour Pilot videos. I was going to be a pilot.';
  assert.deepEqual(namesFor('I was going to be a pilot.', text), []);
});

test('2. the round after a copy asks for other words, without showing the copy', () => {
  const voice = { name: 'Kibe', short: 'Kibe', author: { verbal: [], action: [], traits: [] }, rules: [], swaps: [], crudeness: 1, adult: true, lines: [], gold: [] } as unknown as Voice;
  const piece = 'I still love aviation, though.';
  const first = buildMessages(voice, [], piece);
  const again = askInOtherWords(first, piece, voice);
  assert.equal(again.length, first.length, 'no copy is added to the chat');
  assert.equal(again.some((m) => m.role === 'assistant'), false);
  assert.match(again[again.length - 1].content, /Use other words than "aviation", "though", "still"/);
  assert.ok(TEMPERATURE.otherWords > TEMPERATURE.first);
  assert.equal(repeatsAsk('Use other words than "aviation", and keep the meaning.'), true);
});

test('2. the words to avoid are long words, never a name or a "no"', () => {
  assert.deepEqual(wordsToAvoid("Like my mom, I don't follow recipes and I don't write stuff down."), ['recipes', 'follow', 'write']);
  assert.deepEqual(wordsToAvoid('Never wrestle with Maiara.'), ['wrestle']);
  assert.deepEqual(wordsToAvoid('I make it.'), []);
});
