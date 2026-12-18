// Pure helpers for the sound-alike page: no DOM, no network, so `node --test` can run them.
// The page (app.ts) and the two workers do the loading; everything that decides what to say lives here.

/** One real line from the books, as src/pages/voices/[id].json.ts serves it. */
export interface Line { h: string; text: string; src: string; note: string }

/** What the site knows about a character's voice (content/characters/<id>.json plus the line bank). */
export interface Voice {
  id: string;
  name: string;
  short: string;
  adult: boolean;
  /** 0 = clean, 1 = mild, 2 = rude, 3 = swears freely. The author sets it. */
  crudeness: 0 | 1 | 2 | 3;
  /** The author's own notes from Characters.md, word for word. */
  author: { verbal: string[]; action: string[]; traits: string[] };
  /** Plain style rules written from the author's notes, for the model. */
  rules: string[];
  /** Fixed phrases the author named: [plain phrase, how the character says it]. */
  swaps: [string, string][];
  /** The author's own before/after rewrites, used as the best examples when there are any. */
  gold?: [string, string][];
  lines: Line[];
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

/** Longest input the page accepts. Short keeps the small model on track and the wait short. */
export const MAX_INPUT = 280;

const CRUDENESS = [
  'Keep it clean: no swearing.',
  'Mild words only, like "damn".',
  'Rude and blunt is fine, with some swearing.',
  'Swear freely; crude and insulting is in character.',
];

/** Cosine similarity of two vectors of the same length. The embed worker normalizes, but this doesn't rely on it. */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** The k items closest to `query`, best first, with their scores. Ties keep the original order. */
export function topK<T>(query: ArrayLike<number>, items: T[], vecs: ArrayLike<number>[], k: number): { item: T; score: number }[] {
  return items
    .map((item, i) => ({ item, score: cosine(query, vecs[i]), i }))
    .sort((x, y) => y.score - x.score || x.i - y.i)
    .slice(0, k)
    .map(({ item, score }) => ({ item, score }));
}

/** The average of some vectors: the "centre" of how a character sounds. */
export function centroid(vecs: ArrayLike<number>[]): number[] {
  if (!vecs.length) return [];
  const out = new Array<number>(vecs[0].length).fill(0);
  for (const v of vecs) for (let i = 0; i < out.length; i++) out[i] += v[i] / vecs.length;
  return out;
}

/** Of several model outputs, the one that sounds most like the character's real lines. */
export function pickCandidate(candidates: string[], candVecs: ArrayLike<number>[], centre: ArrayLike<number>): number {
  let best = 0, bestScore = -Infinity;
  candidates.forEach((c, i) => {
    if (!c.trim()) return;
    const s = cosine(candVecs[i], centre);
    if (s > bestScore) { bestScore = s; best = i; }
  });
  return best;
}

/** Applies the author's fixed phrases (case-insensitive, whole phrase) before or after the model. */
export function applySwaps(text: string, swaps: [string, string][]): string {
  let out = text;
  for (const [from, to] of swaps) {
    const re = new RegExp(`\\b${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[.!]?`, 'gi');
    out = out.replace(re, to);
  }
  return out;
}

/** Tidies what the model returns: no quote marks around it, no "Gabiro:" prefix, no thinking tags, one paragraph. */
export function cleanOutput(raw: string, voice: Pick<Voice, 'name' | 'short'>): string {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const names = [voice.short, voice.name].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  s = s.replace(new RegExp(`^(?:${names})\\s*[:\\-—]\\s*`, 'i'), '');
  s = s.split(/\n\s*\n/)[0].trim();
  const quoted = s.match(/^["“'](.*)["”']$/s);
  if (quoted) s = quoted[1].trim();
  return s;
}

export type GuardResult = { ok: true; text: string } | { ok: false; reason: 'empty' | 'too-long' | 'blocked' };

/** Does the text contain a blocked word or phrase? Whole words only, case and punctuation ignored. */
export function containsBlocked(text: string, blocked: string[]): boolean {
  const norm = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;
  const hay = norm(text);
  return blocked.some((w) => w.trim() !== '' && hay.includes(norm(w)));
}

/**
 * Checks the reader's text before any model sees it. `blocked` is a list of words or phrases that the site refuses to
 * put in a character's mouth, such as slurs; it lives in src/data/blocklist.json for the author to edit.
 */
export function guard(input: string, blocked: string[]): GuardResult {
  const text = input.replace(/\s+/g, ' ').trim();
  if (!text) return { ok: false, reason: 'empty' };
  if (text.length > MAX_INPUT) return { ok: false, reason: 'too-long' };
  if (containsBlocked(text, blocked)) return { ok: false, reason: 'blocked' };
  return { ok: true, text };
}

/**
 * The chat the model gets: a system message describing the voice, then real lines from the books as examples, then the
 * reader's text. Examples are shown as plain "rewrite → line" pairs only when they are the author's own (gold);
 * real lines from the books have no "before", so they go in the system message as a list of how the character talks.
 */
export function buildMessages(voice: Voice, examples: Line[], input: string): ChatMessage[] {
  const parts = [
    `You rewrite text so it sounds like ${voice.name}, a character from the light novel series HusbandOutWorld.`,
    `How the author describes ${voice.short}'s speech:`,
    ...voice.author.verbal.map((v) => `- ${v}`),
    `Personality: ${voice.author.traits.join(', ')}.`,
    'Style rules:',
    ...voice.rules.map((r) => `- ${r}`),
    `- ${CRUDENESS[voice.crudeness]}`,
    ...voice.swaps.map(([from, to]) => `- Say "${to}" instead of "${from}".`),
  ];
  if (examples.length) {
    parts.push(`Real lines ${voice.short} says in the books (copy the style, not the content):`);
    parts.push(...examples.map((l) => `- "${l.text}"`));
  }
  parts.push(
    'Rules for your answer:',
    '- Keep the meaning of the text. Do not add new facts, events or people.',
    '- Answer with the rewritten line only: no quote marks, no name, no explanation.',
    '- Keep it about as long as the original, one to three sentences.',
    '- Never use slurs or hateful words about real groups of people.',
  );
  if (!voice.adult) parts.push('- This character is a minor: nothing sexual, ever.');
  const msgs: ChatMessage[] = [{ role: 'system', content: parts.join('\n') }];
  for (const [before, after] of voice.gold ?? []) {
    msgs.push({ role: 'user', content: before }, { role: 'assistant', content: after });
  }
  msgs.push({ role: 'user', content: input });
  return msgs;
}

/**
 * Real lines to show the model: the ones closest to what the reader typed (same topic), topped up with the lines most
 * typical of the character (closest to their centre), so the examples teach the voice and not only the subject.
 * MiniLM ranks by topic more than by style, which is why the typical lines are mixed in.
 */
export function pickExamples(inputVec: ArrayLike<number>, lines: Line[], vecs: ArrayLike<number>[], near = 5, typical = 3): Line[] {
  const chosen = topK(inputVec, lines, vecs, near).map((x) => x.item);
  const centre = centroid(vecs);
  for (const { item } of topK(centre, lines, vecs, lines.length)) {
    if (chosen.length >= near + typical) break;
    if (!chosen.includes(item)) chosen.push(item);
  }
  return chosen;
}

/** The model sizes the page offers, smallest first. All are Qwen3.5 builds that WebLLM ships ready to run. */
export const MODELS = { small: 'Qwen3.5-0.8B', standard: 'Qwen3.5-2B', large: 'Qwen3.5-4B' } as const;
export type ModelSize = keyof typeof MODELS;

/** WebLLM's id for a size: 16-bit maths where the graphics card supports it (smaller and faster), 32-bit otherwise. */
export function modelId(size: ModelSize, shaderF16: boolean): string {
  return `${MODELS[size]}-${shaderF16 ? 'q4f16_1' : 'q4f32_1'}-MLC`;
}
