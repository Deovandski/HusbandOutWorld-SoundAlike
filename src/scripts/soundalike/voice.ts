// Pure helpers for the sound-alike page: no DOM, no network, so `node --test` can run them.
// The page (app.ts) and the two workers do the loading; everything that decides what to say lives here.

import type { ModelSize } from './models.ts';

/** One real line from the books, as src/pages/voices/[id].json.ts serves it. */
export interface Line {
  h: string; text: string; src: string; note: string;
  /** Round fifteen: the narration around the line in the book, the author's words (English lines only, from linebank). */
  scene?: string;
}

/** What the site knows about a character's voice (content/characters/<id>.json plus the line bank). */
export interface Voice {
  id: string;
  name: string;
  short: string;
  adult: boolean;
  /** 0 = clean, 1 = mild, 2 = rude, 3 = swears freely. The author sets it. */
  crudeness: 0 | 1 | 2 | 3;
  /**
   * Round seventeen: how straight to the point the character is, 0 = talks around it to 3 = blunt. The author sets it,
   * like crudeness; a card without it gets no directness rule.
   */
  directness?: 0 | 1 | 2 | 3;
  /** The author's own notes from Characters.md, word for word. */
  author: { verbal: string[]; action: string[]; traits: string[] };
  /** Plain style rules written from the author's notes, for the model. */
  rules: string[];
  /** Fixed phrases the author named: [plain phrase, how the character says it]. */
  swaps: [string, string][];
  /** The author's own before/after rewrites, used as the best examples when there are any. */
  gold?: [string, string][];
  /**
   * A spoken accent that code adds after the model, for characters whose lines are mostly sound (Sinoi slurs every word
   * together). The model then writes plain words, which a small model can keep the meaning of, and `slur()` does the
   * accent the same way every time. The model never sees these characters' book lines, because it copies them.
   */
  dialect?: Dialect;
  /** Speech habits the code keeps in check after the model, so a habit can't take over the answer. */
  tics?: Tics;
  lines: Line[];
}

export interface Tics {
  /** Most dash breaks (—) in one sentence. Eiri breaks her sentences with dashes, but the model overdoes it. */
  maxDashes?: number;
}

/** How `slur()` turns plain words into a character's accent. Built from the character's real lines. */
export interface Dialect {
  /** What goes between words inside a sentence, such as "’". */
  join: string;
  /** Whole words said differently: [plain word, how the character says it], any case. */
  words: [string, string][];
  /** Drop the "g" of words ending in "ing" ("paying" → "payin"). */
  dropIng: boolean;
  /**
   * Most words joined into one run before a space. Real speech runs a few words together, not a whole long sentence;
   * Sinoi's real lines run 2 to 8 words. Leave out to join every word of a sentence.
   */
  maxRun?: number;
  /** Plain words that start a new run when the run so far has two words or more ("but", "of", "on"). */
  breakBefore?: string[];
  /**
   * Join two words only when one of them is this short or shorter (after the accent), so only some words run
   * together ("Icon’is’th Forway city emblem"), not every one. Leave out to join any two words.
   */
  joinShort?: number;
  /**
   * Round nine: words the character says as a sentence of their own (Sinoi's "Ah’wi’do"). When the model runs one into
   * the next words ("Ah’wi’do So I have one"), it gets its own full stop.
   */
  alone?: string[];
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

/** Longest input the page accepts. Short keeps the small model on track and the wait short. */
export const MAX_INPUT = 939;

/** Round seventeen: what each directness level tells the model (Deovandski, Dec 20, 2026: "A level per character"). */
export const DIRECTNESS = [
  'Talks around the point: hints, hedges and softens before getting to it.',
  'Gets to the point gently, with a little softening first.',
  'Says the point plainly, with little padding.',
  'Blunt: says the point first, straight out, with no softening.',
];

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

/** Letters and digits only, lower case: how two texts are compared when accents and punctuation don't matter. */
function letters(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + 3 <= s.length; i++) out.add(s.slice(i, i + 3));
  return out;
}

/**
 * Did the model copy a real line instead of rewriting the reader's text? True when most of the output's letters come
 * from one line (three-letter pieces shared, accents and punctuation ignored). Short lines (under 6 letters) don't
 * count, since "Get’in." can fairly turn up in a real rewrite.
 */
export function copiesLine(output: string, lines: Pick<Line, 'text'>[], threshold = 0.5): boolean {
  const out = trigrams(letters(output));
  if (!out.size) return false;
  return lines.some(({ text }) => {
    const l = letters(text);
    if (l.length < 6) return false;
    const line = trigrams(l);
    let shared = 0;
    for (const g of line) if (out.has(g)) shared++;
    return shared / line.size >= threshold && shared / out.size >= threshold / 2;
  });
}

/**
 * Did the model hand the reader's text back almost as it was? True when nearly all of the output's three-letter pieces
 * are in the input. A rewrite in a character's voice changes the wording; a near copy only adds a word or two.
 */
export function echoesInput(output: string, input: string, threshold = 0.8): boolean {
  const out = trigrams(letters(output));
  if (out.size < 10) return false;
  const inp = trigrams(letters(input));
  let shared = 0;
  for (const g of out) if (inp.has(g)) shared++;
  return shared / out.size >= threshold;
}

/**
 * Of several model outputs, the best rewrite: it has to keep the reader's meaning first (closest to the input), and
 * sound like the character second (closest to the centre of their lines). Empty outputs, copies of a real line and
 * near copies of the reader's own text (when `input` is given) are skipped; -1 means none was usable. Scoring by the character alone used to reward plain copies of the book.
 */
export function pickCandidate(
  candidates: string[], candVecs: ArrayLike<number>[], inputVec: ArrayLike<number>, centre: ArrayLike<number> | null,
  lines: Pick<Line, 'text'>[] = [], input = '',
): number {
  let best = -1, bestScore = -Infinity;
  candidates.forEach((c, i) => {
    if (!c.trim() || copiesLine(c, lines) || (input && echoesInput(c, input))) return;
    const s = cosine(candVecs[i], inputVec) + (centre ? 0.5 * cosine(candVecs[i], centre) : 0);
    if (s > bestScore) { bestScore = s; best = i; }
  });
  return best;
}

/** Below this closeness to the reader's text, an answer has lost the meaning (MiniLM cosine, 0 to 1). A first guess. */
export const MEANING_MIN = 0.5;

/**
 * How close an answer has to sit to the centre of the character's real lines to pass the voice check: a share of how
 * close their own lines usually sit (the median). MiniLM ranks by topic as much as by style, so the bar is kept low and
 * only throws out answers that sound like nobody in particular.
 */
export function voiceBar(vecs: ArrayLike<number>[], centre: ArrayLike<number>, share = 0.6): number {
  if (!vecs.length) return 0;
  const scores = vecs.map((v) => cosine(v, centre)).sort((a, b) => a - b);
  return share * scores[Math.floor(scores.length / 2)];
}

export interface Verdict {
  /** The best usable answer, or -1 when every one was empty, a copy of a book line or a copy of the reader's text. */
  index: number;
  /** How close it is to the reader's text (meaning). */
  meaning: number;
  /** How close it is to the character's lines, or null for a character whose accent is added afterwards. */
  voice: number | null;
  /** It keeps the meaning and sounds enough like the character to show without trying again. */
  ok: boolean;
}

/**
 * The voice check: picks the best answer (pickCandidate) and says whether it is good enough to show, or whether the
 * page should ask the model for more tries. `centre` is null for a character with an accent (their plain-word answer
 * can't be compared with their accented lines), so only the meaning is checked for them.
 */
export function judge(
  candidates: string[], candVecs: ArrayLike<number>[], inputVec: ArrayLike<number>, centre: ArrayLike<number> | null,
  lines: Pick<Line, 'text'>[], input: string, bar: number, meaningMin = MEANING_MIN,
): Verdict {
  let index = pickCandidate(candidates, candVecs, inputVec, centre, lines, input);
  // Round twelve: when every try only hands the reader's words back, one that adds a sound of the character's ("Fuck! I
  // don't let it happen!") may still be used, but it never passes, so the model gets another round first.
  if (index < 0 && input) {
    const voiced = voicedCopy(candidates, candVecs, inputVec, lines, input);
    if (voiced >= 0) return { index: voiced, meaning: cosine(candVecs[voiced], inputVec), voice: centre ? cosine(candVecs[voiced], centre) : null, ok: false };
  }
  if (index < 0) return { index, meaning: 0, voice: null, ok: false };
  const meaning = cosine(candVecs[index], inputVec);
  const voice = centre ? cosine(candVecs[index], centre) : null;
  return { index, meaning, voice, ok: meaning >= meaningMin && (voice === null || voice >= bar) };
}

/** The highest crudeness the reader may pick: any level for an adult, at most "mild" for a child. */
export function maxCrudeness(voice: Pick<Voice, 'adult'>): 0 | 1 | 2 | 3 {
  return voice.adult ? 3 : 1;
}

/**
 * Says plain words in a character's accent: drops sounds the way their real lines do and joins the words of each
 * sentence with `join`. Punctuation, line breaks and words that already carry the accent (Ah’wi’do) are kept.
 * The same text always gives the same result.
 */
