// Performance budget: what each built page costs a visitor before they touch anything, checked against
// perf-budget.json after `npm run build`. The Website workflow writes the table into the run's summary and warns when a
// page is over (it never blocks a deploy); `npm run perf` exits 1 so a Claude session or a reviewer sees it before
// opening a pull request. From the Deovandski site's scripts/perf-budget.mjs (Deovandski/Deovandski#404).
//
// Per English page in dist/ (each translated copy costs about the same as its English page):
//   html     the page itself, gzipped (what GitHub Pages sends)
//   css      render-blocking stylesheets in <head>, gzipped
//   js       every script the page runs at load (module scripts and what they import, not import() on demand), gzipped
//   eager    <img> without loading="lazy" (each one downloads at load, even inside a hidden tab)
//
//   npm run perf                          table + exit 1 when a page is over budget
//   node tools/perf-budget.ts --markdown  the same table as Markdown (the run's summary)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

interface Cost { html: number; css: number; js: number; eager: number }
type Limit = Partial<Cost>;
interface Budget { default: Limit; pages: Record<string, Limit> }

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, 'dist');
const CONFIG: { base: string; languages: string[] } = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8'));
const BASE = (CONFIG.base || '').replace(/\/$/, '');
const budget: Budget = JSON.parse(fs.readFileSync(path.join(ROOT, 'perf-budget.json'), 'utf8'));
const md = process.argv.includes('--markdown');
const gz = (buf: Buffer): number => gzipSync(buf, { level: 6 }).length;
const kb = (n: number): string => `${(n / 1024).toFixed(0)} KB`;
/** "/HusbandOutWorld-SoundAlike/_astro/x.css?v=1" -> dist/_astro/x.css */
const file = (href: string): string => {
  let p = decodeURI(href.split(/[?#]/)[0]);
  if (BASE && p.startsWith(BASE + '/')) p = p.slice(BASE.length);
  return path.join(DIST, p.replace(/^\/+/, ''));
};

if (!fs.existsSync(DIST)) {
  console.error('No dist/ yet: run `npm run build` first.');
  process.exit(2);
}

const langs = new Set(CONFIG.languages);
const pages: string[] = [];
const walk = (dir: string): void => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (dir === DIST && (langs.has(e.name) || e.name.startsWith('_'))) continue;
      walk(p);
    } else if (e.name === 'index.html') pages.push(path.relative(DIST, p).split(path.sep).join('/'));
  }
};
walk(DIST);

function measure(page: string): Cost {
  const html = fs.readFileSync(path.join(DIST, page), 'utf8');
  const head = html.slice(0, html.indexOf('</head>') + 1 || undefined);
  let css = 0;
  for (const m of head.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)) if (fs.existsSync(file(m[1]))) css += gz(fs.readFileSync(file(m[1])));
  for (const m of head.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) css += gz(Buffer.from(m[1]));
  // Scripts: each <script src> plus everything it statically imports; inline scripts too.
  const seen = new Set<string>();
  const stack = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => file(m[1]));
  while (stack.length) {
    const f = path.normalize(stack.pop()!);
    if (seen.has(f) || !fs.existsSync(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:\bfrom|\bimport)\s*["'](\.{1,2}\/[^"']+)["']/g)) stack.push(path.join(path.dirname(f), m[1]));
  }
  let js = [...seen].reduce((n, f) => n + gz(fs.readFileSync(f)), 0);
  for (const m of html.matchAll(/<script\b(?![^>]*\bsrc=)(?![^>]*type="application\/(?:ld\+)?json")[^>]*>([\s\S]*?)<\/script>/g)) js += gz(Buffer.from(m[1]));
  // An <img> with a real src (not data-src, not a data: URL) and no lazy loading downloads at load.
  const eager = [...html.matchAll(/<img\b[^>]*>/g)].filter((m) => !/\bloading="lazy"/.test(m[0]) && /(?<![-\w])src="(?!data:)/.test(m[0])).length;
  return { html: gz(Buffer.from(html)), css, js, eager };
}

const KEYS: (keyof Cost)[] = ['html', 'css', 'js', 'eager'];
const rows = pages.sort().map((page) => {
  const limit: Limit = { ...budget.default, ...(budget.pages[page] ?? {}) };
  const got = measure(page);
  const bad = KEYS.filter((k) => limit[k] != null && got[k] > (k === 'eager' ? limit[k]! : limit[k]! * 1024));
  return { page, got, limit, bad };
});
const over = rows.filter((r) => r.bad.length).length;
const name = (page: string): string => `/${page.replace(/index\.html$/, '')}`;
const cell = (r: (typeof rows)[number], k: keyof Cost): string => {
  const v = k === 'eager' ? String(r.got[k]) : kb(r.got[k]);
  const lim = k === 'eager' ? String(r.limit[k]) : `${r.limit[k]} KB`;
  return r.bad.includes(k) ? `**${v}** (budget ${lim})` : v;
};

if (md) {
  console.log(`### Performance budget${over ? `: ${over} page${over === 1 ? '' : 's'} over` : ': all pages within budget'}\n`);
  console.log('| Page | HTML (gzip) | Blocking CSS (gzip) | JS at load (gzip) | Eager images |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const r of rows) console.log(`| ${r.bad.length ? '⚠️ ' : ''}\`${name(r.page)}\` | ${cell(r, 'html')} | ${cell(r, 'css')} | ${cell(r, 'js')} | ${cell(r, 'eager')} |`);
  console.log('\nBudgets live in `perf-budget.json`; see CLAUDE.md › Performance.');
} else {
  for (const r of rows)
    console.log(
      `${r.bad.length ? 'OVER ' : 'ok   '} ${name(r.page).padEnd(20)} html ${kb(r.got.html).padStart(6)}  css ${kb(r.got.css).padStart(6)}  js ${kb(r.got.js).padStart(6)}  eager ${String(r.got.eager).padStart(2)}${r.bad.length ? `   over: ${r.bad.join(', ')}` : ''}`,
    );
  console.log(over ? `perf-budget: ${over} page(s) over budget (perf-budget.json)` : 'perf-budget: every page within budget');
}
process.exit(over ? 1 : 0);
