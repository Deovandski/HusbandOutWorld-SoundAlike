// Run with `npm test`. Round six of voice fixes, from Deovandski's All run after PR 11 (Dec 18, 2026: "Send all seven").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addLinks, dropBroken, onlyOutcries, rejoinSplit, talksToReader, trimRunOn,
} from '../src/scripts/soundalike/voice.ts';

const S1 = 'I am designing a fully featured AI chatbot for [L1] and all other 123x registries that can create JIRA '
  + "support tickets and interact on screen to guide users through the system step by step, inspired by Microsoft's "
  + '#Dynamics Task Guide...';
const S2 = 'But why stop there when I can challenge myself and make use of LLMs for A Husband Out Of This World?';
const S3 = 'From that, a new website was born today!';

test('1. a try that is only outcries carries no points', () => {
  assert.ok(onlyOutcries('damn! WHAT?! Fuck! AWW', S1), 'Gabiro');
  assert.ok(!onlyOutcries("Tsk. I'm building an AI chatbot for every 123x registry.", S1));
  assert.ok(!onlyOutcries('Ack! Wow!', 'Hi there!'), 'a short sentence may be answered with a shout');
});

test('2. a sentence that speaks to the reader is dropped when theirs speaks to nobody', () => {
  assert.ok(talksToReader('Fuck you, I can challenge myself.', S2), 'Eori');
  assert.ok(talksToReader('Girl, you should use LLMs too.', S2), 'Aurora');
  assert.ok(!talksToReader('You know, I can challenge myself with LLMs.', S2), '"you know" is not the reader');
  assert.ok(!talksToReader('Thank you, LLMs.', S2));
  assert.ok(!talksToReader('You will love it.', 'I hope you like it.'), 'the reader said "you" first');
  assert.ok(!talksToReader('You will love it.', S2, 'ja'), 'English only');
});

test('3. a lost link goes back where it sat in the reader\'s sentence', () => {
  assert.equal(addLinks("Tsk. I'm making an AI chatbot for the 123x registries.", ['1'], S1),
    "Tsk. I'm making an AI chatbot for [L1] the 123x registries.");
  assert.equal(addLinks("It's my job. A bot. And all other registries get it too.", ['1'], S1),
    "It's my job. A bot. [L1] And all other registries get it too.", 'before the word after it');
  assert.equal(addLinks('Tsk. Building a bot that files tickets.', ['1'], S1),
    'Tsk. Building a bot that files tickets [L1].', 'the longest sentence, not "Tsk."');
  assert.equal(addLinks('No end mark', ['1', '2']), 'No end mark [L1] [L2]', 'without the piece, at the end as before');
});

test('4. words split into sentences are joined back', () => {
  assert.equal(rejoinSplit('From. That. a. new. website was born today!', S3), 'From that a new website was born today!');
  assert.equal(rejoinSplit('Ack. I built a website today.', S3), 'Ack. I built a website today.', 'a lone sound stays');
  assert.equal(rejoinSplit('Deo. Made. It.', 'Deo made it.'), 'Deo made it.', 'Deo keeps the capital: the reader never wrote it small');
  assert.equal(rejoinSplit('Wow! a new site.', S3), 'Wow! a new site.', 'only a plain full stop is joined');
});

test('5. a run-on sentence is cut near the reader\'s length, and an unfinished one goes', () => {
  const long = 'I am crafting a truly grand chatbot for the registries, one that files tickets and guides every user by hand '
    + 'across the whole system, and it will be the finest thing anyone has seen since the old days of the court';
  const cut = trimRunOn(long, 'I am making a chatbot that files tickets and guides users.');
  assert.ok(cut.length < long.length && cut.endsWith('.'), cut);
  assert.equal(trimRunOn('I build bots. They file tick', 'I build bots that file tickets.'), 'I build bots.');
  assert.equal(trimRunOn('I build bots', 'I build bots'), 'I build bots', 'the reader had no end mark either');
});

test('6. broken bits go: a leading dash and a verb with no one doing it', () => {
  assert.equal(dropBroken('-— Tsk. The old site is dead!'), 'Tsk. The old site is dead!');
  assert.equal(dropBroken('The old site. is dead!'), 'The old site.', 'Eiri');
  assert.equal(dropBroken('Is it dead?'), 'Is it dead?', 'a question with a capital is a sentence');
});
