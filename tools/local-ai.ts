// Round twenty-five (Deovandski, Dec 24, 2026: "if it's running localhost, can you just push the all processing to
// happen server side?"): on his own computer, the AI and the matching models run in the local server, not the browser.
//
// `node tools/i18n.ts serve --ai [--models <folder>]` adds three addresses under <base>/api/:
//   GET  api/health    -> { ok, ollama, models: { large, xl }, missing: [...] }   (the page asks this first)
//   POST api/embed     { texts, model }                          -> { vectors }   (transformers.js in Node, on the CPU)
//   POST api/generate  { messages, n, maxTokens, thinking, temperature, timeoutMs, size } -> { answers }
//   POST api/unload    { size }                                  -> { ok }        (frees the graphics card)
// The AI model runs in Ollama (https://ollama.com), which uses an NVIDIA graphics card with CUDA and needs no internet
// once its models are pulled. The matching models come from the offline download's copy (models/hf/), so with that
// folder nothing at all comes from the internet. On the public site none of this exists, and the page runs in the
// browser as before.
import type http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import { OLLAMA_MODELS } from '../src/scripts/soundalike/models.ts';

export { OLLAMA_MODELS };

/** Where Ollama listens: OLLAMA_HOST as Ollama itself reads it, or its usual address. */
export function ollamaUrl(host = process.env.OLLAMA_HOST): string {
  if (!host) return 'http://127.0.0.1:11434';
  const withScheme = /^https?:\/\//.test(host) ? host : `http://${host}`;
  return withScheme.replace(/\/$/, '').replace('://0.0.0.0', '://127.0.0.1');
}

/** The page's size for a WebLLM model id or a size name ("Qwen3.5-9B-q4f16_1-MLC" -> xl). */
export function sizeOf(model: string): 'large' | 'xl' {
  return model === 'xl' || /(^|[^0-9])9B/i.test(model) ? 'xl' : 'large';
}

/**
 * What the page gets back for one try, in the shape WebLLM gives it: with thinking, Qwen3.5's thought between
 * <think> tags before the answer (splitThinking in voice.ts reads it); without it, just the answer.
 */
export function asWebLLM(content: string, thinking: string, think: boolean, done: boolean): string {
  if (!think) return content;
  // A thought that never finished (time ran out) stays open, so splitThinking leaves no answer, as with WebLLM.
  if (!content && !done) return `<think>${thinking}`;
  return `<think>${thinking}</think>${content}`;
}

interface GenerateAsk {
  messages: { role: string; content: string }[];
  n?: number; maxTokens?: number; thinking?: boolean; temperature?: number; timeoutMs?: number; size?: string;
}

