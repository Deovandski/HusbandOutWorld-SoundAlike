// The sound-alike page (src/pages/index.astro). Small on purpose: the models and their code load with import() only
// after the reader presses a button, and nothing downloads a model without the reader's go-ahead.
// Every sentence it shows comes from #ui-strings (t()), so it is translated with the page.
import { t } from '../i18n.ts';
import { url } from '../../lib/site';
import blocklist from '../../data/blocklist.json' with { type: 'json' };
import {
  applySwaps, buildMessages, centroid, cleanOutput, containsBlocked, cosine, embedModelFor, guard, inLanguage, judge,
  keepToInput, limitDashes, maxCrudeness, maxTokensFor, modelId, pickExamples, sentences, siteLang, slur, stripNames,
  voiceBar, type Line, type NameGroup, type ModelSize, type Verdict, type Voice,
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
  let busy = false;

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
  const showError = (msg: string) => { error.textContent = msg; error.hidden = false; };
  const step = (label: string, fraction?: number) => {
    progress.hidden = false;
    status.textContent = label;
    if (fraction === undefined) bar.removeAttribute('value'); else bar.value = fraction;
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
      v = await e.embed(voice.lines.map((l) => l.text), EMBED_MODEL, (f) => step(t('sa-loading-embed'), f));
      lineVecs.set(voice.id, v);
    }
    return v;
  }

  async function rewrite(e: Engines, voice: SiteVoice, text: string, model: string) {
    const vecs = await vecsFor(e, voice);
    const [q] = await e.embed([text], EMBED_MODEL);
    const examples = pickExamples(q, voice.lines, vecs);
    await e.loadModel(model, (f) => step(t('sa-loading-model'), f));
    const shown = voice.dialect ? [] : examples;
    const level = Math.min(Number(crude.value), maxCrudeness(voice));
    const groups = await getNames();
    // The model sees the lines without story names, so it copies the style and not the story. The reader still sees
    // the lines as written, under the answer.
    const forModel = shown.map((l) => ({ ...l, text: stripNames(l.text, groups) || l.text }));
    const messages = buildMessages(voice, forModel, text, level, LANG);
    // The reader's text and each of its sentences, to check every sentence of an answer against.
    const parts = sentences(text);
    const partVecs = parts.length > 1 ? await e.embed(parts, EMBED_MODEL) : [];
    const closeness = (v: ArrayLike<number>) => Math.max(cosine(v, q), ...partVecs.map((p) => cosine(v, p)));
    /** Drops what the model added (story names, made-up sentences, comments on the text) and keeps it to length. */
    const keep = async (answer: string): Promise<string> => {
      const said = sentences(answer);
      const scores = said.length ? (await e.embed(said, EMBED_MODEL)).map(closeness) : [];
      const kept = keepToInput(answer, text, groups, scores);
      return voice.tics?.maxDashes !== undefined ? limitDashes(kept, voice.tics.maxDashes) : kept;
    };
    // A character with an accent is compared in plain words, before slur() adds it, since the embedding model can't
    // read the accent; their lines are compared by letters only, accent or not.
    const centre = voice.dialect ? null : centroid(vecs);
    const passBar = centre ? voiceBar(vecs, centre) : 0;
    // The voice check: meaning first, then voice. Copies of a book line and near copies of the reader's own text never
    // count. When no try passes, the model gets another round; after that the best usable try is shown with a note.
    let best: { text: string; verdict: Verdict } | undefined;
    for (let round = 1; round <= ROUNDS; round++) {
      step(round === 1 ? t('sa-writing') : t('sa-retrying'));
      const raw = await e.generate(messages, 3, maxTokensFor(text));
      const candidates: string[] = [];
      for (const r of raw) candidates.push(await keep(applySwaps(cleanOutput(r, voice), voice.swaps)));
      const candVecs = await e.embed(candidates.map((c) => c || ' '), EMBED_MODEL);
      const verdict = judge(candidates, candVecs, q, centre, voice.lines, text, passBar);
      if (verdict.index < 0) continue;
      if (!best || (verdict.ok && !best.verdict.ok) || (verdict.ok === best.verdict.ok && verdict.meaning > best.verdict.meaning)) {
        best = { text: candidates[verdict.index], verdict };
      }
      if (verdict.ok) break;
    }
    if (!best) { showError(t('sa-no-rewrite')); return; }
    const chosen = voice.dialect ? slur(best.text, voice.dialect) : best.text;
    if (containsBlocked(chosen, blocklist)) { showError(t('sa-blocked')); return; }
    show(chosen, fill(t('sa-tag-ai'), { name: voice.short }), shown);
    if (!best.verdict.ok) showError(t('sa-weak'));
  }

  async function run(fromConsent = false) {
    if (busy) return;
    error.hidden = true;
    const checked = guard(input.value, blocklist);
    if (!checked.ok) { showError(t(`sa-${checked.reason}`)); return; }
    busy = true;
    go.disabled = true;
    try {
      step(t('sa-loading-voice'));
      const voice = await getVoice(selected('voice'));
      // No WebGPU, no AI: the page says so and downloads nothing.
      const gpu = await gpuInfo();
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
        return;
      }
      if (fromConsent) { agreed.embed = true; agreed.model = true; }
      consent.hidden = true;
      try {
        await rewrite(e, voice, checked.text, model);
      } catch (err) {
        // A graphics card can say yes to WebGPU and still fail to run the model (too little memory, driver bugs).
        showError(fill(t('sa-gpu-failed'), { error: String((err as Error).message ?? err) }));
      }
    } catch (err) {
      showError(fill(t('sa-failed'), { error: String((err as Error).message ?? err) }));
    } finally {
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
