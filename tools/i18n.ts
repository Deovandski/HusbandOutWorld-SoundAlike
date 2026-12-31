// Translations of the website, written ahead of time and kept in content/i18n/<lang>/.
// A TypeScript port of HusbandOutWorld's tools/i18n.py. English is the source: Astro builds it into dist/,
// and this script writes _site/ = dist/ plus a translated copy of every page at /<lang>/<path>/.
// Node runs this file directly (it strips the types), so there is no compile step: `node tools/i18n.ts <command>`.
//
// How it works
// - Each built page is split into segments: every element that holds text directly (a paragraph, heading, list
//   item, button, label, option, caption, ...) plus a few attributes (alt, title, aria-label, placeholder, and the photo viewer's data-alt and data-date-label) and the
//   page description. Each segment is keyed by a short hash of its English HTML.
// - A segment's translation is looked up by that hash. A segment with no translation stays in English, marked
//   lang="en", so a half-translated language still works.
// - English that doesn't change keeps its hash, so it is never translated twice. Only new or edited segments
//   show up in `todo`.
// - Anything with translate="no" (or inside it) is left alone: Vraki-typeface text, sample output, code, names.
//   <textarea>, <pre>, <code>, <script>, <style> and <svg> are never translated.
//
// Store layout (content/i18n/<lang>/)
//   meta.json         the language's name, <html lang>, direction and the banner
//   _shared.json      segments in the header, footer and Settings dialog, and any on 5+ pages
//   pages/<page>.json everything else, one file per page: {"<hash>": {"en": "<English HTML>", "t": "<translation>"}}
// How names and recurring terms are written, and the rules every project shares, are in Vraki Atlas:
// https://atlas.husbandoutworld.com/translations/ (whoever translates reads them there).
//
// Command line (run `npx astro build` first; `npm run build` does both)
//   node tools/i18n.ts build                         dist/ -> _site/ with every language
//   node tools/i18n.ts status                        what's translated, per language
//   node tools/i18n.ts todo --lang ja [--page notes/] [--max-words 6000] > work.json
//                                                    only the segments that still need translating
//   node tools/i18n.ts apply work.json               save the "t" fields of a work file into the store
//   node tools/i18n.ts prune                         drop translations whose English no longer exists
//   node tools/i18n.ts rehash                        re-key stored translations from their "en" (after a find/replace
//                                                    that touched the English, e.g. renaming HusbandOutWorld-SoundAlike)
//   node tools/i18n.ts serve [--port 4322] [--models <folder>] [--ai]
//                                                    serve _site/ at the base path, the way GitHub Pages does (with
//                                                    --models, the offline model folder at <base>/models/: tools/offline.ts)
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import { aiRoutes, ollamaStatus, OLLAMA_MODELS } from './local-ai.ts';

type Doc = ReturnType<typeof parseHTML>['document'];
type El = Element;
interface SiteConfig { site: string; base: string; languages: string[] }
interface Meta { name?: string; html_lang?: string; dir?: 'ltr' | 'rtl'; banner?: string; english?: string }
interface StoredSegment { en: string; t: string }
interface Segment { el: El; attr: string | null; en: string }
interface InventoryItem { en: string; words: number; pages: string[]; shared: boolean }
interface WorkItem { h: string; page: string; en: string; t: string }
interface WorkFile { lang: string; items: WorkItem[] }
interface Language { code: string; meta: Meta; store: Map<string, string> }

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CONFIG: SiteConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8'));
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '_site');
const STORE = path.join(ROOT, 'content', 'i18n');
const BASE = (CONFIG.base || '').replace(/\/$/, '');            // "" or "/<repo>"
const SITE_URL = CONFIG.site.replace(/\/$/, '') + BASE;           // "https://soundalike.husbandoutworld.com"

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'SVG', 'NOSCRIPT', 'TEMPLATE', 'CODE', 'PRE', 'TEXTAREA']);
// data-alt and data-date-label: a gallery button's caption in the photo viewer (Deovandski/Deovandski#577).
const ATTRS = ['alt', 'title', 'aria-label', 'placeholder', 'data-alt', 'data-date-label'];
const SHARED_SELECTOR = 'header, footer, dialog, #ui-strings, .i18n-shared';
const SHARED_MIN_PAGES = 5;
export const INDEX_COVERAGE = 0.9;  // a language is offered (auto-select, hreflang) once this much of a page is translated
const LETTER = /\p{L}/u;

