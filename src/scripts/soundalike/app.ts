// The sound-alike page (src/pages/index.astro). Small on purpose: the models and their code load with import() only
// after the reader presses a button, and nothing downloads a model without the reader's go-ahead.
// Every sentence it shows comes from #ui-strings (t()), so it is translated with the page.
import { t } from '../i18n.ts';
import { url } from '../../lib/site';
import blocklist from '../../data/blocklist.json' with { type: 'json' };
import {
  ALL, applySwaps, better, buildMessages, centroid, cleanOutput, closestInMeaning, containsBlocked, copiesInputSentence,
  addLinks, cosine, dropBroken, LOST_MIN, onlyOutcries, rejoinSplit, talksToReader, trimRunOn, cutMadeUp, dropExtras, embedModelFor, fixWordDashes, flipsSpeaker, guard, inLanguage, isBookLine, isThin, joinSentences, judge, keepToInput, limitDashes,
  maxCrudeness, maxTokensFor, maxTokensForReply, MEANING_MIN, modelId, MODELS, DEFAULT_SIZE, pickExamples, fitLines, LINES_MAX, AROUND_PARAGRAPH, LOOSE_RATIO, namesThatCount, roomLeft, protect, REPLY_MEANING_MIN, restore,
  missingLinks, splitLongParts, joinShortParts, stitchParts, around, askInOtherWords, TEMPERATURE, namesFor, echoesInput, cleanLetters, madeUpShort, type Part, type Written, dropsNames, lostNames, refuses, cutClaims, dropAdded, dropTailShouts, voiceExamples, blocks, joinBlocks, flipsYesNo,
  dropBookScraps, madeUp, endWhole, isNarration, namesAsWritten, selfInStory, keepsTooLittle, dropsTheNo, askAsStory, storySubject, meanCloseness, soundsLike, voiceSentences, timeBudget, copiesLine, onceEachBlocks, type Block, runOrder, sentences, siteLang, talksAboutText, slur, splitThinking, stopLoops, stripNames, THIN_LINES, tidy, voiceBar, type Line, type Mode,
  cleanTry, rejectTry, carriesNo, dropAsides, linesCopied, yesNoChange, keepTheNo, type NameGroup, type ModelSize, type Scored, type Verdict, type Voice,
} from './voice.ts';
import { gpuInfo } from './gpu.ts';
import { serverAI } from './server-ai.ts';
import { gpuLost } from './gpu-lost.ts';
import { replayFile, type Made, type Recorded } from './replay.ts';
// Round twenty-one: fair smoke runs, and more room for Extra large.
import { keepForSmoke, timeFor, triesFor, type NoteSources } from './voice.ts';
// Round twenty-four: name parts, story parts cut mid-sentence, and the reader's no.
import { askAbout, continuesSentence, NO_MARGIN, touchedCopy } from './voice.ts';

type SiteVoice = Voice;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fill = (text: string, vars: Record<string, string>) => text.replace(/%(\w+)%/g, (_, k) => vars[k] ?? '');

