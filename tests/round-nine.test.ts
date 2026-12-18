// Run with `npm test`. Round nine of voice fixes, from Deovandski's aviation All run after PR 15
// (Dec 18, 2026: "Send all eight").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  around, askAgainAfterEcho, asTask, buildMessages, cleanLetters, dropsNames, echoesInput, flipsYesNo, joinSentences,
  joinShortParts, keyNames, lostNames, madeUp, madeUpShort, onlySound, sentences, slur, splitLongParts, stitchParts,
  type Line, type Voice,
} from '../src/scripts/soundalike/voice.ts';

// The reader's text in that run (its first paragraph).
const AVIATION = 'With my autistic brain, it’s no surprise I love aviation (vehicles are one of the most common autistic '
  + 'special interests, and a plane is a flying pile of systems with firm rules; the research is in this tab’s Links box). '
  + 'I always loved planes and was going to be a pilot. But my parents worked in the industry and worried they were the '
  + 'ones steering me there. I grew up around it, even helping my mom on the SABRE system so we could go home sooner.';

const card = JSON.parse(readFileSync(new URL('../content/characters/sinoi.json', import.meta.url), 'utf8'));
const sinoiLines: Line[] = JSON.parse(readFileSync(new URL('../src/data/lines/sinoi.json', import.meta.url), 'utf8'));
const sinoi: Voice = { id: 'sinoi', ...card, gold: [], lines: sinoiLines };

test('1. the model sees the parts around the one it rewrites', () => {
  const parts = ['I always loved planes.', 'But my parents worked in the industry.', 'I grew up around it.'];
  assert.deepEqual(around(parts, 0), { after: 'But my parents worked in the industry.' });
  assert.deepEqual(around(parts, 1), { before: 'I always loved planes.', after: 'I grew up around it.' });
  const long = around([`${'word '.repeat(80)}end.`, 'Short.'], 1);
  assert.ok(long.before!.length <= 202 && long.before!.startsWith('…'), 'a long neighbour is cut');
  const task = asTask('With my autistic brain.', { after: 'I always loved planes.' });
  assert.match(task, /Just after it \(do not rewrite\): I always loved planes\./);
  assert.match(task, /Rewrite only this:\n\nWith my autistic brain\.$/);
  assert.equal(asTask('Hi.'), 'Rewrite this text:\n\nHi.', 'one part alone is asked as before');
  const msgs = buildMessages(sinoi, [], 'With my autistic brain.', 0, 'en', 'rewrite', { after: 'I always loved planes.' });
  assert.match(msgs[0].content, /never answer it, reply to it or rewrite the sentences around it/);
  assert.doesNotMatch(buildMessages(sinoi, [], 'Hi.', 0)[0].content, /sentences around it/);
});

