// Round sixteen (Deovandski, Dec 19, 2026: "All six"): names in the instructions, a character in the story may say I,
// a fairer yes-or-no check, a fairer name check, the voice read a sentence at a time, and Sora's stammer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMessages, checkCard, lostNames, meanCloseness, namesAsWritten, rejectTry, selfInStory, soundsLike, tellsAsI,
  voiceSentences, yesNoChange, type Voice,
} from '../src/scripts/soundalike/voice.ts';

const voice = {
  id: 'eori', name: 'Eori Sanbi Royal', short: 'Eori', adult: true, crudeness: 3, rules: [], swaps: [], gold: [],
  author: { verbal: ['Cold in public.'], action: [], traits: ['sharp'] }, lines: [{ text: 'Fuck off.', src: 'Vol 1' }],
} as unknown as Voice;

const FRUIT = 'The fruit made a loud thud as it exploded on Eori’s soft, spotless cheek like a good punch. Eori’s body slumped to the empty seat beside her, giving Maiara a win by a technical knockout.';

test('the model is told the names to keep, as the reader wrote them', () => {
  assert.deepEqual(namesAsWritten(['maiara', 'mentour pilot', 'sabre'], 'Maiara watched Mentour Pilot on SABRE.'), ['Maiara', 'Mentour Pilot', 'SABRE']);
  const system = buildMessages(voice, [], 'Maiara won.', 3, 'en', 'rewrite', {}, false, ['Maiara'])[0].content;
  assert.match(system, /Keep this name in the rewrite, spelled as in the text: Maiara\./);
  const none = buildMessages(voice, [], 'I won.', 3, 'en', 'rewrite', {}, false, [])[0].content;
  assert.doesNotMatch(none, /Keep th(?:is name|ese names)/);
});

test('a character who is in the story may tell their part as I', () => {
  assert.deepEqual(selfInStory(FRUIT, ['Eori'], true), ['eori']);
  assert.deepEqual(selfInStory(FRUIT, ['Nina'], true), []);
  assert.deepEqual(selfInStory(FRUIT, ['Eori'], false), []);
  const system = buildMessages(voice, [], FRUIT, 3, 'en', 'rewrite', {}, true, ['Maiara'], true)[0].content;
  assert.match(system, /story that Eori is in/);
  assert.doesNotMatch(system, /never turn it into I/);
  const kept = 'The fruit slammed onto my cheek like a solid blow. My body crumbled into the seat, handing Maiara a knockout win.';
  assert.equal(rejectTry(kept, kept, FRUIT, 'en', false, true, ['eori', 'maiara'], ['eori']), '');
  assert.equal(rejectTry(kept, kept, FRUIT, 'en', false, true, ['eori', 'maiara']), 'tells your story as I');
  // Telling it as I keeps Eori's own name, never someone else's.
  assert.equal(lostNames('My cheek took the hit.', FRUIT, 'en', ['eori', 'maiara'], ['eori']), 1);
  assert.equal(checkCard(kept, FRUIT, voice, 'en', {}, ['eori', 'maiara'], ['eori']).filter((p) => p.kind === 'lost names').length, 0);
});

test('Sora’s stammer alone is not telling the story as I', () => {
  assert.equal(tellsAsI('I—I—saw the fruit hit Eori’s cheek!'), false);
  assert.equal(tellsAsI('I-I... Eori slumped to the empty seat.'), false);
  assert.equal(tellsAsI('I—I—I am truly sorry for the thud!'), true);
});

test('the yes-or-no check reads a "no" said with a dash, earlier in the clause or in other words', () => {
  const tattoos = 'None of my tattoos are perfect, and that\'s part of what makes them special.';
  assert.equal(yesNoChange('Hmmm—none of my tattoos are perfect, but that\'s what makes them special, you know.', tattoos), '');
  assert.equal(yesNoChange('N—none of my tat—tattoos are perfect, s—sir.', tattoos), '');
  assert.equal(yesNoChange('I don\'t think any of my tattoos are perfect, but that\'s what makes them special!', tattoos), '');
  assert.equal(yesNoChange('Look at my perfect tattoos, they are perfect!', tattoos), 'flip');
  const cooking = 'Like my mom, I don\'t follow recipes and I don\'t write stuff down.';
  assert.equal(yesNoChange('Unlike my mother, I disregard recipes entirely and refuse to write anything down!', cooking), '');
  assert.equal(yesNoChange('With my special mind, it\'s not surprising I adore flying!', 'With my autistic brain, it’s no surprise I love aviation.'), '');
});

test('a word said both with and without a "no" isn\'t a no to keep', () => {
  const gym = 'I went for stress relief, so it never satisfied me. I don\'t go to relieve stress anymore.';
  assert.equal(yesNoChange('It was stress relief, never a joy. I don\'t go just to get rid of stress now.', gym), '');
});

test('a question the reader answers at once may become a statement', () => {
  const belief = 'Am I religious? No. People give the same thing different names.';
  assert.equal(yesNoChange('NO, I\'M NOT RELIGIOUS! People just give the same thing different names!', belief), '');
  assert.equal(yesNoChange('People give the same thing different names.', belief), 'omit');
  assert.equal(yesNoChange('I like tea a lot.', 'Do you like tea?'), 'omit');
});

test('a name of several words is kept by its longest word, and a shouted hashtag is the reader\'s', () => {
  const text = 'You can see it in the #HusbandOutWorld Lore, and on Mentour Pilot.';
  assert.equal(lostNames('It is all in the #HusbandOutWorld stuff, and on Mentour.', text, 'en', ['husbandoutworld lore', 'mentour pilot']), 0);
  assert.equal(lostNames('It is all in the lore, and on the pilot videos.', text, 'en', ['husbandoutworld lore', 'mentour pilot']), 2);
  const card = checkCard('LOOK AT THE #HUSBANDOUTWORLD LORE!', 'Look at the #HusbandOutWorld Lore.', voice, 'en', {}, []);
  assert.equal(card.filter((p) => p.kind === 'stray bits').length, 0);
});

test('the voice is read a sentence at a time and compared with the reader\'s own text', () => {
  assert.deepEqual(voiceSentences('Fuck! This gym is mine now. Go.'), ['This gym is mine now.']);
  const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} here.`).join(' ');
  assert.equal(voiceSentences(long, 12).length, 12);
  assert.equal(meanCloseness([[1, 0], [0, 1]], [1, 0]), 0.5);
  assert.equal(soundsLike(0.31, 0.2, 0.3), true);   // reaches the bar
  assert.equal(soundsLike(0.27, 0.2, 0.3), true);   // well above the reader's own text
  assert.equal(soundsLike(0.22, 0.2, 0.3), false);  // neither
});