/** One try from Ollama, streamed so a try cut off by the deadline comes back as far as it got (like WebLLM). */
async function oneTry(ask: GenerateAsk, model: string, signal: AbortSignal): Promise<string> {
  const think = !!ask.thinking;
  let content = '';
  let thinking = '';
  let done = false;
  try {
    const res = await fetch(`${ollamaUrl()}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal,
      body: JSON.stringify({
        model,
        messages: ask.messages,
        stream: true,
        think,
        keep_alive: '30m',
        options: { temperature: ask.temperature ?? 0.8, top_p: 0.95, num_predict: ask.maxTokens ?? 220, num_ctx: 8192 },
      }),
    });
    if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const d = JSON.parse(line) as { message?: { content?: string; thinking?: string }; done?: boolean; error?: string };
        if (d.error) throw new Error(`Ollama: ${d.error}`);
        content += d.message?.content ?? '';
        thinking += d.message?.thinking ?? '';
        if (d.done) done = true;
      }
    }
  } catch (err) {
    if (!signal.aborted) throw err;
  }
  return asWebLLM(content, thinking, think, done);
}

/** `n` tries at once, all stopped at the deadline (WebLLM's interrupt ends every try of a request the same way). */
export async function generate(ask: GenerateAsk): Promise<string[]> {
  const model = OLLAMA_MODELS[sizeOf(ask.size ?? '')];
  const stop = new AbortController();
  const timer = ask.timeoutMs && ask.timeoutMs > 0 ? setTimeout(() => stop.abort(), ask.timeoutMs) : undefined;
  try {
    return await Promise.all(Array.from({ length: Math.max(1, ask.n ?? 1) }, () => oneTry(ask, model, stop.signal)));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Which of the page's Ollama models are pulled, and whether Ollama answers at all. */
export async function ollamaStatus(): Promise<{ ollama: boolean; missing: string[] }> {
  try {
    const res = await fetch(`${ollamaUrl()}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return { ollama: false, missing: Object.values(OLLAMA_MODELS) };
    const { models = [] } = (await res.json()) as { models?: { name: string; model?: string }[] };
    const have = new Set(models.flatMap((m) => [m.name, m.model ?? '']));
    return { ollama: true, missing: Object.values(OLLAMA_MODELS).filter((m) => !have.has(m)) };
  } catch {
    return { ollama: false, missing: Object.values(OLLAMA_MODELS) };
  }
}

/** Loads a model onto the graphics card ahead of the first try (an empty request does that in Ollama). */
export async function load(size: string): Promise<void> {
  const res = await fetch(`${ollamaUrl()}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: OLLAMA_MODELS[sizeOf(size)], keep_alive: '30m' }),
  });
  if (!res.ok) throw new Error(`Ollama couldn't load ${OLLAMA_MODELS[sizeOf(size)]}: ${(await res.text()).slice(0, 200)}`);
  await res.text();
}

/** Frees the graphics card (the smoke test's restart between texts). */
export async function unload(size: string): Promise<void> {
  await fetch(`${ollamaUrl()}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: OLLAMA_MODELS[sizeOf(size)], keep_alive: 0 }),
  }).then((r) => r.text()).catch(() => '');
}

// ---- Matching models, in Node ------------------------------------------------------------------------------------

type Extractor = (texts: string[], o: { pooling: 'mean'; normalize: boolean }) => Promise<{ tolist(): number[][] }>;
const extractors = new Map<string, Promise<Extractor>>();

/**
 * The same matching model the browser runs (same files, 8-bit, mean pooling, normalised), so the vectors match the
 * browser's. `host` is this server's own copy of the Hugging Face files (models/hf/), or undefined for huggingface.co.
 */
export async function embed(texts: string[], model: string, host?: string): Promise<number[][]> {
  let have = extractors.get(model);
  if (!have) {
    have = import('@huggingface/transformers').then(async ({ env, pipeline }) => {
      if (host) env.remoteHost = host;
      return (await pipeline('feature-extraction', model, { dtype: 'q8' })) as unknown as Extractor;
    });
    extractors.set(model, have);
    have.catch(() => extractors.delete(model));
  }
  const out = await (await have)(texts, { pooling: 'mean', normalize: true });
  return out.tolist();
}

// ---- The addresses ---------------------------------------------------------------------------------------------------

/** Is the request from this computer itself? */
export function isLoopback(address = ''): boolean {
  return address === '::1' || /^(::ffff:)?127\./.test(address);
}

function readBody(req: http.IncomingMessage, limit = 8 * 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
  res.end(text);
}

/**
 * The api/ handler for `serve --ai`: true when it answered the request. `models` is the offline download's folder (for
 * the matching models' copy), and `self` is this server's own address with the base path, like
 * http://127.0.0.1:4322/HusbandOutWorld-SoundAlike.
 */
export function aiRoutes(base: string, models: string, self: () => string) {
  const hf = (() => {
    if (!models) return undefined;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(models, 'local.json'), 'utf8')) as { hf?: string };
      return typeof j.hf === 'string' ? `${self()}/models/${j.hf.replace(/^\/+|\/+$/g, '')}/` : undefined;
    } catch { return undefined; }
  });
  return async (req: http.IncomingMessage, res: http.ServerResponse, url: string): Promise<boolean> => {
    if (!url.startsWith(`${base}/api/`)) return false;
    const route = url.slice(`${base}/api/`.length);
    // Only this computer may ask: another computer on the network gets nothing, and a page from another site can't
    // send a JSON request here without the browser asking first, which gets no CORS answer.
    if (!isLoopback(req.socket.remoteAddress)) { send(res, 403, { error: 'only from this computer' }); return true; }
    try {
      if (route === 'health' && req.method === 'GET') {
        const s = await ollamaStatus();
        send(res, 200, { ok: true, ...s, models: OLLAMA_MODELS, matching: hf() ? 'this computer' : 'huggingface.co' });
        return true;
      }
      if (req.method !== 'POST' || !/^application\/json/.test(req.headers['content-type'] ?? '')) { send(res, 405, { error: 'POST JSON only' }); return true; }
      const body = (await readBody(req)) as Record<string, unknown>;
      if (route === 'embed') {
        const texts = Array.isArray(body.texts) ? body.texts.map(String) : [];
        send(res, 200, { vectors: await embed(texts, String(body.model ?? ''), hf()) });
        return true;
      }
      if (route === 'load') { await load(String(body.size ?? '')); send(res, 200, { ok: true }); return true; }
      if (route === 'unload') { await unload(String(body.size ?? '')); send(res, 200, { ok: true }); return true; }
      if (route === 'generate') {
        if (!Array.isArray(body.messages)) { send(res, 400, { error: 'messages missing' }); return true; }
        send(res, 200, { answers: await generate(body as unknown as GenerateAsk) });
        return true;
      }
      send(res, 404, { error: 'no such address' });
    } catch (err) {
      send(res, 500, { error: String((err as Error).message ?? err) });
    }
    return true;
  };
}
