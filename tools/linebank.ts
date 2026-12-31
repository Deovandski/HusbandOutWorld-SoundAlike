// The line bank: real spoken lines from the published #HusbandOutWorld volumes, one file per character.
// The lines live in the HusbandOutWorld repo (Legacy/, never edited); this tool reads a checkout of it and writes
// src/data/lines/<id>.json, which the site serves. Nothing is copied by hand.
//
//   git clone --depth 1 https://github.com/Deovandski/HusbandOutWorld ../HusbandOutWorld
//   git clone --depth 1 https://github.com/Deovandski/vraki-atlas ../vraki-atlas        (how each name is spelled)
//   node tools/linebank.ts --lore ../HusbandOutWorld --atlas ../vraki-atlas              write src/data/lines/<id>.json for every voice
//   node tools/linebank.ts --lore ../HusbandOutWorld --atlas ../vraki-atlas --candidates eiri   every quote the script thinks is Eiri's, for review
//   node tools/linebank.ts --lore ../HusbandOutWorld --atlas ../vraki-atlas --check             fail if a written file is out of date
//   add --game ../Sinoi-The-Fisherman                                     Sinoi's lines from the game as well (see below)
//
// How a line gets in
// 1. The script splits Arc 1, Vols 1 to 3 (the published novels) into paragraphs and takes every “quoted” piece.
//    Italic thoughts and narration are left out. Arcs 2 to 5 are unpublished notes and never read (spoilers).
// 2. It guesses each quote's speaker from the names in the narration around it. The guess is only for review.
// 3. A person checks the candidates and lists the ones that are really that character's in content/lines/<id>.json:
//    { "<hash>": "situation note" }. Only listed lines go into the site. A listed hash that the script can't find
//    any more stops the build, so a changed original never slips through.
//
// Sinoi's lines from the game: Sinoi the Fisherman (github.com/Deovandski/Sinoi-The-Fisherman) has him mumble while he
// fishes and on the road (game/data/sinoi_lines.json, road_lines.json). Deovandski reviewed them and accepts them as
// canon (Dec 18, 2026: "You can also pull his lines from the game as they reviewed by me and accepts as canon"). With
// --game, their "say" texts can be listed in content/lines/sinoi.json like any book line, by the same hash; their
// translations come from the game's own game/i18n/<lang>.po. Only Sinoi's lines are read, and only from those files.
//
// Deovandski's voice notes (issue #28, Dec 21, 2026: "In HusbandOutWorld"): characters with few lines in the books get
// more lines that Deovandski writes himself, kept in the HusbandOutWorld repo at content/voice-lines/<id>.md, one line
// per bullet ("- ..."). They are his own words, so every bullet goes in without a review list, with the source
// "Deovandski's voice notes" in place of a volume and chapter. HTML comments in the file are skipped. They have no
// translations yet, so the translated line banks leave them out.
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

/** `scene` (round fifteen): the narration of the line's paragraph in the book, its quotes taken out (sceneOf). */
export interface BankLine { h: string; text: string; src: string; note: string; scene: string }

/** Longest scene note, in characters; a longer one is cut at a sentence end, or at a word with "…". */
export const SCENE_MAX = 160;

/**
 * The author's narration around a line, for the model (round fifteen, Deovandski: "Maybe feed more source material?"):
 * the paragraph the line is in, with every quote taken out and thought marks dropped. "" when the paragraph is only
 * speech. Copied from the published book (Arc 1), never written by hand.
 */
export function sceneOf(paragraph: string, max = SCENE_MAX): string {
  let s = paragraph.replace(/“[^”]*(”|$)/g, ' ').replace(/\*/g, '');
  s = s.replace(/\s+([,.!?;:…])/g, '$1').replace(/([,;:—–-])(?:\s*[,;:—–-])+/g, '$1').replace(/\s{2,}/g, ' ').trim();
  s = s.replace(/^[\s,;:.—–-]+/u, '').replace(/[\s,;:—–-]+$/u, '').trim();
  if (!/\p{L}/u.test(s) || s.split(/\s+/).length < 2) return '';
  if (s.length <= max) return /[.!?…]$/u.test(s) ? s : `${s}.`;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (end > 40) return cut.slice(0, end + 1);
  return `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[\s,;:—–-]+$/u, '')}…`;
}

