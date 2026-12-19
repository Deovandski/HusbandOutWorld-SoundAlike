// Run with `npm test`. Round fifteen, from Deovandski's Large model smoke test of Dec 19, 2026 ("All six"): paragraphs
// at a time, lighter trimming, more lines with their scenes, the author's action notes, fairer checks and the tense.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sceneOf } from '../tools/linebank.ts';
import {
  buildMessages, checkCard, cleanTry, fitLines, inLanguage, keyNames, namesThatCount, rejectTry, roomLeft, yesNoChange,
  type Line, type NameGroup, type Voice,
} from '../src/scripts/soundalike/voice.ts';

const groups: NameGroup[] = Object.values(JSON.parse(readFileSync(new URL('../src/data/names.json', import.meta.url), 'utf8')));
const card = (id: string): Voice => ({
  id, ...JSON.parse(readFileSync(new URL(`../content/characters/${id}.json`, import.meta.url), 'utf8')),
  gold: [], lines: JSON.parse(readFileSync(new URL(`../src/data/lines/${id}.json`, import.meta.url), 'utf8')),
});

test('5. a title line doesn\'t make the next word a name, and only names that matter count', () => {
  assert.deepEqual(keyNames('What I believe\nAm I religious? No.'), []);
  const aviation = 'The research is in this tab’s Links box. I helped my mom on the SABRE system. I love Mentour Pilot’s videos.';
  assert.deepEqual(namesThatCount(aviation, groups), ['sabre', 'mentour pilot']);
  assert.ok(namesThatCount('She left Harry behind her.', groups).includes('harry'), 'a story name counts');
});

test('5. leaving a "no" out is worth a look; turning it around is still red', () => {
  const mantra = "I don't let it happen. I make it happen.";
  assert.equal(yesNoChange('I make it happen, aight!', mantra), 'omit');
  assert.equal(yesNoChange('I gotta let it happen!', mantra), 'flip');
  const tattoos = "None of my tattoos are perfect, and that's part of what makes them special.";
  assert.equal(yesNoChange('Those little imperfections are what make them perfect.', tattoos), 'flip');
  assert.equal(rejectTry('I make it happen, aight!', 'I make it happen, aight!', mantra), '', 'a summary may leave the no out');
  const problems = checkCard('I make it happen, aight!', mantra, { lines: [] });
  assert.ok(problems.some((p) => p.kind === 'left out a no'));
  assert.ok(!problems.some((p) => p.kind === 'yes or no'));
});

test('2. loose trimming keeps a clause in the character\'s own words', () => {
  const piece = "We know it's not much, but it's honest work!";
  const kept = cleanTry("It's fine, bud! We ain't got much, but we're giving it our all!", piece, { lines: [] }, 'en', false, [], true);
  assert.match(kept.join(' '), /giving it our all/);
});

test('3. up to 40 lines, within the size limit', () => {
  const lines = Array.from({ length: 60 }, (_, i) => ({ text: `Line number ${i} with a few words.`, scene: 'She said it, smiling.' }));
  assert.equal(fitLines(lines).length, 40);
  assert.equal(fitLines(lines, 200).length, 3);
  assert.equal(fitLines([{ text: 'x'.repeat(9000) }]).length, 1, 'one line always fits');
});

test('4. each line comes with its scene, and the author\'s action notes are in the instructions', () => {
  const gabiro = card('gabiro');
  const lines = gabiro.lines.filter((l: Line) => l.scene).slice(0, 3);
  const sys = buildMessages(gabiro, lines, 'Forway let them go.')[0].content;
  assert.match(sys, /How the author describes Gabiro's actions:/);
  assert.ok(sys.includes(gabiro.author.action[0]));
  assert.ok(sys.includes(`(${lines[0].scene})`));
  const ja = buildMessages(gabiro, lines, 'Forway let them go.', 1, 'ja')[0].content;
  assert.ok(!ja.includes(`(${lines[0].scene})`), 'a translated page shows no English scene notes');
  const translated = inLanguage(gabiro, gabiro.lines.map((l: Line) => ({ h: l.h, text: `T ${l.text}` })));
  assert.ok(translated.lines.every((l) => !l.scene));
});

test('4. the scene is the book\'s narration around the line, quotes taken out', () => {
  assert.equal(sceneOf('“What did you tell them?” Gabiro sharply asked.'), 'Gabiro sharply asked.');
  assert.equal(sceneOf('“NOW!” “Fine!”'), '');
  const long = sceneOf(`Nina pointed at the stall. ${'She waved her arms around a lot. '.repeat(10)}“MOM!”`);
  assert.ok(long.length <= 160 && /[.…]$/.test(long));
});

test('6. the model is told to keep the tense', () => {
  assert.match(buildMessages(card('neferteri'), [], 'She shoved the flask in his mouth.')[0].content, /what already happened stays in the past/);
});

test('the answer gets the room left after the instructions', () => {
  assert.equal(roomLeft([{ role: 'system', content: 'x'.repeat(3000) }]), 4096 - 1003 - 64);
  assert.equal(roomLeft([{ role: 'system', content: 'x'.repeat(20000) }]), 128);
});
