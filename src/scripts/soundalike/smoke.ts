// Round eleven: the Smoke test tab (src/pages/smoke-test.astro). app.ts loads this file only on that page. It runs the
// texts ticked on the page (src/data/smoke-texts.json) through every character with the real AI, in this browser, and
// lights the panel: purple while a character writes, then green, yellow or red (lightOf() in replay.ts). Pressing a
// light shows that answer. "Download the log" saves the whole run (smokeLog() in replay.ts) to this device; nothing is
// saved or sent before that. The facts under an answer are machine output, like the log, so they stay in English.
// Round twelve: each light shows how many seconds its character took, and a run you stopped can pick up where it
// stopped ("Resume where it stopped"), running only the lights that are still dark. Nothing is saved for that: it
// works while the page stays open.
import { t } from '../i18n.ts';
import texts from '../../data/smoke-texts.json' with { type: 'json' };
// Round twenty-one: which smoke text each voice note came from, so a run on a text leaves that text's notes out.
import noteFrom from '../../data/voice-note-from.json' with { type: 'json' };
import type { NoteSources } from './voice.ts';
import {
  lightOf, replayFile, smokeLog, textOf, type Light, type Made, type Recorded, type ReplayFile, type SmokeResult, type SmokeText,
} from './replay.ts';

export interface SmokeApi {
  busy(): boolean;
  /**
   * Runs All on one text (no thinking), calling `on.turn` as each character starts and `on.card` as each answer lands.
   * With `only`, just those characters run.
   */
  runAll(text: string, on?: { turn?: (id: string) => void; card?: (made: Made) => void; smoke?: { text: string; from: NoteSources } }, only?: string[]): Promise<{
    cards: Made[]; tries: Recorded[]; model: string; error: string;
  }>;
  stop(): void;
  stopped(): boolean;
  /** Round nineteen: frees the AI model and loads it again, so each text starts on a fresh copy. */
  restart(): Promise<void>;
  lang: string;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/%(\w+)%/g, (_, k) => String(vars[k] ?? ''));
const two = (n: number | null | undefined) => (typeof n === 'number' ? n.toFixed(2) : 'n/a');