/** Where Deovandski's voice notes live in a HusbandOutWorld checkout, and how the site names them. */
export const VOICE_DIR = 'content/voice-lines';
export const VOICE_SOURCE = "Deovandski's voice notes";

/** The lines of one voice notes file: each top-level bullet, without quote marks around it, once each. */
export function voiceNotes(md: string): string[] {
  const seen = new Set<string>();
  for (const raw of md.replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const m = raw.match(/^[-*]\s+(.+?)\s*$/u);
    if (!m) continue;
    const text = m[1].replace(/^["“](.*)["”]$/u, '$1').trim();
    if (text) seen.add(text);
  }
  return [...seen];
}

/** A character's voice notes as bank lines, from <lore>/content/voice-lines/<id>.md (none when there's no file). */
export function notesFor(lore: string, id: string): BankLine[] {
  const file = path.join(lore, VOICE_DIR, `${id}.md`);
  if (!fs.existsSync(file)) return [];
  return voiceNotes(fs.readFileSync(file, 'utf8')).map((text) => ({ h: hashOf(text), text, src: VOICE_SOURCE, note: '', scene: '' }));
}

/** The book (and game) lines with the voice notes added, a note the same as a line already there left out, by hash. */
export function withNotes(bank: BankLine[], notes: BankLine[]): BankLine[] {
  const have = new Set(bank.map((l) => l.h));
  return [...bank, ...notes.filter((n) => !have.has(n.h))].sort((a, b) => a.h.localeCompare(b.h));
}

/** A line Sinoi says in the Sinoi the Fisherman game: what he mumbles, as written there. */
export interface GameLine { h: string; text: string; src: string }
/** Where his lines are in a checkout of the game, and how the site names them. */
const GAME_FILES = ['game/data/sinoi_lines.json', 'game/data/road_lines.json'];
export const GAME_SOURCE = 'Sinoi the Fisherman (game)';

/** Every line Sinoi says in the game (each moment's "say" texts), once each. */
export function gameLines(game: string): GameLine[] {
  const seen = new Map<string, GameLine>();
  for (const file of GAME_FILES) {
    const data = JSON.parse(fs.readFileSync(path.join(game, file), 'utf8')) as { lines: Record<string, { say: string }[]> };
    for (const list of Object.values(data.lines)) {
      for (const { say } of list) {
        const text = say.trim();
        const h = hashOf(text);
        if (text && !seen.has(h)) seen.set(h, { h, text, src: GAME_SOURCE });
      }
    }
  }
  return [...seen.values()];
}

/** The game's translations of its own strings (game/i18n/<lang>.po): msgid to msgstr, leaving out empty and fuzzy ones. */
export function poStrings(po: string): Map<string, string> {
  const out = new Map<string, string>();
  const unquote = (line: string) => JSON.parse(line.trim()) as string;
  let fuzzy = false, key: 'id' | 'str' | '' = '', id = '', str = '';
  const flush = () => { if (id && str && !fuzzy) out.set(id, str); fuzzy = false; key = ''; id = ''; str = ''; };
  for (const line of po.split('\n')) {
    // A comment or a new msgid after a msgstr starts the next entry, even with no empty line between.
    if (key === 'str' && (line.startsWith('#') || line.startsWith('msgid '))) flush();
    if (line.startsWith('#,') && line.includes('fuzzy')) fuzzy = true;
    else if (line.startsWith('msgid ')) { key = 'id'; id = unquote(line.slice(6)); }
    else if (line.startsWith('msgstr ')) { key = 'str'; str = unquote(line.slice(7)); }
    else if (line.startsWith('"')) { if (key === 'id') id += unquote(line); else if (key === 'str') str += unquote(line); }
    else if (!line.trim()) flush();
  }
  flush();
  return out;
}

