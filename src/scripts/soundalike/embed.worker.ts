// Turns text into vectors, downloaded once and kept by the browser: all-MiniLM-L6-v2 (about 23 MB) on English pages,
// paraphrase-multilingual-MiniLM-L12-v2 (about 120 MB) on the translated ones (EMBED_MODELS in voice.ts).
// The page sends { id, texts, model } and gets back { id, vectors } (384 numbers per text), or { id, error }.
// While the model downloads, it sends { type: 'progress', loaded, total }.
import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

// transformers.js points the ONNX runtime at jsDelivr by default. Clearing that makes it use the copy this site's
// build ships in _astro/ (ort-wasm-simd-threaded.asyncify.wasm), so the only outside download is the model itself.
const onnxWasm = env.backends.onnx?.wasm;
if (onnxWasm) onnxWasm.wasmPaths = undefined;

const extractors = new Map<string, Promise<FeatureExtractionPipeline>>();

function load(model: string): Promise<FeatureExtractionPipeline> {
  const have = extractors.get(model);
  if (have) return have;
  const extractor = pipeline('feature-extraction', model, {
    dtype: 'q8',
    progress_callback: (p: { status: string; loaded?: number; total?: number }) => {
      if (p.status === 'progress') self.postMessage({ type: 'progress', loaded: p.loaded ?? 0, total: p.total ?? 0 });
    },
  }) as Promise<FeatureExtractionPipeline>;
  extractors.set(model, extractor);
  return extractor;
}

self.onmessage = async (e: MessageEvent<{ id: number; texts: string[]; model: string; host?: string }>) => {
  const { id, texts, model, host } = e.data;
  // Round twenty-three: `host` is the site's own copy of the Hugging Face files (models/hf/), when the offline
  // download put one there; the model is then fetched from this computer and never from huggingface.co.
  if (host && env.remoteHost !== host) env.remoteHost = host;
  try {
    const run = await load(model);
    const out = await run(texts, { pooling: 'mean', normalize: true });
    self.postMessage({ id, vectors: out.tolist() as number[][] });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
