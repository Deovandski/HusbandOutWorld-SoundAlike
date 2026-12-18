// Round ten: the smoke test. Stats for nerds › "Smoke test" opens the home page with ?smoke, and app.ts loads this file
// only then. It runs set texts (src/data/smoke-texts.json) through every character with the real AI, in this browser,
// and checks each answer with checkCard() from voice.ts: the problems earlier test runs found. The report is machine
// output in English (like the log), to copy into a message. Nothing is saved or sent; "Save the AI's tries" downloads a
// file to this device only when pressed (tests/replays/ reads it).
import { t } from '../i18n.ts';
import texts from '../../data/smoke-texts.json' with { type: 'json' };
import { checkCard } from './voice.ts';
import { replayFile, type Made, type Recorded, type ReplayFile } from './replay.ts';

export interface SmokeApi {
  busy(): boolean;
  /** Runs All on one text (no thinking) and resolves when it is done, with the cards and the AI's tries. */
  runAll(text: string): Promise<{ cards: Made[]; tries: Recorded[]; model: string }>;
  stop(): void;
  stopped(): boolean;
  lang: string;
}

interface SmokeText { id: string; name: string; lines: string[] }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fill = (text: string, vars: Record<string, string>) => text.replace(/%(\w+)%/g, (_, k) => vars[k] ?? '');
/** Lines are joined with a line break; an empty line is a paragraph break. */
const textOf = (s: SmokeText) => s.lines.join('\n');

export function start(api: SmokeApi): void {
  const panel = $('sa-smoke');
  const list = $('sa-smoke-texts');
  const go = $<HTMLButtonElement>('sa-smoke-go');
  const stop = $<HTMLButtonElement>('sa-smoke-stop');
  const status = $('sa-smoke-status');
  const report = $('sa-smoke-report');
  const copy = $<HTMLButtonElement>('sa-smoke-copy');
  const save = $<HTMLButtonElement>('sa-smoke-save');
  const all = texts.texts as SmokeText[];
  panel.hidden = false;
  if (location.hash === '#sa-smoke') panel.scrollIntoView();

  // One checkbox per text, all ticked: the names are labels for the report, so they stay in English.
  for (const s of all) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = s.id;
    box.checked = true;
    const name = document.createElement('span');
    name.textContent = s.name;
    name.translate = false;
    label.append(box, ' ', name);
    list.append(label);
  }

  let runs: ReplayFile[] = [];
  const out: string[] = [];
  const write = (line: string) => { out.push(line); report.textContent = out.join('\n'); report.hidden = false; };

  go.addEventListener('click', async () => {
    if (api.busy()) { status.textContent = t('sa-smoke-busy'); return; }
    const picked = all.filter((s) => list.querySelector<HTMLInputElement>(`input[value="${s.id}"]`)?.checked);
    if (!picked.length) return;
    go.disabled = true;
    stop.hidden = false;
    stop.disabled = false;
    copy.hidden = true;
    save.hidden = true;
    runs = [];
    out.length = 0;
    const when = new Date().toISOString().slice(0, 16).replace('T', ' ');
    let cards = 0;
    let clean = 0;
    try {
      for (let i = 0; i < picked.length; i++) {
        const s = picked[i];
        status.textContent = fill(t('sa-smoke-running'), { n: String(i + 1), total: String(picked.length), name: s.name });
        const text = textOf(s);
        const got = await api.runAll(text);
        if (!out.length) write(`SoundAlike smoke test · ${when} UTC · ${got.model || 'model n/a'} · page language ${api.lang}`);
        write('');
        write(`== ${s.id}: ${s.name} (${got.cards.length} answers) ==`);
        if (!got.cards.length) { write('no answers: see the error on the page'); break; }
        const width = Math.max(...got.cards.map((c) => c.short.length));
        for (const c of got.cards) {
          const problems = c.text ? checkCard(c.text, text, c.voice, api.lang, c.parts ?? {}) : [{ kind: 'no answer', detail: c.note }];
          cards++;
          if (!problems.length) clean++;
          write(`${problems.length ? 'check' : 'ok   '}  ${c.short.padEnd(width)}  ${problems.map((p) => `${p.kind}: ${p.detail}`).join('; ')}`.trimEnd());
        }
        runs.push(replayFile({ input: text, model: got.model, mode: 'rewrite' }, got.tries, api.lang));
        if (api.stopped()) { write('stopped by you'); break; }
      }
      write('');
      write(`summary: ${clean} of ${cards} answers have nothing flagged`);
      status.textContent = fill(t('sa-smoke-done'), { clean: String(clean), cards: String(cards) });
    } catch (err) {
      // A failed download or run: the page shows the error, and the report keeps what finished before it.
      write(`error: ${err instanceof Error ? err.message : String(err)}`);
      status.textContent = '';
    } finally {
      go.disabled = false;
      stop.hidden = true;
      copy.hidden = !out.length;
      save.hidden = !runs.length;
    }
  });

  stop.addEventListener('click', () => { api.stop(); stop.disabled = true; });

  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(out.join('\n'));
      status.textContent = t('sa-smoke-copied');
    } catch {
      // The clipboard was refused: select the report so it can be copied by hand.
      const range = document.createRange();
      range.selectNodeContents(report);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    }
  });

  save.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`${JSON.stringify({ runs }, null, 1)}\n`], { type: 'application/json' }));
    a.download = `soundalike-smoke-tries-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  });
}