/** The site's line file for one character: the reviewed hashes, resolved to their text, sorted by hash. */
export function bankFor(id: string, reviewed: Record<string, string>, quotes: Quote[], game: GameLine[] = []): BankLine[] {
  const byHash = new Map(quotes.map((q) => [q.h, q]));
  const fromGame = new Map(game.map((g) => [g.h, g]));
  const missing = Object.keys(reviewed).filter((h) => !byHash.has(h) && !fromGame.has(h));
  if (missing.length) {
    throw new Error(`content/lines/${id}.json lists lines the novels${game.length ? ' and the game' : ''} no longer have: ${missing.join(', ')}`
      + (game.length ? '' : ' (lines from the Sinoi the Fisherman game need --game <its checkout>)'));
  }
  return Object.entries(reviewed)
    .map(([h, note]) => {
      const q = byHash.get(h);
      if (!q) { const g = fromGame.get(h)!; return { h, text: g.text, src: g.src, note, scene: '' }; }
      return { h, text: q.text, src: `Vol ${q.vol} · ${q.chapter}${q.part ? ` · ${q.part}` : ''}`, note, scene: sceneOf(q.paragraph) };
    })
    .sort((a, b) => a.h.localeCompare(b.h));
}

/** One line per entry, so two PRs that add lines don't touch the same lines of the file. */
export function serialize(lines: BankLine[]): string {
  return `[\n${lines.map((l) => `  ${JSON.stringify(l)}`).join(',\n')}\n]\n`;
}

/** Translated lines: the same lines in each language the site offers, taken from HusbandOutWorld's own translations of
 *  the novels (content/i18n/<lang>/pages/novel/vol-<n>/, each segment {en, t}). A translated line is used only when
 *  its paragraph is found and the translation has as many quotes as the English, so the same quote can be picked by
 *  its place. Anything else is left out for that language, never guessed. */
export function plain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\\([!\-*_.#()[\]>+`~|])/g, '$1').replace(/\*/g, '')
    .replace(/\s+/g, ' ').trim();
}

/** The quote marks each translation of the novels uses (checked against HusbandOutWorld's content/i18n). Only that
 *  language's own marks are tried, since another pair can give the right count by chance and pick up narration. */
const QUOTE_MARKS: Record<string, [string, string]> = { ja: ['「', '」'], de: ['„', '“'], fr: ['«', '»'], ar: ['«', '»'] };
export const quoteMarks = (lang: string): [string, string] => QUOTE_MARKS[lang] ?? ['“', '”'];

/** The quoted pieces of a translated paragraph for one pair of marks. A quote left open runs to the end. */
export function quotesWith(text: string, [open, close]: [string, string]): string[] {
  const out: string[] = [];
  for (let i = text.indexOf(open); i >= 0; ) {
    let j = text.indexOf(close, i + open.length);
    if (j < 0) j = text.length;
    const q = text.slice(i + open.length, j).trim();
    if (q) out.push(q);
    i = j >= text.length ? -1 : text.indexOf(open, j + close.length);
  }
  return out;
}

export interface Segment { en: string; t: string }

/** Every translated segment of the three published volumes in one language, as plain text. */
export function novelSegments(lore: string, lang: string): Segment[] {
  const out: Segment[] = [];
  const dir = path.join(lore, 'content/i18n', lang, 'pages/novel');
  if (!fs.existsSync(dir)) return out;
  const files: string[] = [];
  for (const { vol } of VOLUMES) {
    const sub = path.join(dir, `vol-${vol}`);
    if (fs.existsSync(sub)) files.push(...fs.readdirSync(sub).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(sub, f)));
  }
  for (const f of files) {
    const data = JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, { en: string; t?: string }>;
    for (const key of Object.keys(data).sort()) {
      const { en, t } = data[key];
      if (t && en.includes('“')) out.push({ en: plain(en), t: plain(t) });
    }
  }
  return out;
}

