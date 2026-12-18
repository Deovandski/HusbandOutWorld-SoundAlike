// Run with `npm test`. Round twelve of voice fixes, from Deovandski's smoke test log of Dec 18, 2026
// ("Go for all that").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMessages, calmStutter, cleanTry, dropsNegation, flipsYesNo, isNarration, negatedWords, oneLine, rejectTry,
  repeatsAsk, tellsAsI, timeBudget, voicedCopy, type Voice,
} from '../src/scripts/soundalike/voice.ts';

const MANTRA = "I don't let it happen. I make it happen.";
const TATTOOS = "None of my tattoos are perfect, and that's the point.";
const FRUIT = 'Eori took a fruit to the cheek, and Maiara won the round. She laughed at him.';

test('1. a cut that would leave only an outcry keeps the sentence that says the reader\'s words', () => {
  const kept = cleanTry("FUCK! I don't let it happen!", "I don't let it happen.", { lines: [] });
  assert.ok(kept.some((s) => /let it happen/.test(s)), `kept: ${JSON.stringify(kept)}`);
});

test('1. a plain copy that adds a sound of the character can still be used when nothing else is left', () => {
  const v = (x: number) => [x, 1 - x];
  const tries = ["I don't let it happen. I make it happen.", "Fuck! I don't let it happen. I make it happen."];
  assert.equal(voicedCopy(tries, [v(1), v(0.9)], v(1), [], MANTRA), 1);
  assert.equal(voicedCopy([tries[0]], [v(1)], v(1), [], MANTRA), -1, 'a copy with nothing added is never used');
});

test('3. a card gets 90 seconds, and 30 more for each part', () => {
  assert.equal(timeBudget(1), 120_000);
  assert.equal(timeBudget(4), 210_000);
  assert.equal(timeBudget(0), 120_000);
});

test('4. a story about other people is told about them, not as I', () => {
  assert.equal(isNarration(FRUIT), true);
  assert.equal(isNarration(MANTRA), false);
  assert.equal(isNarration('"I win!" she said, and Maiara laughed.'), true, 'words in quote marks are the people in the story');
  assert.equal(isNarration(FRUIT, 'ja'), false, 'English only');
  assert.equal(tellsAsI('I gave Maiara a win.'), true);
  assert.equal(tellsAsI('She gave Maiara a win, damn it!'), false);
  assert.equal(rejectTry('I gave Maiara a win.', 'I gave Maiara a win.', FRUIT, 'en', false, true), 'tells your story as I');
  const voice = { name: 'Nina', short: 'Nina', author: { verbal: [], action: [], traits: [] }, rules: [], swaps: [], crudeness: 1, adult: false, lines: [], gold: [] } as unknown as Voice;
  assert.match(buildMessages(voice, [], FRUIT, 1, 'en', 'rewrite', {}, true)[0].content, /never turn it into I, me, my or we/);
  assert.doesNotMatch(buildMessages(voice, [], MANTRA)[0].content, /never turn it into I/);
});

test('5. a try that repeats the page\'s instruction back is thrown out', () => {
  assert.equal(repeatsAsk("That hands the text back almost word for word. Say the same thing the way Kibe would."), true);
  assert.equal(repeatsAsk('Rewrite only this: I make it happen.'), true);
  assert.equal(repeatsAsk("I don't let shit happen, I make it happen!"), false);
  assert.equal(rejectTry('Say the same thing', 'That hands the text back almost word for word.', MANTRA), 'repeats the instructions');
});

test('6. a lost "no" is caught', () => {
  assert.deepEqual(negatedWords(MANTRA), ['let'], '"happen" is said without a no too');
  assert.equal(dropsNegation('I gotta let it happen!', MANTRA), true);
  assert.equal(flipsYesNo('I gotta let it happen!', MANTRA), true);
  assert.equal(dropsNegation("I ain't letting it happen, I make it happen!", MANTRA), false);
  assert.equal(dropsNegation('They are perfect when they are perfect!', TATTOOS), true);
  assert.equal(dropsNegation("Not one of my tattoos is perfect, that's the point!", TATTOOS), false);
});

test('7. broken lines are joined and long stutters calmed', () => {
  assert.equal(oneLine('Do\nnot\nwrestle with pigs.', 'Never wrestle with pigs.'), 'Do not wrestle with pigs.');
  assert.equal(oneLine('Title\nText.', 'Title\nText.'), 'Title\nText.', 'the reader\'s own line breaks stay');
  assert.equal(calmStutter('I—I—I like it.'), 'I—I—I like it.', 'three times is the voice');
  assert.equal(calmStutter('a—a—a a— lifemaxxing'), 'a—a—lifemaxxing');
});
