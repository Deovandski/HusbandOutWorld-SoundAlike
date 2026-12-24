// The AI model sizes the page offers. Kept apart from voice.ts so a page can read them without loading the checks.

/**
 * The model sizes the page offers, smallest first: Large, and a bigger one to switch to (Deovandski, Dec 19, 2026:
 * "only offer the Large model size ... a switch between the large model and a bigger one"). The smaller ones copied
 * the reader's text back too often. Both are Qwen3.5 builds that WebLLM ships ready to run. `mb16` and `mb32` are the
 * graphics memory WebLLM says each needs (its vram_required_MB, 16-bit and 32-bit builds, rounded up); a test checks
 * them against WebLLM's own list.
 */
export const MODELS = {
  large: { name: 'Qwen3.5-4B', mb16: 3868, mb32: 4681 },
  xl: { name: 'Qwen3.5-9B', mb16: 6434, mb32: 7545 },
} as const;
export type ModelSize = keyof typeof MODELS;

/**
 * Round twenty-five: the Ollama model for each size, when the AI runs in the local server on his own computer
 * (tools/local-ai.ts, tools/offline.ps1): Ollama's 4-bit builds of the same Qwen3.5.
 */
export const OLLAMA_MODELS: Record<ModelSize, string> = { large: 'qwen3.5:4b', xl: 'qwen3.5:9b' };
/** The size picked when the page opens. */
export const DEFAULT_SIZE: ModelSize = 'large';

/** WebLLM's id for a size: 16-bit maths where the graphics card supports it (smaller and faster), 32-bit otherwise. */
export function modelId(size: ModelSize, shaderF16: boolean): string {
  return `${MODELS[size].name}-${shaderF16 ? 'q4f16_1' : 'q4f32_1'}-MLC`;
}

/** Graphics memory a size needs, in GB with one decimal (the 16-bit build when the card has it). */
export function graphicsGb(size: ModelSize, shaderF16 = true): number {
  return Math.round((shaderF16 ? MODELS[size].mb16 : MODELS[size].mb32) / 102.4) / 10;
}