export function slur(text: string, d: Dialect): string {
  const map = new Map(d.words.map(([a, b]) => [a.toLowerCase(), b]));
  const say = (w: string): string => {
    if (/[’']/.test(w.slice(1, -1))) return w; // already in the accent, or a contraction like can't
    const lower = w.toLowerCase();
    // Round nine: "I" is always a capital, also when the model wrote "i".
    if (lower === 'i') return 'I';
    let out = map.get(lower);
    if (out === undefined) {
      out = w;
      if (d.dropIng && lower.length > 4 && lower.endsWith('ing')) out = out.slice(0, -1);
    } else return out; // a word the accent changes is an everyday word: small, unless it starts a sentence (below)
    // Keep a capital where the plain word had one (the start of a sentence, a name).
    if (w[0] !== w[0].toLowerCase() && out) out = out[0].toUpperCase() + out.slice(1);
    return out;
  };
  const breaks = new Set((d.breakBefore ?? []).map((w) => w.toLowerCase()));
  /** How many letters a word has once it's said in the accent ("the" → "th" is 2). */
  const sayLen = (tok: string): number => {
    const w = tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    return w ? say(w).replace(/[^\p{L}\p{N}]/gu, '').length : 99;
  };
  const max = d.maxRun ?? Infinity;
  const alone = new Set((d.alone ?? []).map((a) => a.toLowerCase().replace(/'/g, '’')));
  const tokens = text.trim().split(/(\s+)/);
  let run = 0; // words in the run so far
  let sentenceStart = true;
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (/^\s+$/.test(tok)) {
      const prev = tokens[i - 1] ?? '';
      const next = (tokens[i + 1] ?? '').toLowerCase().replace(/[^\p{L}’']/gu, '');
      if (tok.includes('\n') || /[.!?…:;]["”’)]*$/.test(prev)) { out.push(tok); run = 0; sentenceStart = true; continue; }
      // A comma, a long run, or a word that starts a new phrase: a space, like a breath. Otherwise the words run on.
      const short = d.joinShort === undefined
        || Math.min(sayLen(prev), sayLen(tokens[i + 1] ?? '')) <= d.joinShort;
      if (/,$/.test(prev) || run >= max || (run >= 2 && breaks.has(next)) || !short) { out.push(' '); run = 0; continue; }
      out.push(d.join);
      continue;
    }
    const m = tok.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}’']*[\p{L}\p{N}])?(.*)$/u);
    if (!m || !m[2]) { out.push(tok); continue; }
    let word = say(m[2]);
    if (alone.has(m[2].toLowerCase().replace(/'/g, '’'))) {
      // A word said on its own ends the sentence before it, and its own.
      const last = out.length - 1 - [...out].reverse().findIndex((o) => !/^\s*$/.test(o) && o !== d.join);
      if (last < out.length && last >= 0 && !/[.!?…]["”’)]*$/.test(out[last])) {
        out[last] = out[last].replace(/[,;:]?$/, '.');
        // The joins since the start of this word's run are spaces again: the sentence ended.
        if (out.length - 1 > last) out.splice(last + 1, out.length - 1 - last, ' ');
        else out.push(' ');
        sentenceStart = true;
      }
      if (!/[.!?…]/.test(m[3])) {
        const rest = m[3].replace(/^[,;:]/, '');
        tokens[i] = `${m[1]}${m[2]}.${rest}`;
        m[3] = `.${rest}`;
      }
    }
    // Each sentence starts with a capital, as in the books, even when the model wrote it in lower case.
    if (sentenceStart && word) word = word[0].toUpperCase() + word.slice(1);
    sentenceStart = false;
    run++;
    out.push(m[1] + word + m[3]);
  }
  return out.join('');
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

/**
 * Tidies what is left of an answer after the checks: stray double quote marks (the model is told not to quote, so when
 * the reader's text has none, every one is a leftover from a dropped sentence), the same mark twice in a row ("! !"),
 * spaces before a mark, and a line that is only marks. Returns "" when no word is left, so the page shows an error
 * instead of an empty or garbled answer.
 */
export function tidy(answer: string, input: string): string {
  let s = answer;
  if (!/["“”„«»]/.test(input)) s = s.replace(/["“”„«»]/g, '');
  // Spaces are tidied, line breaks are kept: a title and the reader's paragraphs stay on their own lines.
  s = s
    .replace(/([!?.。！？])(?:[^\S\n]*\1)+/g, '$1')
    .replace(/[^\S\n]+([!?.,;:。！？、，])/g, '$1')
    .replace(/[^\S\n]{2,}/g, ' ')
    .replace(/[^\S\n]*\n[^\S\n]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return /[\p{L}\p{N}]/u.test(s) ? s : '';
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
 * A character with a `dialect` gets no book lines at all: the model writes plain words and `slur()` adds the accent.
 */
export function buildMessages(
  voice: Voice, examples: Line[], input: string, crudeness: number = voice.crudeness, lang = 'en', mode: Mode = 'rewrite',
  around: Around = {}, story = false, keepNames: string[] = [], inStory = false,
): ChatMessage[] {
  const level = Math.max(0, Math.min(maxCrudeness(voice), Math.round(crudeness)));
  const parts = [
    mode === 'reply'
      ? `You are ${voice.name}, a character from the light novel series HusbandOutWorld, answering what someone just said to you.`
      : `You rewrite text so it sounds like ${voice.name}, a character from the light novel series HusbandOutWorld.`,
    `How the author describes ${voice.short}'s speech:`,
    ...voice.author.verbal.map((v) => `- ${v}`),
    `Personality: ${voice.author.traits.join(', ')}.`,
    // Round fifteen: the author's notes on how the character acts, word for word.
    ...(voice.author.action.length ? [`How the author describes ${voice.short}'s actions:`, ...voice.author.action.map((a) => `- ${a}`)] : []),
    'Style rules:',
    ...voice.rules.map((r) => `- ${r}`),
    `- ${CRUDENESS[level]}`,
    ...(voice.directness !== undefined ? [`- ${DIRECTNESS[Math.max(0, Math.min(3, voice.directness))]}`] : []),
    ...voice.swaps.map(([from, to]) => `- Say "${to}" instead of "${from}".`),
  ];
  if (voice.dialect) {
    parts.push(
      `Write in plain, simple English words. Do not spell out ${voice.short}'s accent and do not join words with`
        + ' apostrophes: another step adds the accent after you.',
    );
  } else if (examples.length) {
    parts.push(lang === 'en'
      ? `Real lines ${voice.short} says in the books. They show how ${voice.short} talks; never repeat them:`
      : `Real lines ${voice.short} says in the ${languageName(lang)} translation of the books. They show how ${voice.short} talks; never repeat them:`);
    // Round fifteen: an English line comes with a bit of the scene it is from, so the model sees when and how it is said.
    const scenes = lang === 'en' && examples.some((l) => l.scene);
    if (scenes) parts.push('After each line, in brackets, is a bit of the scene it comes from in the books.');
    parts.push(...examples.map((l) => `- "${l.text}"${scenes && l.scene ? ` (${l.scene})` : ''}`));
  }
  if (mode === 'reply') {
    parts.push(
      'Rules for your answer:',
      `- The user sends a text, as if they had just said it to ${voice.short}. Think about what it says and how ${voice.short} feels about it, then write ${voice.short}'s reply to it.`,
      `- Reply to what the text actually says, in ${voice.short}'s own words and attitude. Do not repeat the text back.`,
      '- Do not add new facts or events about the world, and use only the people, places and things named in the text. Do not bring in anyone or anything else from the books.',
      lang === 'en'
        ? '- Answer in English.'
        : `- Answer in the same language as the user's text (on this page, most likely ${languageName(lang)}).`,
      '- Answer with the reply only: no quote marks, no name, no explanation.',
      '- Keep it short, no longer than the text. Say each thing once: never repeat a sentence.',
      '- If you mention a token like [L1], keep it exactly as it is: each stands for a link.',
      '- The text may stop in the middle of a word or a sentence. Answer what is there, and never say that it is cut off or unfinished.',
      '- Never use slurs or hateful words about real groups of people.',
      '- Never make sexual claims or jokes about real people named in the text.',
    );
    if (!voice.adult) parts.push('- This character is a minor: nothing sexual, ever.');
    // The author's gold examples are rewrites, not replies, so they aren't shown here.
    return [{ role: 'system', content: parts.join('\n') }, { role: 'user', content: asReply(input) }];
  }
  parts.push(
    'Rules for your answer:',
    '- The user sends a text. Say that same text the way this character would, as if it were their own words.',
    // Round fourteen (Deovandski, Dec 19, 2026): a character may sum the text up, if that's how they talk. A character
    // with an accent still says every point in plain words, since the accent is what makes it theirs.
    ...(voice.dialect
      ? ['- Keep every main point of the text, including who did it and when. Do not add new facts, events or people.']
      : [
        '- Keep the main point of the text and every name in it. Do not add new facts, events or people.',
        `- If ${voice.short} would say it in fewer words, sum it up the way ${voice.short} would. Never hand the text back as it was.`,
      ]),
    '- Change the wording into the character\'s own words. Do not hand back the original sentences with a word added.',
    '- Statements stay statements. Do not turn them into questions, and do not add questions, replies or comments.',
    lang === 'en'
      ? '- Answer in English.'
      : `- Answer in the same language as the user's text (on this page, most likely ${languageName(lang)}).`,
    '- Answer with the rewritten line only: no quote marks, no name, no explanation.',
    '- Never make it longer than the original. Say each thing once: never repeat a sentence.',
    '- Speak as the writer of the text. Keep its point of view: "I" stays "I" and "we" stays "we". Do not answer the text or talk back to whoever wrote it.',
    // Round fifteen: Neferteri told past events with "shall" ("she shall immediately shove the brew flask").
    '- Keep the tense of the text: what already happened stays in the past, and never turn it into "shall" or "will".',
    '- Keep every token like [L1] exactly as it is, in the right place: each stands for a link.',
    '- Use only the people, places and things named in the text. Do not bring in anyone or anything else from the books.',
    '- The text may stop in the middle of a word or a sentence. Rewrite only what is there, and never say that it is cut off or unfinished.',
    '- Never use slurs or hateful words about real groups of people.',
    '- Never make sexual claims or jokes about real people named in the text.',
  );
  // Round nine: the text is one part of a longer one, so the model sees its neighbours and rewrites instead of replying.
  // Round twelve: a story about other people stays told about them (Nina wrote "I gave Maiara a win").
  // Round sixteen: a character who is in the story (Eori in the fruit fight) may tell their own part as I.
  if (story && inStory) {
    parts.push(`- The text tells a story that ${voice.short} is in. ${voice.short} may tell their own part as I, me and my; everyone else keeps their name and he, she or they.`);
  } else if (story) {
    parts.push('- The text tells a story about other people. Keep telling it that way, with their names and he, she or they: never turn it into I, me, my or we.');
  }
  // Round sixteen: the model is told the names to keep (lost names threw out 247 tries in the Large smoke test).
  if (keepNames.length) {
    parts.push(`- Keep ${keepNames.length === 1 ? 'this name' : 'these names'} in the rewrite, spelled as in the text: ${keepNames.join(', ')}.`);
  }
  if (around.before || around.after) {
    parts.push('- The user also shows the sentences just before and after the text. They are only there so you know what the text is about: rewrite only the text marked "Rewrite only this", and never answer it, reply to it or rewrite the sentences around it.');
  }
  if (!voice.adult) parts.push('- This character is a minor: nothing sexual, ever.');
  const msgs: ChatMessage[] = [{ role: 'system', content: parts.join('\n') }];
  for (const [before, after] of voice.gold ?? []) {
    msgs.push({ role: 'user', content: asTask(before) }, { role: 'assistant', content: after });
  }
  msgs.push({ role: 'user', content: asTask(input, around) });
  return msgs;
}

/** The English names of the site's languages, for the model's instructions. Variants match the site's translations. */
export const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', zh: 'Simplified Chinese', ja: 'Japanese', pt: 'Brazilian Portuguese', es: 'Spanish (Spain)', ar: 'Arabic',
  ko: 'Korean', ms: 'Malay', th: 'Thai', de: 'German', vi: 'Vietnamese', it: 'Italian', fr: 'French', hi: 'Hindi',
  id: 'Indonesian',
};
export const languageName = (lang: string): string => LANGUAGE_NAMES[lang] ?? 'English';

/** The site's language code for an <html lang> value: "zh-Hans" → "zh", "pt-BR" → "pt", "" → "en". */
export function siteLang(htmlLang: string): string {
  const code = (htmlLang || 'en').toLowerCase().split('-')[0];
  return code in LANGUAGE_NAMES ? code : 'en';
}

/** Fewest translated lines a character needs before the page uses them instead of the English ones. */
export const MIN_TRANSLATED = 5;

/**
 * A character as the page uses them in another language: the same voice card, with their real lines swapped for the
 * same lines from that translation of the books (matched by hash; a line with no translation is left out). The accent
 * step and the English phrase swaps are English-only, so they are dropped: the translated lines already carry the
 * accent the translators gave the character. With fewer than MIN_TRANSLATED translated lines, the English voice is
 * kept as it is.
 */
export function inLanguage<V extends Voice>(voice: V, translated: { h: string; text: string }[]): V {
  const byHash = new Map(translated.map((l) => [l.h, l.text]));
  // The scene notes are English, so a translated line goes without one.
  const lines = voice.lines.filter((l) => byHash.has(l.h)).map((l) => ({ ...l, text: byHash.get(l.h)!, scene: undefined }));
  if (lines.length < MIN_TRANSLATED) return voice;
  const out: V = { ...voice, lines, swaps: [] };
  delete out.dialect;
  return out;
}

/** The embedding model for a page language: the small English one, or a multilingual one for every other language. */
export const EMBED_MODELS = {
  en: 'Xenova/all-MiniLM-L6-v2',
  multi: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
} as const;
export const embedModelFor = (lang: string): string => (lang === 'en' ? EMBED_MODELS.en : EMBED_MODELS.multi);

/** The user turn: says plainly that the text is something to rewrite, so the model doesn't answer or reply to it. */
export function asTask(text: string, around: Around = {}): string {
  if (!around.before && !around.after) return `Rewrite this text:\n\n${text}`;
  return [
    around.before ? `Just before it (do not rewrite): ${around.before}` : '',
    around.after ? `Just after it (do not rewrite): ${around.after}` : '',
    `Rewrite only this:\n\n${text}`,
  ].filter(Boolean).join('\n\n');
}

/** The reader's sentences around the part being written (round nine), shown to the model so it knows what the part is about. */
export interface Around { before?: string; after?: string }

/** How long a neighbour may be when shown to the model, in characters; a longer one is cut at a word. A first guess. */
export const AROUND_MAX = 200;

/** The neighbours of part `i`, each cut to `AROUND_MAX` characters (the end of the one before, the start of the one after). */
export function around(parts: string[], i: number, max = AROUND_MAX): Around {
  const cut = (t: string, fromEnd: boolean): string => {
    if (t.length <= max) return t;
    if (fromEnd) { const s = t.slice(t.length - max); return `…${s.slice(s.indexOf(' ') + 1)}`; }
    const s = t.slice(0, max); return `${s.slice(0, s.lastIndexOf(' '))}…`;
  };
  return {
    ...(i > 0 ? { before: cut(parts[i - 1], true) } : {}),
    ...(i < parts.length - 1 ? { after: cut(parts[i + 1], false) } : {}),
  };
}

/**
 * Round nine: when the tries of a round only hand the reader's text back, the next round shows the model one of them
 * and asks again for the character's own words (a plain copy is never used, so the part would stay as written).
 */
export function askAgainAfterEcho(messages: ChatMessage[], echoed: string, voice: Pick<Voice, 'short'>): ChatMessage[] {
  return [
    ...messages,
    { role: 'assistant', content: echoed },
    { role: 'user', content: `That hands the text back almost word for word. Say the same thing the way ${voice.short} would, in ${voice.short}'s own words, and keep every point.` },
  ];
}

/** The reader's text as the model gets it in the Think-Alike Experiment: something said to the character. */
export function asReply(text: string): string {
  return `Someone says this to you. Reply in character:\n\n${text}`;
}

/**
 * What a run asks for. `rewrite`: the character says the reader's text as their own words (thinking off).
 * `reply`: the Think-Alike Experiment, where the model thinks first and the character answers the text.
 */
export type Mode = 'rewrite' | 'reply';

/** How close a reply has to stay to the reader's text: it answers it, so it shares the topic but not the wording. */
export const REPLY_MEANING_MIN = 0.2;

/** Most new tokens in the Think-Alike Experiment: the thinking comes first and counts too. */
export function maxTokensForReply(input: string): number {
  return Math.min(2000, maxTokensFor(input) + 800);
}

/**
 * Splits what the model returns into its thinking (between <think> and </think>) and its answer. A thought that never
 * closed (the model ran out of room) leaves no answer.
 */
export function splitThinking(raw: string): { thought: string; answer: string } {
  const closed = raw.match(/<think>([\s\S]*?)<\/think>([\s\S]*)$/);
  if (closed) return { thought: closed[1].trim(), answer: closed[2].trim() };
  const open = raw.match(/<think>([\s\S]*)$/);
  if (open) return { thought: open[1].trim(), answer: '' };
  return { thought: '', answer: raw.trim() };
}

/**
 * Real lines to show the model: the ones closest to what the reader typed (same topic), topped up with the lines most
 * typical of the character (closest to their centre), so the examples teach the voice and not only the subject.
 * MiniLM ranks by topic more than by style, which is why the typical lines are mixed in.
 */
export function pickExamples(inputVec: ArrayLike<number>, lines: Line[], vecs: ArrayLike<number>[], near = 8, typical = 6): Line[] {
  const chosen = topK(inputVec, lines, vecs, near).map((x) => x.item);
  const centre = centroid(vecs);
  for (const { item } of topK(centre, lines, vecs, lines.length)) {
    if (chosen.length >= near + typical) break;
    if (!chosen.includes(item)) chosen.push(item);
  }
  return chosen;
}

// The model sizes live in models.ts (small, so the page's hardware check can read them without this file).
export { MODELS, DEFAULT_SIZE, modelId, graphicsGb, type ModelSize } from './models.ts';

// ---- Keeping the answer to the reader's text -------------------------------------------------------------------------

/** Splits text into sentences, keeping each one's end marks and closing quotes. Works for the site's languages. */
export function sentences(text: string): string[] {
  const out = text.match(/[^.!?…。！？]+(?:[.!?…。！？]+["”’」』)\]]*|$)/gu) ?? [];
  return out.map((s) => s.trim()).filter(Boolean);
}

/** How a list of sentences is put back together: with spaces, except in Chinese and Japanese. */
export function joinSentences(list: string[]): string {
  return list.reduce((acc, s) => (!acc ? s : /[。！？」』]$/.test(acc) ? acc + s : `${acc} ${s}`), '');
}

/** Story names, each with its spellings in every language (src/data/names.json, made by tools/linebank.ts). */
export type NameGroup = string[];

/** Is this spelling of a name in the text? Latin-script names match whole words in any case; others match as written. */
export function hasName(text: string, spelling: string): boolean {
  if (/^[\p{Script=Latin}\p{N}\s'’.-]+$/u.test(spelling)) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');
    return re.test(text);
  }
  return text.includes(spelling);
}

/** The name groups the reader's text mentions (any spelling). */
export function namesIn(text: string, groups: NameGroup[]): Set<NameGroup> {
  return new Set(groups.filter((g) => g.some((s) => hasName(text, s))));
}

/** Does a sentence name someone or something from the story that the reader's text doesn't? */
export function bringsInNames(sentence: string, groups: NameGroup[], inInput: Set<NameGroup>): boolean {
  return groups.some((g) => !inInput.has(g) && g.some((s) => hasName(sentence, s)));
}

/** A sentence that only talks about the reader's text being cut off (the model's comment, not a rewrite). */
const CUT_OFF = /\b(cut off|cuts off|got cut|was cut|incomplete|unfinished|trail(s|ed)? off)\b/i;

/** Below this closeness to every part of the reader's text, a sentence is something the model made up. A first guess. */
export const DRIFT_MIN = 0.3;

/**
 * Keeps an answer to what the reader wrote: drops each sentence that brings in story names the reader didn't use,
 * comments that the text was cut off, or (when `scores` is given, one per sentence: its closeness to the reader's
 * text) doesn't match any part of it. Very short sentences ("Ack.", "FUCK!") are the character's own colour and only
 * get the name check. Then cuts the answer at about the reader's length (`ratio`), at a sentence end, keeping at
 * least one sentence. Returns "" when nothing is left.
 */
export function keepToInput(
  answer: string, input: string, groups: NameGroup[], scores?: number[], ratio = 1.25,
): string {
  const inInput = namesIn(input, groups);
  const commentsAllowed = CUT_OFF.test(input);
  const kept = sentences(answer).filter((s, i) => {
    if (bringsInNames(s, groups, inInput)) return false;
    if (!commentsAllowed && CUT_OFF.test(s)) return false;
    const short = s.split(/\s+/).length <= 3 && s.length <= 24;
    return short || !scores || scores[i] >= DRIFT_MIN;
  });
  const limit = Math.max(40, Math.ceil(input.length * ratio));
  const out: string[] = [];
  for (const s of kept) {
    if (out.length && joinSentences([...out, s]).length > limit) break;
    out.push(s);
  }
  return joinSentences(out);
}

/** Takes story names out of a book line before the model sees it, so it copies the style and not the story. */
export function stripNames(text: string, groups: NameGroup[]): string {
  let out = text;
  for (const g of groups) {
    for (const s of [...g].sort((a, b) => b.length - a.length)) {
      if (!hasName(out, s)) continue;
      const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = /^[\p{Script=Latin}\p{N}\s'’.-]+$/u.test(s)
        ? out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?:[’']s)?(?![\\p{L}\\p{N}])`, 'giu'), '')
        : out.split(s).join('');
    }
  }
  return out
    .replace(/\s+([,.!?;:…])/g, '$1')
    .replace(/([,、，]\s*){2,}/g, '$1')
    .replace(/^[\s,、，—-]+/, '')
    .replace(/[\s,、，]+([.!?…。！？])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Keeps a character's dash breaks to `max` per sentence: a dash at the start of a sentence is dropped, a double dash
 * becomes one, and each break past the limit becomes a comma.
 */
export function limitDashes(text: string, max: number): string {
  const tidy = text.replace(/[—–]{2,}/g, '—').replace(/([.!?…])\s*[—–]\s*/g, '$1 ');
  return joinSentences(sentences(tidy).map((s) => {
    let seen = 0;
    return s.replace(/\s*[—–]\s*/g, (m, offset: number) => {
      if (offset === 0) return ''; // a dash before the first word adds a pause, not a break: dropped
      seen++;
      if (seen <= max) return '—';
      // Round eight: past the limit, a break after a bit of one or two words just goes on ("across— the world" becomes
      // "across the world"); after a longer bit it becomes a comma.
      const before = s.slice(0, offset).split(/[—–,]/).pop() ?? '';
      return before.trim().split(/\s+/).filter(Boolean).length <= 2 ? ' ' : ', ';
    }).replace(/,\s*,/g, ',').replace(/,\s*([.!?…])/g, '$1');
  }));
}

/** Most new tokens to let the model write: room for a rewrite as long as the reader's text, and no more. */
export function maxTokensFor(input: string): number {
  return Math.min(1200, 80 + Math.ceil(input.length * 1.2));
}

// ---- Round two of checks on each sentence (Deovandski, Dec 18, 2026: "Send them all") --------------------------------

/** Two sentences say the same thing over again: the same letters, or nearly all of the shorter one's pieces shared. */
function repeats(a: string, b: string): boolean {
  const la = letters(a), lb = letters(b);
  if (!la || !lb) return false;
  if (la === lb) return true;
  const ga = trigrams(la), gb = trigrams(lb);
  const small = ga.size <= gb.size ? ga : gb, big = small === ga ? gb : ga;
  if (small.size < 4) return false;
  let shared = 0;
  for (const g of small) if (big.has(g)) shared++;
  return shared / small.size >= 0.85;
}

/** The answer up to its first sentence that repeats an earlier one: a model stuck in a loop stops there. */
export function stopLoops(answer: string): string {
  const out: string[] = [];
  for (const s of sentences(answer)) {
    if (out.some((o) => repeats(o, s))) break;
    out.push(s);
  }
  return joinSentences(out);
}

/** Is this sentence nearly one of the reader's own, handed back? Checked per sentence, not only for the whole answer. */
export function copiesInputSentence(sentence: string, input: string, threshold = 0.8): boolean {
  if (letters(sentence).length < 12) return false;
  const out = trigrams(letters(sentence));
  return [input, ...sentences(input)].some((part) => {
    const inp = trigrams(letters(part));
    let shared = 0;
    for (const g of out) if (inp.has(g)) shared++;
    return shared / out.size >= threshold;
  });
}

/**
 * Is this sentence a line from the books (or one sentence of a line)? Unlike `copiesLine`, short lines count too
 * ("Open your eyes.", "Fuck off."), since those slipped through. A one-word sound ("Ack.", "Tsk!") is the character's
 * colour and is kept.
 */
export function isBookLine(sentence: string, lines: Pick<Line, 'text'>[], threshold = 0.8): boolean {
  if (sentence.trim().split(/\s+/).length < 2) return false;
  const l = letters(sentence);
  if (l.length < 4) return false;
  const out = trigrams(l);
  return lines.some(({ text }) => [text, ...sentences(text)].some((part) => {
    const p = letters(part);
    if (p === l) return true;
    if (p.length < 4 || Math.abs(p.length - l.length) > Math.max(l.length, p.length) / 3) return false;
    const g = trigrams(p);
    let shared = 0;
    for (const t of out) if (g.has(t)) shared++;
    return shared / Math.max(out.size, g.size) >= threshold;
  }));
}

/** Drops sentences that hand back one of the reader's sentences or repeat a book line, and stops at a loop. */
export function dropCopies(answer: string, input: string, lines: Pick<Line, 'text'>[]): string {
  return joinSentences(sentences(stopLoops(answer))
    .filter((s) => !copiesInputSentence(s, input) && !isBookLine(s, lines)));
}

const FIRST = /\b(i|i'm|i’m|i've|i’ve|i'll|i’ll|i'd|i’d|me|my|mine|myself|we|we're|we’re|we've|we’ve|us|our|ours)\b/gi;
const SECOND = /\b(you|you're|you’re|you've|you’ve|you'll|you’ll|your|yours|yourself|ya)\b/gi;
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;

/**
 * Did the character talk back to the writer instead of saying the text as their own? True (English only) when the
 * text speaks as "I" or "we", and the answer says "you" more often than the text does while it says "you" more than
 * "I" or has dropped most of its "I". Checked one sentence at a time, so a single new "you" counts ("Just go challenge
 * yourself", Deovandski, Dec 18, 2026: round five).
 */
export function flipsSpeaker(answer: string, input: string, lang = 'en'): boolean {
  if (lang !== 'en') return false;
  const inFirst = count(input, FIRST), inSecond = count(input, SECOND);
  if (inFirst === 0) return false;
  // Round eighteen: "you know" and the like don't speak to the reader, and a summary with fewer I's than the reader's
  // text only talks back when it also says "you" more than once (Aurora's "You know I've always felt like a tool").
  const outFirst = count(answer, FIRST), outSecond = count(answer.replace(KEEP_YOU, ' '), SECOND);
  return outSecond > inSecond && (outSecond > outFirst || (outSecond >= 2 && outFirst < Math.ceil(inFirst / 2)));
}

/** How much of the reader's text an answer covers: the share of their sentences that some sentence of it matches. */
export function coverage(partVecs: ArrayLike<number>[], answerVecs: ArrayLike<number>[], min = COVER_MIN): number {
  if (!partVecs.length) return 1;
  if (!answerVecs.length) return 0;
  const covered = partVecs.filter((p) => Math.max(...answerVecs.map((a) => cosine(a, p))) >= min).length;
  return covered / partVecs.length;
}

/** Closeness at which a sentence of the answer counts as carrying one of the reader's sentences. A first guess. */
export const COVER_MIN = 0.4;
/** Share of the reader's sentences an answer has to carry to pass. A first guess. */
export const COVER_SHARE = 0.75;

/**
 * Links pass through the model untouched: they become [L1], [L2] … for the model, and `restore` puts them back. Keeps
 * "demo.123x.example.com" from turning into "demo. 123x. example. com". Only links: names like JIRA and #Dynamics stay
 * plain words the model can use (Deovandski, Dec 18, 2026: the voice fixes), since it copied their tokens or dropped
 * whole tries.
 */
export function protect(text: string): { text: string; kept: string[] } {
  const kept: string[] = [];
  const re = /(?:https?:\/\/|www\.)[^\s<>"]*[^\s<>".,;:!?)\]]|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|app|ai|co|gov|edu|info)(?:\/[^\s<>"]*[^\s<>".,;:!?)\]])?\b/gu;
  const out = text.replace(re, (m) => {
    let i = kept.indexOf(m);
    if (i < 0) { kept.push(m); i = kept.length - 1; }
    return `[L${i + 1}]`;
  });
  return { text: out, kept };
}

/**
 * Puts the protected pieces back; a mangled token ("[ L1 ]") is still found, and with `bare` so is one the model wrote
 * without its brackets ("L1"). Leave `bare` off when the reader's own text has words like "L2". With `unjoin`, for a
 * character whose accent joins words with apostrophes, a piece is set apart again ("on’[L1]" becomes "on https://…").
 */
export function restore(text: string, kept: string[], unjoin = false, bare = true): string {
  let out = text;
  if (unjoin) {
    out = out
      .replace(/([\p{L}\p{N}])[’'](?=\[\s*L\s*\d+\s*\])/gu, '$1 ')
      .replace(/(\[\s*L\s*\d+\s*\])[’'](?=[\p{L}\p{N}])/gu, '$1 ');
  }
  out = out.replace(/\[\s*L\s*(\d+)\s*\]/g, (m, n: string) => kept[Number(n) - 1] ?? m);
  return bare && kept.length ? out.replace(/\bL(\d+)\b/g, (m, n: string) => kept[Number(n) - 1] ?? m) : out;
}

/** The picker's value for "every character, one after another". */
export const ALL = 'all';

/** Which characters a run writes for: the one picked, or every one (in the picker's order) for "All". */
export function runOrder(picked: string, ids: readonly string[]): string[] {
  if (picked === ALL) return [...ids];
  return ids.includes(picked) ? [picked] : [];
}

// ---- Voice fixes (Deovandski, Dec 18, 2026: "Your 4 voice fixes + do the all option as well") ------------------------

/**
 * One try at a part of the reader's text, for picking the one to show: `ok` passed the checks, `covered` is the share
 * of the reader's text it carries, `meaning` its closeness to it.
 */
export interface Scored { ok: boolean; covered: number; meaning: number }

/**
 * Whether try `a` is better to show than `b`: one that passes beats one that doesn't; when neither passes, the one that
 * covers more of the reader's text wins, then the one closer in meaning. Never the shortest just for being short.
 */
export function better(a: Scored, b: Scored | undefined): boolean {
  if (!b) return true;
  if (a.ok !== b.ok) return a.ok;
  if (a.covered !== b.covered) return a.covered > b.covered;
  return a.meaning > b.meaning;
}

/** The usable try closest in meaning, for when none passes: -1 when every one was empty. */
export function closestInMeaning(candidates: string[], candVecs: ArrayLike<number>[], inputVec: ArrayLike<number>): number {
  let best = -1, bestScore = -Infinity;
  candidates.forEach((c, i) => {
    if (!c.trim()) return;
    const s = cosine(candVecs[i], inputVec);
    if (s > bestScore) { bestScore = s; best = i; }
  });
  return best;
}

/**
 * Below this many real lines (in the page's language), a character's voice score swings too much to judge by: the
 * score is still worked out and logged, but only the meaning has to pass. Aurora has 7 and Kaiana 9.
 */
export const THIN_LINES = 10;

/** Whether a character has too few real lines for the voice score to count. */
export const isThin = (lineCount: number): boolean => lineCount < THIN_LINES;

// ---- Round five (Deovandski, Dec 18, 2026: "Send all six") -----------------------------------------------------------

const LINK = /\[\s*L\s*(\d+)\s*\]/g;

/** The numbers of the links set aside in a piece of the reader's text ("[L1]" gives "1"). */
export function linksIn(piece: string): string[] {
  return [...new Set([...piece.matchAll(LINK)].map((m) => m[1]))];
}

/** The links of `piece` that an answer lost. With `bare`, a plain "L1" counts as kept, as `restore` puts it back too. */
export function missingLinks(answer: string, piece: string, bare = true): string[] {
  const has = new Set([...answer.matchAll(LINK)].map((m) => m[1]));
  if (bare) for (const m of answer.matchAll(/\bL(\d+)\b/g)) has.add(m[1]);
  return linksIn(piece).filter((n) => !has.has(n));
}

/** Puts links at the end of one sentence, before its end mark. */
function linksAtEnd(sentence: string, tokens: string): string {
  const m = sentence.match(/^([\s\S]*?)([.!?…。！？]+["”’」』)\]]*)?\s*$/u);
  const body = (m?.[1] ?? sentence).trimEnd(), end = m?.[2] ?? '';
  return `${body}${body ? ' ' : ''}${tokens}${end}`;
}

/** A whole word (or two) in a text, any case: where it starts and ends, or undefined. Latin letters only. */
function findWords(text: string, words: string): { start: number; end: number } | undefined {
  if (!words) return undefined;
  const re = new RegExp(`(?<![\\p{L}\\p{N}'’])${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}'’])`, 'iu');
  const m = re.exec(text);
  return m ? { start: m.index, end: m.index + m[0].length } : undefined;
}

/**
 * Puts lost links back, so the reader's link is never dropped. Given the reader's `piece`, each link goes where it sat
 * there: after the words before it ("chatbot for [L1]"), or else before the word after it; when the answer has neither,
 * at the end of its longest sentence ("Tsk." is no place for a link). Without `piece`, at the end of the text.
 */
export function addLinks(text: string, numbers: string[], piece = ''): string {
  if (!numbers.length) return text;
  if (!piece) return linksAtEnd(text, numbers.map((n) => `[L${n}]`).join(' '));
  let out = text;
  for (const n of numbers) {
    const token = `[L${n}]`;
    const at = piece.match(new RegExp(`\\[\\s*L\\s*${n}\\s*\\]`))?.index ?? -1;
    const before = at < 0 ? [] : (piece.slice(0, at).match(/[\p{L}\p{N}'’]+/gu) ?? []);
    const after = at < 0 ? '' : (piece.slice(at).replace(/^\[[^\]]*\]/, '').match(/[\p{L}\p{N}'’]+/u)?.[0] ?? '');
    const two = findWords(out, before.slice(-2).join(' ')) ?? findWords(out, before.slice(-1).join(' '));
    if (two) { out = `${out.slice(0, two.end)} ${token}${out.slice(two.end)}`; continue; }
    const next = findWords(out, after);
    if (next) { out = `${out.slice(0, next.start)}${token} ${out.slice(next.start)}`; continue; }
    const list = sentences(out);
    if (!list.length) { out = token; continue; }
    let longest = 0;
    list.forEach((s, i) => { if (s.length > list[longest].length) longest = i; });
    list[longest] = linksAtEnd(list[longest], token);
    out = joinSentences(list);
  }
  return out;
}

/**
 * A sentence about the reader's message or the task, not a line of it ("You sent me a message…", "I can't use names").
 * English only. The reader's own text can talk about a message, so a pattern found in it is allowed.
 */
const META = /\b(?:your|this|that|the) (?:message|text|request|prompt|paragraph|sentence)s?\b|\byou (?:just )?(?:sent|wrote|asked|gave)\b|\byou didn[’']?t (?:tell|say|give|mention)\b|\b(?:can[’']?t|cannot|can not|won[’']?t) (?:use|say|write|repeat) (?:the |any |those |their )?names\b|\bas an ai\b/i;

export function talksAboutText(sentence: string, input: string, lang = 'en'): boolean {
  if (lang !== 'en') return false;
  return META.test(sentence) && !META.test(input);
}

const PEOPLE = /\b(?:he|him|his|himself|she|her|hers|herself)\b/i;
const SHORT_WORDS = new Set(['a', 'i', 'am', 'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is', 'it', 'me',
  'my', 'no', 'of', 'oh', 'on', 'or', 'so', 'to', 'up', 'us', 'we', 'um', 'uh', 'ah', 'eh', 'er']);

/** Words that start a new clause after a comma or "and": someone doing something. */
const CLAUSE_START = /^(?:(?:and|but|so)\s+)?(?:i|i'm|i’m|i've|i’ve|you|he|she|it|it's|it’s|we|they|this|that|there|these|those|people|everyone|nobody|someone|my|our|their|his|her)\b/i;

/** Keeps a sentence's words up to `at`, cut back to the last clause break (a comma, "and", "but"…), with its end mark. */
function cutBefore(sentence: string, at: number): string {
  const head = sentence.slice(0, at);
  // Round eight: an "and" or "but" counts only where a new clause starts ("…, and I see it"), not inside a list
  // ("frequencies and attracting people"), so the cut never leaves half a thought.
  const breaks = [...head.matchAll(/,\s*|\s+(?:and|but|so|then|while|because)\s+/gi)].filter((m) => {
    const next = sentence.slice(m.index! + m[0].length);
    if (m[0].trim() === ',') return !/^(?:and|or|but|so)\s/i.test(next) || CLAUSE_START.test(next);
    return CLAUSE_START.test(next);
  });
  const last = breaks[breaks.length - 1];
  const kept = (last ? head.slice(0, last.index) : '').replace(/[\s,;:—–-]+$/u, '');
  if (kept.split(/\s+/).filter(Boolean).length < 4) return '';
  const end = sentence.match(/[.!?…]+["”’)\]]*\s*$/u)?.[0].trim() ?? '.';
  return kept + end;
}

/**
 * Cuts what the model made up inside a sentence (English only): a chain of "and then…" the reader didn't write, and a
 * clause about a "he" or "she" when the reader's text has no other person in it. The sentence is cut at the clause
 * before; when fewer than four words are left, it is dropped.
 */
export function cutMadeUp(sentence: string, input: string, lang = 'en'): string {
  if (lang !== 'en') return sentence;
  let s = sentence;
  if (!/\band then\b/i.test(input)) {
    const m = s.match(/,?\s+and then\b/i);
    if (m && m.index! > 0) {
      const kept = s.slice(0, m.index).replace(/[\s,;:—–-]+$/u, '');
      s = kept.split(/\s+/).length >= 4 ? kept + (s.match(/[.!?…]+["”’)\]]*\s*$/u)?.[0].trim() ?? '.') : '';
    }
  }
  if (s && !PEOPLE.test(input)) {
    const m = s.match(PEOPLE);
    if (m) s = cutBefore(s, m.index!);
  }
  return s;
}

/** Hashtags and emoji the reader didn't write ("#support #automation 🚀") are taken out. */
export function dropExtras(text: string, input: string): string {
  const tags = new Set((input.match(/#[\p{L}\p{N}_-]+/gu) ?? []).map((t) => t.toLowerCase()));
  const emoji = new Set(input.match(/\p{Extended_Pictographic}/gu) ?? []);
  return text
    .replace(/(^|\s)#[\p{L}\p{N}_-]+/gu, (m, sp: string) => (tags.has(m.trim().toLowerCase()) ? m : sp))
    .replace(/\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*/gu, (m) => (emoji.has([...m][0]) ? m : ''))
    .replace(/\s+([.!?,;:…])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** A sound or filler that may sit in a stutter ("I—um—wait"). */
const FILLER = /^(?:u+m+|u+h+|e+h+|e+r+|h+m+|a+h+)$/i;

/**
 * Dashes glued inside words: kept for a stutter ("I—I—", "W–welcome", "um—wait"), since it is some characters' voice.
 * Otherwise the words are set apart ("I—am" becomes "I am"), and the broken pieces of a chain are dropped
 * ("It's—I—s very" becomes "It's very"). Latin letters only; a dash with spaces around it is left to `limitDashes`.
 */
export function fixWordDashes(text: string): string {
  return text.replace(/[\p{Script=Latin}'’]+(?:[—–][\p{Script=Latin}'’]+)+/gu, (chain) => {
    const parts = chain.split(/[—–]/);
    const stutter = parts.every((p, i) => {
      if (i === 0) return true;
      const a = parts[i - 1].toLowerCase(), b = p.toLowerCase();
      return b.startsWith(a) || FILLER.test(a) || FILLER.test(b);
    });
    if (stutter) return chain;
    const real = (p: string) => p.replace(/['’]/g, '').length >= 3 || SHORT_WORDS.has(p.toLowerCase());
    if (parts.length === 2) return real(parts[1]) ? parts.join(' ') : parts[0];
    const last = parts[parts.length - 1];
    return real(last) ? `${parts[0]} ${last}` : parts[0];
  });
}

/**
 * A catchphrase once per answer: when sentences are written one at a time, each may open with the same sound ("Aiight!"
 * three times, "Fuck!" four). A sentence said earlier in the answer is dropped, and a short opener before a comma
 * ("Well, …") is taken off the second time. Repeats the reader wrote themselves are kept.
 */
export function onceEach(answer: string, input: string): string {
  return onceEachBlocks([answer], input)[0];
}

/**
 * `onceEach` for an answer kept in blocks (the reader's paragraphs): what was said in an earlier block counts too.
 * Round eight: a sound before a dash ("Hmmm—yay.") is an opener as well, and "Hmmm" and "Hmmmm" are the same sound.
 * When taking the sound off the second time leaves one word ("Hmmm—yea." to "Yea."), the whole sentence goes.
 */
export function onceEachBlocks(list: string[], input: string): string[] {
  const inInput = new Map<string, number>();
  const note = (map: Map<string, number>, k: string) => map.set(k, (map.get(k) ?? 0) + 1);
  const opener = (s: string): RegExpMatchArray | null => {
    const comma = s.match(OPENER);
    if (comma) return comma;
    const dash = s.match(SOUND_OPENER);
    return dash && SOUND.test(dash[1]) ? dash : null;
  };
  for (const s of sentences(input)) {
    note(inInput, letters(s));
    const o = opener(s);
    if (o) note(inInput, sound(o[1]));
  }
  const seen = new Map<string, number>();
  const again = (k: string) => !!k && (seen.get(k) ?? 0) >= Math.max(1, inInput.get(k) ?? 0);
  return list.map((answer) => {
    const out: string[] = [];
    for (const s of sentences(answer)) {
      const k = letters(s);
      if (again(k)) continue;
      note(seen, k);
      let t = s;
      const m = opener(t);
      if (m) {
        const o = sound(m[1]);
        if (again(o)) {
          const rest = t.slice(m[0].length);
          if (!SOUND.test(m[1]) || rest.trim().split(/\s+/).length > 1) t = rest.charAt(0).toUpperCase() + rest.slice(1);
          else continue; // only a sound and one word ("Hmmm—yea."): said already
        } else note(seen, o);
      }
      out.push(t);
    }
    return joinSentences(out);
  });
}

/** An opener's key: its letters, with a letter said over and over counted once ("Hmmmm" is "hm"). */
function sound(word: string): string {
  return letters(word).replace(/(.)\1+/gu, '$1');
}

/** A sound and a dash at the start of a sentence ("Hmmm—yay."). Only sounds: "But—it…" is a word, not an opener. */
const SOUND_OPENER = /^([\p{L}]+)[—–]+\s*(?=\S)/u;
const SOUND = /^(?:h+m+|m+h*m+|u+[mh]+|a+h+|o+h+|e+[hr]+|h+u+h+|a+w+|t+s+k+|h+e+h+|o+o+h+)$/i;

/** One or two words and a comma at the start of a sentence ("Well, …", "Oh man, …"). */
const OPENER = /^([\p{L}'’]+(?:\s+[\p{L}'’]+)?),\s+(?=\S)/u;

// ---- Round six (Deovandski, Dec 18, 2026: "Send all seven") ----------------------------------------------------------

/** Below this closeness to the reader's sentence, the best try has lost its point and the sentence is left out. */
export const LOST_MIN = 0.3;

/**
 * A try that is only outcries ("damn! WHAT?! Fuck! AWW") for a sentence of six words or more: every sentence of it is
 * three words or fewer, and it has fewer than half the reader's words. It carries none of the reader's points.
 */
export function onlyOutcries(answer: string, piece: string): boolean {
  const words = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const inWords = words(piece);
  if (inWords < 6) return false;
  const list = sentences(answer);
  return list.length > 0 && list.every((s) => words(s) <= 3) && words(answer) < inWords / 2;
}

/** "You" that isn't the reader: "you know", "you see", "mind you", "thank you". */
const KEEP_YOU = /\b(?:you know|you see|mind you|thank you)\b/gi;

/**
 * A sentence that speaks to the reader when theirs speaks to nobody (English only): the reader's sentence has no
 * "you", and this one has a "you" or "your" that isn't "you know" and the like.
 */
export function talksToReader(sentence: string, piece: string, lang = 'en'): boolean {
  if (lang !== 'en' || count(piece, SECOND) > 0) return false;
  return count(sentence.replace(KEEP_YOU, ''), SECOND) > 0;
}

/** One word with one plain full stop: a word the model cut off from its sentence ("From. That. a. new."). */
const BIT = /^[\p{L}\p{N}'’-]+\.$/u;

/**
 * Puts a sentence the model split word by word back together: a run of two or more one-word sentences joins the
 * sentence after it, and a sentence that starts with a small letter joins the one before ("From. That. a. new. website
 * was born today!" becomes "From that a new website was born today!"). A word is lower-cased only when the reader wrote
 * it that way, so names keep their capital. A lone "Ack." stays.
 */
export function rejoinSplit(text: string, input: string): string {
  const list = sentences(text);
  const bit = list.map((s) => BIT.test(s));
  const inRun = bit.map((b, i) => b && (bit[i - 1] || bit[i + 1]));
  const lower = (s: string) => {
    const word = s.match(/^[\p{L}'’]+/u)?.[0] ?? '';
    const small = word.charAt(0).toLowerCase() + word.slice(1);
    return word && small !== word && new RegExp(`(?<![\\p{L}])${small}(?![\\p{L}])`, 'u').test(input)
      ? small + s.slice(word.length) : s;
  };
  const out: string[] = [];
  list.forEach((s, i) => {
    const last = out.length - 1;
    const joins = last >= 0 && /[^.]\.$/u.test(out[last]) && (/^\p{Ll}/u.test(s) || (i > 0 && inRun[i - 1]));
    if (joins) out[last] = `${out[last].slice(0, -1)} ${lower(s)}`;
    else out.push(s);
  });
  return joinSentences(out);
}

/**
 * Keeps one try to about the reader's length: a last sentence the model didn't finish (no end mark, when the reader's
 * has one) is dropped, and a single sentence that runs on past the length is cut at a clause break near it.
 */
export function trimRunOn(text: string, piece: string, ratio = 1.25): string {
  let list = sentences(text);
  const ends = (s: string) => /[.!?…。！？]["”’」』)\]]*$/u.test(s.trim());
  if (list.length > 1 && !ends(list[list.length - 1]) && ends(piece)) list = list.slice(0, -1);
  const limit = Math.max(40, Math.ceil(piece.length * ratio));
  if (list.length === 1 && list[0].length > limit) {
    const cut = cutBefore(list[0], limit);
    if (cut) list = [cut];
  }
  return joinSentences(list);
}

/** Bits that are no part of a sentence: a dash or hyphen it starts with ("-— Tsk."), and in English a sentence with no
 *  one doing anything, that starts with a small "is", "are", "was" or "were" ("is dead!"). */
export function dropBroken(text: string, lang = 'en'): string {
  return joinSentences(sentences(text)
    .map((s) => s.replace(/^[\s\-—–‐‑]+/u, ''))
    .filter((s) => /[\p{L}\p{N}]/u.test(s) && (lang !== 'en' || !/^(?:is|are|am|was|were)\b/.test(s))));
}

// ---- Round seven (Deovandski, Dec 18, 2026: "Send all seven") --------------------------------------------------------

/** A sentence longer than this many characters, with commas in it, is written a few items at a time. A first guess. */
export const LONG_SENTENCE = 160;
/** About how long each of those parts may be, in characters. A first guess. */
export const LIST_PART = 100;

/**
 * Splits a long list sentence into parts of a few items each, at its commas (and semicolons), so a small model keeps
 * every item: it drops items from one long sentence. A sentence under `LONG_SENTENCE`, or one with no commas, stays
 * whole. Every part but the last ends with a full stop (the last keeps the sentence's own end mark). Commas inside a
 * number ("1,000") or a token like [L1] are not split.
 */
export function splitLong(sentence: string, long = LONG_SENTENCE, part = LIST_PART): string[] {
  return splitLongParts(sentence, long, part).map((p) => p.text);
}

/** One part of the reader's text: as the model gets it, as the reader wrote it, and whether it ends their sentence. */
export interface Part { text: string; raw: string; end: boolean }

/** Round nine: no part split from a long sentence is shorter than this, in words ("With my autistic brain," joins the next). */
export const MIN_PIECE = 6;

/**
 * `splitLong`, keeping each part as the reader wrote it too (`raw`, with its comma and small first letter), so a part
 * kept as written reads as their sentence again. Round nine: never splits inside brackets, and a part under
 * `MIN_PIECE` words joins its neighbour (the next one when it comes first).
 */
export function splitLongParts(sentence: string, long = LONG_SENTENCE, part = LIST_PART): Part[] {
  const s = sentence.trim();
  if (s.length <= long) return [{ text: s, raw: s, end: true }];
  const items: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if ('([{（【「'.includes(c)) depth++;
    else if (')]}）】」'.includes(c)) depth = Math.max(0, depth - 1);
    else if (!depth && /[,;，；、]/u.test(c) && !/\d/.test(s[i + 1] ?? '')) { items.push(s.slice(from, i + 1)); from = i + 1; }
  }
  items.push(s.slice(from));
  const list = items.map((t) => t.trim()).filter(Boolean);
  if (list.length < 2) return [{ text: s, raw: s, end: true }];
  const glue = (a: string, b: string) => `${a}${/[，；、]$/u.test(a) ? '' : ' '}${b}`;
  let out: string[] = [];
  let cur = '';
  for (const item of list) {
    const next = cur ? glue(cur, item) : item;
    if (cur && next.length > part) { out.push(cur); cur = item; } else cur = next;
  }
  if (cur) out.push(cur);
  const words = (t: string) => (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(t)
    ? MIN_PIECE : t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length);
  for (let i = 0; i < out.length && out.length > 1;) {
    if (words(out[i]) >= MIN_PIECE) { i++; continue; }
    if (i === 0) out.splice(0, 2, glue(out[0], out[1]));
    else { out.splice(i - 1, 2, glue(out[i - 1], out[i])); i--; }
  }
  out = out.map((t) => t.trim());
  return out.map((raw, i) => {
    if (i === out.length - 1) return { text: raw, raw, end: true };
    const bare = raw.replace(/[\s,;，；、]+$/u, '');
    return { text: /[。！？]/u.test(s) ? `${bare}。` : `${bare}.`, raw, end: false };
  });
}

/**
 * `joinShort` for parts that keep how the reader wrote them: a very short part joins its neighbour, and the two keep
 * their own words side by side.
 */
export function joinShortParts(list: Part[]): Part[] {
  const out: Part[] = [];
  const join = (a: Part, b: Part): Part => ({ text: joinSentences([a.text, b.text]), raw: joinSentences([a.raw, b.raw]), end: b.end });
  for (const p of list) {
    if (out.length && isShortPart(p.text)) out[out.length - 1] = join(out[out.length - 1], p);
    else out.push(p);
  }
  if (out.length > 1 && isShortPart(out[0].text)) out.splice(0, 2, join(out[0], out[1]));
  return out;
}

/** What became of one part: the text to show, and whether it was kept as the reader wrote it. */
export interface Written extends Part { asWritten: boolean }

/**
 * Round nine: puts the parts of one paragraph back together. Parts kept as the reader wrote them get back their own
 * comma and small first letter when the parts on both sides were kept too, so "With my autistic brain. it’s no
 * surprise" reads as "With my autistic brain, it’s no surprise" again. Next to a rewritten part they start with a
 * capital and end with a full stop.
 */
export function stitchParts(list: Written[]): string[] {
  return list.map((w, i) => {
    if (!w.asWritten) return w.text;
    const prev = list[i - 1];
    const next = list[i + 1];
    let t = w.raw;
    if (!(prev && !prev.end && prev.asWritten)) t = t.charAt(0).toUpperCase() + t.slice(1);
    if (!w.end && !(next && next.asWritten)) t = `${t.replace(/[\s,;，；、]+$/u, '')}${/。$/u.test(w.text) ? '。' : '.'}`;
    return t;
  });
}

/**
 * The names in a text (English only): words with a capital letter that don't start a sentence, and words in capitals
 * ("MAGA", "SABRE"), minus "I". Round nine: capitalised words side by side are one name ("Mentour Pilot", "Senate
 * Banking Committee"), which only counts as kept in full. Returned lower-cased, once each.
 */
export function keyNames(text: string): string[] {
  const found = new Set<string>();
  // Round fifteen: a line break ends a sentence too, so a title ("What I believe") doesn't make the next line's first
  // word ("Am") look like a name.
  for (const s of text.split(/\n+/).flatMap((line) => sentences(line))) {
    let group: { word: string; caps: boolean }[] = [];
    let first = false; // the group starts the sentence
    let lastEnd = -1;
    let i = 0;
    const flush = () => {
      // A capital at the start of a sentence is only a name when a name follows it ("Howard Lutnick" stays whole);
      // that first word is then left out ("The Senate" is "senate"). A word in capitals is a name anywhere.
      const g = first && !group[0]?.caps ? group.slice(1) : group;
      if (g.length) found.add(g.map((x) => x.word).join(' ').toLowerCase());
      group = [];
    };
    for (const m of s.matchAll(/[\p{L}][\p{L}\p{N}'’-]*/gu)) {
      const w = m[0];
      const word = w.replace(/['’]s$/u, '');
      const caps = word.length >= 2 && word === word.toUpperCase() && /\p{Lu}/u.test(word);
      const name = !/^I(?:['’].*)?$/u.test(w) && (/^\p{Lu}/u.test(word) || caps);
      const touching = lastEnd >= 0 && /^\s+$/u.test(s.slice(lastEnd, m.index));
      // A name ends at a gap that isn't a space, at a word that isn't a name, and after a possessive ("Pilot’s").
      if (!name || !touching || group.length && group[group.length - 1].word !== s.slice(lastEnd - group[group.length - 1].word.length, lastEnd)) flush();
      if (name) {
        if (!group.length) first = i === 0;
        group.push({ word, caps });
      }
      lastEnd = m.index! + w.length;
      i++;
    }
    flush();
  }
  return [...found];
}

/**
 * How many of the reader's names a try left out (English only). Round sixteen: a name of several words is kept when
 * its longest word is ("HusbandOutWorld" for "HusbandOutWorld Lore", "Mentour" for "Mentour Pilot"), and `self`, the
 * character's own name, is kept when a story told as I has an I, me or my.
 */
export function lostNames(answer: string, piece: string, lang = 'en', names: string[] = keyNames(piece), self: string[] = []): number {
  if (lang !== 'en') return 0;
  const said = answer.toLowerCase();
  const asI = self.length > 0 && count(answer.replace(QUOTED, ' '), FIRST) > 0;
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return names.filter((n) => {
    if (asI && self.includes(n.toLowerCase())) return false;
    const words = n.split(' ');
    if (new RegExp(`(?<![\\p{L}])${words.map(esc).join('\\s+')}`, 'u').test(said)) return false;
    if (words.length < 2) return true;
    const longest = [...words].sort((a, b) => b.length - a.length)[0];
    return !new RegExp(`(?<![\\p{L}])${esc(longest)}(?![\\p{L}])`, 'u').test(said);
  }).length;
}

/** Round nine: a try that drops any of the reader's names (SABRE, Mentour Pilot) has lost a point. */
export const dropsNames = (answer: string, piece: string, lang = 'en', names?: string[], self: string[] = []): boolean => lostNames(answer, piece, lang, names, self) > 0;

/** The model refusing or saying the text isn't true, instead of rewriting it (Nina: "I am not permitted to invent"). */
const REFUSAL = /\b(?:not (?:permitted|allowed|able) to|(?:i|we) (?:can(?:no|['’])t|cannot|am unable to|['’]m unable to|won['’]t) (?:help|do|write|rewrite|invent|make up|fabricate|provide|create|comply)|fabricat(?:e|ed|ing)|as an ai|language model|i['’]m sorry,? but|i apologi[sz]e)\b/i;

/** Does a try refuse instead of rewriting? English only; a reader whose own text says such words is allowed them. */
export function refuses(answer: string, piece: string, lang = 'en'): boolean {
  if (lang !== 'en') return false;
  return REFUSAL.test(answer) && !REFUSAL.test(piece);
}

const STOP = new Set(['about', 'after', 'again', 'also', 'been', 'before', 'being', 'came', 'come', 'could', 'does',
  'doing', 'done', 'down', 'each', 'even', 'every', 'from', 'gets', 'gave', 'give', 'goes', 'going', 'gone', 'good',
  'have', 'having', 'here', 'into', 'just', 'like', 'made', 'make', 'many', 'more', 'most', 'much', 'must', 'never',
  'only', 'over', 'really', 'said', 'same', 'says', 'should', 'some', 'such', 'than', 'that', 'their', 'them', 'then',
  'there', 'these', 'they', 'thing', 'things', 'this', 'those', 'through', 'very', 'want', 'well', 'went', 'were',
  'what', 'when', 'where', 'which', 'while', 'whole', 'will', 'with', 'would', 'your', 'yeah', 'okay', 'gonna']);

/** The words of a text that carry meaning (four letters or more, not "about", "there"…), as their first five letters. */
function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((w) => w.length >= 4 && !STOP.has(w)).map((w) => w.slice(0, 5)));
}

/** Does a bit of the answer share a meaning-carrying word with the reader's text? */
export function sharesWords(bit: string, piece: string): boolean {
  const own = contentWords(piece);
  return [...contentWords(bit)].some((w) => own.has(w));
}

/**
 * Cuts clauses the model made up (English only): in a sentence of two clauses or more (split at commas, "and", "but",
 * "so"), a clause of four words or more that shares no meaning-carrying word with the reader's text is dropped
 * (Hiromi's "they had a great time together", Arukia's remark about the universe). Short clauses ("Well, you know")
 * are the character's colour and stay. When no clause shares a word, the sentence is left to the other checks.
 */
export function cutClaims(sentence: string, piece: string, lang = 'en'): string {
  if (lang !== 'en') return sentence;
  const end = sentence.match(/[.!?…]+["”’)\]]*\s*$/u)?.[0].trim() ?? '';
  const body = end ? sentence.slice(0, sentence.length - end.length - (sentence.endsWith(' ') ? 1 : 0)).trimEnd() : sentence;
  const clauses = body.split(/(,\s*|\s+(?=(?:and|but|so)\s))/i).filter((c) => c !== undefined);
  // clauses alternates text and separators; pair them up.
  const parts: { sep: string; text: string }[] = [];
  for (let i = 0; i < clauses.length; i += 2) parts.push({ sep: i ? clauses[i - 1] : '', text: clauses[i] });
  if (parts.length < 2) return sentence;
  const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
  // Round eight: a clause needs a third of its main words from the reader's text, not just one.
  const keepIt = parts.map((p) => words(p.text) < 4 || shareOf(p.text, piece) >= CLAIM_SHARE);
  if (!parts.some((p, i) => keepIt[i] && words(p.text) >= 4)) return sentence;
  const kept = parts.filter((_, i) => keepIt[i]);
  let out = kept.map((p, i) => (i ? p.sep : '') + p.text).join('').replace(/^\s*(?:and|but|so)\s+/i, '').replace(/[\s,;:—–-]+$/u, '');
  out = out.charAt(0).toUpperCase() + out.slice(1);
  return out + (end || '.');
}

/** A greeting the reader didn't write ("Hey!", "Yo, Jimmy here!", "Hi there"). */
const GREETING = /^(?:hey|hi|hello|yo|howdy|greetings|hiya|sup)\b/i;

/**
 * Drops a greeting or a question the reader didn't write (Aurora's "Everything okay, honey?", "Hey!"), in English.
 * A question that carries the reader's words becomes a statement instead, so its point stays.
 */
export function dropAdded(text: string, piece: string, lang = 'en'): string {
  if (lang !== 'en') return text;
  const asks = /[?？]/u.test(piece);
  const greets = sentences(piece).some((s) => GREETING.test(s));
  const out: string[] = [];
  for (const s of sentences(text)) {
    if (!greets && GREETING.test(s) && s.split(/\s+/).length <= 5) continue;
    if (!asks && /[?？]["”’)\]]*$/u.test(s)) {
      if (!sharesWords(s, piece)) continue;
      out.push(s.replace(/[?？!]+(["”’)\]]*)$/u, '.$1'));
      continue;
    }
    out.push(s);
  }
  return joinSentences(out);
}

/**
 * Shouts tacked on after the last sentence that carries the reader's words (Itagiba's "shit! Okay—okay! EYE OR HAND!
 * Oh!"): a short sentence (four words or fewer) taken from a book line, or a phrase of two words or more all in
 * capitals, is dropped; of the plain sounds left, one is kept. Openers before the reader's words stay ("Aiight!").
 */
export function dropTailShouts(text: string, piece: string, lines: Pick<Line, 'text'>[]): string {
  const list = sentences(text);
  let last = -1;
  list.forEach((s, i) => { if (sharesWords(s, piece)) last = i; });
  if (last < 0) return text;
  const fromBook = (s: string) => {
    const l = letters(s);
    return l.length >= 6 && lines.some(({ text: t }) => letters(t).includes(l));
  };
  const caps = (s: string) => {
    const w = s.match(/[\p{L}]+/gu) ?? [];
    return w.length >= 2 && w.every((x) => x === x.toUpperCase() && /\p{Lu}/u.test(x));
  };
  const tail = list.slice(last + 1).filter((s) => {
    const short = s.split(/\s+/).length <= 4;
    return !(short && (fromBook(s) || caps(s)));
  });
  return joinSentences([...list.slice(0, last + 1), ...tail.slice(0, 1)]);
}

/** Lines picked for how the character sounds, not for the topic: the ones closest to their typical line. */
export function voiceExamples(lines: Line[], vecs: ArrayLike<number>[], n = 14): Line[] {
  return topK(centroid(vecs), lines, vecs, n).map((x) => x.item);
}

// ---- Round eight (Deovandski, Dec 18, 2026: "Send all seven") --------------------------------------------------------

/** A line of the reader's text, with what came before it: nothing (the first line), a line break or a blank line. */
export interface Block { text: string; gap: '' | '\n' | '\n\n'; heading: boolean }

/** A line that ends like a sentence (or with a link token, a quote or a bracket). */
const LINE_END = /[.!?…:;。！？」』)\]"”’]$/u;

/**
 * Splits the reader's text at its line breaks, so the answer keeps their paragraphs. A short line (eight words or
 * fewer) with no end mark is a title ("What I believe"): it is kept as written, on its own line, and not rewritten.
 * A text made only of such lines (a list, a poem) has no titles: every line is rewritten.
 */
export function blocks(text: string): Block[] {
  const out: Block[] = [];
  let gap: Block['gap'] = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { if (out.length) gap = '\n\n'; continue; }
    out.push({ text: line, gap: out.length ? gap || '\n' : '', heading: false });
    gap = '';
  }
  if (out.length > 1) for (const b of out) b.heading = b.text.split(/\s+/).length <= 8 && !LINE_END.test(b.text);
  if (out.every((b) => b.heading)) for (const b of out) b.heading = false;
  return out;
}

/** Puts blocks back together with their line breaks. An empty block is left out, and its break goes to the next one. */
export function joinBlocks(list: { text: string; gap: Block['gap'] }[]): string {
  let out = '';
  let pending: Block['gap'] = '';
  for (const b of list) {
    if (b.gap === '\n\n' || (b.gap === '\n' && !pending)) pending = b.gap;
    if (!b.text.trim()) continue;
    out += out ? pending || ' ' : '';
    out += b.text.trim();
    pending = '';
  }
  return out;
}

/** Three words or fewer ("No."), or six characters or fewer in Chinese, Japanese and Thai, which use no spaces. */
export function isShortPart(text: string, words = SHORT_PART): boolean {
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(text)) {
    return [...text.replace(/[\p{P}\p{S}\s]/gu, '')].length <= 6;
  }
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length <= words;
}
/** A part this short joins its neighbour. A first guess. */
export const SHORT_PART = 3;

/**
 * Joins a very short part to the one before it ("Am I religious?" and "No." become "Am I religious? No."), or to the
 * one after it when it comes first. A small model can't rewrite "No." alone and keep its meaning, and the two belong
 * together: written apart, a "No" lost its question and came back as "Yeah, I'm religious".
 */
export function joinShort(parts: string[]): string[] {
  const out: string[] = [];
  for (const p of parts) {
    if (out.length && isShortPart(p)) out[out.length - 1] = joinSentences([out[out.length - 1], p]);
    else out.push(p);
  }
  if (out.length > 1 && isShortPart(out[0])) out.splice(0, 2, joinSentences([out[0], out[1]]));
  return out;
}

/** Words that say no: no, not, never, nothing, nah, nope, cannot and every n't ("don't", "ain't"). */
const NEGATION = /\b(?:no|not|never|nothing|nobody|none|nowhere|neither|nor|nah|nope|cannot)\b|n['’]t\b/gi;

/**
 * Round nine: sayings with a "no" in them that say yes ("it's no surprise I love aviation", "no wonder", "no doubt").
 * They are left out before the no's are counted, so "no surprise" isn't a no to keep or to lose.
 */
const NO_IDIOM = /\b(?:no|small|little) (?:surprise|wonder|doubt)\b|\bnot (?:surprising(?:ly)?|a surprise)\b|\bunsurprising(?:ly)?\b|\bno matter\b|\bno problem\b|\bnot only\b|\bnever mind\b|\bnothing but\b/gi;
export const withoutIdioms = (text: string): string => text.replace(NO_IDIOM, '');

/**
 * A try that turns the reader's yes or no around (English only): it drops their "no" or "not", adds one they didn't
 * write ("you can see it" became "you ain't seen that"), or turns their question into a statement ("Am I religious?
 * No." became "Indeed, I am religious. No."). An added "No!" alone, two words or fewer, is an outcry and doesn't count.
 */
export function flipsYesNo(answer: string, piece: string, lang = 'en'): boolean {
  if (lang !== 'en' || !answer) return false;
  const negIn = count(withoutIdioms(piece), NEGATION);
  if (negIn > 0 && count(withoutIdioms(answer), NEGATION) === 0) return true;
  // Round twelve: the answer has a "no" somewhere, but not where the reader's was ("I don't let it happen" became
  // "No one can stop me! I gotta let it happen!").
  if (negIn > 0 && dropsNegation(answer, piece)) return true;
  if (negIn === 0) {
    const said = sentences(withoutIdioms(answer)).filter((s) => s.split(/\s+/).length > 2).join(' ');
    if (count(said, NEGATION) > 0) return true;
  }
  return /[?？]/u.test(piece) && !/[?？]/u.test(answer);
}

/** Three-letter words that carry no meaning of their own. */
const STOP3 = new Set(['the', 'and', 'but', 'are', 'was', 'has', 'had', 'its', 'you', 'his', 'her', 'our', 'all', 'any',
  'can', 'did', 'for', 'not', 'too', 'who', 'why', 'how', 'yes', 'yet', 'got', 'let', 'may', 'own', 'off', 'now', 'she',
  'him', 'they', 'way', 'one', 'out', 'get', 'ain', 'don', 'won', 'isn', 'huh', 'hey', 'yea', 'yep', 'nah', 'aww', 'ooh']);

/** Main words for `shareOf`: those of contentWords, plus three-letter words like "sun" and "hot". */
function mainWords(text: string): Set<string> {
  const out = contentWords(text);
  for (const w of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) if (w.length === 3 && !STOP3.has(w)) out.add(w);
  return out;
}

/** The share of a bit's main words that are in the reader's text; 1 when it has none. */
export function shareOf(bit: string, piece: string): number {
  const words = [...mainWords(bit)];
  if (!words.length) return 1;
  const own = mainWords(piece);
  return words.filter((w) => own.has(w)).length / words.length;
}
/** A clause or sentence needs this share of its main words from the reader's text. */
export const CLAIM_SHARE = 1 / 3;
/** A sentence under CLAIM_SHARE is still kept when it is at least this close in meaning: a rewrite in new words. A first guess. */
export const CLAIM_MIN = 0.5;

/**
 * A sentence of four words or more the model made up (English only): under a third of its main words come from the
 * reader's text, and its meaning is far from it (Aurora's perfume, Itagiba's "the sun gets hot and attracts fish").
 * A rewrite in new words is close in meaning, so it stays.
 */
export function madeUp(sentence: string, piece: string, closeness: number, lang = 'en'): boolean {
  if (lang !== 'en' || sentence.split(/\s+/).length < 4) return false;
  // Round nine: exactly a third counts too (Eori's "The helicopter is still in the air." for "I still love aviation").
  return shareOf(sentence, piece) <= CLAIM_SHARE + 1e-9 && closeness < CLAIM_MIN;
}

/**
 * Takes scraps of book lines out of a sentence (Harry's "but— it burn— so kill" from "But—it doesn't burn, so how does
 * it kill?", and "Monarchy"). A bit between dashes or commas, four words or fewer, is a scrap when none of its main words
 * are the reader's, all of them are in one book line, and each is rare in the book (in two lines or fewer): a word the
 * character says often ("Brotha") is their voice, not a scrap.
 */
export function dropBookScraps(sentence: string, piece: string, lines: Pick<Line, 'text'>[]): string {
  const end = sentence.match(/[.!?…]+["”’)\]]*\s*$/u)?.[0] ?? '';
  const body = sentence.slice(0, sentence.length - end.length);
  const split = body.split(/(\s*[—–]\s*|,\s*)/);
  const bits: { sep: string; text: string }[] = [];
  for (let i = 0; i < split.length; i += 2) bits.push({ sep: i ? split[i - 1] : '', text: split[i] });
  if (bits.length < 2) return sentence;
  const own = contentWords(piece);
  const lineWords = lines.map((l) => contentWords(l.text));
  const used = (w: string) => lineWords.filter((set) => set.has(w)).length;
  const scrap = (text: string) => {
    if (text.trim().split(/\s+/).filter(Boolean).length > 4) return false;
    const words = [...contentWords(text)];
    return words.length > 0 && words.every((w) => !own.has(w) && used(w) <= 2)
      && lineWords.some((set) => words.every((w) => set.has(w)));
  };
  const kept = bits.filter((b) => !scrap(b.text));
  if (kept.length === bits.length) return sentence;
  if (!kept.some((b) => /[\p{L}\p{N}]/u.test(b.text))) return '';
  let out = kept.map((b, i) => (i ? b.sep : '') + b.text).join('').replace(/^[\s,—–]+/u, '').replace(/[\s,;:—–-]+$/u, '');
  out = out.charAt(0).toUpperCase() + out.slice(1);
  return out + (end.trim() || '.');
}

/** Words that can't end a sentence: "the", "and", "my"…, and a ", like" tacked on ("the same old fuel, like."). */
const DANGLING = /(?:\s+(?:the|a|an|and|or|but|my|your|their|its)|,\s*like)+([.!?…]+["”’)\]]*)\s*$/iu;
/** "is" or "are" at the very end after a word that needs it to go on ("…kinds of people is."). */
const DANGLING_IS = /([\p{L}'’]+)\s+(?:is|are|was|were)([.!?…]+["”’)\]]*)\s*$/iu;
/** Words that "is" can end a sentence after ("That's what it is.", "…who you are."). */
const ENDS_WITH_IS = /^(?:it|he|she|they|you|we|i|that|this|what|who|where|how|there|which|here|thing|things)$/i;

/** Takes a word that can't end a sentence off its end (English only), so it doesn't stop mid-thought. */
export function endWhole(sentence: string, lang = 'en'): string {
  if (lang !== 'en') return sentence;
  let out = sentence.replace(DANGLING, '$1');
  const m = out.match(DANGLING_IS);
  if (m && !ENDS_WITH_IS.test(m[1])) out = out.slice(0, m.index! + m[1].length) + m[2];
  return out.split(/\s+/).filter(Boolean).length >= 2 ? out : sentence;
}

// ---- Round nine (Deovandski, Dec 18, 2026: "Send all eight") ---------------------------------------------------------

/** Words a character may say on their own with nothing of the reader's in them: swearing, yes and no, a call. */
const OUTCRY_WORDS = new Set(['fuck', 'fucking', 'fucked', 'shit', 'damn', 'dammit', 'damm', 'dang', 'dangit', 'hell', 'crap',
  'bastard', 'bitch', 'god', 'geez', 'jeez', 'sheesh', 'shesh', 'ugh', 'wow', 'whoa', 'yeah', 'yea', 'yes', 'yep', 'yup',
  'nah', 'nope', 'okay', 'ok', 'alright', 'right', 'sure', 'well', 'hey', 'huh', 'man', 'dude', 'great', 'holy', 'what',
  'oh', 'ah', 'aw', 'ow', 'oww', 'meh', 'tsk', 'aiight', 'brotha', 'indeed', 'so', 'now', 'come', 'on', 'it', 'is', 'that',
  'this', 'the', 'a', 'my', 'me', 'i', 'you', 'all', 'just', 'look', 'see', 'wait', 'fine', 'off', 'up']);

/**
 * Is this short sentence only a sound or an outcry ("Tsk!", "Fuck!", "Aiight!", "Oh yeah.")? Every word is a sound,
 * a swear word or yes or no, or a word the character says in three of their real lines or more ("Brotha").
 */
export function onlySound(sentence: string, lines: Pick<Line, 'text'>[] = []): boolean {
  const words = sentence.toLowerCase().match(/[\p{L}][\p{L}'’]*/gu) ?? [];
  if (!words.length) return true;
  const said = (w: string) => {
    let n = 0;
    const re = new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'iu');
    for (const l of lines) if (re.test(l.text) && ++n >= 3) return true;
    return false;
  };
  return words.every((w) => SOUND.test(w.replace(/['’]/g, '')) || OUTCRY_WORDS.has(w.replace(/['’].*$/u, '')) || said(w));
}

/** The words of a text that carry meaning, as written (three letters or more, not "the", "about"…). */
function ownWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !STOP.has(w) && !STOP3.has(w));
}

/** Two words are the same word when they start the same ("love" and "loved", "plane" and "planes"). */
const sameWord = (a: string, b: string): boolean => {
  const n = Math.min(4, a.length, b.length);
  return a.slice(0, n) === b.slice(0, n) && Math.abs(a.length - b.length) <= 3;
};

/** A short bit shares no word with the reader's text: none of its words carry meaning there. */
export function sharesNoWord(bit: string, piece: string): boolean {
  const own = ownWords(piece);
  const words = ownWords(bit);
  return words.length > 0 && !words.some((w) => own.some((o) => sameWord(w, o)));
}

/**
 * Round nine: a short sentence (three words or fewer) that shares no word with the reader's text and isn't only a
 * sound was made up (Eori's "I was forced. AFK.", Nina's "THAT'S BOMBING!"). English only. Longer ones go by `madeUp`.
 */
export function madeUpShort(sentence: string, piece: string, lines: Pick<Line, 'text'>[] = [], lang = 'en'): boolean {
  if (lang !== 'en') return false;
  const words = sentence.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length > 3 || !words.length) return false;
  return sharesNoWord(sentence, piece) && !onlySound(sentence, lines);
}

/**
 * Round nine: stray letters. A word spelled out one letter at a time ("A B R E system", "W-h-h-ave") becomes the
 * reader's word it spells, or goes; a stutter on one of the reader's names goes ("M-Mentour" is "Mentour"), while a
 * stutter on any other word is the character's voice and stays ("I-I", "Y-yea"); and brackets with no letters in
 * them ("[+]") go. Latin letters only.
 */
export function cleanLetters(text: string, piece: string): string {
  const readerWords = piece.match(/[\p{L}\p{N}]+/gu) ?? [];
  const asReader = (letters: string): string | undefined => {
    const l = letters.toLowerCase();
    if (l.length < 3) return undefined;
    return readerWords.find((w) => w.toLowerCase() === l) ?? readerWords.find((w) => w.length <= l.length + 1 && w.toLowerCase().endsWith(l));
  };
  const names = new Set(keyNames(piece).flatMap((n) => n.split(' ')));
  let out = text
    // Brackets with nothing but signs in them.
    .replace(/\s*[[(][^\p{L}\p{N}\])]*[\])]/gu, '')
    // Three or more single letters with spaces between them: "A B R E". "I" and "a" alone are words, so the run has
    // to have three letters or more that aren't both of those.
    .replace(/(?<![\p{L}\p{N}])(?:\p{Lu} ){2,}\p{Lu}(?![\p{L}\p{N}])/gu, (m) => {
      const joined = m.replace(/ /g, '');
      if (/^[AI]+$/u.test(joined)) return m;
      return asReader(joined) ?? '';
    })
    // Letters joined by hyphens: a stutter repeats the start of the word ("W-W-We", "Y-yea"); anything else is spelled out.
    .replace(/(?<![\p{L}\p{N}])(\p{L})(?:-\p{L}){1,}(?:\p{L}*)(?![\p{L}\p{N}])/gu, (m) => {
      const segs = m.split('-');
      const last = segs[segs.length - 1];
      const head = segs.slice(0, -1);
      const stutter = head.every((h) => last.toLowerCase().startsWith(h.toLowerCase()));
      if (stutter) return names.has(last.toLowerCase().replace(/['’]s$/u, '')) ? last : m;
      return asReader(segs.join('')) ?? '';
    });
  out = out.replace(/\s{2,}/g, ' ').replace(/\s+([.!?,;:…])/g, '$1').replace(/^[\s,;:]+/u, '').trim();
  return out;
}

// ---- Round ten: one set of checks for the page, the replay tests and the smoke test ------------------------------

/**
 * The checks that need no model, run on one try for one part: what is left of the try, sentence by sentence. The page
 * runs it on every try, and `npm test` runs it on saved tries (tests/replays/), so a change to a filter is tested
 * against real AI answers. The meaning checks that need the matching model (`madeUp`, `keepToInput`) come after it.
 */
export function cleanTry(
  answer: string, piece: string, voice: Pick<Voice, 'lines' | 'dialect'>, lang = 'en', reply = false, near: string[] = [],
  loose = false, copyOk = false,
): string[] {
  const book = voice.dialect ? [] : voice.lines;
  // Round twelve: a part with no line break comes back on one line ("Do\nnot\nwrestle"), and a stutter said four
  // times or more is said twice ("a—a—a a—lifemaxxing").
  const flat = reply ? answer : calmStutter(oneLine(answer, piece));
  // Round seventeen: sentences with made-up filler ("jia jia") go first, so they can't carry a try.
  const tidied = dropFiller(stopLoops(reply ? dropExtras(flat, piece) : cleanLetters(dropExtras(flat, piece), piece)), piece, voice.lines);
  // Round fifteen: with `loose` (the Large models), a clause that shares few of the reader's words isn't cut: a bigger
  // model sums up and comments in the character's words, and cutting those clauses cut real points.
  const claims = (s: string) => (loose ? s : cutClaims(s, piece, lang));
  const mapped = sentences(reply ? tidied : dropAdded(rejoinSplit(dropBroken(tidied, lang), piece), piece, lang))
    .map((s) => (reply ? s : endWhole(fixWordDashes(dropBookScraps(claims(cutMadeUp(s, piece, lang)), piece, book)), lang)));
  // Round eighteen: with `loose`, a short sentence that matches the reader's ("Do you have any?", "I'd eat one right now
  // if I could!") stays when the try also says something in the character's own words.
  const ownWords = loose && mapped.some((s) => !copiesInputSentence(s, piece) && !onlySound(s, book) && wordCount(s) > 3);
  const shortCopy = (s: string) => ownWords && wordCount(s) <= SHORT_COPY_WORDS;
  const fits = (s: string, copyOk = false) => !!s && !isBookLine(s, voice.lines)
    && (copyOk || voice.dialect !== undefined || !copiesInputSentence(s, piece) || shortCopy(s))
    && (reply || (!talksAboutText(s, piece, lang) && !talksToReader(s, piece, lang)))
    // Round nine: a short sentence with none of the reader's words that isn't a sound was made up ("AFK."), and a
    // sentence handed back from the parts around this one was the model rewriting its neighbours.
    && (reply || (!madeUpShort(s, piece, book, lang) && (loose || !near.some((n) => copiesInputSentence(s, n)))));
  // Round twenty-four: `copyOk` keeps sentences that hand the reader's back too, for the last-chance try of a part that
  // holds a name ("Hon, Harry chowed down the last of his meat stick so quickly!").
  let own = mapped.filter((s) => fits(s, copyOk));
  // Round twelve: when the checks would leave only sounds ("FUCK!"), the try's sentence that says the reader's sentence
  // comes back too, so the yes-or-no check reads the whole thought ("FUCK! I don't let it happen!").
  const sound = (s: string) => onlySound(s, book) || s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length <= 3;
  if (!reply && !voice.dialect && own.length && own.every(sound)) {
    const back = mapped.find((s) => !own.includes(s) && copiesInputSentence(s, piece) && fits(s, true));
    if (back) own = mapped.filter((s) => s === back || own.includes(s));
  }
  return !reply && own.length ? sentences(dropTailShouts(joinSentences(own), piece, voice.lines)) : own;
}

/**
 * Why a try that has been through `cleanTry` is never used, or '' when it may be. `raw` is the model's answer before
 * the checks (a refusal is read from it). These are the same reasons the page's voice-checks log shows.
 */
export function rejectTry(
  kept: string, raw: string, piece: string, lang = 'en', reply = false, story = false, names: string[] = keyNames(piece),
  self: string[] = [],
): string {
  if (refuses(raw, piece, lang)) return 'refuses instead of rewriting';
  if (repeatsAsk(raw)) return 'repeats the instructions';
  if (reply || !kept) return '';
  if (flipsSpeaker(kept, piece, lang)) return 'talks back to you';
  // Round sixteen: a character who is in the story (`self`, Eori in the fruit fight) may tell their own part as I.
  if (story && !self.length && tellsAsI(kept, lang)) return 'tells your story as I';
  if (onlyOutcries(kept, piece)) return 'only outcries';
  if (dropsNames(kept, piece, lang, names, self)) return `dropped ${lostNames(kept, piece, lang, names, self)} of your names`;
  // Round fifteen: a summary may leave a "no" out; turning it around is still thrown out.
  if (yesNoChange(kept, piece, lang) === 'flip') return 'turns your yes or no around';
  return '';
}

/** One thing the smoke test or a replay found wrong with an answer. */
export interface Problem { kind: string; detail: string }

/** Spelled-out capitals ("A B R E"), brackets with no word in them, hashtags and emoji the reader didn't write. */
function strayBits(answer: string, input: string): string[] {
  const found: string[] = [];
  const spelled = answer.match(/\b(?:\p{Lu} ){2,}\p{Lu}\b/u);
  if (spelled) found.push(spelled[0]);
  const empty = answer.match(/[[(][^\p{L}\p{N}\])]*[\])]/u);
  if (empty) found.push(empty[0]);
  // Round sixteen: the reader's own hashtag, shouted ("#HUSBANDOUTWORLD"), is still theirs.
  for (const tag of answer.match(/#[\p{L}\p{N}_]+/gu) ?? []) if (!input.toLowerCase().includes(tag.toLowerCase())) found.push(tag);
  const emoji = answer.match(/\p{Extended_Pictographic}/u);
  if (emoji && !input.includes(emoji[0])) found.push(emoji[0]);
  return found;
}

/**
 * What looks wrong with a finished answer for the reader's text, in plain words: the smoke test's report and the
 * replay tests use it. An empty list means nothing was found, not that the voice is right (only a person can say that).
 * A character with an accent is only checked for what the accent can't change.
 */
export function checkCard(
  answer: string, input: string, voice: Pick<Voice, 'lines' | 'dialect'>, lang = 'en',
  parts: { leftOut?: number; total?: number } = {}, names: string[] = keyNames(input), self: string[] = [],
): Problem[] {
  const out: Problem[] = [];
  const add = (kind: string, detail: string) => out.push({ kind, detail });
  if (!answer.trim()) { add('empty', 'no answer'); return out; }
  if (refuses(answer, input, lang)) add('refuses', 'refuses or says the text isn\'t true');
  const bits = strayBits(answer, input);
  if (bits.length) add('stray bits', bits.join(' '));
  const said = answer.trim();
  if (!/[.!?…。！？"”’)\]]$/u.test(said)) add('unfinished', `ends with "${said.slice(-20)}"`);
  if (parts.total && parts.leftOut && parts.leftOut * 2 > parts.total) {
    add('left out', `${parts.leftOut} of ${parts.total} parts`);
  }
  const ratio = said.length / Math.max(1, input.trim().length);
  if (ratio > 2.5) add('too long', `${Math.round(ratio * 10) / 10} times your text`);
  if (ratio < 0.3) add('too short', `${Math.round(ratio * 100)}% of your text`);
  if (voice.dialect) return out;
  const lost = lostNames(said, input, lang, names, self);
  if (lost) add('lost names', `${lost} of ${names.length}`);
  // Round fifteen: turning a yes or no around is red; a summary that leaves one out is only worth a look.
  const yn = yesNoChange(said, input, lang);
  if (yn === 'flip') add('yes or no', 'turns your yes or no around');
  if (yn === 'omit') add('left out a no', 'a sentence with a no, or a question, is not in the answer');
  if (flipsSpeaker(said, input, lang)) add('talks back', 'speaks to you instead of as you');
  const reader = sentences(said).filter((s) => talksToReader(s, input, lang));
  if (reader.length) add('talks back', reader[0]);
  const book = sentences(said).filter((s) => isBookLine(s, voice.lines));
  if (book.length) add('book line', book[0]);
  if (echoesInput(said, input)) add('repeats you', 'mostly your own words');
  return out;
}

// ---- Round twelve (Deovandski, Dec 18, 2026: "Go for all that") ---------------------------------------------------

/** A part with no line break in it comes back on one line: "Do\nnot\nwrestle" is "Do not wrestle". */
export function oneLine(answer: string, piece: string): string {
  return piece.includes('\n') ? answer : answer.replace(/[^\S\n]*\n+[^\S\n]*/g, ' ');
}

/**
 * The same short bit (three letters or fewer) said four times or more in a row is said twice: Sora's "a—a—a a—lifemaxxing"
 * is "a—a—lifemaxxing". Three times ("I—I—I") is the character's stutter and stays.
 */
export function calmStutter(text: string): string {
  return text.replace(/(?<![\p{L}\p{N}'’])(\p{L}{1,3})(?:\s*[—–]\s*|\s+)(?:\1(?:\s*[—–]\s*|\s+)){3,}/giu, '$1—$1—');
}

/** The words of round twelve's model instruction that ask again, and the labels around a part: never part of an answer. */
const ASK_ECHO = /tell it as a storyteller|hands the text back almost word for word|own words, and keep every point|rewrite only this|just (?:before|after) it \(do not rewrite\)|rewrite this text:|do not hand the sentence back|use other words than/i;

/** A try that hands back the page's own instruction to the model instead of a rewrite (four tries did in the smoke test). */
export function repeatsAsk(raw: string): boolean {
  return ASK_ECHO.test(raw);
}

const THIRD = /\b(?:he|she|him|her|his|hers|they|them|their|theirs|himself|herself|themselves)\b/gi;
/** What is said in quote marks or between *stars*: someone's own words or thoughts inside a story. */
const QUOTED = /["“][^"”]*["”]|\*[^*]+\*|_[^_]+_/g;

/**
 * A text told about other people (English only): outside quote marks and thoughts in *stars*, it has no I, me, my or
 * we, and it has a he, she or they or a name (the fruit fight in Volume 1). The whole text is checked, not one part,
 * since one sentence of the writer's own ("The imperfections are what make them human.") can read like a story.
 */
export function isNarration(text: string, lang = 'en'): boolean {
  if (lang !== 'en') return false;
  const told = text.replace(QUOTED, ' ');
  return count(told, FIRST) === 0 && (count(told, THIRD) > 0 || keyNames(told).length > 0);
}

/** A try that tells the reader's story as the character's own: an I, me, my or we outside quote marks and thoughts. */
export function tellsAsI(kept: string, lang = 'en'): boolean {
  // Round sixteen: a stammered "I—" or "I..." ("I—I—saw the fruit hit Eori's cheek", Sora) is a sound, not the teller.
  const told = kept.replace(QUOTED, ' ').replace(/\bI(?:\s*[—–-]\s*)+(?=[\p{L}.…!])/gu, ' ').replace(/\bI\s*(?:\.{3}|…)/gu, ' ');
  return lang === 'en' && count(told, FIRST) > 0;
}

/**
 * Round sixteen: the reader's names as they wrote them ("Maiara", "SABRE", "Mentour Pilot"), for the model's
 * instructions; the checks keep names in lower case. A name not found in the text is left as it is.
 */
export function namesAsWritten(names: string[], text: string): string[] {
  return names.map((n) => {
    const words = n.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return text.match(new RegExp(`(?<![\\p{L}])${words.join('\\s+')}(?![\\p{L}])`, 'iu'))?.[0] ?? n;
  });
}

/**
 * Round sixteen: the character's own names, in lower case, when a story the reader tells is about them too (Eori in
 * the fruit fight): they may tell their part as I, and an I counts as keeping their name. Empty otherwise.
 */
export function selfInStory(text: string, names: string[], story: boolean): string[] {
  if (!story) return [];
  const own = names.map((n) => n.toLowerCase()).filter(Boolean);
  const said = text.toLowerCase();
  return own.some((n) => new RegExp(`(?<![\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u').test(said)) ? own : [];
}

/** A word that says no: "not", "never", "none", and any word ending in n't ("don't", "ain't"). */
const NO_WORD = /^(?:no|not|never|nothing|nobody|none|nowhere|neither|nor|nah|nope|cannot|without)$|n['’]t$/i;
/**
 * Round sixteen: in an answer, these say "no" in other words ("ignored our letters", "failing to stay", "rather than
 * something I enjoyed", "I'd advise against wrestling"), so a "no" of the reader's said this way is still kept.
 */
// Round twenty-two (Deovandski, Dec 22, 2026: "Build it"): Neferteri's formal no's too ("One must refrain from
// wrestling with swine", "it would be ill-advised"), which the check took for a no turned around.
const NO_NEAR = /^(?:rather|instead|against|unable|inability|refus(?:e|es|ed|ing|al)|disregard(?:s|ed|ing)?|lack(?:s|ed|ing)?|ignor(?:e|es|ed|ing)|skip(?:s|ped|ping)?|fail(?:s|ed|ing)?|avoid(?:s|ed|ing)?|stopp?(?:s|ed|ing)?|refrain(?:s|ed|ing)?|abstain(?:s|ed|ing)?|forb(?:id|ids|ade|idden|idding)|prohibit(?:s|ed|ing|ion)?|ceas(?:e|es|ed|ing)|declin(?:e|es|ed|ing)|eschew(?:s|ed|ing)?|shun(?:s|ned|ning)?|neglect(?:s|ed|ing)?|unwise|inadvisable|ill-advised|devoid)$/i;
const noNear = (w: string) => NO_WORD.test(w) || NO_NEAR.test(w);
/** Small words a "no" is never about. */
const NOT_KEY = new Set(['the', 'and', 'but', 'are', 'was', 'were', 'its', 'for', 'you', 'his', 'her', 'our', 'all', 'any',
  'that', 'this', 'with', 'what', 'who', 'them', 'they', 'their', 'she', 'him', 'one', 'can', 'could', 'would', 'will',
  'have', 'has', 'had', 'been', 'from', 'into', 'your', 'mine', 'just', 'than', 'then', 'there', 'even', 'either', 'ever',
  'anymore', 'really', 'something', 'anything']);
const tokens = (sentence: string) => sentence.split(/\s+/).filter(Boolean);
const bare = (token: string) => token.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'’]+$/gu, '');

/**
 * The words a "no" in the reader's text is about: up to five words after it, to the end of its clause, that the reader
 * never writes without a "no" ("I don't let it happen." gives "let" and "happen"; "None of my tattoos are perfect, and
 * that's…" gives "tattoos" and "perfect").
 */
export function negatedWords(piece: string): string[] {
  const keys: string[] = [];
  const free = new Set<string>();
  for (const s of sentences(withoutIdioms(piece))) {
    const list = tokens(s);
    const negated = list.some((w) => NO_WORD.test(bare(w)));
    // Round sixteen: in a sentence with a "no", the words before it or past its reach are free too ("I went for stress
    // relief" and "I don't go to relieve stress anymore" in one paragraph: "stress" is said both ways).
    const reach = new Set<number>();
    list.forEach((w, i) => {
      if (!negated || !NO_WORD.test(bare(w))) return;
      for (let j = i + 1; j < Math.min(list.length, i + 6); j++) {
        const b = bare(list[j]);
        if (b === 'and' || b === 'but' || NO_WORD.test(b)) break;
        reach.add(j);
        if (/[,;:—–]$/u.test(list[j])) break;
      }
    });
    list.forEach((w, i) => {
      if (!negated || (!reach.has(i) && !NO_WORD.test(bare(w)))) { free.add(bare(w)); return; }
      if (!NO_WORD.test(bare(w))) return;
      for (const next of list.slice(i + 1, i + 6)) {
        const b = bare(next);
        if (b === 'and' || b === 'but' || NO_WORD.test(b)) break;
        if (b.length >= 3 && !NOT_KEY.has(b) && !keys.includes(b)) keys.push(b);
        if (/[,;:—–]$/u.test(next)) break;
      }
    });
  }
  return keys.filter((k) => ![...free].some((f) => sameWord(f, k)));
}

/**
 * The answer keeps the reader's words but drops the "no" that went with them (English only): of the words a "no" was
 * about, more than half of those in the answer have no "no" within four words of them in their sentence ("They are
 * perfect when they are perfect!" for "None of my tattoos are perfect").
 */
export function dropsNegation(answer: string, piece: string): boolean {
  const keys = negatedWords(piece);
  if (!keys.length) return false;
  let found = 0, lost = 0;
  for (const s of sentences(withoutIdioms(answer))) {
    // Round sixteen: a dash splits words too ("Hmmm—none", Sora's "N—none"), and a "no" earlier in the same clause
    // still counts ("I don't think any of my tattoos are perfect").
    const raw = s.split(/[\s—–]+/u).filter(Boolean);
    const list = raw.map(bare);
    let clauseNo = false;
    list.forEach((w, i) => {
      if (keys.some((k) => sameWord(w, k))) {
        found++;
        if (!clauseNo && !list.slice(Math.max(0, i - 4), i + 5).some(noNear)) lost++;
      }
      if (noNear(w)) clauseNo = true;
      if (/[,;:]$/u.test(raw[i]) || w === 'but') clauseNo = false;
    });
  }
  return found > 0 && lost * 2 > found;
}

/**
 * Of tries that only hand the reader's words back, the one closest in meaning that adds a sound of the character's
 * ("Fuck! I don't let it happen!"), or -1. Copies of a book line never count.
 */
export function voicedCopy(
  candidates: string[], candVecs: ArrayLike<number>[], inputVec: ArrayLike<number>, lines: Pick<Line, 'text'>[], input: string,
): number {
  let best = -1, bestScore = -Infinity;
  candidates.forEach((c, i) => {
    if (!c.trim() || copiesLine(c, lines) || !echoesInput(c, input)) return;
    if (!sentences(c).some((s) => onlySound(s, lines) && !letters(input).includes(letters(s)))) return;
    const score = cosine(candVecs[i], inputVec);
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return best;
}

/** How long one character may take on one text: 90 seconds, and 30 more for each part. A first guess. */
export function timeBudget(parts: number): number {
  return (90 + 30 * Math.max(1, parts)) * 1000;
}

// ---- Round thirteen (Deovandski, Dec 19, 2026: "Fix those two") ----------------------------------------------------

/**
 * The reader's names in one part: the ones `keyNames` finds in the part, and the names of the whole text that the part
 * has with a capital. A part that starts with a name ("Harry chowed down…", cut from "…for him, Harry chowed down…")
 * reads like any sentence with a capital first word, so on its own the name is missed and a try that drops it passes.
 */
export function namesFor(piece: string, text: string, groups?: NameGroup[]): string[] {
  // Round fifteen: with the story names, only names that count (namesThatCount) have to be kept.
  const out = namesThatCount(piece, groups);
  for (const n of namesThatCount(text, groups)) {
    if (out.includes(n)) continue;
    const words = n.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${words.join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
    if ([...piece.matchAll(re)].some((m) => /^\p{Lu}/u.test(m[0]))) out.push(n);
  }
  return out;
}

/** The longest words of a part (five letters or more) that aren't names or a "no", most three: the words to say otherwise. */
export function wordsToAvoid(piece: string, max = 3): string[] {
  const names = new Set(keyNames(piece).flatMap((n) => n.split(' ')));
  const seen = new Set<string>();
  const words = (piece.replace(QUOTED, ' ').match(/[\p{L}][\p{L}'’-]*/gu) ?? [])
    .filter((w) => /^\p{Ll}/u.test(w))
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 5 && !names.has(w) && !NO_WORD.test(w) && !w.includes("'") && !w.includes('’'))
    .filter((w) => (seen.has(w) ? false : (seen.add(w), true)));
  return words.sort((a, b) => b.length - a.length).slice(0, max);
}

/**
 * Round thirteen: the round after a try that handed the reader's words back. Round nine showed the model that try and
 * asked again, but the model mostly repeated what it was shown (in the Dec 19 smoke test, 2 of every 3 tries after
 * that ask were copies, against 1 in 7 at first). So the model no longer sees the copy: the same ask comes again, with
 * a line asking for other words than the part's longest ones.
 */
export function askInOtherWords(messages: ChatMessage[], piece: string, voice: Pick<Voice, 'short'>): ChatMessage[] {
  const avoid = wordsToAvoid(piece);
  const ask = `Say it the way ${voice.short} would, in ${voice.short}'s own words: do not hand the sentence back.`
    + (avoid.length ? ` Use other words than ${avoid.map((w) => `"${w}"`).join(', ')}, and keep the meaning.` : '');
  const out = messages.slice(0, -1);
  const last = messages[messages.length - 1];
  out.push({ ...last, content: `${last.content}\n\n${ask}` });
  return out;
}

/** How free the model is to pick its words: a little freer in the round that asks for other words. */
export const TEMPERATURE = { first: 0.8, otherWords: 1.0 } as const;

// ---- Round fifteen (Deovandski, Dec 19, 2026: "All six") -----------------------------------------------------------

/**
 * Was the reader's yes or no turned around, or only left out? 'flip': the answer keeps the words a "no" was about but
 * drops the no ("They are perfect" for "None of my tattoos are perfect"), or adds a no the reader never wrote. 'omit':
 * the answer leaves out the sentence with the no, or the reader's question, as a summary may ("I make it happen!" for
 * "I don't let it happen. I make it happen."). '' when neither (English only).
 */
export function yesNoChange(answer: string, piece: string, lang = 'en'): 'flip' | 'omit' | '' {
  if (lang !== 'en' || !answer) return '';
  const negIn = count(withoutIdioms(piece), NEGATION);
  if (negIn > 0 && dropsNegation(answer, piece)) return 'flip';
  // Round sixteen: "refuse to write anything down" keeps "I don't write stuff down" (NO_NEAR words count here).
  if (negIn > 0 && count(withoutIdioms(answer), NEGATION) === 0 && !withoutIdioms(answer).split(/[\s—–]+/u).map(bare).some((w) => NO_NEAR.test(w))) return 'omit';
  if (negIn === 0) {
    const said = sentences(withoutIdioms(answer)).filter((s) => s.split(/\s+/).length > 2).join(' ');
    if (count(said, NEGATION) > 0) return 'flip';
  }
  // Round sixteen: a question the reader answers at once ("Am I religious? No.") may become a statement ("No, I'm not
  // religious!"), as long as the answer's yes or no is kept (checked above).
  if (ANSWERED.test(piece)) return '';
  return /[?？]/u.test(piece) && !/[?？]/u.test(answer) ? 'omit' : '';
}

/** A question the reader answers right after it: "Am I religious? No." or "Am I a machine? Maybe." */
const ANSWERED = /[?？]\s*["”’]?\s*(?:no|yes|nope|yeah|yep|maybe|perhaps|not really|of course)\b/i;

/**
 * The reader's names that a try has to keep: names of two words or more ("Mentour Pilot"), words in capitals ("SABRE",
 * "ADHD"), and story names from names.json ("Harry", "Forway"). A single word with a capital that is none of these
 * ("this tab's Links box") may go in a summary. Without `groups`, every name keyNames finds counts.
 */
export function namesThatCount(text: string, groups?: NameGroup[]): string[] {
  const all = keyNames(text);
  if (!groups) return all;
  const story = new Set(groups.flat().map((s) => s.toLowerCase()));
  return all.filter((n) => n.includes(' ') || story.has(n) || new RegExp(`(?<![\\p{L}])${n.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u').test(text));
}

/** How many real lines the Large models are shown: up to this many, half near the reader's topic and half typical. */
export const LINES_MAX = 40;
/** And at most this many characters of lines and scene notes, so the instructions stay well inside the model's room. */
export const LINES_CHARS = 4000;

/** The room WebLLM gives the Qwen3.5 models: instructions, the reader's text and the answer together, in tokens. */
export const CONTEXT_TOKENS = 4096;

/**
 * Tokens left for the answer after the chat's messages, counting a token as 3 characters (English runs nearer 4, so
 * this errs on the safe side), less a margin. At least 128, so a short answer always has room.
 */
export function roomLeft(messages: ChatMessage[], context = CONTEXT_TOKENS): number {
  const chars = messages.reduce((n, m) => n + m.content.length + 8, 0);
  return Math.max(128, context - Math.ceil(chars / 3) - 64);
}

/** The first lines of a list that fit in `chars` characters (each line's text and scene note), at least one. */
export function fitLines<L extends Pick<Line, 'text' | 'scene'>>(list: L[], chars = LINES_CHARS, max = LINES_MAX): L[] {
  const out: L[] = [];
  let used = 0;
  for (const l of list) {
    const size = l.text.length + (l.scene ? l.scene.length + 3 : 0) + 5;
    if (out.length && (used + size > chars || out.length >= max)) break;
    out.push(l);
    used += size;
  }
  return out;
}

/** How much of the paragraphs around one the model sees, each side, in characters (round nine's AROUND_MAX for pieces). */
export const AROUND_PARAGRAPH = 700;

/** How long an answer may run against the reader's text when the Large models may sum up and comment. */
export const LOOSE_RATIO = 1.5;

// ---- Round sixteen (Deovandski, Dec 19, 2026: "All six") -----------------------------------------------------------

/** The sentences a voice score is taken on: three words or more, at most this many (a long answer is sampled evenly). */
export const VOICE_SENTENCES = 12;
/** How much closer to the character than the reader's own text an answer has to be, to count as in their voice. */
export const VOICE_GAIN = 0.03;

/** The sentences of a text that a voice score reads: three words or more, at most `max`, spread over the text. */
export function voiceSentences(text: string, max = VOICE_SENTENCES): string[] {
  const list = sentences(text).filter((s) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length >= 3);
  if (list.length <= max) return list;
  return Array.from({ length: max }, (_, i) => list[Math.floor((i * list.length) / max)]);
}

/** The mean closeness of sentence vectors to the character's centre: how a text sounds, read a sentence at a time. */
export function meanCloseness(vecs: ArrayLike<number>[], centre: ArrayLike<number>): number {
  return vecs.length ? vecs.reduce((n, v) => n + cosine(v, centre), 0) / vecs.length : 0;
}

/**
 * Does an answer sound like the character? The real lines are short, so a whole paragraph next to them always scores
 * low: the answer is read a sentence at a time (`answerVoice`). It passes when it reaches the bar the lines set, or when
 * it sounds clearly more like the character than the reader's own text did (`ownVoice`).
 */
export function soundsLike(answerVoice: number, ownVoice: number, bar: number): boolean {
  return answerVoice >= bar || answerVoice > ownVoice + VOICE_GAIN;
}

// ---- Round seventeen (Deovandski, Dec 20, 2026: "Go for all") -----------------------------------------------------

/** A paragraph at least this long (in characters) has to be kept to at least `PARA_SHARE` of its length by a try. */
export const PARA_MIN_CHARS = 200;
/** Nina turned the 735-character brew paragraph into "Harry is swallowing meat stick quickly!" (5%). */
export const PARA_SHARE = 0.33;

/** A try for a whole paragraph that keeps too little of it to stand for it: that paragraph is written in pieces. */
export function keepsTooLittle(kept: string, piece: string, share = PARA_SHARE, min = PARA_MIN_CHARS): boolean {
  const len = piece.trim().length;
  return len >= min && kept.trim().length < share * len;
}

/**
 * Of the tries, the ones to drop because another usable try keeps the reader's "no" or question and they don't
 * ("Am I religious? No." kept by one try, left out by the others). When none keeps it, none is dropped.
 */
export function dropsTheNo(tries: string[], piece: string, lang = 'en'): boolean[] {
  const omit = tries.map((t) => !!t && yesNoChange(t, piece, lang) === 'omit');
  return tries.some((t, i) => t && !omit[i]) ? omit : tries.map(() => false);
}

/**
 * Takes out sentences with made-up filler: a word said twice in a row and three times or more in all ("jia jia", Nina)
 * that isn't in the reader's text or in any of the character's real lines.
 */
export function dropFiller(text: string, piece: string, lines: Pick<Line, 'text'>[]): string {
  const known = `${piece} ${lines.map((l) => l.text).join(' ')}`.toLowerCase();
  const words = text.toLowerCase().match(/\p{L}{2,}/gu) ?? [];
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filler = [...counts].filter(([w, n]) => n >= 3
    && new RegExp(`(?<![\\p{L}])${esc(w)}[\\s,—–-]+${esc(w)}(?![\\p{L}])`, 'iu').test(text)
    && !new RegExp(`(?<![\\p{L}])${esc(w)}(?![\\p{L}])`, 'u').test(known)).map(([w]) => w);
  if (!filler.length) return text;
  const has = (s: string) => filler.some((w) => new RegExp(`(?<![\\p{L}])${esc(w)}(?![\\p{L}])`, 'iu').test(s));
  return joinSentences(sentences(text).filter((s) => !has(s)));
}

// ---- Round eighteen (Deovandski, Dec 21, 2026: "All three") -------------------------------------------------------

/** A sentence this short (in words) that matches the reader's may stay, when the try has words of its own too. */
export const SHORT_COPY_WORDS = 8;

/** The words of a sentence (anything with a letter or a digit). */
export function wordCount(sentence: string): number {
  return sentence.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Who a story is about, for the model: "the maid" when the text starts with "The maid…", else "the people in it". */
export function storySubject(text: string): string {
  const m = text.trim().match(/^(?:the|a|an)\s+(\p{Ll}[\p{L}-]*)/iu);
  return m ? `the ${m[1].toLowerCase()}` : 'the people in it';
}

/**
 * The next round's ask when the tries told the reader's story as I (the maid scene): tell it as a storyteller, about
 * the people in it, with he, she or they.
 */
export function askAsStory(messages: ChatMessage[], text: string): ChatMessage[] {
  const who = storySubject(text);
  const ask = `Tell it as a storyteller, about ${who}: keep ${who} as he, she or they, with their names, and never as I, me or my.`;
  const out = messages.slice(0, -1);
  const last = messages[messages.length - 1];
  out.push({ ...last, content: `${last.content}\n\n${ask}` });
  return out;
}

// ---- Round twenty-one (Deovandski, Dec 22, 2026: "All three") ----------------------------------------------------

/**
 * Which smoke test text each of Deovandski's voice notes came from, by line hash (src/data/voice-note-from.json, read
 * from the "From" column of the "Voice lines to review" file he edited on Dec 22). The notes were picked from the AI's
 * own smoke answers, so on that same text the AI copied them and the copy checks threw the copies out (Aurora's pigs,
 * Kaiana's mantra). A smoke run on a text leaves the notes from that text out, as if the reader had typed something new.
 */
export type NoteSources = Record<string, Record<string, string>>;

/** For each of a character's lines, whether a smoke run on `textId` keeps it (every line, outside a smoke run). */
export function keepForSmoke(character: string, lines: Pick<Line, 'h'>[], from: NoteSources, textId?: string): boolean[] {
  if (!textId) return lines.map(() => true);
  const mine = from[character] ?? {};
  return lines.map((l) => mine[l.h] !== textId);
}

/**
 * Extra large is slower (about 7 minutes a character on the aviation text, against under a minute on Large), so it gets
 * half as long again before the time limit leaves parts out.
 */
export const XL_TIME = 1.5;
/** A paragraph this long (in characters) gets 2 tries a round on Extra large instead of 3. */
export const LONG_PARAGRAPH = 400;

/** How long one character may take on one text with this model size (timeBudget, longer for Extra large). */
export function timeFor(parts: number, size: ModelSize): number {
  return Math.round(timeBudget(parts) * (size === 'xl' ? XL_TIME : 1));
}

/** How many tries a round asks the model for: 3, or 2 for a long paragraph on Extra large. */
export function triesFor(piece: string, size: ModelSize): number {
  return size === 'xl' && piece.trim().length >= LONG_PARAGRAPH ? 2 : 3;
}

// ---- Round nineteen (Deovandski, Dec 22, 2026: "take it as far as you can") ---------------------------------------

/** Does the reader's text say "no", "never", "don't" and the like (outside idioms such as "no surprise")? */
export function carriesNo(piece: string, lang = 'en'): boolean {
  return lang === 'en' && count(withoutIdioms(piece), NEGATION) > 0;
}

/**
 * Takes out asides in square brackets ("[His name is Harry.]", "[L1]") and, when the reader wrote no brackets of their
 * own, stage directions in round ones ("(eyes sparkling with pride)"). The model writes them about the text, not as the
 * character.
 */
export function dropAsides(text: string, piece: string): string {
  let s = /\[/.test(piece) ? text : text.replace(/\s*\[[^\]\n]*\]\s*/g, ' ');
  if (!/\(/.test(piece)) s = s.replace(/\s*\([^)\n]*\)\s*/g, ' ');
  return s.replace(/[ \t]{2,}/g, ' ').replace(/ ([,.!?;:])/g, '$1').trim();
}

/**
 * The real lines a try copied: shown again, the model copies them again (Aurora gave the same voice note three times
 * for the tattoos text, and each copy was thrown out), so the next round leaves them out.
 */
export function linesCopied(tries: string[], lines: Line[]): Line[] {
  const said = tries.flatMap((t) => sentences(t));
  return lines.filter((l) => said.some((s) => copiesLine(s, [l])));
}

// ---- Round twenty (Dec 22, 2026: the Extra large run after PRs 33 and 34) -----------------------------------------

/**
 * The reader's sentences in a part that carry a "no" (outside idioms) or ask a question nobody answers right after, as
 * the reader wrote them. These are the sentences a summary tends to drop ("I don't let it happen." in the mantra).
 */
export function noSentences(piece: string, lang = 'en'): string[] {
  if (lang !== 'en') return [];
  const answered = ANSWERED.test(piece);
  return sentences(piece).filter((s) => count(withoutIdioms(s), NEGATION) > 0 || (!answered && /[?？]/u.test(s)));
}

/**
 * The next round's ask when the try the page would use left out the reader's "no" or question (round twenty: in the
 * Extra large run of Dec 22, every try in a round dropped it, one passed, and no second round was asked for). It names
 * the sentence to keep, so the character can still say it their own way.
 */
export function keepTheNo(messages: ChatMessage[], piece: string, lang = 'en'): ChatMessage[] {
  const keep = noSentences(piece, lang).slice(0, 2);
  if (!keep.length) return messages;
  const ask = `Keep the meaning of ${keep.map((s) => `"${s}"`).join(' and ')}: say it in the character's own words, but keep its no${keep.some((s) => /[?？]/u.test(s)) ? ' or its question' : ''}.`;
  const last = messages[messages.length - 1];
  if (last.content.includes(ask)) return messages;
  return [...messages.slice(0, -1), { ...last, content: `${last.content}\n\n${ask}` }];
}

// ---- Round twenty-four (Deovandski, Dec 24, 2026: "Go for large and extra-large fixes in one go") ---------------

/**
 * A try that hands the reader's words back, but with the character's own touch ("Hon, Harry chowed down the last of
 * his meat stick so quickly!"): not their text letter for letter. For a part with a name, such a try is kept when
 * nothing better came (Aurora and Sora lost Harry on the brew text, Dec 24, because every try that kept him was one).
 */
export function touchedCopy(kept: string, piece: string): boolean {
  const a = letters(kept), b = letters(piece);
  return !!a && a !== b && !b.includes(a);
}

/**
 * Does this part go on from the one before it, cut from the middle of a long sentence ("giving Maiara a win by a
 * technical knockout…")? Such a part starts with a small letter (splitLongParts keeps it as the reader wrote it).
 */
export function continuesSentence(piece: string): boolean {
  return /^\p{Ll}/u.test(piece.trim());
}

/**
 * The ask for a part cut from the middle of a sentence in a story, which has no one doing it ("giving Maiara a win…"):
 * says who the sentence is about, so the model doesn't make it "I gave Maiara the win". `who` is the first name in the
 * part before it, as the reader wrote it.
 */
export function askAbout(messages: ChatMessage[], who: string): ChatMessage[] {
  const ask = `This part goes on from the sentence before it, which is about ${who}: tell it about ${who} as he, she or they, never as I, me or my.`;
  const last = messages[messages.length - 1];
  if (last.content.includes(ask)) return messages;
  return [...messages.slice(0, -1), { ...last, content: `${last.content}\n\n${ask}` }];
}

/** How much closer in meaning a try that drops the reader's "no" has to be to win over one that keeps it. */
export const NO_MARGIN = 0.05;
