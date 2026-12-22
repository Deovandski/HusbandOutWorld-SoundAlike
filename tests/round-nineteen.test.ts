// Round nineteen (Deovandski, Dec 22, 2026): an Extra large smoke run stopped at text 11 with "The current Object has
// already been disposed". The page now tells a graphics card that gave up partway from one that can't run the model,
// restarts the AI and tries again, and the smoke test starts each text on a fresh copy, kept in the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gpuLost } from '../src/scripts/soundalike/gpu-lost.ts';
import { smokeLog } from '../src/scripts/soundalike/replay.ts';

test('a graphics card that gave up partway is told apart from other errors', () => {
  assert.equal(gpuLost(new Error('The current Object has already been disposed')), true);
  assert.equal(gpuLost(new Error('Device was lost: unknown')), true);
  assert.equal(gpuLost('GPUDevice was destroyed'), true);
  assert.equal(gpuLost(new Error('DXGI_ERROR_DEVICE_HUNG')), true);
  assert.equal(gpuLost(new Error('model not loaded')), false);
  assert.equal(gpuLost(new Error('Failed to fetch')), false);
  assert.equal(gpuLost(undefined), false);
});

test('the smoke log keeps each restart, and leaves the field out when there were none', () => {
  const text = [{ id: 'mantra', name: 'Mantra', lines: ['a'] }];
  const withRestarts = smokeLog({ model: 'm', lang: 'en', restarts: [{ why: 'before text 2', seconds: 21.4 }] }, text, [], [], 15);
  assert.deepEqual(withRestarts.restarts, [{ why: 'before text 2', seconds: 21.4 }]);
  const none = smokeLog({ model: 'm', lang: 'en', restarts: [] }, text, [], [], 15);
  assert.equal('restarts' in none, false);
});
