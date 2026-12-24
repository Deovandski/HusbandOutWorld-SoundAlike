// Round twenty-five (Deovandski, Dec 24, 2026): when SoundAlike runs on his own computer with the AI in the local
// server (`.\tools\offline.ps1`, which runs `node tools/i18n.ts serve --ai`), the page sends the work there instead of
// running models in the browser: no WebGPU, no download notice. On the public site api/health isn't there, so the
// page runs in the browser as before. Kept small and apart from engines.ts so the page can ask as soon as it opens.
import { url } from '../../lib/site';

/** What the local server says about itself (tools/local-ai.ts). */
export interface ServerAI {
  ok: boolean;
  /** Is Ollama, which runs the AI model, answering? */
  ollama: boolean;
  /** The page's sizes and the Ollama model for each. */
  models: Record<string, string>;
  /** Of those, the ones not pulled into Ollama yet. */
  missing: string[];
  /** Where the matching models come from: "this computer" or "huggingface.co". */
  matching: string;
}

let asked: Promise<ServerAI | null> | undefined;

/** The local server's AI, or null on the public site (asked once per visit). */
export function serverAI(): Promise<ServerAI | null> {
  return (asked ??= fetch(url('api/health'), { cache: 'no-store' })
    .then((r) => (r.ok && /json/.test(r.headers.get('content-type') ?? '') ? r.json() : null))
    .then((j: unknown) => (j && typeof j === 'object' && (j as ServerAI).ok === true ? (j as ServerAI) : null))
    .catch(() => null));
}

/** Asks the local server; throws with the server's own error when it fails. */
export async function askServer<T>(route: string, body: unknown): Promise<T> {
  const res = await fetch(url(`api/${route}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(j.error ?? `the local server answered ${res.status}`);
  return j as T;
}
