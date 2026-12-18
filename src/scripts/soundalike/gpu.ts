// Can this browser run the AI model? Kept apart from engines.ts so the page can ask as soon as it opens, without
// loading anything heavy.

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
