// Round eighteen (Deovandski, Dec 21, 2026: "All three"): ask again when tries tell the story as I, keep short
// sentences that match the reader's, and a fairer talk-back check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askAsStory, cleanTry, flipsSpeaker, repeatsAsk, storySubject, wordCount } from '../src/scripts/soundalike/voice.ts';

const MAID = 'The maid entered the room as if she owned the place, with chin up, and hips swinging. Leaving Harry behind her, she headed towards a circular coffee table.';

test('a story told as I gets a plain ask to tell it about them', () => {
  assert.equal(storySubject(MAID), 'the maid');
  assert.equal(storySubject('Feeling her purply eyes on him, Harry chowed down.'), 'the people in it');
  const msgs = askAsStory([{ role: 'system', content: 'rules' }, { role: 'user', content: 'Rewrite this text:\n\n' + MAID }], MAID);
  assert.equal(msgs.length, 2);
  assert.match(msgs[1].content, /Tell it as a storyteller, about the maid: keep the maid as he, she or they/);
  // A try that hands this ask back is caught like the other asks.
  assert.equal(repeatsAsk('Tell it as a storyteller, about the maid.'), true);
});

test('a short sentence that matches the reader\'s stays when the try has words of its own', () => {
  const voice = { lines: [{ text: 'Tsk!' }], dialect: undefined };
  const R = 'I love Rakuja! Rakuja are the best! I would like to eat one right now if I could! Do you have some?';
  const kept = cleanTry("Tsk! Rakuja? The tastiest little things in all the kingdoms, obviously. I'd eat one right now if I could! Do you have some?", R, voice, 'en', false, [], true).join(' ');
  assert.match(kept, /I'd eat one right now if I could!/);
  assert.match(kept, /Do you have some\?/);
  // Without words of its own, the try is only the reader's sentences, and they still go.
  const copy = cleanTry('I would like to eat one right now if I could! Do you have some?', R, voice, 'en', false, [], true);
  assert.equal(copy.filter((s) => wordCount(s) > 1).length, 0);
  // The small models (not loose) still drop them.
  const small = cleanTry("Tsk! Rakuja? The tastiest little things in all the kingdoms, obviously. Do you have some?", R, voice, 'en', false, [], false).join(' ');
  assert.doesNotMatch(small, /Do you have some\?/);
});

test('"you know" isn\'t talking back, and fewer I\'s alone isn\'t either', () => {
  const gym = 'For years, the gym was a pressure valve. I went for stress relief, so it never satisfied me. I don\'t go to relieve stress anymore. I go because I actually enjoy it, with music in my ears.';
  assert.equal(flipsSpeaker('For years, hon, the gym was just a pressure valve! You know I\'ve always felt like a tool. I simply don\'t go to relieve stress anymore!', gym), false);
  assert.equal(flipsSpeaker('You went for stress relief, and you never enjoyed it. Now you go because you love it!', gym), true);
});
