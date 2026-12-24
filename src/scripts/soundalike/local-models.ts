// Round twenty-three (Deovandski, Dec 24, 2026: "Build it"): SoundAlike running on his own computer, with every model
// file kept there, so the page still works if Hugging Face or WebLLM's GitHub files ever go away.
//
// `tools/offline.ps1` (or `node tools/offline.ts download`) copies the files once into a folder of his choice and
// writes `local.json` there; `node tools/i18n.ts serve --models <folder>` serves that folder at <site>/models/. When
// the page finds models/local.json on its own site, it loads every model from there and never asks Hugging Face or
// GitHub. On the public site the file isn't there, so nothing changes. No DOM here: the tests import it too.

/** What the offline download wrote: where each AI model's files and graphics code sit, relative to models/. */
export interface LocalModels {
  /** The folder of copied Hugging Face repos, laid out as Hugging Face serves them: <repo>/resolve/main/<file>. */
  hf: string;
  /** For each WebLLM model id: its copied repo (inside `hf`) and its graphics code file. */
  mlc: Record<string, { model: string; lib: string }>;
}

/** The parts of a WebLLM model record the page changes (the rest is kept as WebLLM ships it). */
export interface ModelRecord { model: string; model_id: string; model_lib: string }

/** Checks a local.json and keeps only well-formed entries; null when it isn't one. */
export function readLocal(json: unknown): LocalModels | null {
  if (!json || typeof json !== 'object') return null;
  const j = json as { hf?: unknown; mlc?: unknown };
  if (typeof j.hf !== 'string' || !j.mlc || typeof j.mlc !== 'object') return null;
  const mlc: LocalModels['mlc'] = {};
  for (const [id, v] of Object.entries(j.mlc as Record<string, unknown>)) {
    const e = v as { model?: unknown; lib?: unknown };
    if (e && typeof e.model === 'string' && typeof e.lib === 'string') mlc[id] = { model: e.model, lib: e.lib };
  }
  return { hf: j.hf, mlc };
}

/**
 * WebLLM's model list with the copied models pointing at this computer. `modelsUrl` is the absolute address of the
 * site's models/ folder, ending in "/". Models that weren't copied keep their usual addresses (the page only offers
 * the ones it can run).
 */
export function localModelList<T extends ModelRecord>(list: readonly T[], local: LocalModels, modelsUrl: string): T[] {
  return list.map((m) => {
    const here = local.mlc[m.model_id];
    if (!here) return m;
    return { ...m, model: new URL(here.model, modelsUrl).href, model_lib: new URL(here.lib, modelsUrl).href };
  });
}

/** Where transformers.js should fetch the matching models from: the copied Hugging Face folder, ending in "/". */
export function localHfHost(local: LocalModels, modelsUrl: string): string {
  const href = new URL(local.hf, modelsUrl).href;
  return href.endsWith('/') ? href : `${href}/`;
}

/**
 * Of a Hugging Face repo's files, the ones the page needs. A WebLLM repo needs all of them (its settings, tokenizer
 * and weight shards). A transformers.js repo needs its settings and tokenizer and the one 8-bit model file the page
 * loads (onnx/model_quantized.onnx), not the dozen other builds of the same model.
 */
export function filesToCopy(repo: string, files: string[]): string[] {
  // The model card (README.md) and LICENSE are kept: they say whose model it is and under what license.
  const keep = (f: string) => !/(^|\/)\.git/.test(f);
  if (/^mlc-ai\//.test(repo)) return files.filter(keep);
  return files.filter((f) => keep(f) && (!f.includes('/') || f === 'onnx/model_quantized.onnx'));
}
