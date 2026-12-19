// Run with `npm test`. Round fourteen, from Deovandski's message of Dec 19, 2026: only the Large model and a bigger
// one, a warning when the device may not run them, and parts no try rewrites are left out instead of handed back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prebuiltAppConfig } from '@mlc-ai/web-llm';
import { BIG_BLOCK, concerns, type Device } from '../src/scripts/soundalike/hardware.ts';
import { DEFAULT_SIZE, graphicsGb, MODELS, modelId, type ModelSize } from '../src/scripts/soundalike/models.ts';
import { buildMessages, checkCard, type Voice } from '../src/scripts/soundalike/voice.ts';

test('only Large and Extra large are offered, Large first', () => {
  assert.deepEqual(Object.keys(MODELS), ['large', 'xl']);
  assert.equal(DEFAULT_SIZE, 'large');
  assert.equal(modelId('large', true), 'Qwen3.5-4B-q4f16_1-MLC');
  assert.equal(modelId('xl', true), 'Qwen3.5-9B-q4f16_1-MLC');
});

test('each size is one WebLLM ships, and its graphics memory matches WebLLM\'s own figure', () => {
  for (const size of Object.keys(MODELS) as ModelSize[]) {
    for (const f16 of [true, false]) {
      const id = modelId(size, f16);
      const entry = prebuiltAppConfig.model_list.find((m) => m.model_id === id);
      assert.ok(entry, `${id} is in WebLLM's list`);
      const mb = f16 ? MODELS[size].mb16 : MODELS[size].mb32;
      assert.equal(mb, Math.ceil(entry!.vram_required_MB ?? 0), `${id} needs ${entry!.vram_required_MB} MB`);
    }
  }
  assert.equal(graphicsGb('large'), 3.8);
  assert.equal(graphicsGb('xl'), 6.3);
});

const strong: Device = { webgpu: true, shaderF16: true, fallback: false, mobile: false, maxBufferSize: 4 * BIG_BLOCK, deviceMemory: 8 };

test('a strong desktop gets no warning', () => {
  assert.deepEqual(concerns(strong, 'large'), []);
  assert.deepEqual(concerns({ ...strong, deviceMemory: undefined, maxBufferSize: undefined }, 'large'), [], 'a browser that says nothing gets no warning');
});

test('the warning says why the device may not run the model', () => {
  assert.deepEqual(concerns({ ...strong, webgpu: false }, 'large'), ['no-gpu']);
  assert.deepEqual(concerns({ ...strong, mobile: true, deviceMemory: 4 }, 'large'), ['phone', 'memory']);
  assert.deepEqual(concerns({ ...strong, fallback: true, maxBufferSize: 1 << 28 }, 'xl'), ['software-gpu', 'small-blocks']);
  assert.deepEqual(concerns({ ...strong, deviceMemory: 6 }, 'xl'), ['memory']);
});

test('the model may sum up, except a character with an accent, who says every point in plain words', () => {
  const voice = { name: 'Gabiro', short: 'Gabiro', author: { verbal: [], action: [], traits: [] }, rules: [], swaps: [], crudeness: 3, adult: true, lines: [], gold: [] } as unknown as Voice;
  const sys = buildMessages(voice, [], 'Forway did not place them on the wanted list.')[0].content;
  assert.match(sys, /sum it up the way Gabiro would/);
  assert.match(sys, /Never hand the text back as it was/);
  const accent = buildMessages({ ...voice, dialect: { join: '’', words: [] } } as unknown as Voice, [], 'Hi there.')[0].content;
  assert.doesNotMatch(accent, /sum it up/);
});

test('a card with more than half its parts left out is flagged', () => {
  const problems = checkCard('Pfft, 273.', 'Their size was 273. Some acted like guards. Forway let it go.', { lines: [] }, 'en', { leftOut: 2, total: 3 });
  assert.ok(problems.some((p) => p.kind === 'left out' && p.detail === '2 of 3 parts'));
});
