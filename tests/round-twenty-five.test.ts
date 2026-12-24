// Round twenty-five (Deovandski, Dec 24, 2026: "if it's running localhost, can you just push the all processing to
// happen server side?"): `serve --ai` answers api/ with the AI in Ollama. A stand-in Ollama here checks what the page
// gets back, with no real model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { aiRoutes, asWebLLM, isLoopback, OLLAMA_MODELS, ollamaUrl, sizeOf } from '../tools/local-ai.ts';

const BASE = '/HusbandOutWorld-SoundAlike';

function listen(handler: http.RequestListener): Promise<{ url: string; close: () => void }> {
  return new Promise((resolve) => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => s.close() });
    });
  });
}

/** A stand-in for Ollama: streams "Hon, Harry ate." word by word, slowly when the prompt says "slow". */
async function fakeOllama() {
  const seen: Record<string, unknown>[] = [];
  const server = await listen((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      if (req.url === '/api/tags') { res.end(JSON.stringify({ models: [{ name: OLLAMA_MODELS.large, model: OLLAMA_MODELS.large }] })); return; }
      const j = JSON.parse(body || '{}');
      seen.push(j);
      if (req.url === '/api/generate') { res.end('{"done":true}'); return; }
      const slow = JSON.stringify(j.messages).includes('slow');
      if (j.think) res.write(`${JSON.stringify({ message: { thinking: 'Sora would stammer.' } })}\n`);
      for (const w of ['Hon, ', 'Harry ', 'ate.']) {
        if (slow) await new Promise((r) => setTimeout(r, 300));
        if (res.destroyed) return;
        res.write(`${JSON.stringify({ message: { content: w } })}\n`);
      }
      res.end(`${JSON.stringify({ done: true })}\n`);
    });
  });
  return { ...server, seen };
}

async function site(ollama: string) {
  process.env.OLLAMA_HOST = ollama;
  let self = '';
  const routes = aiRoutes(BASE, '', () => self);
  const server = await listen(async (req, res) => {
    if (!(await routes(req, res, (req.url ?? '').split('?')[0]))) { res.writeHead(404); res.end(); }
  });
  self = `${server.url}${BASE}`;
  return server;
}

const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('the page sizes map to Ollama models', () => {
  assert.equal(sizeOf('Qwen3.5-9B-q4f16_1-MLC'), 'xl');
  assert.equal(sizeOf('Qwen3.5-4B-q4f32_1-MLC'), 'large');
  assert.equal(sizeOf('xl'), 'xl');
  assert.equal(ollamaUrl(undefined), 'http://127.0.0.1:11434');
  assert.equal(ollamaUrl('0.0.0.0:11434'), 'http://127.0.0.1:11434');
});

test('answers come back in the shape WebLLM gives them', () => {
  assert.equal(asWebLLM('Hi.', '', false, true), 'Hi.');
  assert.equal(asWebLLM('Hi.', 'hmm', true, true), '<think>hmm</think>Hi.');
  assert.equal(asWebLLM('', 'hmm', true, false), '<think>hmm');
});

test('only this computer may ask', () => {
  assert.ok(isLoopback('127.0.0.1'));
  assert.ok(isLoopback('::ffff:127.0.0.1'));
  assert.ok(isLoopback('::1'));
  assert.ok(!isLoopback('192.168.1.20'));
  assert.ok(!isLoopback(''));
});

test('health, load, generate and the deadline', async () => {
  const ollama = await fakeOllama();
  const s = await site(ollama.url);
  try {
    const health = await (await fetch(`${s.url}${BASE}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.ollama, true);
    assert.deepEqual(health.missing, [OLLAMA_MODELS.xl]);

    assert.equal((await post(`${s.url}${BASE}/api/load`, { size: 'Qwen3.5-4B-q4f16_1-MLC' })).status, 200);

    const r = await (await post(`${s.url}${BASE}/api/generate`, {
      messages: [{ role: 'user', content: 'Harry ate.' }], n: 3, maxTokens: 50, temperature: 0.9, size: 'Qwen3.5-4B-q4f16_1-MLC',
    })).json();
    assert.deepEqual(r.answers, ['Hon, Harry ate.', 'Hon, Harry ate.', 'Hon, Harry ate.']);
    const chat = ollama.seen.find((j) => j.messages) as { model: string; think: boolean; options: { temperature: number; num_predict: number } };
    assert.equal(chat.model, OLLAMA_MODELS.large);
    assert.equal(chat.think, false);
    assert.equal(chat.options.temperature, 0.9);
    assert.equal(chat.options.num_predict, 50);

    const t = await (await post(`${s.url}${BASE}/api/generate`, {
      messages: [{ role: 'user', content: 'slow' }], n: 1, thinking: true, timeoutMs: 450, size: 'large',
    })).json();
    // Cut off after the first word: it comes back as far as it got, like WebLLM's interrupt.
    assert.equal(t.answers[0], '<think>Sora would stammer.</think>Hon, ');

    assert.equal((await fetch(`${s.url}${BASE}/api/generate`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status, 405);
  } finally {
    s.close();
    ollama.close();
  }
});

test('Ollama not running is said plainly', async () => {
  const s = await site('http://127.0.0.1:9');
  try {
    const health = await (await fetch(`${s.url}${BASE}/api/health`)).json();
    assert.equal(health.ollama, false);
  } finally { s.close(); }
});

test('the page and the server are wired up', () => {
  const engines = fs.readFileSync('src/scripts/soundalike/engines.ts', 'utf8');
  for (const r of ["'embed'", "'load'", "'unload'", "'generate'"]) assert.ok(engines.includes(`askServer`) && engines.includes(r), r);
  assert.match(fs.readFileSync('tools/i18n.ts', 'utf8'), /args\.ai \? aiRoutes/);
  assert.match(fs.readFileSync('src/scripts/soundalike/app.ts', 'utf8'), /const server = await serverAI\(\)/);
});
