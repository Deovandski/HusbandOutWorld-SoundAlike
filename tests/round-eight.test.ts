// Run with `npm test`. Round eight of voice fixes, from Deovandski's "What I believe" All run after PR 14
// (Dec 18, 2026: "Send all seven").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blocks, cutClaims, dropBookScraps, endWhole, flipsYesNo, joinBlocks, joinShort, limitDashes, madeUp, onceEach,
  onceEachBlocks, sentences, splitLong, tidy, trimRunOn,
} from '../src/scripts/soundalike/voice.ts';

// The reader's text in that run.
const BELIEF = 'What I believe\nAm I religious? No. I’ve indulged in seeing people’s faiths across the world and came to the '
  + 'conclusion that there is something out there, and people are just coming up with different lore and names for the '
  + 'same thing: soul energy. That’s what I believe in, and you can see it in detail in the #HusbandOutWorld Lore. There '
  + 'is something about vibrating at certain frequencies and attracting certain kinds of people.';

test('1. a title line is kept apart, and line breaks stay', () => {
  const list = blocks(BELIEF);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { text: 'What I believe', gap: '', heading: true });
  assert.equal(list[1].heading, false);
  assert.equal(list[1].gap, '\n');
  assert.ok(!blocks('One line only').some((b) => b.heading), 'a single line is never a title');
  assert.ok(!blocks('red apples\ngreen pears\nblue plums').some((b) => b.heading), 'a list of short lines has no titles');
  const para = blocks('First paragraph.\n\nSecond paragraph.');
  assert.equal(para[1].gap, '\n\n');
  assert.equal(joinBlocks([{ text: 'What I believe', gap: '' }, { text: 'Am I? No.', gap: '\n' }]), 'What I believe\nAm I? No.');
  assert.equal(joinBlocks([{ text: 'A.', gap: '' }, { text: '', gap: '\n\n' }, { text: 'B.', gap: '\n' }]), 'A.\n\nB.');
  assert.equal(tidy('What I believe\nAm I religious ? No.\n\n\n\nEnd .', ''), 'What I believe\nAm I religious? No.\n\nEnd.');
});

test('2. a very short part is written with its neighbour', () => {
  const parts = joinShort(sentences(blocks(BELIEF)[1].text).flatMap((s) => splitLong(s)));
  assert.equal(parts[0], 'Am I religious? No.');
  assert.equal(parts.length, 5);
  assert.deepEqual(joinShort(['No.', 'I never was.']), ['No. I never was.'], 'a short first part joins the next one');
  assert.deepEqual(joinShort(['Hello there friend.']), ['Hello there friend.']);
  assert.deepEqual(joinShort(['私は宗教的ですか？', 'いいえ。']), ['私は宗教的ですか？いいえ。'], 'counted by characters in Japanese');
});

test('3. a try that turns the yes or no around is thrown out', () => {
  const piece = 'Am I religious? No.';
  assert.ok(flipsYesNo('Yeah, I’m religious. Nah.', piece), 'Kaiana: the question became a statement');
  assert.ok(flipsYesNo('Indeed, I am religious. No.', piece), 'Neferteri');
  assert.ok(flipsYesNo('I am religious? Sure.', piece), 'the no is gone');
  assert.ok(!flipsYesNo('What the fuck does believing in religion make me into? NO.', piece), 'Eori keeps both');
  const see = 'That’s what I believe in, and you can see it in detail in the #HusbandOutWorld Lore.';
  assert.ok(flipsYesNo('You ain’t seen that shit in the #HusbandOutWorld Lore!', see), 'Maiara added a no');
  assert.ok(!flipsYesNo('Tsk. NO! You can see it all in the #HusbandOutWorld Lore.', see), 'a short "NO!" is an outcry');
  assert.ok(!flipsYesNo('Yeah, I’m religious.', piece, 'ja'), 'English only');
});

