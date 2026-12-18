// The line bank: real spoken lines from the published #HusbandOutWorld volumes, one file per character.
// The lines live in the HusbandOutWorld repo (Legacy/, never edited); this tool reads a checkout of it and writes
// src/data/lines/<id>.json, which the site serves. Nothing is copied by hand.
//
//   git clone --depth 1 https://github.com/Deovandski/HusbandOutWorld ../HusbandOutWorld
//   node tools/linebank.ts --lore ../HusbandOutWorld                     write src/data/lines/<id>.json for every voice
//   node tools/linebank.ts --lore ../HusbandOutWorld --candidates eiri   every quote the script thinks is Eiri's, for review
//   node tools/linebank.ts --lore ../HusbandOutWorld --check             fail if a written file is out of date
//
// How a line gets in
// 1. The script splits Arc 1, Vols 1 to 3 (the published novels) into paragraphs and takes every “quoted” piece.
//    Italic thoughts and narration are left out. Arcs 2 to 5 are unpublished notes and never read (spoilers).
// 2. It guesses each quote's speaker from the names in the narration around it. The guess is only for review.
// 3. A person checks the candidates and lists the ones that are really that character's in content/lines/<id>.json:
//    { "<hash>": "situation note" }. Only listed lines go into the site. A listed hash that the script can't find
//    any more stops the build, so a changed original never slips through.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VOLUMES = [
  { vol: 1, file: 'Vol 1 - Failed Experiment.md' },
  { vol: 2, file: 'Vol 2 - Lab Soreno.md' },
  { vol: 3, file: 'Vol 3 - Third Wheel.md' },
];
const NOVEL_DIR = 'Legacy/Behind The Scenes/Light Novel/Arc #1 - Dubious Contract';
const CHARACTERS_MD = 'Legacy/Behind The Scenes/World Lore/Characters.md';

export interface Quote {
  /** Short hash of the quote's cleaned text: the key in content/lines/<id>.json. */
  h: string;
  text: string;
  vol: number;
  /** "Prologue", "Chapter I", "Epilogue". */
  chapter: string;
  /** The numbered part inside the chapter ("# 2" in the original). */
  part: number;
  /** The script's guess at who says it (a first name), or "" when the narration names nobody. */
  guess: string;
  /** The whole paragraph, cleaned, for whoever reviews the guess. */
  paragraph: string;
}