// ---------------------------------------------------------------- store

/** Whitespace and quote style don't change a segment's meaning, so they don't change its hash. */
export function norm(s: string): string {
  return s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
}
export const segHash = (en: string): string => createHash('sha1').update(norm(en), 'utf8').digest('hex').slice(0, 12);

function readJson<T>(p: string, fallback: T): T {
  return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, 'utf8')) as T) : fallback;
}
function writeJson(p: string, data: unknown): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 1) + '\n');
}
const sortKeys = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

/** Language codes with a folder in content/i18n/, in the order of site.config.json. */
export function languages(): string[] {
  if (!fs.existsSync(STORE)) return [];
  const have = fs.readdirSync(STORE).filter((d) => fs.statSync(path.join(STORE, d)).isDirectory());
  const order = CONFIG.languages || [];
  return [...order.filter((c) => have.includes(c)), ...have.filter((c) => !order.includes(c)).sort()];
}
const loadMeta = (code: string): Meta => readJson<Meta>(path.join(STORE, code, 'meta.json'), {});

function shardFiles(code: string): string[] {
  const base = path.join(STORE, code);
  const out = [path.join(base, '_shared.json')];
  const pages = path.join(base, 'pages');
  if (fs.existsSync(pages)) {
    for (const f of fs.readdirSync(pages, { recursive: true }) as string[]) if (f.endsWith('.json')) out.push(path.join(pages, f));
  }
  return out.filter((p) => fs.existsSync(p));
}

/** hash -> translated HTML, from every shard of one language. */
function loadStore(code: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of shardFiles(code)) {
    for (const [h, v] of Object.entries(readJson<Record<string, StoredSegment>>(p, {}))) if (v?.t) out.set(h, v.t);
  }
  return out;
}

/** "notes/first-note/index.html" -> "pages/notes/first-note.json"; "index.html" -> "pages/home.json". */
function pageShard(page: string): string {
  const slug = page.replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '').replace(/\/$/, '') || 'home';
  return path.join('pages', slug + '.json');
}

// ---------------------------------------------------------------- segments

const skipped = (el: El): boolean => SKIP_TAGS.has(el.tagName) || el.getAttribute('translate') === 'no';

/** Text right inside the element (not only in its children). Separators like " · " don't count. */
function hasDirectText(el: El): boolean {
  for (const n of el.childNodes) if (n.nodeType === 3 && LETTER.test(n.textContent ?? '')) return true;
  return false;
}

/** Every translatable piece of a page. */
function* segments(document: Doc): Generator<Segment> {
  for (const m of document.querySelectorAll('head meta')) {
    const c = m.getAttribute('content');
    if (c && (m.getAttribute('name') === 'description' || ['og:title', 'og:description'].includes(m.getAttribute('property') ?? ''))) {
      yield { el: m, attr: 'content', en: c };
    }
  }
  function* walk(el: El): Generator<Segment> {
    if (skipped(el)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && LETTER.test(v)) yield { el, attr: a, en: v };
    }
    if (!['HTML', 'HEAD', 'BODY'].includes(el.tagName) && hasDirectText(el)) {
      yield { el, attr: null, en: el.innerHTML };
      return; // attributes of descendants (an alt inside a paragraph) are part of that paragraph's HTML
    }
    for (const c of el.children) yield* walk(c);
  }
  yield* walk(document.documentElement);
}

const textWords = (s: string): number => s.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
const isShared = (el: El): boolean => !!el.closest?.(SHARED_SELECTOR);