/** The translation of one English quote, or undefined when it can't be matched for sure. */
export function translateQuote(q: Pick<Quote, 'text' | 'paragraph'>, segments: Segment[], byEn: Map<string, Segment>, lang: string): string | undefined {
  const para = plain(q.paragraph);
  const seg = byEn.get(para) ?? segments.find((s) => s.en.includes(para));
  if (!seg) return undefined;
  const en = quotesIn(seg.en).map((x) => clean(x.text));
  const i = en.indexOf(q.text);
  if (i < 0) return undefined;
  const t = quotesWith(seg.t, quoteMarks(lang));
  return t.length === en.length ? t[i] : undefined;
}

/** One character's lines in one language: { h, text } for every reviewed line that could be matched, sorted by hash. */
export function translatedBank(
  reviewed: Record<string, string>, quotes: Quote[], segments: Segment[], lang: string,
  game: GameLine[] = [], gameTr: Map<string, string> = new Map(),
): { h: string; text: string }[] {
  const byEn = new Map(segments.map((s) => [s.en, s]));
  const fromGame = new Map(game.map((g) => [g.h, g]));
  const out: { h: string; text: string }[] = [];
  for (const h of Object.keys(reviewed).sort()) {
    // A game line takes the game's own translation, when it has one.
    const g = fromGame.get(h);
    if (g && !quotes.some((x) => x.h === h)) {
      const text = gameTr.get(g.text);
      if (text) out.push({ h, text });
      continue;
    }
    // The same words can be said in more than one place: try each until one matches.
    for (const q of quotes.filter((x) => x.h === h)) {
      const text = translateQuote(q, segments, byEn, lang);
      if (text) { out.push({ h, text }); break; }
    }
  }
  return out;
}

/**
 * Story names made only of everyday English words: real names, but too common to use as a sign of drift. Rakuja is food,
 * so a good answer may well call them "them" (tests/replays has two that do).
 */
const COMMON_NAMES = new Set([
  'Ball', 'Body Heal', 'Body Restore', 'Fake Eye', 'Fanged Love', 'Fishing Tree', 'Mind Enabler', 'My', 'No Breath', 'Old Wharf',
  'Rakuja', 'Royal', 'Sapphire', 'Smooth Gut', 'Soul Send Away', 'Sweet', 'Time Slower', 'Tree', 'Water Breath', 'Waterfall',
]);

/**
 * The story names the page watches for (src/data/names.json): every name in Vraki Atlas's glossaries that the
 * site's characters say in their lines, plus the characters themselves, each with its spelling in every language.
 * The page takes them out of the lines the model sees, and drops an answer's sentence that brings one in.
 */
