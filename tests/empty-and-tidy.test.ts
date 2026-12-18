// The page clears an empty or garbled answer and shows an error instead (round three).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tidy } from '../src/scripts/soundalike/voice.ts';

test('tidy: Gabiro\'s garbled answer loses its stray quote marks and doubled marks', () => {
  const raw = 'Fuck! What the hell?" "Look at me! I\'m doing this! "Dammit! You dumbass! QUICK! !';
  assert.equal(tidy(raw, 'I am designing a chatbot.'), "Fuck! What the hell? Look at me! I'm doing this! Dammit! You dumbass! QUICK!");
});

test('tidy: quote marks stay when the reader used them', () => {
  assert.equal(tidy('He said "fine" and left.', 'He said "okay" and left.'), 'He said "fine" and left.');
});

test('tidy: nothing but marks or spaces counts as no answer', () => {
  assert.equal(tidy('', 'Hello.'), '');
  assert.equal(tidy(' " ! ? … ', 'Hello.'), '');
  assert.equal(tidy('— —', 'Hello.'), '');
});

test('tidy: a normal answer is unchanged', () => {
  const ok = "Tsk! I could design a chatbot, sure. But why?";
  assert.equal(tidy(ok, 'I am designing a chatbot.'), ok);
});

test('tidy: Chinese and Japanese marks are tidied too', () => {
  assert.equal(tidy('好的！！我来了。', '你好。'), '好的！我来了。');
});