test('2. when the tries only hand the text back, the next round asks for the character\'s own words', () => {
  const piece = 'But my parents worked in the industry and worried they were the ones steering me there.';
  assert.ok(echoesInput('But my parents worked in the industry and worried they were the ones steering me there!', piece));
  assert.ok(!echoesInput('My folks were in that business, and they feared they pushed me into it.', piece));
  const first = buildMessages(sinoi, [], piece, 0);
  const again = askAgainAfterEcho(first, piece, sinoi);
  assert.equal(again.length, first.length + 2);
  assert.deepEqual(again[again.length - 2], { role: 'assistant', content: piece });
  assert.match(again[again.length - 1].content, /almost word for word.*Sinoi's own words/);
});

test('3. long sentences split outside brackets, never into tiny bits, and kept bits read as written', () => {
  const first = sentences(AVIATION)[0];
  const parts = splitLongParts(first);
  for (const p of parts) {
    assert.equal((p.raw.match(/\(/g) ?? []).length, (p.raw.match(/\)/g) ?? []).length, `brackets stay whole: ${p.raw}`);
    assert.ok(p.raw.split(/\s+/).length >= 6, `no bit under six words: ${p.raw}`);
  }
  assert.ok(!parts.some((p) => p.raw === 'With my autistic brain,'), '"With my autistic brain," joins the next bit');
  // A sentence split in two, with both bits kept as the reader wrote them, reads as their sentence again.
  const list = splitLongParts('Jimmy gives a detailed recap of the whole thing that happened over the week, and then he '
    + 'talks for a very long time about the vote, the veto and what the people in Congress did after that.');
  assert.equal(list.length, 3);
  assert.equal(list[0].text.endsWith('.'), true);
  assert.equal(list[0].raw.endsWith(','), true);
  const kept = list.map((p) => ({ ...p, asWritten: true }));
  assert.equal(joinSentences(stitchParts(kept)), list.map((p) => p.raw).join(' '));
  // Next to a rewritten bit, a kept bit starts with a capital and ends with a full stop.
  const mixed = stitchParts([{ ...list[0], text: 'Jimmy goes over the whole week.', asWritten: false }, { ...list[1], asWritten: true }]);
  assert.match(mixed[1], /^And then he/);
  const mixed2 = stitchParts([{ ...list[0], asWritten: true }, { ...list[1], text: 'Then he talks forever.', asWritten: false }]);
  assert.match(mixed2[0], /week\.$/);
  // A short part still joins its neighbour, keeping the reader's own words.
  const joined = joinShortParts([{ text: 'Am I religious?', raw: 'Am I religious?', end: true }, { text: 'No.', raw: 'No.', end: true }]);
  assert.deepEqual(joined, [{ text: 'Am I religious? No.', raw: 'Am I religious? No.', end: true }]);
});

test('4. "no surprise" is not a no', () => {
  const piece = 'With my autistic brain, it’s no surprise I love aviation.';
  assert.ok(flipsYesNo('Aviation ain’t my favorite thing.', piece), 'Hiromi turned it around');
  assert.ok(!flipsYesNo('Of course I’m a big aviation fan, brotha!', piece), 'a yes stays a yes');
  assert.ok(flipsYesNo('I do not love planes at all.', 'I love planes.'), 'a real added no still counts');
  assert.ok(flipsYesNo('I love planes.', 'I do not love planes.'), 'a real lost no still counts');
});

test('5. every name counts, a name of two words only in full', () => {
  assert.deepEqual(keyNames('That’s why I love Mentour Pilot’s videos: he gets deep into the weeds.'), ['mentour pilot']);
  assert.deepEqual(keyNames('I grew up around it, even helping my mom on the SABRE system.'), ['sabre']);
  assert.deepEqual(keyNames('Howard Lutnick got grilled by the Senate Banking Committee.'), ['lutnick', 'senate banking committee']);
  const piece = 'That’s why I love Mentour Pilot’s videos.';
  assert.equal(lostNames('That’s why I love those Pilot videos.', piece), 1, 'Mentour is gone');
  assert.ok(dropsNames('That’s why I love those Pilot videos.', piece));
  assert.ok(!dropsNames('Mentour Pilot’s videos, man, that’s why!', piece));
  assert.ok(dropsNames('I helped my mom on the system.', 'I helped my mom on the SABRE system.'), 'Kibe dropped SABRE');
});

test('6. short sentences with none of the reader\'s words go, unless they are only a sound', () => {
  const piece = 'I still love aviation, though.';
  assert.ok(madeUpShort('I was forced.', piece), 'Eori');
  assert.ok(madeUpShort('AFK.', piece), 'Eori');
  assert.ok(madeUpShort('THAT’S BOMBING!', 'The complexity of a cockpit keeps pulling me back.'), 'Nina');
  assert.ok(!madeUpShort('Love it!', piece), '"love" is the reader’s word');
  assert.ok(!madeUpShort('Fuck!', piece), 'a swear word is colour');
  assert.ok(!madeUpShort('Tsk.', piece));
  assert.ok(!madeUpShort('Oh yeah.', piece));
  assert.ok(onlySound('Ah’wi’do!', sinoiLines), 'a word the character says in many lines');
  assert.ok(madeUp('The helicopter is still in the air.', piece, 0.3), 'a third of its words, far in meaning');
  assert.ok(!madeUpShort('I was forced.', piece, [], 'ja'), 'English only');
});

test('7. stray letters are cleaned up', () => {
  const piece = 'I grew up around it, even helping my mom on the SABRE system so we could go home sooner.';
  assert.equal(cleanLetters('A B R E system so we could go home sooner.', piece), 'SABRE system so we could go home sooner.');
  assert.equal(cleanLetters('W-h-h-ave to say, yes!', piece), 'to say, yes!');
  assert.equal(cleanLetters('I—I think so. Y-yea! W-W-We did.', piece), 'I—I think so. Y-yea! W-W-We did.', 'a stutter is voice');
  assert.equal(cleanLetters('I love M-Mentour Pilot.', 'I love Mentour Pilot.'), 'I love Mentour Pilot.', 'never stutter a name');
  assert.equal(cleanLetters('dragging my mom down. [+] Great!', piece), 'dragging my mom down. Great!');
  assert.equal(cleanLetters('Keep [L1] and (this).', piece), 'Keep [L1] and (this).');
  assert.equal(cleanLetters('I am a big fan, A I and all.', piece), 'I am a big fan, A I and all.', 'two letters are left alone');
});

test('8. Sinoi\'s catchphrase is a sentence of its own, and "I" is a capital', () => {
  const d = sinoi.dialect!;
  const out = slur('Ah’wi’do So I Have One private pilot license in my queue.', d);
  assert.match(out, /^Ah’wi’do\. So/);
  assert.doesNotMatch(out, /Ha’One|’Ha\b/, '"have" is a small word mid-sentence');
  assert.match(slur('it’s no surprise i love aviation.', d), /\bI\b/);
  assert.doesNotMatch(slur('it’s no surprise i love aviation.', d), /’i’|’i\b| i /);
  assert.match(slur('That was the plan Ah’wi’do', d), /plan\. Ah’wi’do\.$/);
});
