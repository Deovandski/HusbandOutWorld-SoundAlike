// Round twenty-four (Deovandski, Dec 24, 2026: "Go for large and extra-large fixes in one go"): three fixes from the
// Dec 24 Large and Extra large smoke runs.
// 1. Aurora and Sora lost Harry on the brew text: every try that kept him handed the reader's sentence back with a word
//    or two of their own, and the copy check removed all of those. Such a try is now kept for a part with a name.
// 2. Eiri and Harry lost Maiara on the fruit text: the part "giving Maiara a win by a technical knockout…" says nothing
//    of who did it, so the model wrote "I gave Maiara the win". The AI is now told who the sentence is about.
// 3. Eori dropped the "no" on the mantra: a try that kept it lost to one that passed without it. NO_MARGIN says how much
//    closer the one without it has to be.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { askAbout, cleanTry, continuesSentence, joinSentences, NO_MARGIN, rejectTry, touchedCopy } from '../src/scripts/soundalike/voice.ts';

const voice = { lines: [{ text: 'Tsk!' }], dialect: undefined };
const piece = 'Harry chowed down the last of his meat stick quickly, gulping it down half-eaten.';

test('a try that hands a name part back with the character\'s touch is kept only with copyOk', () => {
  for (const a of [
    'Hon, Harry chowed down the last of his meat stick so quickly, gulping it down half-eaten!',
    'H–Harry chowed down the last of his meat stick, sir. I–it is quite half-eaten!',
  ]) {
    assert.ok(!joinSentences(cleanTry(a, piece, voice, 'en', false, [], true)).includes('Harry'), a);
    const kept = joinSentences(cleanTry(a, piece, voice, 'en', false, [], true, true));
    assert.ok(kept.includes('Harry'), kept);
    assert.ok(touchedCopy(kept, piece), kept);
    assert.equal(rejectTry(kept, a, piece, 'en', false, true, ['harry'], []), '', kept);
  }
});

test('the reader\'s own sentence, letter for letter, is not a touched copy', () => {
  assert.equal(touchedCopy(piece, piece), false);
  assert.equal(touchedCopy('Harry chowed down the last of his meat stick quickly', piece), false);
  assert.equal(touchedCopy('', piece), false);
});

test('a part cut from the middle of a sentence is told who it is about', () => {
  assert.equal(continuesSentence('giving Maiara a win by a technical knockout.'), true);
  assert.equal(continuesSentence('Harry gave Maiara the win.'), false);
  const asked = askAbout([{ role: 'system', content: 'Be Eiri.' }, { role: 'user', content: 'giving Maiara a win.' }], 'Harry');
  assert.equal(asked[0].content, 'Be Eiri.');
  assert.match(asked[1].content, /^giving Maiara a win\.\n\n.*about Harry.*never as I/su);
  assert.deepEqual(askAbout(asked, 'Harry'), asked);
});

test('a try that keeps the no wins when it is about as close in meaning', () => {
  // Eori's mantra, Dec 24: "I will make it happen." (0.67) passed without the no; "I don't FUCKING let it happen." (0.75).
  assert.ok(0.75 >= 0.67 - NO_MARGIN);
  assert.ok(!(0.5 >= 0.67 - NO_MARGIN));
});

test('the page uses all three', () => {
  const app = fs.readFileSync('src/scripts/soundalike/app.ts', 'utf8');
  assert.match(app, /touchedCopy\(c, piece\)/);
  assert.match(app, /askAbout\(m, about\)/);
  assert.match(app, /fallback\.meaning >= best\.meaning - NO_MARGIN/);
});
