// The heavy parts of the page, loaded with import() only when the reader presses a button (see app.ts).
// Two workers: one for embeddings (small, works on any computer) and one for the language model (needs WebGPU).
import type { ChatMessage } from './voice.ts';
import { gpuLost } from './gpu-lost.ts';
import { url } from '../../lib/site';
import { localHfHost, localModelList, readLocal, type LocalModels } from './local-models.ts';
import { askServer, serverAI } from './server-ai.ts';

// Round twenty-five: on his own computer with `serve --ai`, every function below sends the work to the local server
// (tools/local-ai.ts) instead of running a model in the browser.
export { serverAI };

// ---- Models kept on this computer (round twenty-three) ----------------------------------------------------------

let localAt: Promise<LocalModels | null> | undefined;
/**
 * The models the offline download copied next to the site (models/local.json, see tools/offline.ts), or null on the
 * public site, where the file isn't there. Asked once, when the reader first presses a button.
 */
export function localModels(): Promise<LocalModels | null> {
  return (localAt ??= fetch(url('models/local.json'), { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then(readLocal)
    .catch(() => null));
}
const modelsUrl = () => new URL(url('models/'), location.href).href;

/** WebLLM's settings with the copied models pointing at this computer, or undefined to use WebLLM's own. */
async function appConfig() {
  const local = await localModels();
  if (!local) return undefined;
  const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  return { ...prebuiltAppConfig, model_list: localModelList(prebuiltAppConfig.model_list, local, modelsUrl()) };
}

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
export async function embed(texts: string[], model: string, onProgress?: Progress): Promise<number[][]> {
  if (await serverAI()) {
    const { vectors } = await askServer<{ vectors: number[][] }>('embed', { texts, model });
    onProgress?.(1, 'embed');
    return vectors;
  }
  embedProgress = onProgress;
  const id = nextId++;
  // Round twenty-three: with the models kept on this computer, the matching model comes from there too.
  const local = await localModels();
  const host = local ? localHfHost(local, modelsUrl()) : undefined;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getEmbedWorker().postMessage({ id, texts, model, host });
  });
}

// ---- Language model ------------------------------------------------------------------------------------------------

export { gpuInfo, type GpuInfo } from './gpu.ts';

type Engine = Awaited<ReturnType<typeof import('@mlc-ai/web-llm').CreateWebWorkerMLCEngine>>;
let engine: Engine | undefined;
let llmWorker: Worker | undefined;
let loadedModel = '';
let restarts = 0;
let onRestart: ((why: string) => void) | undefined;

/** Round nineteen: called each time the AI model is restarted, with the reason (for the page's log). */
export function whenRestarted(fn: ((why: string) => void) | undefined): void { onRestart = fn; }

/** How many times the AI model was restarted since the page opened. */
export function restartCount(): number { return restarts; }

/** Graphics memory a model needs, in MB, as WebLLM lists it (0 if unknown). */
export async function vramNeeded(model: string): Promise<number> {
  const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  return prebuiltAppConfig.model_list.find((m) => m.model_id === model)?.vram_required_MB ?? 0;
}

/** Is the model already saved in this browser (so loading it downloads nothing)? */
export async function isSaved(model: string): Promise<boolean> {
  if (await serverAI()) return true;
  const { hasModelInCache } = await import('@mlc-ai/web-llm');
  try { return await hasModelInCache(model, await appConfig()); } catch { return false; }
}

/** Loads (and on first use downloads) a model. Loading another model replaces the one in memory. */
export async function loadModel(model: string, onProgress: Progress): Promise<void> {
  if (await serverAI()) {
    if (loadedModel === model) return;
    onProgress(0, 'AI model: loading onto the graphics card in the local server');
    await askServer('load', { size: model });
    loadedModel = model;
    onProgress(1, 'AI model ready in the local server');
    return;
  }
  if (engine && loadedModel === model) return;
  const webllm = await import('@mlc-ai/web-llm');
  const report = (r: { progress: number; text: string }) => onProgress(r.progress, r.text);
  if (engine) {
    await engine.reload(model);
  } else {
    llmWorker = new Worker(new URL('./llm.worker.ts', import.meta.url), { type: 'module' });
    const config = await appConfig();
    engine = await webllm.CreateWebWorkerMLCEngine(llmWorker, model, { initProgressCallback: report, ...(config ? { appConfig: config } : {}) });
  }
  loadedModel = model;
}

/**
 * Round nineteen: frees the AI model and its thread, then loads the same model again from the browser's saved copy
 * (no download when it's still saved). Closing the thread hands all of its graphics memory back, so nothing left over
 * from hours of work carries on. The smoke test does this between texts; generate() does it once when the graphics
 * card gives up partway.
 */
export async function restartModel(why: string, onProgress: Progress = () => {}): Promise<void> {
  const model = loadedModel;
  if (await serverAI()) {
    loadedModel = '';
    await askServer('unload', { size: model }).catch(() => {});
    restarts++;
    onRestart?.(why);
    if (model) await loadModel(model, onProgress);
    return;
  }
  const old = engine;
  engine = undefined;
  loadedModel = '';
  try { await old?.unload(); } catch { /* the graphics objects may be gone already */ }
  llmWorker?.terminate();
  llmWorker = undefined;
  restarts++;
  onRestart?.(why);
  if (model) await loadModel(model, onProgress);
}

/**
 * Asks the loaded model for `n` different answers to the chat's last message. With `thinking` (the Think-Alike
 * Experiment) Qwen3.5 writes its thinking between <think> tags before the answer; without it the tags come back empty.
 * `temperature` is how freely it picks words (round thirteen: a little higher in the round that asks for other words).
 */
export async function generate(
  messages: ChatMessage[], n = 3, maxTokens = 220, thinking = false, timeoutMs = 0, temperature = 0.8,
): Promise<string[]> {
  if (await serverAI()) {
    if (!loadedModel) throw new Error('model not loaded');
    const { answers } = await askServer<{ answers: string[] }>('generate', {
      messages, n, maxTokens, thinking, timeoutMs, temperature, size: loadedModel,
    });
    return answers;
  }
  if (!engine) throw new Error('model not loaded');
  // Round twelve: past `timeoutMs` the model is stopped, and the tries come back as far as they got (WebLLM's interrupt
  // ends every try of the request). Eiri once took 38 minutes on one text.
  // Round nineteen: whichever engine is running when time is up (a restart below swaps it).
  const timer = timeoutMs > 0 ? setTimeout(() => { void engine?.interruptGenerate(); }, timeoutMs) : undefined;
  try {
    try {
      return await ask(messages, n, maxTokens, thinking, temperature);
    } catch (err) {
      // Round nineteen: the graphics card gave up partway. A fresh start of the model, then the same request once more.
      if (!gpuLost(err) || !loadedModel) throw err;
      await restartModel(`graphics card stopped: ${String((err as Error).message ?? err).slice(0, 120)}`);
      return await ask(messages, n, maxTokens, thinking, temperature);
    }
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