/** Pages Astro built: every index.html under dist/ (other .html files, like 404.html, stay English). */
function builtPages(): string[] {
  if (!fs.existsSync(DIST)) die('No dist/ yet: run `npx astro build` first (or `npm run build`).');
  return (fs.readdirSync(DIST, { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => f.endsWith('index.html') && !languages().includes(f.split('/')[0]))
    .sort();
}
const readPage = (page: string): string => fs.readFileSync(path.join(DIST, page), 'utf8');

/** hash -> {en, words, pages[], shared} for every segment of every built page. */
function inventory(): Map<string, InventoryItem> {
  const segs = new Map<string, InventoryItem>();
  for (const page of builtPages()) {
    const { document } = parseHTML(readPage(page));
    for (const { el, en } of segments(document)) {
      const h = segHash(en);
      const s = segs.get(h) ?? { en, words: textWords(en), pages: [], shared: false };
      if (!s.pages.includes(page)) s.pages.push(page);
      s.shared ||= isShared(el);
      segs.set(h, s);
    }
  }
  for (const s of segs.values()) if (s.pages.length >= SHARED_MIN_PAGES) s.shared = true;
  return segs;
}

// ---------------------------------------------------------------- pages

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "notes/index.html" -> "/notes/" (the path after the base). */
const pagePath = (page: string): string => '/' + page.replace(/index\.html$/, '');
const pageUrl = (page: string, code?: string): string => `${SITE_URL}${code && code !== 'en' ? '/' + code : ''}${pagePath(page)}`;

/** A link to another page stays inside the language; links to files (CSS, images, /_astro/...) don't change. */
function langLink(href: string, code: string): string {
  if (!href.startsWith(BASE + '/') || href.startsWith('//')) return href;
  const rest = href.slice(BASE.length);                       // "/notes/#top"
  const bare = rest.split(/[?#]/)[0];
  const first = bare.split('/')[1] ?? '';
  const file = /\.[a-z0-9]+$/i.test(bare) && !bare.endsWith('.html');
  if (file || first.startsWith('_') || languages().includes(first)) return href;
  return `${BASE}/${code}${rest}`;
}

/** English page -> translated document and how much of it is translated. */
function translatePage(src: string, page: string, lang: Language): { document: Doc; coverage: number } {
  const { code, meta, store } = lang;
  const { document } = parseHTML(src);
  let total = 0;
  let done = 0;
  for (const { el, attr, en } of [...segments(document)]) {
    const w = textWords(en) || 1;
    total += w;
    const t = store.get(segHash(en));
    if (!t) {
      if (!attr) {
        el.setAttribute('lang', 'en'); // still English: say so (screen readers, and left to right inside Arabic)
        if (meta.dir === 'rtl') el.setAttribute('dir', 'ltr');
      }
      continue;
    }
    done += w;
    if (attr) el.setAttribute(attr, t);
    else el.innerHTML = t;
  }
  for (const el of document.querySelectorAll('[href], [action]')) {
    for (const a of ['href', 'action']) {
      const v = el.getAttribute(a);
      if (v && el.getAttribute('rel') !== 'canonical') el.setAttribute(a, langLink(v, code));
    }
  }
  const root = document.documentElement;
  root.setAttribute('lang', meta.html_lang || code);
  root.setAttribute('dir', meta.dir || 'ltr');
  root.setAttribute('data-lang', code);
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', pageUrl(page, code));
  const top = document.querySelector('header');
  if (top && meta.banner) {
    top.insertAdjacentHTML('afterend',
      `<div class="i18n-banner" role="note">${meta.banner} <a href="${BASE}${pagePath(page)}" class="i18n-en" data-lang-switch="en" hreflang="en" lang="en" translate="no">${esc(meta.english || 'English')}</a></div>`);
  }
  return { document, coverage: total ? done / total : 1 };
}

/** Tell search engines and the auto-select script which language versions are ready. */
function headExtras(document: Doc, page: string, cov: Record<string, number>, thisCode?: string): void {
  const ready = Object.keys(cov).filter((c) => cov[c] >= INDEX_COVERAGE);
  const head = document.querySelector('head');
  if (!head) return;
  if (ready.length) {
    for (const c of ['en', ...ready]) head.insertAdjacentHTML('beforeend', `<link rel="alternate" hreflang="${c}" href="${pageUrl(page, c)}">`);
    head.insertAdjacentHTML('beforeend', `<link rel="alternate" hreflang="x-default" href="${pageUrl(page)}">`);
  }
  if (thisCode && (cov[thisCode] ?? 0) < INDEX_COVERAGE) head.insertAdjacentHTML('beforeend', '<meta name="robots" content="noindex">');
  document.documentElement.setAttribute('data-langs', ready.join(' '));
}

function cmdBuild(): void {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.cpSync(DIST, OUT, { recursive: true });
  const langs: Language[] = languages().map((code) => ({ code, meta: loadMeta(code), store: loadStore(code) }));
  const totals: Record<string, [number, number]> = {};
  const pages = builtPages();
  for (const page of pages) {
    const src = readPage(page);
    const cov: Record<string, number> = {};
    const outs: Record<string, Doc> = {};
    for (const lang of langs) {
      const r = translatePage(src, page, lang);
      outs[lang.code] = r.document;
      cov[lang.code] = r.coverage;
      const t = (totals[lang.code] ??= [0, 0]);
      t[0] += r.coverage; t[1] += 1;
    }
    const { document: en } = parseHTML(src);
    headExtras(en, page, cov);
    fs.writeFileSync(path.join(OUT, page), en.toString());
    for (const { code } of langs) {
      headExtras(outs[code], page, cov, code);
      const dest = path.join(OUT, code, page);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, outs[code].toString());
    }
  }
  console.log(`built _site/: ${pages.length} pages × ${langs.length + 1} languages`);
  console.log(langs.map(({ code }) => `${code} ${Math.round((100 * totals[code][0]) / totals[code][1])}%`).join(' · '));
}

// ---------------------------------------------------------------- command line

/** What's translated, per language, for stats.json (tools/stats.ts) and the /debug/ page. Same counting as `status`:
 *  words of the English segments that have a translation. A page counts as indexed once INDEX_COVERAGE of its words are. */
export function languageStats() {
  const segs = inventory();
  const pages = builtPages();
  const words = [...segs.values()].reduce((n, s) => n + s.words, 0);
  const pageWords = new Map<string, number>();
  for (const s of segs.values()) for (const p of s.pages) pageWords.set(p, (pageWords.get(p) ?? 0) + s.words);
  return {
    english: { pages: pages.length, segments: segs.size, words },
    indexCoverage: INDEX_COVERAGE,
    languages: languages().map((code) => {
      const meta = loadMeta(code);
      const st = loadStore(code);
      let doneWords = 0;
      let doneSegs = 0;
      const pageDone = new Map<string, number>();
      for (const [h, s] of segs) {
        if (!st.has(h)) continue;
        doneWords += s.words;
        doneSegs++;
        for (const p of s.pages) pageDone.set(p, (pageDone.get(p) ?? 0) + s.words);
      }
      const indexed = pages.filter((p) => (pageDone.get(p) ?? 0) >= INDEX_COVERAGE * (pageWords.get(p) ?? 0)).length;
      return {
        code, name: meta.name ?? code, dir: meta.dir ?? 'ltr',
        percent: Math.round((1000 * doneWords) / Math.max(1, words)) / 10,
        words: doneWords, segments: doneSegs, pagesIndexed: indexed,
      };
    }),
  };
}

function cmdStatus(): void {
  const segs = inventory();
  const words = [...segs.values()].reduce((n, s) => n + s.words, 0);
  console.log(`English: ${builtPages().length} pages, ${segs.size} segments, ${words.toLocaleString('en')} words`);
  for (const code of languages()) {
    const st = loadStore(code);
    let dw = 0;
    let waiting = 0;
    for (const [h, s] of segs) if (st.has(h)) dw += s.words; else waiting++;
    console.log(`${code}: ${Math.round((100 * dw) / Math.max(1, words))}% · ${waiting} segments waiting`);
  }
}

/** The rules and the glossaries that every project of #HusbandOutWorld shares. Nobody edits them here. */
const ATLAS = 'https://raw.githubusercontent.com/Deovandski/vraki-atlas/main/translations/';

function cmdTodo(args: Args): void {
  const lang = args.lang;
  if (typeof lang !== 'string') die('todo needs --lang <code>');
  const segs = inventory();
  const st = loadStore(lang);
  let budget = Number(args['max-words']) || Infinity;
  const pagePrefix = typeof args.page === 'string' ? args.page : '';
  const items: WorkItem[] = [];
  for (const [h, s] of segs) {
    if (st.has(h) || (pagePrefix && !s.pages.some((p) => p.startsWith(pagePrefix)))) continue;
    if (items.length && s.words > budget) break;
    budget -= s.words;
    items.push({ h, page: s.pages[0], en: s.en, t: '' });
  }
  const work = {
    lang,
    glossary: `${ATLAS}glossary/${lang}.json`,
    shared_rules: `${ATLAS}rules.json`,
    rules: 'Translate "en" into "t". Keep every HTML tag and attribute exactly (only translate visible text and alt/title/aria-label text). ' +
      'Read "glossary" and "shared_rules" (Vraki Atlas) first: names are written as the glossary spells them. Leave "t" empty to skip.',
    items,
  };
  process.stdout.write(JSON.stringify(work, null, 1) + '\n');
  console.error(`${items.length} segments, ${items.reduce((n, i) => n + textWords(i.en), 0)} words`);
}

const tagShape = (s: string): string => (s.match(/<\/?[a-z0-9]+/gi) ?? []).map((t) => t.toLowerCase()).sort().join(' ');

function cmdApply(args: Args): void {
  const file = args._[0];
  if (!file) die('apply needs a work file');
  const segs = inventory();
  const work = readJson<WorkFile>(path.resolve(file), { lang: '', items: [] });
  if (!work.lang) die(`${file} has no "lang"`);
  const base = path.join(STORE, work.lang);
  const shards = new Map<string, Record<string, StoredSegment>>();
  let saved = 0;
  let warned = 0;
  for (const it of work.items) {
    const t = (it.t || '').trim();
    if (!t) continue;
    if (tagShape(t) !== tagShape(it.en)) {
      console.error(`warning: ${it.h} (${it.page}): the HTML tags differ from the English; check it`);
      warned++;
    }
    const s = segs.get(it.h) ?? { pages: [it.page], shared: false };
    const p = path.join(base, s.shared ? '_shared.json' : pageShard(s.pages[0]));
    if (!shards.has(p)) shards.set(p, readJson<Record<string, StoredSegment>>(p, {}));
    shards.get(p)![it.h] = { en: it.en, t };
    saved++;
  }
  for (const [p, data] of shards) writeJson(p, sortKeys(data));
  console.log(`${work.lang}: saved ${saved} translations into ${shards.size} files` + (warned ? `, ${warned} to check` : ''));
}

function cmdPrune(): void {
  const segs = inventory();
  for (const code of languages()) {
    let dropped = 0;
    for (const p of shardFiles(code)) {
      const data = readJson<Record<string, StoredSegment>>(p, {});
      const keep = Object.fromEntries(Object.entries(data).filter(([h]) => segs.has(h)));
      dropped += Object.keys(data).length - Object.keys(keep).length;
      if (Object.keys(keep).length !== Object.keys(data).length) {
        if (Object.keys(keep).length) writeJson(p, keep); else fs.rmSync(p);
      }
    }
    console.log(`${code}: dropped ${dropped} translations of English that no longer exists`);
  }
}

/** A find/replace that also changed the stored "en" text leaves old hashes behind: key every entry by its "en" again. */
function cmdRehash(): void {
  for (const code of languages()) {
    let moved = 0;
    for (const p of shardFiles(code)) {
      const out: Record<string, StoredSegment> = {};
      for (const [h, v] of Object.entries(readJson<Record<string, StoredSegment>>(p, {}))) {
        const k = v?.en ? segHash(v.en) : h;
        if (k !== h) moved++;
        out[k] = v;
      }
      writeJson(p, sortKeys(out));
    }
    console.log(`${code}: re-keyed ${moved} translations`);
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.bin': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.md': 'text/markdown; charset=utf-8', '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
};

/** _site/ at the base path, like GitHub Pages: /ja/notes/ -> _site/ja/notes/index.html. */
function cmdServe(args: Args): void {
  if (!fs.existsSync(OUT)) die('No _site/ yet: run `npm run build` first.');
  const port = Number(args.port) || 4322;
  // Round twenty-three: --models <folder> serves the offline download (tools/offline.ts) at <base>/models/, so the
  // page loads every model from this computer.
  const models = typeof args.models === 'string' ? path.resolve(args.models) : '';
  if (models && !fs.existsSync(path.join(models, 'local.json'))) die(`No local.json in ${models}: run \`node tools/offline.ts download --to <folder>\` first.`);
  // Round twenty-five: --ai runs the AI (in Ollama) and the matching models in this server, and the page uses them
  // instead of the browser (tools/local-ai.ts).
  const ai = args.ai ? aiRoutes(BASE, models, () => `http://127.0.0.1:${port}${BASE}`) : undefined;
  http.createServer(async (req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (ai && (await ai(req, res, url))) return;
    if (!url.startsWith(BASE + '/')) { res.writeHead(302, { location: BASE + '/' }); res.end(); return; }
    const inModels = !!models && url.startsWith(`${BASE}/models/`);
    const root = inModels ? models : OUT;
    const rel = path.normalize(url.slice(inModels ? `${BASE}/models`.length : BASE.length)).replace(/^(\.\.[/\\])+/, '');
    let file = path.join(root, rel);
    if (!path.resolve(file).startsWith(path.resolve(root))) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404, { 'content-type': TYPES['.html'] }); res.end(fs.existsSync(path.join(OUT, '404.html')) ? fs.readFileSync(path.join(OUT, '404.html')) : 'Not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-length': fs.statSync(file).size });
    fs.createReadStream(file).pipe(res);
  }).listen(port, () => {
    console.log(`serving _site/ at http://localhost:${port}${BASE}/${models ? `, with the models in ${models}` : ''}`);
    if (ai) void ollamaStatus().then((s) => console.log(!s.ollama
      ? 'AI on this computer: Ollama is not running. Install it from https://ollama.com and start it.'
      : s.missing.length ? `AI on this computer: Ollama is running, but these models aren't pulled: ${s.missing.join(', ')}`
        : `AI on this computer: Ollama is running with ${Object.values(OLLAMA_MODELS).join(' and ')}`));
  });
}

function die(msg: string): never {
  console.error(msg);
  process.exit(2);
}

interface Args { _: string[]; [k: string]: string | boolean | string[] }
function parseArgs(argv: string[]): Args {
  const a: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) a[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    else a._.push(argv[i]);
  }
  return a;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const cmds: Record<string, (a: Args) => void> = {
    build: cmdBuild, status: cmdStatus, todo: cmdTodo, apply: cmdApply, prune: cmdPrune, rehash: cmdRehash, serve: cmdServe,
  };
  const run = cmd ? cmds[cmd] : undefined;
  if (!run) die('usage: node tools/i18n.ts build|status|todo|apply|prune|rehash|serve (see the top of tools/i18n.ts)');
  run(parseArgs(rest));
}
