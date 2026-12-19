// Can this browser run the AI model? Kept apart from engines.ts so the page can ask as soon as it opens, without
// loading anything heavy.
import type { Device } from './hardware.ts';

/** What the page needs to know about the reader's graphics card. */
export interface GpuInfo { ok: boolean; shaderF16: boolean; fallback: boolean; maxBufferSize?: number }

interface Adapter {
  features: Set<string>;
  limits?: { maxBufferSize?: number };
  isFallbackAdapter?: boolean;
  info?: { isFallbackAdapter?: boolean };
}

export async function gpuInfo(): Promise<GpuInfo> {
  const none: GpuInfo = { ok: false, shaderF16: false, fallback: false };
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<Adapter | null> } }).gpu;
  if (!gpu) return none;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return none;
    return {
      ok: true,
      shaderF16: adapter.features.has('shader-f16'),
      fallback: !!(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter),
      maxBufferSize: adapter.limits?.maxBufferSize,
    };
  } catch {
    return none;
  }
}

/** Round fourteen: the graphics card plus what the browser says about the device, for the page's hardware warning. */
export async function deviceInfo(): Promise<Device> {
  const g = await gpuInfo();
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  const mobile = nav.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return {
    webgpu: g.ok, shaderF16: g.shaderF16, fallback: g.fallback, mobile,
    ...(g.maxBufferSize !== undefined ? { maxBufferSize: g.maxBufferSize } : {}),
    ...(nav.deviceMemory !== undefined ? { deviceMemory: nav.deviceMemory } : {}),
  };
}