export function start(api: SmokeApi): void {
  const all = texts.texts as SmokeText[];
  const panel = document.querySelector<HTMLElement>('.status-matrix')!;
  const go = $<HTMLButtonElement>('st-go');
  const stop = $<HTMLButtonElement>('st-stop');
  const resume = $<HTMLButtonElement>('st-resume');
  const status = $('st-status');
  const saveLog = $<HTMLButtonElement>('st-log');
  const pick = $('st-pick');
  const lights = () => [...panel.querySelectorAll<HTMLElement>('.status-matrix__light')];
  const cell = (row: string, col: string) => panel.querySelector<HTMLElement>(`[data-row="${CSS.escape(row)}"][data-col="${CSS.escape(col)}"]`);
  // A character's name as the page shows it (translated where its language writes names by sound).
  const nameOf = (row: string) => cell(row, all[0].id)?.closest('tr')?.querySelector('th')?.textContent?.trim() ?? row;
  const rows = [...new Set(lights().map((l) => l.dataset.row!))];

  let results: SmokeResult[] = [];
  let runs: ReplayFile[] = [];
  let picked: SmokeText[] = [];
  let model = '';
  let ended = '';
  let restarts: { why: string; seconds: number }[] = [];

  const set = (el: HTMLElement | null, state: Light | 'off' | 'wait' | 'run', note = '', seconds?: number) => {
    if (!el) return;
    el.dataset.state = state;
    if (note) el.dataset.note = note;
    else delete el.dataset.note;
    if (seconds !== undefined) el.dataset.label = `${Math.round(seconds)}s`;
    else delete el.dataset.label;
  };
  /** The characters a text still has no answer from. */
  const missingFor = (s: SmokeText) => rows.filter((r) => !results.some((x) => x.text === s.id && x.character === r));
  const counts = () => ({
    pass: results.filter((r) => r.light === 'pass').length,
    warn: results.filter((r) => r.light === 'warn').length,
    fail: results.filter((r) => r.light === 'fail').length,
  });

  /** Runs the picked texts: from the start, or (`fresh` false) only the lights a stopped run left dark. */
  const play = async (fresh: boolean) => {
    if (api.busy()) { status.textContent = t('st-busy'); return; }
    if (fresh) {
      const ticked = new Set([...document.querySelectorAll<HTMLInputElement>('input[name="st-text"]:checked')].map((b) => b.value));
      picked = all.filter((s) => ticked.has(s.id));
      if (!picked.length) { status.textContent = t('st-none'); return; }
      results = [];
      runs = [];
      model = '';
      restarts = [];
      for (const l of lights()) set(l, ticked.has(l.dataset.col!) ? 'wait' : 'off');
    } else {
      for (const s of picked) for (const r of missingFor(s)) set(cell(r, s.id), 'wait');
    }
    ended = '';
    pick.hidden = true;
    saveLog.hidden = true;
    resume.hidden = true;
    go.disabled = true;
    stop.hidden = false;
    stop.disabled = false;
    let ran = 0;
    try {
      for (const [i, s] of picked.entries()) {
        const missing = missingFor(s);
        if (!missing.length) continue;
        const n = all.indexOf(s) + 1;
        const text = textOf(s);
        // Round nineteen: an Extra large run stopped at text 11 when the graphics card gave up after about two hours.
        // Every text after the first starts on a fresh copy of the AI model (loaded from the browser's saved copy), and so
        // does the first text of a resumed run, since the run before it may have stopped on a graphics card that gave up.
        if (ran > 0 || !fresh) {
          status.textContent = fill(t('st-restarting'), { n: i + 1, total: picked.length, name: s.name });
          const began = performance.now();
          try {
            await api.restart();
            restarts.push({ why: `before text ${n}`, seconds: Math.round((performance.now() - began) / 100) / 10 });
          } catch (err) {
            restarts.push({ why: `before text ${n}, failed: ${err instanceof Error ? err.message : String(err)}`, seconds: 0 });
          }
          if (api.stopped()) { ended ||= 'stopped by you'; break; }
        }
        ran++;
        status.textContent = fill(t('st-starting'), { n: i + 1, total: picked.length, name: s.name });
        let started = performance.now();
        const got = await api.runAll(text, {
          smoke: { text: s.id, from: noteFrom.notes as NoteSources },
          turn: (id) => {
            started = performance.now();
            set(cell(id, s.id), 'run');
            status.textContent = fill(t('st-running'), { n: i + 1, total: picked.length, name: s.name, character: nameOf(id) });
          },
          card: (made) => {
            const { light, problems } = lightOf(made, text, api.lang);
            const seconds = Math.round((performance.now() - started) / 100) / 10;
            set(cell(made.id, s.id), light, problems.map((p) => p.kind).join(', '), seconds);
            results.push({
              text: s.id, n, character: made.id, light, problems, answer: made.text, note: made.note,
              ...(made.parts ? { parts: made.parts } : {}),
              seconds,
              ...(made.detail ? { detail: made.detail } : {}),
            });
          },
        }, missing.length < rows.length ? missing : undefined);
        model ||= got.model;
        if (got.tries.length) runs.push(replayFile({ input: text, model: got.model, mode: 'rewrite' }, got.tries, api.lang));
        // A character that never answered: red when the run went on without it, dark when you stopped first.
        const missed = missingFor(s);
        if (got.error) ended = got.error;
        for (const r of missed) set(cell(r, s.id), api.stopped() && !got.error ? 'off' : 'fail', api.stopped() && !got.error ? '' : t('st-no-answer'));
        if (got.error && !results.some((x) => x.text === s.id)) break;
        if (api.stopped()) { ended ||= 'stopped by you'; break; }
      }
      // Lights for texts that never started go dark again.
      for (const l of lights()) if (l.dataset.state === 'wait' || l.dataset.state === 'run') set(l, 'off');
      status.textContent = fill(t(ended ? 'st-stopped' : 'st-done'), counts());
    } catch (err) {
      ended = err instanceof Error ? err.message : String(err);
      for (const l of lights()) if (l.dataset.state === 'wait' || l.dataset.state === 'run') set(l, 'off');
      status.textContent = t('st-failed');
    } finally {
      go.disabled = false;
      stop.hidden = true;
      saveLog.hidden = !results.length && !runs.length;
      // Round twelve: a run that stopped before the end can go on from where it stopped.
      resume.hidden = !ended || !picked.some((s) => missingFor(s).length > 0);
    }
  };

  go.addEventListener('click', () => { void play(true); });
  resume.addEventListener('click', () => { void play(false); });

  stop.addEventListener('click', () => { api.stop(); stop.disabled = true; });

  // Pressing a light: that character's answer to that text, with the facts the log keeps about it.
  panel.addEventListener('status-matrix:pick', (e) => {
    const { row, col } = (e as CustomEvent<{ row: string; col: string }>).detail;
    const s = all.find((x) => x.id === col);
    const r = results.find((x) => x.text === col && x.character === row);
    if (!s) return;
    $('st-pick-title').textContent = fill(t('st-pick-title'), { character: nameOf(row), n: all.indexOf(s) + 1, name: s.name });
    $('st-pick-answer').textContent = r ? r.answer || r.note : t('st-pick-none');
    $('st-pick-facts').textContent = r ? facts(r) : '';
    pick.hidden = false;
  });

  saveLog.addEventListener('click', () => {
    const planned = picked.length * rows.length;
    const log = smokeLog({ model, lang: api.lang, ...(ended ? { stopped: ended } : {}), restarts }, picked, results, runs, planned);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`${JSON.stringify(log, null, 1)}\n`], { type: 'application/json' }));
    a.download = `soundalike-smoke-log-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  });
}

/** The facts under an answer, as machine output (the log has the same and more). */
function facts(r: SmokeResult): string {
  const d = r.detail ?? {};
  const out = [`light: ${r.light}`];
  out.push(r.problems.length ? `flagged: ${r.problems.map((p) => `${p.kind}${p.detail ? ` (${p.detail})` : ''}`).join('; ')}` : 'flagged: nothing');
  out.push(`meaning ${two(d.meaning)} · voice ${two(d.voice)}${d.needs != null ? ` (needs ${two(d.needs)})` : ''}`);
  if (r.parts) out.push(`parts left out: ${r.parts.leftOut} of ${r.parts.total}`);
  if (d.secondGo) out.push('second go: yes, with lines picked for how the character sounds');
  if (d.like) out.push(`sounds most like (${two(d.like.score)}, ${d.like.src}): ${d.like.text}`);
  if (d.plain) out.push(`before the accent: ${d.plain}`);
  out.push(`time: ${r.seconds} s`);
  return out.join('\n');
}
