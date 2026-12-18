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

/** Vectors for some texts, in the same order. The first call downloads the small model. */
export function embed(texts: string[], onProgress?: Progress): Promise<number[][]> {
  embedProgress = onProgress;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getEmbedWorker().postMessage({ id, texts });
  });
}

// ---- Language model ------------------------------------------------------------------------------------------------

/** What the page needs to know about the reader's graphics card. */
export interface GpuInfo { ok: boolean; shaderF16: boolean }

export async function gpuInfo(): Promise<GpuInfo> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  if (!gpu) return { ok: false, shaderF16: false };
  try {
    const adapter = await gpu.requestAdapter();
    return adapter ? { ok: true, shaderF16: adapter.features.has('shader-f16') } : { ok: false, shaderF16: false };
  } catch {
    return { ok: false, shaderF16: false };
  }
}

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

/** Asks the loaded model for `n` different rewrites of the chat's last message. */
export async function generate(messages: ChatMessage[], n = 2): Promise<string[]> {
  if (!engine) throw new Error('model not loaded');
  const reply = await engine.chat.completions.create({
    messages,
    n,
    temperature: 0.8,
    top_p: 0.95,
    max_tokens: 160,
    extra_body: { enable_thinking: false },
  });
  return reply.choices.map((c) => c.message.content ?? '');
}
