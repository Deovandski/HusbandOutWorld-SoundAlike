// Keeping an answer to what the reader wrote: no story the reader didn't bring, no comments on the text, about the
// same length, fewer tics (Deovandski, Dec 18, 2026: "Send them all").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildMessages, keepToInput, limitDashes, MAX_INPUT, maxTokensFor, namesIn, sentences, slur, stripNames, guard,
  type NameGroup, type Voice,
} from '../src/scripts/soundalike/voice.ts';

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const groups: NameGroup[] = Object.values(read('../src/data/names.json'));
const voiceOf = (id: string): Voice => ({ id, ...read(`../content/characters/${id}.json`), gold: [], lines: read(`../src/data/lines/${id}.json`) });

const PR = 'The new icon, the Tech Specs page and the links back to the other sites are ready for you to merge in pull request #4. All five checks pass.';

test('the reader may write up to 939 characters', () => {
  assert.equal(MAX_INPUT, 939);
  assert.equal(guard('a'.repeat(939), []).ok, true);
  assert.equal(guard('a'.repeat(940), []).ok, false);
});

test('names.json has every character and the story names they say, with other spellings', () => {
  const flat = groups.flat();
  for (const n of ['Sinoi', 'Eiri', 'Gabiro', 'Sora', 'Kibe', 'Darfaries']) assert.ok(flat.includes(n), n);
  assert.ok(groups.find((g) => g[0] === 'Sinoi')!.includes('シノイ'));
  for (const common of ['Tree', 'Sweet', 'My', 'Royal']) assert.ok(!flat.includes(common), common);
});

test('a sentence that brings in story people the reader never named is dropped', () => {
  const answer = 'Okay, the icon and the Tech Specs are ready to merge. All five checks pass. Gabiro is dead! Sora will panic.';
  const kept = keepToInput(answer, PR, groups);
  assert.ok(!/Gabiro|Sora/.test(kept), kept);
  assert.match(kept, /checks pass/);
});

test('a name the reader did use stays, in any language', () => {
  assert.match(keepToInput('Eiri is here. All good.', 'Eiri is here and all is good.', groups), /Eiri/);
  assert.equal(namesIn('エイリがいる。', groups).size >= 1, groups.some((g) => g.includes('エイリ')));
});

test('a comment that the text was cut off is dropped, unless the reader wrote about that', () => {
  const answer = 'The flowcharts are included. The final part about the flowcharts was cut off.';
  assert.equal(keepToInput(answer, 'Six flowcharts built wi', groups), 'The flowcharts are included.');
  assert.match(keepToInput('My call was cut off.', 'My call was cut off yesterday.', groups), /cut off/);
});

test('a sentence that matches no part of the text is dropped; short exclamations stay', () => {
  const answer = 'FUCK! All five checks pass. Pay attention to the road.';
  const kept = keepToInput(answer, PR, groups, [0.05, 0.8, 0.1]);
  assert.equal(kept, 'FUCK! All five checks pass.');
});

test('an answer stops at about the length of the text, at a sentence end', () => {
  const input = 'All five checks pass. The icon is ready.';
  const answer = 'All five checks pass. The icon is ready. Then there is more. And more. And even more again.';
  const kept = keepToInput(answer, input, groups);
  assert.ok(kept.length <= Math.ceil(input.length * 1.25) || sentences(kept).length === 1, kept);
  assert.ok(kept.startsWith('All five checks pass.'));
  assert.ok(maxTokensFor(input) < maxTokensFor(PR) && maxTokensFor('x'.repeat(939)) <= 1200);
});

test('book lines lose their story names before the model sees them', () => {
  assert.equal(stripNames('Sora, help me with this!', groups), 'help me with this!');
  assert.equal(stripNames('I told Kibe’s team to wait.', groups), 'I told team to wait.');
  assert.equal(stripNames('No names here.', groups), 'No names here.');
});

test('Eiri: at most one dash break per sentence', () => {
  const out = limitDashes('—Well, you—you have to merge it—right? —Wait—did you check?', 1);
  for (const s of sentences(out)) assert.ok((s.match(/—/g) ?? []).length <= 1, s);
  assert.equal(voiceOf('eiri').tics?.maxDashes, 1);
});

test('Sinoi: only short words run together, not every word', () => {
  const sinoi = voiceOf('sinoi');
  const out = slur('Pull request four is ready. All five checks pass. The icon is the Forway city emblem.', sinoi.dialect!);
  assert.match(out, /’/);
  assert.match(out, /\w \w/, 'some words keep their spaces');
  assert.ok(!/request’four/.test(out), out);
});

test('the model is told to keep to the text, bring in no one, and not mention a cut', () => {
  const sys = buildMessages(voiceOf('eiri'), [], PR, 1)[0].content;
  assert.match(sys, /Never make it longer than the original/);
  assert.match(sys, /Use only the people, places and things named in the text/);
  assert.match(sys, /never say that it is cut off/);
});