/** Rounds of tries before the page shows its best answer anyway (each round asks the model for three). */
const ROUNDS = 2;
/** A score with two decimals, for the logs. */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The page's language. On a translated page the character's real lines come from that translation of the books, and
 *  a multilingual embedding model compares them (the English one can't read other languages). */
const LANG = siteLang(document.documentElement.lang);
const EMBED_MODEL = embedModelFor(LANG);

const voices = new Map<string, SiteVoice>();
const lineVecs = new Map<string, number[][]>();
/** Set once the reader has said yes to a download on this visit (the browser keeps the files after that). */
const agreed = { embed: false, model: false };

type Engines = typeof import('./engines.ts');
let engines: Promise<Engines> | undefined;
const loadEngines = () => (engines ??= import('./engines.ts'));

async function getVoice(id: string): Promise<SiteVoice> {
  const have = voices.get(id);
  if (have) return have;
  const res = await fetch(url(`voices/${id}.json`));
  if (!res.ok) throw new Error(`voices/${id}.json: ${res.status}`);
  let v = (await res.json()) as SiteVoice;
  if (LANG !== 'en') {
    // The same lines in this page's language (voices/<lang>/<id>.json). Without it the English lines are used.
    const tr = await fetch(url(`voices/${LANG}/${id}.json`));
    if (tr.ok) v = inLanguage(v, (await tr.json()) as { h: string; text: string }[]);
  }
  voices.set(id, v);
  return v;
}

let names: Promise<NameGroup[]> | undefined;
/** The story names (names.json), fetched once with the first rewrite. Without them the name checks are skipped. */
const getNames = () => (names ??= fetch(url('names.json'))
  .then((r) => (r.ok ? (r.json() as Promise<NameGroup[]>) : []))
  .catch(() => []));

/** transformers.js keeps its downloads in a Cache Storage bucket named transformers-cache, one entry per file. */
async function embedSaved(): Promise<boolean> {
  try {
    if (!('caches' in self) || !(await caches.has('transformers-cache'))) return false;
    const keys = await (await caches.open('transformers-cache')).keys();
    return keys.some((r) => r.url.includes(EMBED_MODEL) && r.url.endsWith('.onnx'));
  } catch { return false; }
}

export function start(): void {
  const input = $<HTMLTextAreaElement>('sa-input');
  const go = $<HTMLButtonElement>('sa-go');
  const stop = $<HTMLButtonElement>('sa-stop');
  const consent = $('sa-consent');
  const progress = $('sa-progress');
  const bar = $<HTMLProgressElement>('sa-bar');
  const status = $('sa-status');
  const results = $('sa-results');
  const proto = $('sa-card');
  const done = $('sa-done');
  const error = $('sa-error');
  const think = $<HTMLInputElement>('sa-think');
  const inputLabel = $('sa-input-label');
  const logBox = $('sa-log-box');
  const ids = [...document.querySelectorAll<HTMLInputElement>('input[name="voice"]')].map((el) => el.value).filter((v) => v !== ALL);
  const saveTries = $<HTMLButtonElement>('sa-save-tries');
  let busy = false;
  let stopAsked = false;
  // Round ten: every try the AI wrote in this run, in full, for "Save the AI's tries" (tests/replays/ replays them),
  // and every card the run made, for the smoke test. Kept in memory only.
  let recording: Recorded[] = [];
  let cardsMade: Made[] = [];
  let runInfo = { input: '', model: '', mode: 'rewrite' as Mode };
  // The smoke test tab (src/scripts/soundalike/smoke.ts) listens for each character's turn and card through these.
  // Round twenty-one: in a smoke run, the smoke text's id and where each voice note came from (smoke.ts sends both).
  let hooks: { turn?: (id: string) => void; card?: (made: Made) => void; only?: string[]; smoke?: { text: string; from: NoteSources } } = {};
  /** Round twenty-one: the model size this run uses (Extra large gets more time and fewer tries on long paragraphs). */
  let size: ModelSize = DEFAULT_SIZE;

  // ---- The log: four panes ------------------------------------------------------------------------------------------
  // The page's steps; the AI model (its own worker thread); the matching model (its own worker thread); and what the
  // voice checks found. Machine output in English (like /debug/), so it isn't translated. A line that only reports
  // download progress is updated in place instead of adding a line per percent.
  type Pane = 'page' | 'ai' | 'match' | 'checks';
  const panes = new Map<Pane, { screen: HTMLElement; live: HTMLElement | null; key: string }>();
  logBox.querySelectorAll<HTMLElement>('[data-pane]').forEach((el) => {
    panes.set(el.dataset.pane as Pane, { screen: el.querySelector<HTMLElement>('.terminal__screen')!, live: null, key: '' });
  });
  const started = { at: 0 };
  const clock = () => `${((performance.now() - started.at) / 1000).toFixed(1).padStart(5)}s`;
  const line = (pane: Pane, text: string, cls = '') => {
    const p = panes.get(pane)!;
    const row = document.createElement('div');
    row.className = 'term-row';
    const k = document.createElement('span');
    k.className = 'term-k';
    k.textContent = clock();
    const v = document.createElement('span');
    v.className = `term-v ${cls}`.trim();
    v.textContent = text;
    row.append(k, v);
    p.screen.insertBefore(row, p.screen.querySelector('.terminal__cursor'));
    p.screen.scrollTop = p.screen.scrollHeight;
    return row;
  };
  const log = (text: string, cls = '', pane: Pane = 'page') => { const p = panes.get(pane)!; p.live = null; p.key = ''; line(pane, text, cls); };
  /** A progress line: the same key updates the pane's last line instead of adding one. */
  const logProgress = (key: string, text: string, pane: Pane = 'page') => {
    const p = panes.get(pane)!;
    if (p.live && p.key === key) {
      p.live.querySelector('.term-k')!.textContent = clock();
      p.live.querySelector('.term-v')!.textContent = text;
      return;
    }
    p.live = line(pane, text, 'term-dim');
    p.key = key;
  };
  const clearLog = () => {
    for (const p of panes.values()) {
      p.screen.querySelectorAll(':scope > :not(.terminal__cursor)').forEach((el) => el.remove());
      p.live = null;
      p.key = '';
    }
    started.at = performance.now();
    logBox.hidden = false;
  };
  /** While the AI works, what the page's own code writes to the browser console goes into the page pane too. */
  const mirrorConsole = () => {
    const kept = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    const text = (args: unknown[]) => args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ').slice(0, 400);
    console.log = (...a: unknown[]) => { kept.log(...a); log(text(a), 'term-dim'); };
    console.info = (...a: unknown[]) => { kept.info(...a); log(text(a), 'term-dim'); };
    console.warn = (...a: unknown[]) => { kept.warn(...a); log(`warning: ${text(a)}`, 'term-amber'); };
    console.error = (...a: unknown[]) => { kept.error(...a); log(`error: ${text(a)}`, 'term-warn'); };
    return () => Object.assign(console, kept);
  };
  const short = (s: string, n = 110) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const pct = (f: number) => `${Math.round(f * 100)}%`;
  /** Lines for one character: with All, each line starts with whose it is. */
  type Say = (text: string, cls?: string, pane?: Pane) => void;
  const sayFor = (who: string): Say => (text, cls = '', pane = 'page') => log(who ? `[${who}] ${text}` : text, cls, pane);

  input.addEventListener('input', () => { $('sa-count').textContent = String(input.value.length); });

  // ---- Picker and the Think-Alike switch ----------------------------------------------------------------------------
  // Round seventeen (Deovandski, Dec 20, 2026: "No more slider"): every character speaks at their own crudeness, set in
  // their card, and a child never goes past "mild" (maxCrudeness).
  const selected = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? '';
  const showMode = () => { inputLabel.textContent = think.checked ? t('sa-input-reply') : t('sa-input-say'); };
  think.addEventListener('change', showMode);
  showMode();

  const showError = (msg: string) => { error.textContent = msg; error.hidden = false; if (!logBox.hidden) log(`shown to you: ${msg}`, 'term-warn'); };
  /** Takes every answer off the page, so an old answer never stays up under a new error or after another pick. */
  const clearResults = () => {
    results.replaceChildren();
    done.hidden = true;
    error.hidden = true;
  };
  // A new pick clears the last answers (Eori's card must never show Eiri's words), unless a run is still going.
  document.querySelectorAll<HTMLInputElement>('input[name="voice"]').forEach((el) =>
    el.addEventListener('change', () => { consent.hidden = true; if (!busy) clearResults(); }));

  // ---- Progress -----------------------------------------------------------------------------------------------------
  /** With All: whose turn it is, shown before each step. */
  let turn: { name: string; n: number; total: number } | null = null;
  const step = (label: string, fraction?: number, detail?: string) => {
    progress.hidden = false;
    status.textContent = turn ? fill(t('sa-all-step'), { name: turn.name, n: String(turn.n), total: String(turn.total), step: label }) : label;
    if (fraction === undefined) bar.removeAttribute('value'); else bar.value = fraction;
    const who = turn ? `[${turn.name}] ` : '';
    if (fraction === undefined && !detail) log(`${who}${label}`, 'term-h');
    else logProgress(label, detail ?? `${label} ${pct(fraction ?? 0)}`);
  };

  // ---- Answer cards -------------------------------------------------------------------------------------------------
  interface Answer {
    text?: string; tag?: string; lines?: Line[]; accent?: boolean; brief?: string; thought?: string; note?: string;
    /** How many parts the reader's text had, and how many were left out (the smoke test reads these). */
    parts?: { leftOut: number; total: number };
    /** For the smoke test's log: how the whole answer scored, and the real line it sounds most like. */
    detail?: Made['detail'];
    /** Round fifteen: the reader's names an answer has to keep (namesThatCount), for the smoke test's check. */
    names?: string[];
    /** Round sixteen: the character's own names when the story is about them too. */
    self?: string[];
  }
  /** One answer card, copied from the hidden one on the page, with the character's name on it. */
  function addCard(voice: SiteVoice, a: Answer): void {
    const made: Made = {
      id: voice.id, short: voice.short, voice, text: a.text ?? '', note: a.note ?? '', parts: a.parts, names: a.names, self: a.self,
      detail: { ...a.detail, shown: (a.lines ?? []).map((l) => ({ text: l.text, src: l.src })), brief: a.brief ?? '' },
    };
    cardsMade.push(made);
    hooks.card?.(made);
    const card = proto.cloneNode(true) as HTMLElement;
    card.removeAttribute('id');
    card.hidden = false;
    const q = <T extends HTMLElement>(sel: string) => card.querySelector<T>(sel)!;
    q('.sa-card-name').textContent = voice.short;
    q('.sa-out').textContent = a.text ?? '';
    q('.sa-out').hidden = !a.text;
    q('.sa-tag').textContent = a.tag ?? '';
    q('.sa-tag').hidden = !a.tag;
    q('.sa-note').textContent = a.note ?? '';
    q('.sa-note').hidden = !a.note;
    const lines = a.lines ?? [];
    q('.sa-sources').replaceChildren(...lines.map((l) => {
      const li = document.createElement('li');
      const small = document.createElement('small');
      li.textContent = `“${l.text}” `;
      small.textContent = l.src;
      li.append(small);
      return li;
    }));
    q('.sa-sources-box').hidden = !lines.length;
    // Two headings for the lines: the voice the AI learned, or (for an accent the page adds) where the accent comes from.
    q('.sa-src-voice').hidden = !!a.accent;
    q('.sa-src-accent').hidden = !a.accent;
    // Both the brief and the thought use the .sa-brief look, and the thought comes first on the card, so each is
    // looked up inside its own box.
    q('.sa-brief-box .sa-brief').textContent = a.brief ?? '';
    q('.sa-brief-box').hidden = !a.brief;
    q('.sa-think-box .sa-thought').textContent = a.thought ?? '';
    q('.sa-think-box').hidden = !a.thought;
    results.append(card);
  }

  // ---- The work for one character -----------------------------------------------------------------------------------
  /** Round twenty-four: "from this computer" when the models come from the offline download, for the progress line. */
  let modelsFrom = 'download';
  /** Vectors for the character's real lines, worked out once per visit in the browser (matching model's thread). */
  async function vecsFor(e: Engines, voice: SiteVoice, say: Say): Promise<number[][]> {
    let v = lineVecs.get(voice.id);
    if (!v) {
      say(`reading ${voice.lines.length} real lines with ${EMBED_MODEL}`, '', 'match');
      v = await e.embed(voice.lines.map((l) => l.text), EMBED_MODEL, (f) => step(t('sa-loading-embed'), f, `matching model ${modelsFrom} ${pct(f)}`));
      lineVecs.set(voice.id, v);
      say(`${v.length} lines turned into vectors`, '', 'match');
    }
    return v;
  }

  interface Prepared { voice: SiteVoice; vecs: number[][]; examples: Line[] }
  /**
   * Everything before the AI model: the character's lines, their vectors and the closest examples. With All this runs
   * for the next character in the matching model's thread while the AI model writes for this one.
   */
  async function prepare(e: Engines, id: string, q: number[], say: Say): Promise<Prepared> {
    const whole = await getVoice(id);
    const wholeVecs = await vecsFor(e, whole, say);
    // Round twenty-one: a smoke run leaves out the voice notes that came from this same smoke text, from the lines the
    // model sees and from the copy checks alike.
    const keepLine = keepForSmoke(id, whole.lines, hooks.smoke?.from ?? {}, hooks.smoke?.text);
    const skipped = keepLine.filter((k) => !k).length;
    const voice = skipped ? { ...whole, lines: whole.lines.filter((_, i) => keepLine[i]) } : whole;
    const vecs = skipped ? wholeVecs.filter((_, i) => keepLine[i]) : wholeVecs;
    say(`${voice.short}: ${voice.lines.length} real lines${LANG !== 'en' ? ` (in ${LANG} where translated)` : ''}${skipped ? `; ${skipped} voice note(s) from this smoke text left out` : ''}`);
    // Round fifteen: the Large models get up to 40 lines (half near your topic, half typical) within a size limit.
    const examples = fitLines(pickExamples(q, voice.lines, vecs, LINES_MAX / 2, LINES_MAX / 2));
    say(`picked ${examples.length} real lines closest to your text`, '', 'match');
    return { voice, vecs, examples };
  }

  /** Writes one character's answer: the AI model's tries, the checks, and the card. */
  async function write(e: Engines, prep: Prepared, text: string, q: number[], level: number, mode: Mode, say: Say): Promise<void> {
    const { voice, vecs, examples } = prep;
    const reply = mode === 'reply';
    const shown = voice.dialect ? [] : examples;
    const groups = await getNames();
    // The model sees the lines without story names, so it copies the style and not the story. The reader still sees
    // the lines as written, under the answer.
    // Round fifteen: the scene notes lose their story names too.
    const forModelOf = (list: Line[]) => list.map((l) => ({
      ...l, text: stripNames(l.text, groups) || l.text, ...(l.scene ? { scene: stripNames(l.scene, groups) } : {}),
    }));
    const forModel = forModelOf(shown);
    // Links become [L1], [L2] … so the model can't break them; restore() puts them back. Names like JIRA stay words.
    const prot = protect(text);
    const said = prot.text;
    // A bare "L1" from the model is put back too, unless the reader wrote words like that themselves.
    const bare = !/\bL\d+\b/.test(text);
    // Round twelve: a story about other people (the fruit fight) stays told about them, not as the character's own.
    const story = !reply && isNarration(said, LANG);
    // Round sixteen: the character's own names when the story is about them too (Eori in the fruit fight).
    const self = selfInStory(said, [voice.short], story);
    const briefText = buildMessages(voice, forModel, said, level, LANG, mode, {}, story)[0].content;
    // A rewrite goes one sentence at a time, so every point is kept and there's no room to make up a story. A reply
    // answers the whole text at once.
    // A long list sentence is written a few items at a time, since a small model drops items from a long sentence.
    // Round eight: the text is split at its line breaks first, so the answer keeps the reader's paragraphs, and a title
    // ("What I believe") is kept as written on its own line. A very short part ("No.") is written with its neighbour.
    const layout: Block[] = reply ? [{ text: said, gap: '', heading: false }] : blocks(said);
    // Round fifteen (Deovandski, Dec 19, 2026: "All six"): the Large models write a whole paragraph at a time, with the
    // paragraphs around it in view. Each paragraph also keeps its pieces (round nine's sentence parts), which are
    // written one at a time only when no try kept the whole paragraph.
    const paras: { text: string; block: number; pieces: Part[] }[] = [];
    layout.forEach((b, bi) => {
      if (b.heading) return;
      const pieces: Part[] = reply ? [{ text: b.text, raw: b.text, end: true }] : joinShortParts(sentences(b.text).flatMap((s) => splitLongParts(s)));
      paras.push({ text: b.text, block: bi, pieces });
    });
    const paraTexts = paras.map((p) => p.text);
    // The pieces, counted for the card's "left out" note and the time limit.
    const parts = paras.flatMap((p) => p.pieces.map((x) => x.text));
    // The reader's names that answers have to keep (story names, words in capitals, names of two words or more).
    const mustKeep = namesThatCount(said, groups);
    const titles = layout.filter((b) => b.heading).length;
    // Round twelve: how long this character may take on this text. Past it, no new round starts, the model is stopped
    // mid-try, and a part not yet written is kept as written.
    const deadline = performance.now() + timeFor(parts.length, size);
    const left = () => deadline - performance.now();
    // A character with an accent is compared in plain words, before slur() adds it, since the embedding model can't
    // read the accent; their lines are compared by letters only, accent or not. A character with few real lines is
    // scored for voice, but only the meaning has to pass (their score swings too much to judge by).
    const centre = voice.dialect ? null : centroid(vecs);
    const thin = isThin(vecs.length);
    const fullBar = centre ? voiceBar(vecs, centre) : 0;
    // The voice is judged on the whole answer: one short sentence alone scores too low to say how it sounds. So when the
    // text is written in pieces, each piece only has to keep its meaning (the voice still picks between the tries).
    const judgeWhole = centre !== null && !thin && paras.length > 1;
    const passBar = centre && !thin && !judgeWhole ? fullBar : -Infinity;
    // Round sixteen: the voice is read a sentence at a time (the real lines are short), and compared with how the
    // reader's own text sounds, so a paragraph isn't marked plain for being a paragraph.
    const voiceOf = async (text: string): Promise<number> => {
      const list = voiceSentences(text);
      return centre && list.length ? meanCloseness(await e.embed(list, EMBED_MODEL), centre) : 0;
    };
    let ownVoiceAt: Promise<number> | undefined;
    const ownVoice = () => (ownVoiceAt ??= voiceOf(layout.filter((b) => !b.heading).map((b) => b.text).join('\n')));
    say(`${reply ? 'Think-Alike: thinking on, the character replies to your whole text' : `rewrite: thinking off, a paragraph at a time (${paras.length} paragraph(s), ${parts.length} piece(s) if one has to be written in pieces${titles ? `, and ${titles} title line(s) kept as you wrote them` : ''})`}; crudeness ${level}; language ${LANG}; ${prot.kept.length} link(s) kept safe: ${prot.kept.join(', ') || 'none'}`);
    if (centre && thin) say(`${voice.short} has ${vecs.length} real lines, fewer than ${THIN_LINES}: the voice score is shown, but only the meaning has to pass`, 'term-amber', 'checks');
    say(`instructions for the AI: ${briefText.length} characters (shown under the answer)`);
    /**
     * Drops what the model added to one piece (story names, made-up sentences, comments on the text, book lines,
     * sentences handed back from the reader's text), stops at a loop, and keeps it to length. A character with an
     * accent says the reader's words in plain English first, so their sentences aren't checked for copies of the
     * reader's. A reply isn't held to the reader's sentences, since it answers them instead of saying them.
     */
    /** The reader's sentences of a piece as vectors (round fifteen), worked out once per piece. */
    const sentenceCache = new Map<string, number[][]>();
    const sentenceVecs = async (piece: string): Promise<number[][]> => {
      const list = sentences(piece);
      if (list.length < 2) return [];
      if (!sentenceCache.has(piece)) sentenceCache.set(piece, await e.embed(list, EMBED_MODEL));
      return sentenceCache.get(piece)!;
    };
    const keep = async (answer: string, piece: string, pieceVec: ArrayLike<number>, near: string[] = []): Promise<string> => {
      // Hashtags and emoji the reader didn't write go; in a rewrite, so do remarks about the message, made-up "and
      // then…" chains and a "he" or "she" the reader never mentioned, and dashes that break a word apart.
      // In a rewrite, a leading dash and a verb with nobody doing it ("is dead!") go first, then words the model split
      // apart are joined back into their sentence.
      // Round seven: a greeting or question the reader didn't write goes, a clause that shares no word with the reader's
      // text is cut, and shouts tacked on after the reader's last point go (one plain sound may stay).
      // Round nine: stray letters go first ("A B R E" becomes "SABRE", "[+]" goes).
      // Round fifteen: loose, so clauses that share few of the reader's words and sentences that say a neighbour's
      // point are kept: a paragraph's tries sum up and comment.
      const own = cleanTry(answer, piece, voice, LANG, reply, near, true);
      let ownVecs = own.length && !reply ? await e.embed(own, EMBED_MODEL) : [];
      // Round fifteen: each sentence is compared with the closest of the reader's sentences, not the whole paragraph.
      const refs = ownVecs.length ? await sentenceVecs(piece) : [];
      const closeness = (v: ArrayLike<number>) => Math.max(cosine(v, pieceVec), ...refs.map((r) => cosine(v, r)));
      // Round eight: a sentence with under a third of its main words from the reader's text, and far from it in
      // meaning, was made up (Aurora's perfume, Itagiba's fish). A rewrite in new words is close in meaning and stays.
      if (ownVecs.length) {
        const real = own.map((s, i) => !madeUp(s, piece, closeness(ownVecs[i]), LANG));
        if (real.some((r) => !r)) {
          own.splice(0, own.length, ...own.filter((_, i) => real[i]));
          ownVecs = ownVecs.filter((_, i) => real[i]);
        }
      }
      const fitted = keepToInput(joinSentences(own), piece, groups, reply ? undefined : ownVecs.map((v) => closeness(v)), LOOSE_RATIO);
      const kept = reply ? fitted : trimRunOn(fitted, piece, LOOSE_RATIO);
      return voice.tics?.maxDashes !== undefined ? limitDashes(kept, voice.tics.maxDashes) : kept;
    };
    type Try = Scored & { text: string; thought: string; omits?: boolean };
    /**
     * The voice check for one piece: meaning first, then voice. Copies of a book line and near copies of the reader's
     * own text never count, and a rewrite that talks back to the writer instead of speaking as them doesn't pass (a
     * reply is meant to talk back). When no try passes, the model gets another round; after that the try closest in
     * meaning is kept, never the shortest.
     */
    const attempt = async (
      piece: string, pieceVec: ArrayLike<number>, label: string, place: string, lines = forModel, rounds = ROUNDS,
      near: { before?: string; after?: string } = {}, whole = false,
    ): Promise<Try | undefined> => {
      // Round thirteen: the reader's names in this part, with the whole text's (a part can start with "Harry").
      const names = namesFor(piece, said, groups);
      // Round sixteen: the model is told which names to keep, and a character in the story may tell their part as I.
      const keepNames = namesAsWritten(names.filter((n) => !self.includes(n)), said);
      // Round twenty-four: a story part cut from the middle of a sentence ("giving Maiara a win…") is told about who the
      // sentence is about, the first name in the part before it, so the model doesn't write it as I.
      const about = !reply && story && !self.length && continuesSentence(piece) && near.before
        ? namesAsWritten(namesFor(near.before, said, groups), said)[0] : undefined;
      const told = (m: ReturnType<typeof buildMessages>) => (about ? askAbout(m, about) : m);
      let messages = told(buildMessages(voice, lines, piece, level, LANG, mode, near, story, keepNames, self.length > 0));
      if (about) say(`${label}this part goes on from the one before, so the AI is told it's about ${about}`, 'term-dim', 'checks');
      // Round nineteen: a part that holds a name or the reader's "no" isn't left out when no try passes. The try closest
      // in meaning that keeps them is used, even one in mostly the reader's words (a copy of a real line never).
      const mustKeep = !reply && !voice.dialect && (names.length > 0 || carriesNo(piece, LANG));
      let fallback: Try | undefined;
      // Round twenty-four: for a part with a name, the tries that hand the reader's words back with the character's own
      // touch, kept in case nothing better comes (a whole paragraph handed back is never one).
      const touched: { text: string; thought: string }[] = [];
      let shown = lines;
      const nearby = [near.before, near.after].filter((n): n is string => !!n);
      // Round nine: when a round's tries only hand the reader's words back, the next round asks again with one of them.
      let asking = messages;
      let temperature: number = TEMPERATURE.first;
      // Round fifteen: the answer gets what room the model has left after the instructions, the lines and the text.
      const tokens = Math.min(reply ? maxTokensForReply(piece) : maxTokensFor(piece), roomLeft(messages));
      const meaningMin = reply ? REPLY_MEANING_MIN : MEANING_MIN;
      // Round twenty-one: 2 tries a round for a long paragraph on Extra large, 3 otherwise.
      const tries = triesFor(piece, size);
      let best: Try | undefined;
      for (let round = 1; round <= rounds; round++) {
        if (left() <= 0) { say(`${label}out of time (${Math.round(timeFor(parts.length, size) / 1000)}s for this text), so no new round`, 'term-amber', 'checks'); break; }
        step(`${round === 1 ? t('sa-writing') : t('sa-retrying')}${place}`);
        say(`${label}round ${round} of ${rounds}: asking for ${tries} tries, up to ${tokens} tokens each${reply ? ', thinking first' : ''}`, '', 'ai');
        const t0 = performance.now();
        const raw = await e.generate(asking, tries, tokens, reply, Math.max(5000, left()), temperature);
        say(`${label}round ${round}: ${tries} tries in ${((performance.now() - t0) / 1000).toFixed(1)}s`, '', 'ai');
        const split = raw.map(splitThinking);
        split.forEach((r, i) => {
          if (reply) say(`try ${i + 1} thought: ${r.thought ? `${r.thought.length} chars: ${short(r.thought.replace(/\s+/g, ' '))}` : '(none)'}`, 'term-dim', 'ai');
          say(`${label}try ${i + 1}: ${r.answer ? `${r.answer.length} chars: ${short(r.answer.replace(/\s+/g, ' '))}` : reply && r.thought ? '(ran out of room while thinking)' : '(empty)'}`, r.answer ? '' : 'term-warn', 'ai');
        });
        const kept: string[] = [];
        // Round nineteen: asides in brackets ("[His name is Harry.]") go before anything else.
        for (const r of split) kept.push(await keep(applySwaps(dropAsides(cleanOutput(r.answer, voice), piece), voice.swaps), piece, pieceVec, nearby));
        // A character with an accent is meant to say the reader's words plainly, so only the others are asked again.
        const echo = reply || voice.dialect ? undefined : split.map((r) => cleanOutput(r.answer, voice)).find((a) => a && echoesInput(a, piece));
        // A rewrite that talks back to the writer is never used, and neither is one that is only outcries for a sentence
        // with points in it. One that lost the reader's link gets it back where it sat in the reader's sentence.
        // A rewrite that talks back to the writer, is only outcries, refuses, drops one of the reader's names or turns
        // their yes or no around is never used (rejectTry). One that lost the reader's link gets it back where it sat.
        const why = kept.map((k, i) => rejectTry(k, split[i].answer, piece, LANG, reply, story, names, self)
          // Round seventeen: a try for a whole paragraph has to keep most of it, or the paragraph is written in pieces.
          || (whole && !reply && k && keepsTooLittle(k, piece) ? 'keeps too little of your paragraph' : ''));
        // Round seventeen: when one try keeps the reader's "no" or question and another leaves it out, the one that
        // keeps it wins.
        if (!reply) dropsTheNo(kept.map((k, i) => (why[i] ? '' : k)), piece, LANG).forEach((d, i) => { if (d) why[i] = 'leaves out your no'; });
        const lost = kept.map((k) => (reply || !k ? [] : missingLinks(k, piece, bare)));
        const candidates = kept.map((k, i) => (why[i] ? '' : lost[i].length ? addLinks(k, lost[i], piece) : k));
        const candVecs = await e.embed(candidates.map((c) => c || ' '), EMBED_MODEL);
        // Round eleven: with each try, what the checks left of it, why it was thrown out and how it scored, so a smoke
        // test log says why an answer sounds off, not only that it does.
        const record: Recorded = {
          character: voice.id, piece, ...near, tries: split.map((r) => r.answer), round, kept, why,
          meaning: candidates.map((c, i) => (c ? round2(cosine(candVecs[i], pieceVec)) : null)),
          voice: candidates.map((c, i) => (c && centre ? round2(cosine(candVecs[i], centre)) : null)),
          chosen: -1,
        };
        recording.push(record);
        if (mustKeep) {
          candidates.forEach((c, i) => {
            if (!c || copiesLine(c, voice.lines) || (carriesNo(piece, LANG) && yesNoChange(c, piece, LANG) === 'omit')) return;
            const m = cosine(candVecs[i], pieceVec);
            if (m >= LOST_MIN && (!fallback || m > fallback.meaning)) fallback = { ok: false, covered: 1, meaning: m, text: c, thought: split[i].thought };
          });
        }
        if (mustKeep && names.length && !whole) {
          split.forEach((r) => {
            const c = joinSentences(cleanTry(applySwaps(dropAsides(cleanOutput(r.answer, voice), piece), voice.swaps), piece, voice, LANG, false, nearby, true, true));
            if (!c || !touchedCopy(c, piece) || copiesLine(c, voice.lines) || rejectTry(c, r.answer, piece, LANG, false, story, names, self)) return;
            if (carriesNo(piece, LANG) && yesNoChange(c, piece, LANG) === 'omit') return;
            if (!touched.some((t) => t.text === c)) touched.push({ text: c, thought: r.thought });
          });
        }
        // Round nineteen: the real lines this round's tries copied aren't shown in the next round.
        const copied = round < rounds ? linesCopied(split.map((r) => r.answer), shown) : [];
        if (copied.length) {
          shown = shown.filter((l) => !copied.includes(l));
          messages = told(buildMessages(voice, shown, piece, level, LANG, mode, near, story, keepNames, self.length > 0));
          asking = messages;
          say(`${label}a try copied ${copied.length === 1 ? 'a real line' : `${copied.length} real lines`}, so the next round leaves ${copied.length === 1 ? 'it' : 'them'} out`, 'term-dim', 'checks');
        }
        kept.forEach((k, i) => say(`${label}try ${i + 1} after the checks: ${k ? short(k) : '(nothing left)'}${why[i] ? ` [${why[i]}]` : ''}${lost[i].length ? ' [lost the link, put back]' : ''}`, 'term-dim', 'checks'));
        // A character with an accent is meant to say the reader's sentence in plain words (the accent comes after), so
        // a plain copy of it isn't thrown out for them.
        const verdict: Verdict = judge(candidates, candVecs, pieceVec, centre, voice.lines, voice.dialect ? '' : piece, passBar, meaningMin);
        // Round thirteen: the next round doesn't show the copy (the model repeated it); it asks for other words.
        if (echo && round < rounds) { asking = askInOtherWords(messages, piece, voice); temperature = TEMPERATURE.otherWords; }
        // Round eighteen: when tries told the reader's story as I, the next round says plainly to tell it about them.
        const asI = story && !self.length && why.includes('tells your story as I');
        if (asI && round < rounds) { asking = askAsStory(echo ? asking : messages, said); say(`${label}a try told your story as I, so the next round asks to tell it about ${storySubject(said)}`, 'term-dim', 'checks'); }
        if (verdict.index < 0) {
          say(`${label}round ${round}: no usable try${echo && round < rounds ? '; a try handed your words back, so the next round asks for the character\'s own words' : ''}`, 'term-amber', 'checks');
          continue;
        }
        let ok = verdict.ok;
        // Round sixteen: a try that keeps the meaning but scored low as one block gets read a sentence at a time.
        const pick = candidates[verdict.index];
        if (!ok && centre && !thin && passBar > -Infinity && verdict.meaning >= meaningMin && pick && !copiesLine(pick, voice.lines)
          && (reply || !echoesInput(pick, piece)) && soundsLike(await voiceOf(pick), await ownVoice(), fullBar)) {
          ok = true;
          say(`${label}round ${round}: try ${verdict.index + 1} sounds like ${voice.short} read a sentence at a time`, 'term-hi', 'checks');
        }
        // When none passes, the try closest in meaning (the one that carries the most of the text) is kept.
        // Round twelve: never a copy of a book line or of the reader's words (the voiced copy judge() may fall back on).
        const plain = (c: string) => !c || copiesLine(c, voice.lines) || (!reply && !voice.dialect && echoesInput(c, piece));
        const closest = closestInMeaning(candidates.map((c) => (plain(c) ? '' : c)), candVecs, pieceVec);
        const index = ok || closest < 0 ? verdict.index : closest;
        const meaning = cosine(candVecs[index], pieceVec);
        const voiceScore = centre ? cosine(candVecs[index], centre) : null;
        const needs = !centre ? 'n/a' : thin ? 'not required' : `needs ${fullBar.toFixed(2)}`;
        say(`${label}round ${round}: best is try ${index + 1}; meaning ${meaning.toFixed(2)} (needs ${meaningMin.toFixed(2)}), voice ${voiceScore === null ? 'n/a' : `${voiceScore.toFixed(2)} (${needs})`}: ${ok ? 'passes' : 'does not pass'}`, ok ? 'term-hi' : 'term-amber', 'checks');
        if (lost[index].length) say(`${label}this try lost your link, so it is put back where it sat in your sentence`, 'term-amber', 'checks');
        record.chosen = index;
        record.passes = ok;
        // Round twenty: a try that leaves out the reader's "no" or question counts as covering less of the part, and
        // while a round is left the model is asked again, with the sentence to keep named (in the Dec 22 Extra large run
        // every try in a round could drop it, one passed, and the page stopped there).
        const omits = !reply && yesNoChange(candidates[index], piece, LANG) === 'omit';
        const scored: Try = { ok, covered: candidates[index] ? (omits ? 0.5 : 1) : 0, meaning, text: candidates[index], thought: split[index].thought, omits };
        if (better(scored, best)) best = scored;
        if (ok && !omits) break;
        if (omits && round < rounds) {
          asking = keepTheNo(asking, piece, LANG);
          say(`${label}round ${round}: the best try leaves out your "no" or question, so the next round asks to keep it`, 'term-amber', 'checks');
        }
        if (echo && round < rounds) say(`${label}a try handed your words back, so the next round asks for the character's own words`, 'term-dim', 'checks');
      }
      // Round twenty: a try that keeps the reader's "no" (the fallback above) beats one that drops it when neither passes.
      // Round twenty-four: and also when the one that drops it passes, if the one that keeps it is about as close in
      // meaning (Eori's "I don't FUCKING let it happen." lost to "I will make it happen.").
      if (best?.omits && fallback && (!best.ok || fallback.meaning >= best.meaning - NO_MARGIN)) {
        say(best.ok
          ? `${label}the best try leaves out your "no", and one that keeps it is about as close in meaning, so that one is used`
          : `${label}no try passed, and the best one leaves out your "no", so the closest try that keeps it is used`, 'term-amber', 'checks');
        return fallback;
      }
      if (!best && fallback) {
        say(`${label}no try passed, but this part holds ${names.length ? 'a name' : 'your "no"'}, so the closest try that keeps it is used`, 'term-amber', 'checks');
        return fallback;
      }
      if (!best && touched.length) {
        const vecs = await e.embed(touched.map((t) => t.text), EMBED_MODEL);
        const i = closestInMeaning(touched.map((t) => t.text), vecs, pieceVec);
        const m = i >= 0 ? cosine(vecs[i], pieceVec) : 0;
        if (i >= 0 && m >= LOST_MIN) {
          say(`${label}every try that kept your name handed your words back, so the one with ${voice.short}'s own touch is used`, 'term-amber', 'checks');
          return { ok: false, covered: 1, meaning: m, text: touched[i].text, thought: touched[i].thought };
        }
      }
      // A best try that lost the sentence's point (far from it in meaning) is not used: the sentence is left out.
      if (best && !best.ok && !reply && best.meaning < LOST_MIN) {
        say(`${label}the best try lost your point (meaning ${best.meaning.toFixed(2)}, under ${LOST_MIN})`, 'term-amber', 'checks');
        return undefined;
      }
      return best;
    };

    // The reader sees the real lines under the answer, also for a character with an accent whose lines the model
    // never sees (the card says they are where the accent comes from).
    let base = { brief: briefText, lines: examples, accent: !!voice.dialect };
    const paraVecs = paras.length > 1 ? await e.embed(paraTexts, EMBED_MODEL) : [q];
    interface Pass { answer: string; texts: string[]; thought: string; weak: boolean; leftOut: number; voiceScore: number; meaning: number; like?: { text: string; src: string; score: number } }
    /** Writes every paragraph with the given lines shown to the model, then scores the whole answer. */
    const writeParts = async (lines: Line[], rounds: number, tag: string): Promise<Pass> => {
      // What each of the reader's lines became; a title stays as written.
      const outs: Written[][] = layout.map(() => []);
      let thought = '';
      let weak = false;
      let leftOut = 0;
      for (let i = 0; i < paras.length; i++) {
        const p = paras[i];
        const many = paras.length > 1;
        const label = `${tag}${many ? `paragraph ${i + 1} of ${paras.length}: ` : ''}`;
        if (many) say(`${label}${short(p.text)}`, 'term-dim', 'ai');
        // Round fifteen: the whole paragraph first, with the paragraphs around it in view.
        const best = await attempt(p.text, paraVecs[i], label, many ? ` ${i + 1}/${paras.length}` : '', lines, rounds, reply || !many ? {} : around(paraTexts, i, AROUND_PARAGRAPH), p.pieces.length > 1);
        if (best?.text) {
          outs[p.block].push({ text: best.text, raw: p.text, end: true, asWritten: false });
          thought = best.thought;
          if (!best.ok) weak = true;
          continue;
        }
        if (reply) continue;
        // No try kept the whole paragraph: it is written a piece at a time, as for the smaller models.
        const pieces = p.pieces;
        const pieceVecs = pieces.length > 1 && left() > 0 ? await e.embed(pieces.map((x) => x.text), EMBED_MODEL) : [];
        if (pieceVecs.length) say(`${label}no usable try for the whole paragraph, so it is written a piece at a time`, 'term-amber', 'checks');
        for (let j = 0; j < pieces.length; j++) {
          const sub = pieceVecs.length
            ? await attempt(pieces[j].text, pieceVecs[j], `${label}piece ${j + 1} of ${pieces.length}: `, ` ${i + 1}.${j + 1}`, lines, rounds, around(pieces.map((x) => x.text), j))
            : undefined;
          if (sub?.text) {
            outs[p.block].push({ ...pieces[j], text: sub.text, asWritten: false });
            if (!sub.ok) weak = true;
          } else if (voice.dialect) {
            // For a character with an accent, plain words are the point: the piece is kept in plain words and the
            // accent is added to it after, so it doesn't come back as the reader wrote it.
            outs[p.block].push({ text: applySwaps(pieces[j].text, voice.swaps), raw: applySwaps(pieces[j].raw, voice.swaps), end: pieces[j].end, asWritten: true });
          } else {
            // Round fourteen: a piece no try kept is left out instead of handed back as the reader wrote it.
            leftOut++;
          }
        }
        if (!voice.dialect && pieces.length && !pieceVecs.length) say(`${label}no usable try, so this paragraph is left out`, 'term-warn', 'checks');
      }
      // Written a part at a time, each piece may open with the same catchphrase: it is said once.
      const written = layout.map((b, bi) => (b.heading ? '' : joinSentences(stitchParts(outs[bi]))));
      const once = onceEachBlocks(written, said);
      const texts = layout.map((b, bi) => (b.heading ? b.text : once[bi]));
      // The answer as the reader will see it (in plain words for a character with an accent), with their line breaks.
      const answer = once.some(Boolean) ? joinBlocks(layout.map((b, bi) => ({ gap: b.gap, text: texts[bi] }))) : '';
      if (once.join('|') !== written.join('|')) say(`${tag}a catchphrase or sentence said twice is kept once: ${short(answer)}`, 'term-dim', 'checks');
      let voiceScore = 0;
      let meaning = 0;
      let like: Pass['like'];
      if (answer) {
        const [whole] = await e.embed([answer], EMBED_MODEL);
        meaning = cosine(whole, q);
        // The real line the answer sounds most like (for the smoke test's log).
        vecs.forEach((v, i) => { const s = cosine(whole, v); if (!like || s > like.score) like = { text: voice.lines[i].text, src: voice.lines[i].src, score: round2(s) }; });
        if (centre) {
          // Round sixteen: the answer's voice is read a sentence at a time, and it passes when it reaches the lines'
          // bar or sounds clearly more like the character than the reader's own text did.
          voiceScore = await voiceOf(answer);
          const own = await ownVoice();
          const plainVoice = !soundsLike(voiceScore, own, fullBar);
          if (judgeWhole && plainVoice) weak = true;
          if (parts.length > 1) say(`${tag}whole answer: meaning ${meaning.toFixed(2)}, voice ${voiceScore.toFixed(2)} a sentence at a time, your text ${own.toFixed(2)}${thin ? '' : ` (needs ${fullBar.toFixed(2)}, or more than your text): ${judgeWhole && plainVoice ? 'does not pass' : 'passes'}`}`, judgeWhole && plainVoice ? 'term-amber' : 'term-hi', 'checks');
        }
      }
      return { answer, texts, thought, weak, leftOut, voiceScore, meaning, like };
    };

    let pass = await writeParts(forModel, ROUNDS, '');
    let secondGo = false;
    // Round seven: when the answer sounds plain, the model gets one more go with lines picked for how the character
    // sounds instead of for the topic. The new answer is kept when it sounds more like them and keeps the meaning.
    if (centre && !thin && pass.answer && pass.weak && !pass.leftOut && left() > 0) {
      const typical = fitLines(voiceExamples(voice.lines, vecs, LINES_MAX));
      say(`the answer sounds plain, so one more go with ${typical.length} lines picked for how ${voice.short} sounds`, 'term-amber', 'checks');
      const again = await writeParts(forModelOf(typical), 1, 'voice lines: ');
      const keepsMeaning = again.meaning >= pass.meaning - 0.05;
      if (again.answer && again.leftOut <= pass.leftOut && again.voiceScore > pass.voiceScore && keepsMeaning) {
        say(`the voice-lines answer sounds more like ${voice.short} (voice ${again.voiceScore.toFixed(2)} against ${pass.voiceScore.toFixed(2)}), so it is used`, 'term-hi', 'checks');
        pass = again;
        secondGo = true;
        base = { ...base, lines: typical, brief: buildMessages(voice, forModelOf(typical), said, level, LANG, mode, {}, story)[0].content };
      } else say(`the first answer is kept (voice ${pass.voiceScore.toFixed(2)}, meaning ${pass.meaning.toFixed(2)})`, 'term-dim', 'checks');
    }
    const { answer, texts, thought, weak, leftOut } = pass;
    const detail: Made['detail'] = {
      level, mode, meaning: round2(pass.meaning), voice: centre ? round2(pass.voiceScore) : null, needs: centre && !thin ? round2(fullBar) : null,
      lineCount: voice.lines.length, secondGo, like: pass.like, plain: voice.dialect ? answer : undefined,
    };
    // Round twelve: even when no part could be used, the card shows the reader's text as written (with the character's
    // word swaps), says so in its label, and keeps the usual note, instead of an empty card.
    if (!answer) { say('no try was usable', 'term-warn'); addCard(voice, { ...base, detail, note: t('sa-no-rewrite') }); return; }
    // The accent goes on each line the model wrote; a title stays as the reader wrote it.
    const spoken = voice.dialect
      ? joinBlocks(layout.map((b, bi) => ({ gap: b.gap, text: b.heading || !texts[bi] ? texts[bi] : slur(texts[bi], voice.dialect!) })))
      : answer;
    const chosen = tidy(restore(spoken, prot.kept, !!voice.dialect, bare), text);
    // Nothing left that reads as words: no answer on the card, only the note.
    if (!chosen) { say('nothing left that reads as words', 'term-warn'); addCard(voice, { ...base, detail, thought, note: t('sa-nothing') }); return; }
    if (containsBlocked(chosen, blocklist)) { say('the answer has a blocked word', 'term-warn'); addCard(voice, { ...base, detail, note: t('sa-blocked') }); return; }
    say(`done: ${chosen.length} characters`, 'term-hi');
    addCard(voice, {
      ...base,
      text: chosen,
      thought,
      tag: fill(t(reply ? 'sa-tag-reply' : 'sa-tag-ai'), { name: voice.short }),
      note: leftOut ? fill(t('sa-left-out'), { n: String(leftOut), total: String(parts.length), name: voice.short }) : weak ? t('sa-weak') : undefined,
      parts: { leftOut, total: parts.length },
      names: mustKeep,
      self,
      detail,
    });
  }

  // ---- A run: one character, or All ---------------------------------------------------------------------------------
  async function run(fromConsent = false) {
    if (busy) return;
    clearResults();
    const checked = guard(input.value, blocklist);
    if (!checked.ok) { showError(t(`sa-${checked.reason}`)); return; }
    // Round twelve: a smoke test picking up where it stopped runs only the characters it is missing.
    const order = runOrder(selected('voice'), ids).filter((id) => !hooks.only || hooks.only.includes(id));
    if (!order.length) return;
    const all = order.length > 1;
    const mode: Mode = think.checked ? 'reply' : 'rewrite';
    busy = true;
    stopAsked = false;
    go.disabled = true;
    turn = null;
    clearLog();
    recording = [];
    cardsMade = [];
    saveTries.hidden = true;
    runInfo = { input: checked.text, model: '', mode };
    const unmirror = mirrorConsole();
    log(`page language ${LANG}; your text: ${checked.text.length} characters; ${all ? `All: ${order.length} characters, one after another` : order[0]}; ${mode === 'reply' ? 'Think-Alike Experiment on' : 'Think-Alike Experiment off'}`);
    try {
      step(t('sa-loading-voice'));
      // Round twenty-five: on his own computer with `serve --ai`, the local server runs the AI and the matching models,
      // so the browser needs no WebGPU and downloads nothing.
      const server = await serverAI();
      // No WebGPU, no AI: the page says so and downloads nothing.
      const gpu = server ? { ok: true, shaderF16: true, fallback: false } : await gpuInfo();
      if (server) log(`AI: in the local server on this computer (Ollama), not in this browser; matching models from ${server.matching}`, 'term-hi');
      else log(`WebGPU: ${gpu.ok ? `yes${gpu.shaderF16 ? ', with 16-bit numbers' : ''}` : 'no'}`);
      if (!gpu.ok) { showError(t('sa-no-gpu')); return; }
      if (server && !server.ollama) { showError('The local server is running, but Ollama is not. Start Ollama (or install it from ollama.com), then press the button again.'); return; }
      const e = await loadEngines();
      // Round twenty-three: with the offline download (tools/offline.ps1), every model comes from this computer.
      // Round twenty-four: said in the page's own pane, the download notice and the progress line too, so it's seen.
      const local = !server && !!(await e.localModels());
      modelsFrom = server ? 'in the local server' : local ? 'from this computer' : 'download';
      if (local) {
        log('models: from this computer (models/local.json), not Hugging Face or GitHub', 'term-hi');
        log('models: from this computer (models/local.json), not Hugging Face or GitHub', 'term-hi', 'ai');
      } else log('models: from the internet (no models/local.json on this site)', 'term-dim', 'ai');
      // Round fourteen: the size is the option picked in the model size switch (Large unless the reader switched).
      const pickedSize = document.querySelector('#sa-size [role="tab"][aria-selected="true"]')?.id.replace('sa-size-', '') ?? '';
      size = (pickedSize in MODELS ? pickedSize : DEFAULT_SIZE) as ModelSize;
      const model = modelId(size, gpu.shaderF16);
      runInfo.model = model;
      const pulled = server?.models[size === 'xl' ? 'xl' : 'large'];
      if (server) log(`AI model: Ollama's ${pulled ?? '?'} for the ${size} size`, 'term-hi', 'ai');
      if (server && pulled && server.missing.includes(pulled)) {
        showError(`Ollama doesn't have ${pulled} yet. Run "ollama pull ${pulled}" once (it needs the internet that one time), then press the button again.`);
        return;
      }
      // Ask before any download: the small matching model and the AI model.
      const needEmbed = !agreed.embed && !(await embedSaved());
      const needModel = !agreed.model && !(await e.isSaved(model));
      if (!fromConsent && (needEmbed || needModel)) {
        if (local) $('sa-consent-title').textContent = t('sa-consent-local-title');
        $('sa-consent-text').textContent = needModel
          ? fill(t(local ? 'sa-consent-model-local' : 'sa-consent-model'), { gb: ((await e.vramNeeded(model)) / 1024).toFixed(1) })
          : t(local ? 'sa-consent-embed-local' : LANG === 'en' ? 'sa-consent-embed' : 'sa-consent-embed-multi');
        consent.hidden = false;
        progress.hidden = true;
        log('waiting for you to say yes to the download', 'term-amber');
        return;
      }
      if (fromConsent) { agreed.embed = true; agreed.model = true; }
      consent.hidden = true;
      // The reader's text as a vector, once for every character.
      step(t('sa-matching'));
      log(`matching model: ${EMBED_MODEL}`, '', 'match');
      const [q] = await e.embed([checked.text], EMBED_MODEL, (f) => step(t('sa-loading-embed'), f, `matching model ${modelsFrom} ${pct(f)}`));
      log('your text turned into a vector', '', 'match');
      // The AI model, loaded once in its own thread.
      log(`AI model: ${model}`, '', 'ai');
      await e.loadModel(model, (f, txt) => { step(t('sa-loading-model'), f, local && f < 1 ? `AI model from this computer ${pct(f)}` : txt || `AI model ${pct(f)}`); logProgress('load', `loading ${pct(f)}`, 'ai'); });
      log('AI model ready', 'term-hi', 'ai');
      e.whenRestarted((why) => log(`AI model restarted (${why})`, 'term-amber', 'ai'));
      if (all) { stop.hidden = false; stop.disabled = false; }
      // With All, the next character's lines are read and matched (matching model's thread) while the AI model writes
      // for this one (its own thread). The AI model itself runs one character at a time: a second copy would need
      // another 1 GB or more of graphics memory.
      const prepFor = (i: number) => {
        const p = prepare(e, order[i], q, sayFor(all ? order[i] : ''));
        p.catch(() => {}); // handled when it's awaited
        return p;
      };
      let next: Promise<Prepared> | undefined = prepFor(0);
      let finished = 0;
      for (let i = 0; i < order.length; i++) {
        if (stopAsked) { log('stopped by you', 'term-amber'); done.textContent = t('sa-stopped'); done.hidden = false; break; }
        const current: Promise<Prepared> = next!;
        next = i + 1 < order.length ? prepFor(i + 1) : undefined;
        let prep: Prepared;
        try {
          prep = await current;
        } catch (err) {
          log(`[${order[i]}] error: ${String((err as Error).message ?? err)}`, 'term-warn');
          if (!all) throw err;
          continue;
        }
        const say = sayFor(all ? prep.voice.short : '');
        hooks.turn?.(prep.voice.id);
        turn = all ? { name: prep.voice.short, n: i + 1, total: order.length } : null;
        const level = Math.min(prep.voice.crudeness, maxCrudeness(prep.voice));
        try {
          await write(e, prep, checked.text, q, level, mode, say);
          finished++;
        } catch (err) {
          // A graphics card can say yes to WebGPU and still fail to run the model (too little memory, driver bugs).
          // It would fail the same way for the next character, so the run stops here.
          say(`error: ${String((err as Error).stack ?? err).slice(0, 600)}`, 'term-warn');
          // Round nineteen: when the card ran the model before and stopped partway (and a restart didn't help), it isn't
          // too small for it, so the page says so instead of pointing at Large.
          const partway = finished > 0 || gpuLost(err);
          showError(fill(t(partway ? 'sa-gpu-lost' : 'sa-gpu-failed'), { error: String((err as Error).message ?? err) }));
          break;
        }
      }
      if (all && finished === order.length) { done.textContent = fill(t('sa-all-done'), { total: String(order.length) }); done.hidden = false; }
      log(`finished: ${finished} of ${order.length}`, 'term-hi');
    } catch (err) {
      log(`error: ${String((err as Error).stack ?? err).slice(0, 600)}`, 'term-warn');
      showError(fill(t('sa-failed'), { error: String((err as Error).message ?? err) }));
    } finally {
      unmirror();
      busy = false;
      turn = null;
      go.disabled = false;
      stop.hidden = true;
      progress.hidden = true;
      saveTries.hidden = !recording.length;
    }
  }

  // Round ten: the AI's tries from the last run, as a file in the format tests/replays/ reads. Saved on this device only
  // when the reader presses the button; nothing is sent anywhere.
  saveTries.addEventListener('click', () => {
    const file = replayFile(runInfo, recording, LANG);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`${JSON.stringify(file, null, 1)}\n`], { type: 'application/json' }));
    a.download = `soundalike-tries-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  });

  // Round eleven: the Smoke test tab (src/pages/smoke-test.astro) has the same parts as Try it, with the reader's controls
  // hidden. Its code (smoke.ts) loads only on that page.
  if (document.getElementById('try')?.dataset.smoke !== undefined) {
    void import('./smoke.ts').then((m) => m.start({
      busy: () => busy,
      runAll: async (text: string, on = {}, only?: string[]) => {
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const all = document.querySelector<HTMLInputElement>(`input[name="voice"][value="${ALL}"]`);
        if (all) { all.checked = true; all.dispatchEvent(new Event('change', { bubbles: true })); }
        if (think.checked) { think.checked = false; think.dispatchEvent(new Event('change', { bubbles: true })); }
        hooks = { ...on, ...(only ? { only } : {}) };
        try { await run(true); } finally { hooks = {}; }
        return { cards: cardsMade, tries: recording, model: runInfo.model, error: error.hidden ? '' : error.textContent ?? '' };
      },
      stop: () => { if (busy) { stopAsked = true; stop.disabled = true; } },
      stopped: () => stopAsked,
      // Round nineteen: a fresh start of the AI model between texts, so nothing from hours of work carries over.
      restart: async () => {
        if (!engines) return;
        const e = await engines;
        await e.restartModel('between smoke test texts');
      },
      lang: LANG,
    }));
  }

  go.addEventListener('click', () => run());
  $('sa-download').addEventListener('click', () => run(true));
  stop.addEventListener('click', () => { stopAsked = true; stop.disabled = true; log('stop asked: finishing this character first', 'term-amber'); });

  // Say it up front when this browser can't run the AI, instead of after the reader has typed something.
  void Promise.all([gpuInfo(), serverAI()]).then(([gpu, server]) => {
    if (gpu.ok || server) return;
    showError(t('sa-no-gpu'));
    go.disabled = true;
  });
}
