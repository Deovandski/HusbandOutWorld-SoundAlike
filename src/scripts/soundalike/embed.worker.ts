// Turns text into vectors (all-MiniLM-L6-v2, about 23 MB, downloaded once and kept by the browser).
// The page sends { id, texts } and gets back { id, vectors } (384 numbers per text), or { id, error }.
// While the model downloads, it sends { type: 'progress', loaded, total }.
import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

// transformers.js points the ONNX runtime at jsDelivr by default. Clearing that makes it use the copy this site's
// build ships in _astro/ (ort-wasm-simd-threaded.asyncify.wasm), so the only outside download is the model itself.
const onnxWasm = env.backends.onnx?.wasm;
if (onnxWasm) onnxWasm.wasmPaths = undefined;

let extractor: Promise<FeatureExtractionPipeline> | undefined;

function load(): Promise<FeatureExtractionPipeline> {
  extractor ??= pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
    dtype: 'q8',
    progress_callback: (p: { status: string; loaded?: number; total?: number }) => {
      if (p.status === 'progress') self.postMessage({ type: 'progress', loaded: p.loaded ?? 0, total: p.total ?? 0 });
    },
  }) as Promise<FeatureExtractionPipeline>;
  return extractor;
}

self.onmessage = async (e: MessageEvent<{ id: number; texts: string[] }>) => {
  const { id, texts } = e.data;
  try {
    const run = await load();
    const out = await run(texts, { pooling: 'mean', normalize: true });
    self.postMessage({ id, vectors: out.tolist() as number[][] });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
