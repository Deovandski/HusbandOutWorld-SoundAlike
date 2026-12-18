// Round eleven: the Smoke test tab's lights and its log (lightOf and smokeLog in replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightOf, smokeLog, textOf, type Made, type SmokeResult } from '../src/scripts/soundalike/replay.ts';
import type { Voice } from '../src/scripts/soundalike/voice.ts';

const voice: Voice = {
  id: 'kibe', name: 'Kibe', short: 'Kibe', adult: true, crudeness: 1,
  author: { verbal: '', action: '', traits: [] }, rules: [], swaps: [], gold: [], lines: [],
} as unknown as Voice;
const made = (text: string, note = ''): Made => ({ id: 'kibe', short: 'Kibe', voice, text, note });
const input = 'I always loved planes and was going to be a pilot.';

test('smoke test: no answer is a red light', () => {
  assert.equal(lightOf(made('', 'The AI did not manage a real rewrite.'), input).light, 'fail');
});

test('smoke test: a note on the card is a yellow light at most', () => {
  const { light, problems } = lightOf(made('I loved planes, always, and I was set on being a pilot.', 'This one may not sound much like the character.'), input);
  assert.notEqual(light, 'pass');
  assert.ok(problems.some((p) => p.kind === 'note on the card'));
});

test('smoke test: the log counts lights, keeps each brief once and counts what never ran', () => {
  const r = (character: string, light: SmokeResult['light']): SmokeResult => ({
    text: 'mantra', n: 1, character, light, problems: [], answer: 'x', note: '', seconds: 1, detail: { brief: `brief for ${character}`, meaning: 0.9 },
  });
  const log = smokeLog({ model: 'm', lang: 'en' }, [{ id: 'mantra', name: 'Mantra', lines: ['a', 'b'] }], [r('kibe', 'pass'), r('kibe', 'warn'), r('nina', 'fail')], [], 5);
  assert.deepEqual([log.summary.pass, log.summary.warn, log.summary.fail, log.summary.notRun], [1, 1, 1, 2]);
  assert.equal(log.briefs.kibe, 'brief for kibe');
  assert.ok(log.results.every((x) => x.detail && !('brief' in x.detail)));
  assert.equal(log.texts[0].input, textOf({ lines: ['a', 'b'] }));
  assert.equal(log.summary.byCharacter.kibe.warn, 1);
});
