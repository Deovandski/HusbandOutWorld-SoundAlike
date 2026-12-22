// Run with `npm test`. Round five of voice fixes, from Deovandski's All run on the 123x paragraph (Dec 18, 2026: "Send all six").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addLinks, cutMadeUp, dropExtras, fixWordDashes, flipsSpeaker, linksIn, missingLinks, onceEach, talksAboutText,
} from '../src/scripts/soundalike/voice.ts';

const S1 = 'I am designing a fully featured AI chatbot for [L1] and all other 123x registries that can create JIRA '
  + "support tickets and interact on screen to guide users through the system step by step, inspired by Microsoft's "
  + '#Dynamics Task Guide...';
const S2 = 'But why stop there when I can challenge myself and make use of LLMs for A Husband Out Of This World?';
const S3 = 'From that, a new website was born today!';

test('1. a try that lost the link is found, and the link goes back at the end of the sentence', () => {
  assert.deepEqual(linksIn(S1), ['1']);
  assert.deepEqual(missingLinks("I'm designing an AI chatbot for all 123x registries.", S1), ['1']);
  assert.deepEqual(missingLinks('An AI chatbot for [ L1 ] and all registries.', S1), []);
  assert.deepEqual(missingLinks('An AI chatbot for L1 and all registries.', S1), [], 'a bare L1 counts when restore puts it back');
  assert.deepEqual(missingLinks('An AI chatbot for L1 and all registries.', S1, false), ['1']);
  assert.deepEqual(missingLinks('Anything.', S2), [], 'no link in the sentence, nothing to lose');
  assert.equal(addLinks("I'm designing an AI chatbot for all 123x registries!", ['1']),
    "I'm designing an AI chatbot for all 123x registries [L1]!");
  assert.equal(addLinks('No end mark', ['1', '2']), 'No end mark [L1] [L2]');
});

test('2. talk-back is caught one sentence at a time', () => {
  assert.ok(flipsSpeaker('Hm—just go challenge yourself, then?', S2), 'Kibe');
  assert.ok(flipsSpeaker('Why stop when you can challenge yourself using LLMs?', S2), 'Maiara');
  assert.ok(flipsSpeaker("Can you challenge yourself? Why can't you use me, the AI, to make husband out of this world?", S2), 'Kaiana');
  assert.ok(flipsSpeaker("You can't do a JIRA support ticket without an interface.", S1), 'Gabiro');
  assert.ok(!flipsSpeaker("I'm designing this AI chatbot, it gonna guide you on screen.", S1), 'speaks as "I" and only once says "you"');
  assert.ok(!flipsSpeaker('Aiight! I could challenge myself with LLMs!', S2));
  assert.ok(!flipsSpeaker('New website! You know what?', S3), 'no "I" in the reader’s sentence, nothing to keep');
});

test('2. remarks about the message are caught, unless the reader wrote about a message', () => {
  assert.ok(talksAboutText("You sent me a message about designing a chatbot, but you didn't tell me who you're designing it for, so I can't use names.", S1));
  assert.ok(talksAboutText('I won’t repeat the names.', S1));
  assert.ok(!talksAboutText('I’m designing a chatbot, a real one!', S1));
  assert.ok(!talksAboutText('Your message made my day.', 'I read your message twice.'), 'the reader wrote about a message');
  assert.ok(!talksAboutText('You sent me a message.', S1, 'ja'), 'only checked in English');
});

test('3. a catchphrase is said once per answer', () => {
  const hiromi = 'Aiight! We got 123x and a whole lot of them! Aiight! I’m gonna make use of LLMs! Aiight! New website! Born today!';
  assert.equal(onceEach(hiromi, [S1, S2, S3].join(' ')), 'Aiight! We got 123x and a whole lot of them! I’m gonna make use of LLMs! New website! Born today!');
  const gabiro = 'Dammit! An interface for JIRA! Fuck! AWW! I can challenge myself! Fuck! A new website? Fuck.';
  assert.equal(onceEach(gabiro, S1), 'Dammit! An interface for JIRA! Fuck! AWW! I can challenge myself! A new website?');
  const kibe = 'Well, I’m designing this AI chatbot. Well, just made a new website.';
  assert.equal(onceEach(kibe, S1), 'Well, I’m designing this AI chatbot. Just made a new website.');
  assert.equal(onceEach('No. No. Never.', 'No. No. I won’t.'), 'No. No. Never.', 'a repeat the reader wrote is kept');
});

test('4. hashtags and emoji the reader didn’t write are taken out', () => {
  const itagiba = '🚀 I’m designing a chatbot, inspired by Microsoft’s #Dynamics Task Guide! 💻✨ #support #automation #gotta-try Shit!';
  assert.equal(dropExtras(itagiba, S1), 'I’m designing a chatbot, inspired by Microsoft’s #Dynamics Task Guide! Shit!');
  assert.equal(dropExtras('Born today 🎉!', 'Born today 🎉!'), 'Born today 🎉!');
});

test('4. made-up events are cut: "and then…" chains and a he or she the reader never mentioned', () => {
  const nina = 'I am designing a chatbot for all 123x registries that can create JIRA tickets, and then Mommy said it is very special, and then I jumped.';
  assert.equal(cutMadeUp(nina, S1), 'I am designing a chatbot for all 123x registries that can create JIRA tickets.');
  assert.equal(cutMadeUp('And then I will make use of LLMs!', S2), 'And then I will make use of LLMs!', 'at the start it is only a joint');
  const itanema = 'A new website was born today, and I brought him with me.';
  assert.equal(cutMadeUp(itanema, S3), 'A new website was born today.');
  assert.equal(cutMadeUp("I've tried to see what he was doing, but he kept shooing me away!", S2), '', 'nothing left of the reader’s point');
  assert.equal(cutMadeUp('He built it today.', 'He built a website today.'), 'He built it today.', 'the reader’s own "he" is fine');
  assert.equal(cutMadeUp(nina, S1, 'ja'), nina, 'only checked in English');
});

test('6. dashes inside words: stutters stay, broken words are mended', () => {
  assert.equal(fixWordDashes('I—am thinking about it.'), 'I am thinking about it.');
  assert.equal(fixWordDashes("It's—I—s very important."), "It's very important.");
  assert.equal(fixWordDashes('I—I—um—wait.'), 'I—I—um—wait.', 'Harry’s stutter');
  assert.equal(fixWordDashes('W–welcome! I—I’d like to say it.'), 'W–welcome! I—I’d like to say it.', 'Sora’s stutter');
  assert.equal(fixWordDashes('A plan — a good one.'), 'A plan — a good one.', 'a dash with spaces is left alone');
  assert.equal(fixWordDashes('step-by-step'), 'step-by-step', 'hyphens are left alone');
});
