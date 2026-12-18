// The sound-alike page (src/pages/index.astro). Small on purpose: the models and their code load with import() only
// after the reader presses a button, and nothing downloads a model without the reader's go-ahead.
// Every sentence it shows comes from #ui-strings (t()), so it is translated with the page.
import { t } from '../i18n.ts';
import { url } from '../../lib/site';
import blocklist from '../../data/blocklist.json' with { type: 'json' };
import {
  applySwaps, buildMessages, centroid, cleanOutput, containsBlocked, guard, modelId, pickCandidate, pickExamples, slur, topK,
  type Line, type ModelSize, type Voice,
} from './voice.ts';

interface SiteVoice extends Voice { speech: { rate: number; pitch: number } }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fill = (text: string, vars: Record<string, string>) => text.replace(/%(\w+)%/g, (_, k) => vars[k] ?? '');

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
  const v = (await res.json()) as SiteVoice;
  voices.set(id, v);
  return v;
}

/** transformers.js keeps its downloads in a Cache Storage bucket with this name. */
async function embedSaved(): Promise<boolean> {
  try { return 'caches' in self && (await caches.has('transformers-cache')); } catch { return false; }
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
  let last: { text: string; voice: SiteVoice } | undefined;
  let busy = false;

  input.addEventListener('input', () => { $('sa-count').textContent = String(input.value.length); });
  document.querySelectorAll<HTMLInputElement>('input[name="mode"], input[name="voice"]').forEach((el) =>
    el.addEventListener('change', () => { consent.hidden = true; }));

  const selected = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? '';
  const setMode = (mode: 'rewrite' | 'quote') => {
    const el = document.querySelector<HTMLInputElement>(`input[name="mode"][value="${mode}"]`);
    if (el) el.checked = true;
  };
  const showError = (msg: string) => { error.textContent = msg; error.hidden = false; };
  const step = (label: string, fraction?: number) => {
    progress.hidden = false;
    status.textContent = label;
    if (fraction === undefined) bar.removeAttribute('value'); else bar.value = fraction;
  };

  function show(text: string, voice: SiteVoice, label: string, title: string, list: Line[]) {
    out.textContent = text;
    tag.textContent = label;
    sourcesTitle.textContent = title;
    sources.replaceChildren(...list.map((l) => {
      const li = document.createElement('li');
      const small = document.createElement('small');
      li.textContent = `“${l.text}” `;
      small.textContent = l.src;
      li.append(small);
      return li;
    }));
    result.hidden = false;
    last = { text, voice };
  }

  /** Vectors for the character's real lines, worked out once per visit in the browser. */
  async function vecsFor(e: Engines, voice: SiteVoice): Promise<number[][]> {
    let v = lineVecs.get(voice.id);
    if (!v) {
      step(t('sa-matching'));
      v = await e.embed(voice.lines.map((l) => l.text), (f) => step(t('sa-loading-embed'), f));
      lineVecs.set(voice.id, v);
    }
    return v;
  }

  async function quote(e: Engines, voice: SiteVoice, text: string) {
    const vecs = await vecsFor(e, voice);
    const [q] = await e.embed([text]);
    const best = topK(q, voice.lines, vecs, 4).map((x) => x.item);
    show(best[0].text, voice, fill(t('sa-tag-quote'), { name: voice.short, src: best[0].src }), t('sa-sources-quote'), best.slice(1));
  }

  async function rewrite(e: Engines, voice: SiteVoice, text: string, model: string) {
    const vecs = await vecsFor(e, voice);
    const [q] = await e.embed([text]);
    const examples = pickExamples(q, voice.lines, vecs);
    await e.loadModel(model, (f) => step(t('sa-loading-model'), f));
    step(t('sa-writing'));
    const raw = await e.generate(buildMessages(voice, voice.dialect ? [] : examples, text), 2);
    const candidates = raw.map((r) => applySwaps(cleanOutput(r, voice), voice.swaps));
    const candVecs = await e.embed(candidates.map((c) => c || ' '));
    // Meaning first, then voice. A character with an accent is compared in plain words, before slur() adds it, since
    // the embedding model can't read the accent; their lines are compared by letters only, accent or not.
    const pick = pickCandidate(candidates, candVecs, q, voice.dialect ? null : centroid(vecs), voice.lines);
    if (pick < 0) { showError(t('sa-no-rewrite')); return; }
    const chosen = voice.dialect ? slur(candidates[pick], voice.dialect) : candidates[pick];
    if (containsBlocked(chosen, blocklist)) { showError(t('sa-blocked')); return; }
    show(chosen, voice, fill(t('sa-tag-ai'), { name: voice.short }), t('sa-sources-ai'), examples);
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
      const e = await loadEngines();
      let mode = selected('mode') as 'rewrite' | 'quote';
      let gpu = { ok: false, shaderF16: false };
      if (mode === 'rewrite') {
        gpu = await e.gpuInfo();
        if (!gpu.ok) { setMode('quote'); mode = 'quote'; showError(t('sa-no-gpu')); }
      }
      const model = modelId($<HTMLSelectElement>('sa-size').value as ModelSize, gpu.shaderF16);
      // Ask before any download: the matching model for both modes, and the AI model for a rewrite.
      const needEmbed = !agreed.embed && !(await embedSaved());
      const needModel = mode === 'rewrite' && !agreed.model && !(await e.isSaved(model));
      if (!fromConsent && (needEmbed || needModel)) {
        $('sa-consent-text').textContent = needModel
          ? fill(t('sa-consent-model'), { gb: ((await e.vramNeeded(model)) / 1024).toFixed(1) })
          : t('sa-consent-embed');
        consent.hidden = false;
        progress.hidden = true;
        return;
      }
      if (fromConsent) { agreed.embed = true; if (mode === 'rewrite') agreed.model = true; }
      consent.hidden = true;
      if (mode === 'quote') {
        await quote(e, voice, checked.text);
      } else {
        try {
          await rewrite(e, voice, checked.text, model);
        } catch (err) {
          // A graphics card can say yes to WebGPU and still fail to run the model (too little memory, driver bugs).
          showError(fill(t('sa-gpu-failed'), { error: String((err as Error).message ?? err) }));
          await quote(e, voice, checked.text);
        }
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
  $('sa-use-quote').addEventListener('click', () => { setMode('quote'); consent.hidden = true; run(); });

  $('sa-speak').addEventListener('click', () => {
    if (!last) return;
    if (!('speechSynthesis' in window)) { showError(t('sa-no-speech')); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(last.text);
    u.lang = 'en';
    u.rate = last.voice.speech.rate;
    u.pitch = last.voice.speech.pitch;
    speechSynthesis.speak(u);
  });
}