test('4. a sound before a dash is said once', () => {
  const answer = 'Hmmm—yay. Is it religious? No. Hmmm—yea. I’ve seen faiths. Hmmm—yep, they’re all names for soul energy. Hmmmm—yeh, it attracts people.';
  const out = onceEach(answer, BELIEF);
  assert.equal(out.match(/Hmm/g)?.length, 1, out);
  assert.ok(!/Yea\./.test(out), 'a sound and one word goes');
  assert.ok(/Yep, they’re all names/.test(out), 'the rest of a longer sentence stays');
  assert.ok(/But—it burns\. But—it kills\./.test(onceEach('But—it burns. But—it kills.', 'x')), 'a word before a dash is no sound');
  const [a, b] = onceEachBlocks(['Hmmm—yes, the title.', 'Hmmm—so, the rest of it.'], 'x');
  assert.equal(a, 'Hmmm—yes, the title.');
  assert.equal(b, 'So, the rest of it.', 'counted across lines');
});

test('5. scraps of book lines go, and Harry keeps two dashes', () => {
  const harry = [
    { text: 'But—it doesn’t burn, so how does it kill? May—I ask what it means to be—soul dead?' },
    { text: 'Monarchy! And—and—soul energy!' },
    { text: 'Neferteri for monarchy!' },
  ];
  const piece = 'I’ve indulged in seeing people’s faiths across the world and came to the conclusion that there is something out there.';
  assert.equal(dropBookScraps('There is something out there— but— it burn— so kill.', piece, harry), 'There is something out there— but.');
  assert.equal(dropBookScraps('Monarchy, and I see it in the faiths.', piece, harry), 'And I see it in the faiths.');
  assert.equal(dropBookScraps('I came— to— the conclusion.', piece, harry), 'I came— to— the conclusion.', 'the reader’s words stay');
  const often = [{ text: 'Brotha, look.' }, { text: 'Brotha!' }, { text: 'Yo brotha.' }];
  assert.equal(dropBookScraps('Brotha, I’ve seen faiths.', piece, often), 'Brotha, I’ve seen faiths.', 'a word they say often is their voice');
  assert.equal(
    limitDashes('I indulged— in faiths— across— the world— and— came to it.', 2),
    'I indulged—in faiths—across the world and came to it.',
  );
});

test('6. a made-up clause or sentence is cut, a rewrite in new words stays', () => {
  const piece = 'There is something about vibrating at certain frequencies and attracting certain kinds of people.';
  assert.ok(madeUp('It’s kinda like the sun gets hot and attracts fish!', piece, 0.2), 'Itagiba’s fish');
  assert.ok(madeUp('Oooh and smelling a certain perfume can magically pull in the right type of people.', piece, 0.4), 'Aurora’s perfume');
  assert.ok(!madeUp('Oooh and smelling a certain perfume can magically pull in the right type of people.', piece, 0.6), 'close in meaning stays');
  assert.ok(!madeUp('Vibrate at the right frequencies, attract the right people.', piece, 0.2), 'the reader’s words');
  assert.ok(!madeUp('Tsk. So boring.', piece, 0.1), 'short colour stays');
  assert.equal(
    cutClaims('You vibrate at certain frequencies, and the moon smiles upon the fishing boats tonight.', piece),
    'You vibrate at certain frequencies.',
  );
});

test('7. a cut sentence ends on a whole thought', () => {
  const piece = 'There is something about vibrating at certain frequencies and attracting certain kinds of people.';
  const long = 'I have noted that this phenomenon of vibrating at specific frequencies and attracting particular kinds of persons is most remarkable indeed, it seems.';
  const cut = trimRunOn(long, piece);
  assert.ok(!/frequencies\.$/.test(cut), `not cut inside a list: ${cut}`);
  assert.equal(
    trimRunOn('Vibrating at certain frequencies attracts certain people, and I see it in the Lore every single time I read it.', 'Vibrating at frequencies attracts certain kinds of people.'),
    'Vibrating at certain frequencies attracts certain people.',
  );
  assert.equal(endWhole('Vibratein’ at some frequencies and attractin’ certain kinds of people is.'), 'Vibratein’ at some frequencies and attractin’ certain kinds of people.');
  assert.equal(endWhole('Same old fuel, like.'), 'Same old fuel.');
  assert.equal(endWhole('That’s what it is.'), 'That’s what it is.');
  assert.equal(endWhole('That’s just who you are.'), 'That’s just who you are.');
  assert.equal(endWhole('Names for the.', 'ja'), 'Names for the.', 'English only');
});
