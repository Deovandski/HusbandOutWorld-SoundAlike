// Round twenty, from the Dec 22 Extra large run after PRs 33 and 34: when the try the page would use leaves out the
// reader's "no" or question, the next round names the sentence to keep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepTheNo, noSentences, yesNoChange, type ChatMessage } from '../src/scripts/soundalike/voice.ts';

test('the sentences with a no, or a question nobody answers, are found as written', () => {
  assert.deepEqual(noSentences("I don't let it happen. I make it happen."), ["I don't let it happen."]);
  assert.deepEqual(noSentences('Never wrestle with pigs. You both get dirty, and the pig likes it.'), ['Never wrestle with pigs.']);
  assert.deepEqual(noSentences('I love Rakuja! I would like to eat one right now if I could! Do you have some?'), ['Do you have some?']);
  // "Am I religious? No." is answered at once: the "No." is what to keep, not the question.
  assert.deepEqual(noSentences('Am I religious? No. That is what I believe in.'), ['No.']);
  // Idioms aren't a no.
  assert.deepEqual(noSentences("It's no surprise I love aviation."), []);
  assert.deepEqual(noSentences("I don't let it happen.", 'ja'), []);
});

test('the next round is asked to keep the no, once, in the last message', () => {
  const messages: ChatMessage[] = [{ role: 'system', content: 'You rewrite text.' }, { role: 'user', content: 'Rewrite this text: I don\'t let it happen. I make it happen.' }];
  const piece = "I don't let it happen. I make it happen.";
  const asked = keepTheNo(messages, piece);
  assert.equal(asked.length, 2);
  assert.equal(asked[0], messages[0]);
  assert.match(asked[1].content, /Keep the meaning of "I don't let it happen\."/);
  assert.match(asked[1].content, /keep its no\.$/);
  assert.equal(keepTheNo(asked, piece), asked, 'not added twice');
  assert.match(keepTheNo(messages, 'Do you have some?')[1].content, /or its question\.$/);
  assert.equal(keepTheNo(messages, 'I make it happen.'), messages, 'nothing to keep, nothing added');
});

test('the tries from the run that dropped the no are the ones this catches', () => {
  // Kibe's and Kaiana's mantra answers, and Nina's, from the Extra large and Large logs.
  const piece = "I don't let it happen. I make it happen.";
  for (const t of ['It happened. I made it happen.', 'I MAKE IT HAPPEN NO MATTER WHAT!', 'I will make it happen!']) {
    assert.equal(yesNoChange(t, piece), 'omit', t);
  }
  assert.equal(yesNoChange("I DON'T LET SHIT HAPPEN! I MAKE IT HAPPEN!", piece), '');
});
