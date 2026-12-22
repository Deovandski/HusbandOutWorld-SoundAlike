// The second round of checks on each answer (Deovandski, Dec 18, 2026: "Send them all"): loops, the speaker, links and
// tags, copies of the reader's sentences, book lines and missing points. Made-up and real inputs, no model needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildMessages, copiesInputSentence, coverage, dropCopies, flipsSpeaker, isBookLine, protect, restore, slur,
  stopLoops, type Voice,
} from '../src/scripts/soundalike/voice.ts';

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const DEO = 'I am designing a fully featured AI chatbot for https://demo.123x.example.com/ and all other 123x registries that '
  + 'can create JIRA support tickets and interact on screen to guide users through the system step by step, inspired '
  + "by Microsoft's #Dynamics Task Guide... But why stop there when I can challenge myself and make use of LLMs for A "
  + 'Husband Out Of This World? From that, a new website was born today!';

test('a loop stops at the first repeated sentence', () => {
  const gabiro = 'Dammit! A true listener! New website born today! A true listener! New website born today!';
  assert.equal(stopLoops(gabiro), 'Dammit! A true listener! New website born today!');
  const sora = 'Oh, wow. Yes, I—"M–M–M" you are a human who wants to help! Yes, I—"M–M–M" you are a human who wants to help!';
  assert.equal(stopLoops(sora), 'Oh, wow. Yes, I—"M–M–M" you are a human who wants to help!');
  assert.equal(stopLoops('One thing. Another thing.'), 'One thing. Another thing.');
});

test('a sentence handed back from the reader is caught, a rewritten one is not', () => {
  const aurora = "I've designed a fully featured AI chatbot for 123x and all the other registries, because I can create "
    + 'JIRA support tickets and interact on screen to guide users through the system step by step';
  assert.ok(copiesInputSentence(aurora, DEO));
  assert.ok(copiesInputSentence('From that, a new website was born today!', DEO));
  assert.ok(!copiesInputSentence("Tsk! A whole site, born just today, and I'm the one who built it.", DEO));
  assert.ok(!copiesInputSentence('Hey!', DEO), 'short sounds are the character, not a copy');
});

test('short book lines are caught too, sounds are kept', () => {
  const eori = read('../src/data/lines/eori.json');
  const lines = eori.lines ?? eori;
  const texts = lines.map((l: { text: string }) => l.text).join(' ');
  for (const s of ['Open your eyes.', 'Fuck off.']) {
    if (texts.toLowerCase().includes(s.toLowerCase().slice(0, -1))) assert.ok(isBookLine(s, lines), s);
  }
  assert.ok(!isBookLine('Tsk!', [{ text: 'Tsk! Get out.' }]));
  assert.ok(isBookLine('He’s a nobody!', [{ text: "Is he dead? He's a nobody!" }]));
  assert.ok(!isBookLine('He built a website today!', [{ text: "Is he dead? He's a nobody!" }]));
});

test('dropCopies keeps the character’s own sentences', () => {
  const out = dropCopies(
    'Tsk! I built a site today, all on my own. From that, a new website was born today! Fuck off. Fuck off.',
    DEO, [{ text: 'Fuck off.' }],
  );
  assert.equal(out, 'Tsk! I built a site today, all on my own.');
});

test('an answer that talks back to the writer is caught; one that speaks as them is not', () => {
  const arukia = "Tsk! You're trying to solve the whole thing with a JIRA helpdesk? You're just trying to get me to "
    + "generate tickets? And you're trying to make me use LLMs.";
  assert.ok(flipsSpeaker(arukia, DEO));
  const itagiba = "WWEHAAAAH! I'm building a full AI chatbot for every 123x registry! Why stop? I'll challenge myself "
    + 'with LLMs too! A whole new website, born today!';
  assert.ok(!flipsSpeaker(itagiba, DEO));
  assert.ok(!flipsSpeaker("You won't believe it!", 'The site is live.'), 'no first person in the text, nothing to keep');
  assert.ok(!flipsSpeaker(arukia, DEO, 'ja'), 'only checked in English');
});

test('coverage counts the reader’s sentences an answer carries', () => {
  const a = [1, 0, 0], b = [0, 1, 0], c = [0, 0, 1];
  assert.equal(coverage([a, b, c], [a, b, c]), 1);
  assert.equal(coverage([a, b, c], [a]), 1 / 3);
  assert.equal(coverage([], [a]), 1);
  assert.equal(coverage([a], []), 0);
});

test('links pass through untouched (names like JIRA stay plain words since the Dec 18 voice fixes)', () => {
  const p = protect(DEO);
  assert.deepEqual(p.kept, ['https://demo.123x.example.com/']);
  assert.ok(!p.text.includes('demo.123x'));
  assert.ok(p.text.includes('JIRA') && p.text.includes('#Dynamics'));
  assert.equal(restore(p.text, p.kept), DEO);
  assert.equal(restore('Go to [ L1 ] and file a JIRA ticket.', p.kept), 'Go to https://demo.123x.example.com/ and file a JIRA ticket.');
  assert.equal(protect('See demo.123x.example.com now').kept[0], 'demo.123x.example.com');
  assert.equal(protect('Tag @Deovandski and visit www.husbandoutworld.com.').kept.join(' '), 'www.husbandoutworld.com');
});

test('an accent never glues a link to the words around it', () => {
  const sinoi = read('../content/characters/sinoi.json') as Voice;
  const p = protect('We are going to make a ticket on JIRA for https://demo.123x.example.com/ today.');
  const said = slur(p.text, sinoi.dialect!);
  const out = restore(said, p.kept, true);
  assert.ok(out.includes('JIRA'), out);
  assert.ok(out.includes('https://demo.123x.example.com/'), out);
  assert.ok(!/[’']https|https:\/\/demo\.123x\.example\.com\/[’']/.test(out), out);
});

test('the model is told to keep the speaker, not to repeat itself and to keep the tokens', () => {
  const eiri = read('../content/characters/eiri.json') as Voice;
  const sys = buildMessages(eiri, [], protect(DEO).text, 2, 'en')[0].content;
  assert.match(sys, /"I" stays "I"/);
  assert.match(sys, /never repeat a sentence/);
  assert.match(sys, /\[L1\]/);
});
