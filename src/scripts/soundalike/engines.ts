// The heavy parts of the page, loaded with import() only when the reader presses a button (see app.ts).
// Two workers: one for embeddings (small, works on any computer) and one for the language model (needs WebGPU).
import type { ChatMessage } from './voice.ts';

export type Progress = (fraction: number, label: string) => void;

// ---- Embeddings --------------------------------------------------------------------------------------------------

let embedWorker: Worker | undefined;
let nextId = 1;
const pending = new Map<number, { resolve: (v: number[][]) => void; reject: (e: Error) => void }>();
let embedProgress: Progress | undefined;

function getEmbedWorker(): Worker {
  if (embedWorker) return embedWorker;
  embedWorker = new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module' });
  embedWorker.onmessage = (e: MessageEvent) => {
    const d = e.data;
    if (d.type === 'progress') { if (d.total) embedProgress?.(d.loaded / d.total, 'embed'); return; }
    const p = pending.get(d.id);
    if (!p) return;
    pending.delete(d.id);
    if (d.error) p.reject(new Error(d.error)); else p.resolve(d.vectors);
  };
  return embedWorker;
}

/** Vectors for some texts, in the same order, from `model` (see EMBED_MODELS). The first call downloads that model. */
export function embed(texts: string[], model: string, onProgress?: Progress): Promise<number[][]> {
  embedProgress = onProgress;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getEmbedWorker().postMessage({ id, texts, model });
  });
}

// ---- Language model ------------------------------------------------------------------------------------------------

export { gpuInfo, type GpuInfo } from './gpu.ts';

type Engine = Awaited<ReturnType<typeof import('@mlc-ai/web-llm').CreateWebWorkerMLCEngine>>;
let engine: Engine | undefined;
let loadedModel = '';

/** Graphics memory a model needs, in MB, as WebLLM lists it (0 if unknown). */
export async function vramNeeded(model: string): Promise<number> {
  const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  return prebuiltAppConfig.model_list.find((m) => m.model_id === model)?.vram_required_MB ?? 0;
}

/** Is the model already saved in this browser (so loading it downloads nothing)? */
export async function isSaved(model: string): Promise<boolean> {
  const { hasModelInCache } = await import('@mlc-ai/web-llm');
  try { return await hasModelInCache(model); } catch { return false; }
}

/** Loads (and on first use downloads) a model. Loading another model replaces the one in memory. */
export async function loadModel(model: string, onProgress: Progress): Promise<void> {
  if (engine && loadedModel === model) return;
  const webllm = await import('@mlc-ai/web-llm');
  const report = (r: { progress: number; text: string }) => onProgress(r.progress, r.text);
  if (engine) {
    await engine.reload(model);
  } else {
    const worker = new Worker(new URL('./llm.worker.ts', import.meta.url), { type: 'module' });
    engine = await webllm.CreateWebWorkerMLCEngine(worker, model, { initProgressCallback: report });
  }
  loadedModel = model;
}

/**
 * Asks the loaded model for `n` different answers to the chat's last message. With `thinking` (the Think-Alike
 * Experiment) Qwen3.5 writes its thinking between <think> tags before the answer; without it the tags come back empty.
 * `temperature` is how freely it picks words (round thirteen: a little higher in the round that asks for other words).
 */
export async function generate(
  messages: ChatMessage[], n = 3, maxTokens = 220, thinking = false, timeoutMs = 0, temperature = 0.8,
): Promise<string[]> {
  if (!engine) throw new Error('model not loaded');
  // Round twelve: past `timeoutMs` the model is stopped, and the tries come back as far as they got (WebLLM's interrupt
  // ends every try of the request). Eiri once took 38 minutes on one text.
  const running = engine;
  const timer = timeoutMs > 0 ? setTimeout(() => { void running.interruptGenerate(); }, timeoutMs) : undefined;
  try {
    return await ask(messages, n, maxTokens, thinking, temperature);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function ask(messages: ChatMessage[], n: number, maxTokens: number, thinking: boolean, temperature: number): Promise<string[]> {
  if (!engine) throw new Error('model not loaded');
  const reply = await engine.chat.completions.create({
    messages,
    n,
    temperature,
    top_p: 0.95,
    max_tokens: maxTokens,
    extra_body: { enable_thinking: thinking },
  });
  return reply.choices.map((c) => c.message.content ?? '');
}