export function storyNames(atlas: string, languages: string[], lineTexts: string[], characters: string[]): Record<string, string[]> {
  const glossaries = languages.map((lang) => {
    const file = path.join(atlas, 'translations/glossary', `${lang}.json`);
    const g = JSON.parse(fs.readFileSync(file, 'utf8')) as { names?: Record<string, string>; landmarks?: Record<string, string> };
    return { ...(g.landmarks ?? {}), ...(g.names ?? {}) };
  });
  const all = new Set(glossaries.flatMap((g) => Object.keys(g)));
  const text = lineTexts.join('\n');
  const said = [...all].filter((n) => /^\p{Lu}/u.test(n) && !COMMON_NAMES.has(n)
    && new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(text));
  const out: Record<string, string[]> = {};
  for (const name of [...new Set([...said, ...characters])].sort()) {
    const spellings = new Set([name]);
    for (const g of glossaries) {
      const t = g[name];
      // A spelling with notes in brackets or several options is left out: only plain spellings are matched.
      if (t && !/[()/]/.test(t)) spellings.add(t.trim());
    }
    out[name] = [...spellings];
  }
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const lore = opt('--lore');
  if (!lore || !fs.existsSync(path.join(lore, NOVEL_DIR))) {
    console.error('usage: node tools/linebank.ts --lore <HusbandOutWorld checkout> --atlas <vraki-atlas checkout> [--game <Sinoi-The-Fisherman checkout>] [--candidates <id>] [--check]');
    process.exit(2);
  }
  const atlas = opt('--atlas');
  if (!atlas || !fs.existsSync(path.join(atlas, 'translations/glossary'))) {
    console.error('--atlas: a checkout of https://github.com/Deovandski/vraki-atlas, for how each name is spelled (translations/glossary/)');
    process.exit(2);
  }
  const gameDir = opt('--game');
  if (gameDir && !fs.existsSync(path.join(gameDir, GAME_FILES[0]))) {
    console.error(`--game: no ${GAME_FILES[0]} in ${gameDir}`);
    process.exit(2);
  }
  const quotes = allQuotes(lore);
  const game = gameDir ? gameLines(gameDir) : [];
  const gamePo = (lang: string): Map<string, string> => {
    const file = gameDir ? path.join(gameDir, 'game/i18n', `${lang}.po`) : '';
    return file && fs.existsSync(file) ? poStrings(fs.readFileSync(file, 'utf8')) : new Map();
  };
  const candidates = opt('--candidates');
  if (candidates) {
    const card = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/characters', `${candidates}.json`), 'utf8'));
    const first = String(card.name).split(/\s+/)[0];
    const seen = new Set<string>();
    if (candidates === 'sinoi') for (const g of game) console.log(JSON.stringify({ h: g.h, guess: 'Sinoi', src: g.src, text: g.text }));
    for (const q of quotes) {
      if (q.guess !== first && !q.paragraph.includes(first)) continue;
      if (seen.has(q.h)) continue;
      seen.add(q.h);
      console.log(JSON.stringify({ h: q.h, guess: q.guess, src: `${q.vol}/${q.chapter}/${q.part}`, text: q.text, paragraph: q.paragraph.slice(0, 400) }));
    }
    return;
  }
  const dir = path.join(ROOT, 'content/lines');
  const languages = (JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8')) as { languages: string[] }).languages;
  const segments = new Map(languages.map((lang) => [lang, novelSegments(lore, lang)] as const));
  const poByLang = new Map(languages.map((lang) => [lang, gamePo(lang)] as const));
  const write = (rel: string, text: string): boolean => {
    const out = path.join(ROOT, rel);
    const before = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
    if (args.includes('--check')) {
      if (before !== text) { console.error(`out of date: ${rel}`); return false; }
      return true;
    }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    if (before !== text) fs.writeFileSync(out, text);
    return true;
  };
  let stale = 0;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const id = file.replace(/\.json$/, '');
    const reviewed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Record<string, string>;
    const notes = notesFor(lore, id);
    if (!write(`src/data/lines/${file}`, serialize(withNotes(bankFor(id, reviewed, quotes, game), notes)))) stale++;
    const counts: string[] = [];
    for (const lang of languages) {
      const bank = translatedBank(reviewed, quotes, segments.get(lang) ?? [], lang, game, poByLang.get(lang));
      if (!write(`src/data/lines/${lang}/${file}`, `[\n${bank.map((l) => `  ${JSON.stringify(l)}`).join(',\n')}\n]\n`)) stale++;
      counts.push(`${lang} ${bank.length}`);
    }
    if (!args.includes('--check')) console.log(`${id}: ${Object.keys(reviewed).length} lines${notes.length ? ` + ${notes.length} voice notes` : ''} (${counts.join(', ')})`);
  }
  const lineTexts = fs.readdirSync(path.join(ROOT, 'src/data/lines')).filter((f) => f.endsWith('.json'))
    .flatMap((f) => (JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/lines', f), 'utf8')) as { text: string }[]).map((l) => l.text));
  const characters = fs.readdirSync(path.join(ROOT, 'content/characters')).filter((f) => f.endsWith('.json'))
    .map((f) => String(JSON.parse(fs.readFileSync(path.join(ROOT, 'content/characters', f), 'utf8')).short));
  const names = storyNames(atlas, languages, lineTexts, characters);
  const namesText = `{\n${Object.entries(names).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`;
  if (!write('src/data/names.json', namesText)) stale++;
  else if (!args.includes('--check')) console.log(`names: ${Object.keys(names).length}`);
  if (stale) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
