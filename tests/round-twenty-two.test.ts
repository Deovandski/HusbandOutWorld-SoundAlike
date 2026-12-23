// Round twenty-two (Deovandski, Dec 22, 2026: "Build it"): Neferteri's formal no's ("refrain", "ill-advised") count as
// keeping the reader's no, so her tries aren't thrown out as turning it around.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCard, rejectTry, yesNoChange } from '../src/scripts/soundalike/voice.ts';

const pigs = 'Never wrestle with pigs. You both get dirty, and the pig likes it.';
const mantra = "I don't let it happen. I make it happen.";

test('a formal no keeps the reader\'s no', () => {
  for (const a of [
    'One must refrain from wrestling with swine, for both parties become soiled, and the swine delights in it.',
    'Wrestling with pigs is ill-advised; both become soiled, and the pig enjoys it.',
    'I would advise you to abstain from wrestling with pigs.',
    'Wrestling with swine is forbidden, for both become soiled.',
    'It is unwise to wrestle with pigs.',
  ]) {
    assert.equal(yesNoChange(a, pigs), '', a);
    assert.equal(rejectTry(a, a, pigs), '', a);
  }
  assert.equal(yesNoChange('I decline to let matters merely happen; I make them happen.', mantra), '');
  const voice = { lines: [], dialect: undefined };
  assert.ok(!checkCard('One must refrain from wrestling with swine.', 'Never wrestle with pigs.', voice).some((p) => p.kind === 'left out a no'));
});

test('a no turned around is still caught', () => {
  assert.equal(yesNoChange('I let it happen. I make it happen.', mantra), 'flip');
  assert.equal(yesNoChange('Wrestle with pigs! You both get dirty.', pigs), 'flip');
  assert.equal(yesNoChange('I make it happen.', mantra), 'omit');
});
