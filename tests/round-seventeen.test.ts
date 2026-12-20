// Round seventeen (Deovandski, Dec 20, 2026: "Go for all"): a try for a whole paragraph keeps most of it, the try that
// keeps the reader's "no" wins, made-up filler goes, a thirteenth smoke text, and Arukia's new traits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanTry, dropFiller, dropsTheNo, joinSentences, keepsTooLittle } from '../src/scripts/soundalike/voice.ts';

const BREW = 'Feeling her purply eyes almost controlling his hands for him, Harry chowed down the last of his meat stick quickly, gulping it down half-eaten, then shoved the brew flask in his mouth. The mixture was bitter-sweet, like orange juice mixed with burnt peels, and the alcohol mellowed everything out on the aftertaste.';

test('a try for a whole paragraph has to keep about a third of it', () => {
  assert.equal(keepsTooLittle('Harry is swallowing meat stick quickly!', BREW), true);
  assert.equal(keepsTooLittle('Harry wolfed the last meat stick, shoved the flask in his mouth, and the bitter-sweet brew went down like orange juice with burnt peels.', BREW), false);
  // A short text isn't held to it: a summary of two short lines is fine.
  assert.equal(keepsTooLittle('Make it happen.', 'I don\'t let it happen. I make it happen.'), false);
});

test('the try that keeps the reader\'s "no" wins, and nothing is dropped when none keeps it', () => {
  const belief = 'Am I religious? No. People give the same thing different names.';
  const tries = ['No, I\'m not religious! Same thing, different names.', 'Same thing, different names, honey!', ''];
  assert.deepEqual(dropsTheNo(tries, belief), [false, true, false]);
  assert.deepEqual(dropsTheNo(['Same thing, different names!', 'Different names, same thing.'], belief), [false, false]);
  const rakuja = 'I love Rakuja! I would like to eat one right now if I could! Do you have some?';
  assert.deepEqual(dropsTheNo(['I love Rakuja! Do you have any?', 'I love Rakuja! I want one now!'], rakuja), [false, true]);
});

test('a made-up filler word said again and again takes its sentence out', () => {
  const lines = [{ text: 'Mommy! Look!' }];
  const nina = 'I see soul energy! Different chings jia jia, but same chings jia jia: soul jia jia! I like it!';
  assert.equal(dropFiller(nina, 'I believe in soul energy.', lines), joinSentences(['I see soul energy!', 'I like it!']));
  // A word the character says in the books, or the reader wrote, stays.
  assert.equal(dropFiller('Mommy mommy! Look, mommy!', 'Look!', lines), 'Mommy mommy! Look, mommy!');
  assert.equal(dropFiller('Go go go!', 'Go now.', lines), 'Go go go!');
  const voice = { lines, dialect: undefined };
  assert.ok(!cleanTry(nina, 'I believe in soul energy.', voice).join(' ').includes('jia'));
});

test('the Rakuja text is the thirteenth smoke text', () => {
  const smoke = JSON.parse(readFileSync(new URL('../src/data/smoke-texts.json', import.meta.url), 'utf8'));
  assert.equal(smoke.texts.length, 13);
  const r = smoke.texts.find((t: { id: string }) => t.id === 'rakuja');
  assert.deepEqual(r.lines, ['I love Rakuja! Rakuja are the best! I would like to eat one right now if I could! Do you have some?']);
});

test('Arukia\'s instructions say she is manipulative, playful and flirty', () => {
  const card = JSON.parse(readFileSync(new URL('../content/characters/arukia.json', import.meta.url), 'utf8'));
  const rules = card.rules.join(' ');
  assert.match(rules, /Manipulative and playful/);
  assert.match(rules, /Flirty/);
  assert.match(rules, /never explicit/);
});

test('a character\'s directness level goes into the instructions, and a card without one adds none', async () => {
  const { buildMessages, DIRECTNESS } = await import('../src/scripts/soundalike/voice.ts');
  const base = {
    id: 'x', name: 'X', short: 'X', adult: true, crudeness: 1, rules: [], swaps: [], gold: [],
    author: { verbal: [], action: [], traits: [] }, lines: [],
  };
  const blunt = buildMessages({ ...base, directness: 3 } as never, [], 'Hi.')[0].content;
  assert.ok(blunt.includes(`- ${DIRECTNESS[3]}`));
  const none = buildMessages(base as never, [], 'Hi.')[0].content;
  assert.ok(!DIRECTNESS.some((d) => none.includes(d)));
});
