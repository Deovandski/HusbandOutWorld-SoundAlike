// Round fourteen (Deovandski, Dec 19, 2026): the page offers only the Large model and a bigger one, and puts up a
// warning when this device may not run them. Pure logic, so `npm test` can check it; gpu.ts reads the device.
import { graphicsGb, type ModelSize } from './models.ts';

/** What the page can learn about this device without downloading anything. */
export interface Device {
  /** The browser has WebGPU and a graphics card for it. */
  webgpu: boolean;
  /** The card does 16-bit maths (the smaller builds). */
  shaderF16: boolean;
  /** The "card" is software, run on the processor. */
  fallback: boolean;
  /** The biggest block of graphics memory the card hands out, in bytes. */
  maxBufferSize?: number;
  /** The device's memory in GB, as the browser rounds it (Chrome and Edge only, and never more than 8). */
  deviceMemory?: number;
  /** A phone or tablet. */
  mobile: boolean;
}

/** A reason this device may not run a model. */
export type Concern = 'no-gpu' | 'software-gpu' | 'phone' | 'memory' | 'small-blocks';

/** WebLLM asks the card for blocks of 1 GB; a card that only gives less is a weaker one (it falls back to 256 MB). */
export const BIG_BLOCK = 1 << 30;

/**
 * Why this device may not run a size, most serious first; empty when nothing says so. A device that shares its memory
 * with the graphics card needs about twice the model's graphics memory, so "memory" shows when the browser reports
 * less than that (it never reports more than 8 GB, so 8 is enough to stay quiet).
 */
export function concerns(d: Device, size: ModelSize): Concern[] {
  if (!d.webgpu) return ['no-gpu'];
  const out: Concern[] = [];
  if (d.fallback) out.push('software-gpu');
  if (d.mobile) out.push('phone');
  const want = Math.min(8, Math.ceil(graphicsGb(size, d.shaderF16) * 2));
  if (d.deviceMemory !== undefined && d.deviceMemory < want) out.push('memory');
  if (d.maxBufferSize !== undefined && d.maxBufferSize < BIG_BLOCK) out.push('small-blocks');
  return out;
}