/** Undo the Markdown escaping in the originals (\! \- \*) and drop emphasis marks. Display only. */
export function clean(s: string): string {
  return s.replace(/\\([!\-*_.#()[\]>+`~|])/g, '$1').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
}

/** A short, stable key for a quote: the first 10 hex digits of SHA-256 of its cleaned text. */
export function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 10);
}

/** The quoted pieces of a paragraph. A quote left open at the end of the paragraph runs to its end. */
export function quotesIn(paragraph: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  const re = /“([^”]*)(”|$)/g;
  for (let m: RegExpExecArray | null; (m = re.exec(paragraph)); ) {
    const text = m[1].replace(/\*/g, '').trim();
    if (text) out.push({ text, start: m.index, end: m.index + m[0].length });
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

/** Guess who speaks the first quote of a paragraph from the names in its narration (quotes and *thoughts* removed). */
export function guessSpeaker(paragraph: string, names: string[]): string {
  const quotes = quotesIn(paragraph);
  if (!quotes.length) return '';
  // Narration with each quote replaced by spaces of the same length, so positions still line up; thoughts blanked too.
  let narration = paragraph;
  for (const q of quotes) narration = narration.slice(0, q.start) + ' '.repeat(q.end - q.start) + narration.slice(q.end);
  narration = narration.replace(/\*[^*]*\*/g, (m) => ' '.repeat(m.length));
  const hits: { name: string; at: number }[] = [];
  for (const name of names) {
    const re = new RegExp(`\\b${name}(?:’s|'s)?\\b`, 'g');
    for (let m: RegExpExecArray | null; (m = re.exec(narration)); ) hits.push({ name, at: m.index });
  }
  if (!hits.length) return '';
  const first = quotes[0];
  // “…” Eiri pointed: a name just after the first quote is the usual speech tag.
  const after = hits.filter((h) => h.at >= first.end && h.at - first.end <= 25).sort((a, b) => a.at - b.at)[0];
  if (after) return after.name;
  // Gabiro raised his voice. “…”: otherwise the last name before the first quote, then the first name anywhere.
  const before = hits.filter((h) => h.at < first.start).sort((a, b) => b.at - a.at)[0];
  return (before ?? hits.sort((a, b) => a.at - b.at)[0]).name;
}

/** First names of every profile in Characters.md (its "# **Name Surname**" headings). */
export function characterNames(charactersMd: string): string[] {
  const names = new Set<string>();
  for (const m of charactersMd.matchAll(/^# \*\*([^*]+)\*\*/gm)) {
    const first = clean(m[1]).split(/\s+/)[0];
    if (/^[A-Z][a-z]+$/.test(first)) names.add(first);
  }
  return [...names].sort();
}

/** Every quote in one volume, with where it is. */
export function quotesInVolume(markdown: string, vol: number, names: string[]): Quote[] {
  const out: Quote[] = [];
  let chapter = '';
  let part = 0;
  let stop = false;
  for (const raw of markdown.split('\n')) {
    const line = raw.trim();
    const heading = clean(line.replace(/^#\s*/, ''));
    if (/^(#\s*)?\*\*(Prologue|Epilogue)\*\*$/.test(line)) { chapter = heading; part = 0; continue; }
    if (/^#\s*\*\*Chapter\s/.test(line)) { chapter = heading.split(/\s+[–-]\s+/)[0]; part = 0; continue; }
    if (/^#\s*\*\*(Afterword|Webcomic)/.test(line)) stop = true; // the author's notes and credits, not the story
    if (stop) continue;
    const n = /^#\s+(\d+)\b/.exec(line);
    if (n) { part = Number(n[1]); continue; }
    if (!chapter || line.startsWith('#') || !line.includes('“')) continue;
    const paragraph = clean(line);
    const guess = guessSpeaker(paragraph, names);
    for (const q of quotesIn(paragraph)) {
      const text = clean(q.text);
      out.push({ h: hashOf(text), text, vol, chapter, part, guess, paragraph });
    }
  }
  return out;
}

export function allQuotes(lore: string): Quote[] {
  const names = characterNames(fs.readFileSync(path.join(lore, CHARACTERS_MD), 'utf8'));
  return VOLUMES.flatMap(({ vol, file }) =>
    quotesInVolume(fs.readFileSync(path.join(lore, NOVEL_DIR, file), 'utf8'), vol, names));
}

export interface BankLine { h: string; text: string; src: string; note: string }

/** The site's line file for one character: the reviewed hashes, resolved to their text, sorted by hash. */
export function bankFor(id: string, reviewed: Record<string, string>, quotes: Quote[]): BankLine[] {
  const byHash = new Map(quotes.map((q) => [q.h, q]));
  const missing = Object.keys(reviewed).filter((h) => !byHash.has(h));
  if (missing.length) throw new Error(`content/lines/${id}.json lists lines the novels no longer have: ${missing.join(', ')}`);
  return Object.entries(reviewed)
    .map(([h, note]) => {
      const q = byHash.get(h)!;
      return { h, text: q.text, src: `Vol ${q.vol} · ${q.chapter}${q.part ? ` · ${q.part}` : ''}`, note };
    })
    .sort((a, b) => a.h.localeCompare(b.h));
}

/** One line per entry, so two PRs that add lines don't touch the same lines of the file. */
export function serialize(lines: BankLine[]): string {
  return `[\n${lines.map((l) => `  ${JSON.stringify(l)}`).join(',\n')}\n]\n`;
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const lore = opt('--lore');
  if (!lore || !fs.existsSync(path.join(lore, NOVEL_DIR))) {
    console.error('usage: node tools/linebank.ts --lore <HusbandOutWorld checkout> [--candidates <id>] [--check]');
    process.exit(2);
  }
  const quotes = allQuotes(lore);
  const candidates = opt('--candidates');
  if (candidates) {
    const card = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/characters', `${candidates}.json`), 'utf8'));
    const first = String(card.name).split(/\s+/)[0];
    const seen = new Set<string>();
    for (const q of quotes) {
      if (q.guess !== first && !q.paragraph.includes(first)) continue;
      if (seen.has(q.h)) continue;
      seen.add(q.h);
      console.log(JSON.stringify({ h: q.h, guess: q.guess, src: `${q.vol}/${q.chapter}/${q.part}`, text: q.text, paragraph: q.paragraph.slice(0, 400) }));
    }
    return;
  }
  const dir = path.join(ROOT, 'content/lines');
  let stale = 0;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const id = file.replace(/\.json$/, '');
    const reviewed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Record<string, string>;
    const text = serialize(bankFor(id, reviewed, quotes));
    const out = path.join(ROOT, 'src/data/lines', file);
    const before = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
    if (args.includes('--check')) {
      if (before !== text) { console.error(`out of date: src/data/lines/${file}`); stale++; }
      continue;
    }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    if (before !== text) fs.writeFileSync(out, text);
    console.log(`${id}: ${Object.keys(reviewed).length} lines`);
  }
  if (stale) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
