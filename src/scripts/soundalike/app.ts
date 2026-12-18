// The sound-alike page (src/pages/index.astro). Small on purpose: the models and their code load with import() only
// after the reader presses a button, and nothing downloads a model without the reader's go-ahead.
// Every sentence it shows comes from #ui-strings (t()), so it is translated with the page.
import { t } from '../i18n.ts';
import { url } from '../../lib/site';
import blocklist from '../../data/blocklist.json' with { type: 'json' };
import {
  applySwaps, buildMessages, centroid, cleanOutput, containsBlocked, copiesInputSentence, cosine, coverage, COVER_SHARE,
  embedModelFor, flipsSpeaker, guard, inLanguage, isBookLine, joinSentences, judge, keepToInput, limitDashes, maxCrudeness,
  maxTokensFor, modelId, pickExamples, protect, restore, sentences, siteLang, slur, stopLoops, stripNames, tidy, voiceBar, type Line, type NameGroup, type ModelSize, type Verdict, type Voice,
} from './voice.ts';
import { gpuInfo } from './gpu.ts';

type SiteVoice = Voice;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fill = (text: string, vars: Record<string, string>) => text.replace(/%(\w+)%/g, (_, k) => vars[k] ?? '');

/** Rounds of tries before the page shows its best answer anyway (each round asks the model for three). */
const ROUNDS = 2;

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
  const consent = $('sa-consent');
  const progress = $('sa-progress');
  const bar = $<HTMLProgressElement>('sa-bar');
  const status = $('sa-status');
  const result = $('sa-result');
  const out = $('sa-out');
  const tag = $('sa-tag');
  const sources = $('sa-sources');
  const sourcesTitle = $('sa-sources-title');
  const error = $('sa-error');
  const crude = $<HTMLInputElement>('sa-crude');
  const crudeName = $('sa-crude-name');
  const brief = $('sa-brief');
  const logBox = $('sa-log-box');
  const logScreen = logBox.querySelector<HTMLElement>('.terminal__screen')!;
  let busy = false;

  // ---- The log under the loading bar -------------------------------------------------------------------------------
  // Every step, download, try and check, written as it happens. Machine output in English (like /debug/), so it isn't
  // translated. A line that only reports download progress is updated in place instead of adding a line per percent.
  const started = { at: 0 };
  let live: HTMLElement | null = null;
  let liveKey = '';
  const clock = () => `${((performance.now() - started.at) / 1000).toFixed(1).padStart(5)}s`;
  const line = (text: string, cls = '') => {
    const row = document.createElement('div');
    row.className = 'term-row';
    const k = document.createElement('span');
    k.className = 'term-k';
    k.textContent = clock();
    const v = document.createElement('span');
    v.className = `term-v ${cls}`.trim();
    v.textContent = text;
    row.append(k, v);
    logScreen.insertBefore(row, logScreen.querySelector('.terminal__cursor'));
    logScreen.scrollTop = logScreen.scrollHeight;
    return row;
  };
  const log = (text: string, cls = '') => { live = null; liveKey = ''; line(text, cls); };
  /** A progress line: the same key updates the last line instead of adding one. */
  const logProgress = (key: string, text: string) => {
    if (live && liveKey === key) {
      live.querySelector('.term-k')!.textContent = clock();
      live.querySelector('.term-v')!.textContent = text;
      return;
    }
    live = line(text, 'term-dim');
    liveKey = key;
  };
  const clearLog = () => {
    logScreen.querySelectorAll(':scope > :not(.terminal__cursor)').forEach((el) => el.remove());
    started.at = performance.now();
    live = null;
    liveKey = '';
    logBox.hidden = false;
  };
  /** While the AI works, what the page's own code writes to the browser console goes into the log too. */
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

  input.addEventListener('input', () => { $('sa-count').textContent = String(input.value.length); });

  // The crudeness slider starts at the character's own level, and a child can't go past "mild".
  const showCrude = () => { crudeName.textContent = t(`sa-crude-${crude.value}`); crude.setAttribute('aria-valuetext', crudeName.textContent ?? ''); };
  const resetCrude = () => {
    const el = document.querySelector<HTMLInputElement>('input[name="voice"]:checked');
    if (!el) return;
    crude.max = el.dataset.max ?? '3';
    crude.value = el.dataset.crudeness ?? '0';
    showCrude();
  };
  crude.addEventListener('input', showCrude);
  resetCrude();
  document.querySelectorAll<HTMLInputElement>('input[name="voice"]').forEach((el) =>
    el.addEventListener('change', () => { consent.hidden = true; resetCrude(); }));

  const selected = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? '';
  const showError = (msg: string) => { error.textContent = msg; error.hidden = false; if (!logBox.hidden) log(`shown to you: ${msg}`, 'term-warn'); };
  /** Takes the last answer off the page, so an old answer never stays up under a new error. */
  const clearResult = () => {
    result.hidden = true;
    out.textContent = '';
    tag.textContent = '';
    sources.replaceChildren();
    brief.textContent = '';
    error.hidden = true;
  };
  const step = (label: string, fraction?: number, detail?: string) => {
    progress.hidden = false;
    status.textContent = label;
    if (fraction === undefined) bar.removeAttribute('value'); else bar.value = fraction;
    if (fraction === undefined && !detail) log(label, 'term-h');
    else logProgress(label, detail ?? `${label} ${pct(fraction ?? 0)}`);
  };

  function show(text: string, label: string, list: Line[]) {
    out.textContent = text;
    tag.textContent = label;
    sourcesTitle.textContent = t('sa-sources-ai');
    sourcesTitle.parentElement!.hidden = !list.length;
    sources.replaceChildren(...list.map((l) => {
      const li = document.createElement('li');
      const small = document.createElement('small');
      li.textContent = `“${l.text}” `;
      small.textContent = l.src;
      li.append(small);
      return li;
    }));
    result.hidden = false;
  }

  /** Vectors for the character's real lines, worked out once per visit in the browser. */
  async function vecsFor(e: Engines, voice: SiteVoice): Promise<number[][]> {
    let v = lineVecs.get(voice.id);
    if (!v) {
      step(t('sa-matching'));
      log(`matching model: ${EMBED_MODEL}; reading ${voice.lines.length} real lines of ${voice.short}`);
      v = await e.embed(voice.lines.map((l) => l.text), EMBED_MODEL, (f) => step(t('sa-loading-embed'), f, `matching model download ${pct(f)}`));
      lineVecs.set(voice.id, v);
      log(`${v.length} lines turned into vectors`);
    }
    return v;
  }

  async function rewrite(e: Engines, voice: SiteVoice, text: string, model: string) {
    const vecs = await vecsFor(e, voice);
    const [q] = await e.embed([text], EMBED_MODEL);
    const examples = pickExamples(q, voice.lines, vecs);
    log(`picked ${examples.length} real lines closest to your text`);
    log(`AI model: ${model}`);
    await e.loadModel(model, (f, text) => step(t('sa-loading-model'), f, text || `AI model ${pct(f)}`));
    log('AI model ready');
    const shown = voice.dialect ? [] : examples;
    const level = Math.min(Number(crude.value), maxCrudeness(voice));
    const groups = await getNames();
    // The model sees the lines without story names, so it copies the style and not the story. The reader still sees
    // the lines as written, under the answer.
    const forModel = shown.map((l) => ({ ...l, text: stripNames(l.text, groups) || l.text }));
    // Links, hashtags and names in capitals become [L1], [L2] … so the model can't break them; restore() puts them back.
    const prot = protect(text);
    const said = prot.text;
    const messages = buildMessages(voice, forModel, said, level, LANG);
    brief.textContent = messages[0].content;
    log(`crudeness ${level}; language ${LANG}; ${prot.kept.length} link(s), hashtag(s) or name(s) kept safe: ${prot.kept.join(', ') || 'none'}`);
    log(`instructions for the AI: ${messages[0].content.length} characters (shown under the answer)`);
    // The reader's text and each of its sentences, to check every sentence of an answer against.
    const parts = sentences(said);
    const partVecs = parts.length > 1 ? await e.embed(parts, EMBED_MODEL) : [];
    const closeness = (v: ArrayLike<number>) => Math.max(cosine(v, q), ...partVecs.map((p) => cosine(v, p)));
    /**
     * Drops what the model added (story names, made-up sentences, comments on the text, book lines, sentences handed
     * back from the reader's text), stops at a loop, and keeps it to length. A character with an accent says the
     * reader's words in plain English first, so their sentences aren't checked for copies of the reader's.
     */
    const keep = async (answer: string): Promise<{ text: string; vecs: ArrayLike<number>[] }> => {
      const own = sentences(stopLoops(answer)).filter((s) =>
        !isBookLine(s, voice.lines) && (voice.dialect !== undefined || !copiesInputSentence(s, said)));
      const vecs = own.length ? await e.embed(own, EMBED_MODEL) : [];
      const kept = keepToInput(joinSentences(own), said, groups, vecs.map(closeness));
      const keptVecs = sentences(kept).map((k) => vecs[own.indexOf(k)]).filter((v) => v !== undefined);
      const text = voice.tics?.maxDashes !== undefined ? limitDashes(kept, voice.tics.maxDashes) : kept;
      return { text, vecs: keptVecs };
    };
    // A character with an accent is compared in plain words, before slur() adds it, since the embedding model can't
    // read the accent; their lines are compared by letters only, accent or not.
    const centre = voice.dialect ? null : centroid(vecs);
    const passBar = centre ? voiceBar(vecs, centre) : 0;
    // The voice check: meaning first, then voice. Copies of a book line and near copies of the reader's own text never
    // count. An answer that talks back to the writer instead of speaking as them, or leaves out part of their text,
    // doesn't pass either. When no try passes, the model gets another round; after that the best usable try is shown
    // with a note.
    let best: { text: string; verdict: Verdict } | undefined;
    for (let round = 1; round <= ROUNDS; round++) {
      step(round === 1 ? t('sa-writing') : t('sa-retrying'));
      log(`round ${round} of ${ROUNDS}: asking for 3 tries, up to ${maxTokensFor(said)} tokens each`);
      const raw = await e.generate(messages, 3, maxTokensFor(said));
      raw.forEach((r, i) => log(`try ${i + 1}: ${r.trim() ? `${r.trim().length} chars: ${short(r.trim().replace(/\s+/g, ' '))}` : '(empty)'}`, r.trim() ? '' : 'term-warn'));
      const kept: { text: string; vecs: ArrayLike<number>[] }[] = [];
      for (const r of raw) kept.push(await keep(applySwaps(cleanOutput(r, voice), voice.swaps)));
      const flipped = kept.map((k) => !!k.text && flipsSpeaker(k.text, said, LANG));
      // Answers that keep the speaker go first; one that talks back is used only if every try did.
      const candidates = kept.map((k, i) => (flipped[i] && flipped.some((f, j) => !f && kept[j].text) ? '' : k.text));
      const candVecs = await e.embed(candidates.map((c) => c || ' '), EMBED_MODEL);
      kept.forEach((k, i) => log(`try ${i + 1} after the checks: ${k.text ? short(k.text) : '(nothing left)'}${flipped[i] ? ' [talks back to you]' : ''}`, 'term-dim'));
      const verdict = judge(candidates, candVecs, q, centre, voice.lines, said, passBar);
      if (verdict.index < 0) { log(`round ${round}: no usable try`, 'term-amber'); continue; }
      const covered = coverage(partVecs, kept[verdict.index].vecs);
      if (flipped[verdict.index] || covered < COVER_SHARE) verdict.ok = false;
      log(`round ${round}: best is try ${verdict.index + 1}; meaning ${verdict.meaning.toFixed(2)}, voice ${verdict.voice === null ? 'n/a' : `${verdict.voice.toFixed(2)} (needs ${passBar.toFixed(2)})`}, covers ${pct(covered)} of your text (needs ${pct(COVER_SHARE)}): ${verdict.ok ? 'passes' : 'does not pass'}`, verdict.ok ? 'term-hi' : 'term-amber');
      if (!best || (verdict.ok && !best.verdict.ok) || (verdict.ok === best.verdict.ok && verdict.meaning > best.verdict.meaning)) {
        best = { text: candidates[verdict.index], verdict };
      }
      if (verdict.ok) break;
    }
    if (!best) { log('no try was usable'); showError(t('sa-no-rewrite')); return; }
    const chosen = tidy(restore(voice.dialect ? slur(best.text, voice.dialect) : best.text, prot.kept, !!voice.dialect), text);
    // Nothing left that reads as words: no answer on the page, only the error.
    if (!chosen) { clearResult(); showError(t('sa-nothing')); return; }
    if (containsBlocked(chosen, blocklist)) { log('the answer has a blocked word'); showError(t('sa-blocked')); return; }
    log(`done: ${chosen.length} characters`, 'term-hi');
    show(chosen, fill(t('sa-tag-ai'), { name: voice.short }), shown);
    if (!best.verdict.ok) showError(t('sa-weak'));
  }

  async function run(fromConsent = false) {
    if (busy) return;
    clearResult();
    const checked = guard(input.value, blocklist);
    if (!checked.ok) { showError(t(`sa-${checked.reason}`)); return; }
    busy = true;
    go.disabled = true;
    clearLog();
    const unmirror = mirrorConsole();
    log(`page language ${LANG}; your text: ${checked.text.length} characters`);
    try {
      step(t('sa-loading-voice'));
      const voice = await getVoice(selected('voice'));
      log(`${voice.short}: ${voice.lines.length} real lines${LANG !== 'en' ? ` (in ${LANG} where translated)` : ''}`);
      // No WebGPU, no AI: the page says so and downloads nothing.
      const gpu = await gpuInfo();
      log(`WebGPU: ${gpu.ok ? `yes${gpu.shaderF16 ? ', with 16-bit numbers' : ''}` : 'no'}`);
      if (!gpu.ok) { showError(t('sa-no-gpu')); return; }
      const e = await loadEngines();
      const model = modelId($<HTMLSelectElement>('sa-size').value as ModelSize, gpu.shaderF16);
      // Ask before any download: the small matching model and the AI model.
      const needEmbed = !agreed.embed && !(await embedSaved());
      const needModel = !agreed.model && !(await e.isSaved(model));
      if (!fromConsent && (needEmbed || needModel)) {
        $('sa-consent-text').textContent = needModel
          ? fill(t('sa-consent-model'), { gb: ((await e.vramNeeded(model)) / 1024).toFixed(1) })
          : t(LANG === 'en' ? 'sa-consent-embed' : 'sa-consent-embed-multi');
        consent.hidden = false;
        progress.hidden = true;
        log('waiting for you to say yes to the download', 'term-amber');
        return;
      }
      if (fromConsent) { agreed.embed = true; agreed.model = true; }
      consent.hidden = true;
      try {
        await rewrite(e, voice, checked.text, model);
      } catch (err) {
        // A graphics card can say yes to WebGPU and still fail to run the model (too little memory, driver bugs).
        log(`error: ${String((err as Error).stack ?? err).slice(0, 600)}`, 'term-warn');
        clearResult();
        showError(fill(t('sa-gpu-failed'), { error: String((err as Error).message ?? err) }));
      }
    } catch (err) {
      log(`error: ${String((err as Error).stack ?? err).slice(0, 600)}`, 'term-warn');
      clearResult();
      showError(fill(t('sa-failed'), { error: String((err as Error).message ?? err) }));
    } finally {
      unmirror();
      busy = false;
      go.disabled = false;
      progress.hidden = true;
    }
  }

  go.addEventListener('click', () => run());
  $('sa-download').addEventListener('click', () => run(true));

  // Say it up front when this browser can't run the AI, instead of after the reader has typed something.
  void gpuInfo().then((gpu) => {
    if (gpu.ok) return;
    showError(t('sa-no-gpu'));
    go.disabled = true;
  });
}
