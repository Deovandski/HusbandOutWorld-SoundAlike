// Character pictures for the picker: small copies of the author's own character sheets from the HusbandOutWorld repo
// (Legacy/, never edited). The sheets stand each character against a height ruler, so this tool cuts each one down
// to the character (and anything drawn with them, like Gabiro's note) and saves a small WebP for the site.
//
//   node tools/portraits.ts --lore ../HusbandOutWorld          write src/assets/characters/<id>.webp and src/data/portraits.json
//   node tools/portraits.ts --lore ../HusbandOutWorld --check  fail if a written file is out of date
//
// The alt text is the author's own, from HusbandOutWorld's content/alt-text.json. Where a picture's file name spells a
// name differently from the books (Kaina), the spelling HusbandOutWorld's site uses (content/site.json) is put in.
// The same sheet always gives the same file, byte for byte (no dates or metadata in it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ART = 'Legacy/Behind The Scenes/Illustrations';

/** Which sheet each character's tile uses: the look they have in the published books (Arc 1). */
export const SHEETS: Record<string, string> = {
  arukia: 'Characters/Arukia Long-Bridge - Arc 1.png',
  aurora: 'Characters/Aurora Tolerideme.png',
  eiri: 'Characters/Eiri Sanbi Royal.png',
  eori: 'Characters/Eori Sanbi Royal.png',
  gabiro: 'Characters/Gabiro Sanbi Royal.png',
  harry: 'Harry/Harry #1.png',
  hiromi: 'Characters/Hiromi High-Gandew Tough-Hammer.png',
  itagiba: 'Characters/Itagiba Sanbi Royal.png',
  itanema: 'Characters/Itanema Sanbi-East.png',
  kaiana: 'Characters/Kaina Forway Cliff-Jumper.png',
  kibe: 'Characters/Kibe Sanbi Royal.png',
  maiara: 'Characters/Maiara Sanbi Royal.png',
  neferteri: 'Characters/Neferteri Sanbi Royal.png',
  nina: 'Characters/Nina Sanbi Royal.png',
  sinoi: 'Characters/Sinoi Sanbi-East.png',
  sora: 'Characters/Sora Sanbi Blue-Glass.png',
};

/** Height of the saved picture, in pixels: twice the tile's size, for sharp screens. */
const HEIGHT = 360;

/** Is this pixel part of the drawing, not the ruler (thin light-grey lines and small grey labels) or the background? */
function inked(r: number, g: number, b: number, a: number): boolean {
  if (a < 128) return false;
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
  if (hi - lo < 24 && lo > 120) return false; // light grey: the ruler
  return !(lo > 235); // white
}

/** The box around the drawing: rows and columns with enough inked pixels, leaving out the ruler's labels on the right. */
export function figureBox(data: Uint8Array | Buffer, width: number, height: number): { left: number; top: number; width: number; height: number } {
  const cols = new Uint32Array(width), rows = new Uint32Array(height);
  const right = Math.floor(width * 0.86);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < right; x++) {
      const i = (y * width + x) * 4;
      if (inked(data[i], data[i + 1], data[i + 2], data[i + 3])) { cols[x]++; rows[y]++; }
    }
  }
  const span = (counts: Uint32Array, min: number) => {
    let a = 0, b = counts.length - 1;
    while (a < b && counts[a] < min) a++;
    while (b > a && counts[b] < min) b--;
    return [a, b] as const;
  };
  const [x0, x1] = span(cols, 3);
  const [y0, y1] = span(rows, 3);
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.04);
  const left = Math.max(0, x0 - pad), top = Math.max(0, y0 - pad);
  return { left, top, width: Math.min(width, x1 + pad) - left + 1, height: Math.min(height, y1 + pad) - top + 1 };
}

async function portrait(file: string): Promise<Buffer> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const box = figureBox(data, info.width, info.height);
  return sharp(file)
    .extract(box)
    .resize({ height: HEIGHT })
    .flatten({ background: '#f7f1e7' }) // the light paper colour, so the line art reads on a dark page too
    .webp({ quality: 82, effort: 6 })
    .toBuffer();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const lore = args[args.indexOf('--lore') + 1];
  const check = args.includes('--check');
  if (!args.includes('--lore') || !lore) throw new Error('Pass --lore <path to a HusbandOutWorld checkout>');
  const alts = JSON.parse(fs.readFileSync(path.join(lore, 'content/alt-text.json'), 'utf8')) as Record<string, { alt: string }>;
  const site = JSON.parse(fs.readFileSync(path.join(lore, 'content/site.json'), 'utf8'));
  const quiz = (site.playground?.games ?? []).find((g: { names?: Record<string, string> }) => g.names) as { names: Record<string, string> } | undefined;
  const spell = quiz?.names ?? {};
  const outDir = path.join(ROOT, 'src/assets/characters');
  fs.mkdirSync(outDir, { recursive: true });
  const meta: Record<string, { alt: string; source: string }> = {};
  let stale = 0;
  for (const id of Object.keys(SHEETS).sort()) {
    const rel = `${ART}/${SHEETS[id]}`;
    const src = path.join(lore, rel);
    const buf = await portrait(src);
    const dest = path.join(outDir, `${id}.webp`);
    if (check) {
      if (!fs.existsSync(dest) || !fs.readFileSync(dest).equals(buf)) { console.error(`out of date: ${dest}`); stale++; }
    } else fs.writeFileSync(dest, buf);
    let alt = alts[rel]?.alt;
    if (!alt) throw new Error(`No alt text for ${rel} in content/alt-text.json`);
    for (const [from, to] of Object.entries(spell)) alt = alt.replace(new RegExp(`^${from}\\b`), to);
    meta[id] = { alt, source: rel };
  }
  const json = `${JSON.stringify(meta, null, 1)}\n`;
  const metaFile = path.join(ROOT, 'src/data/portraits.json');
  if (check) {
    if (!fs.existsSync(metaFile) || fs.readFileSync(metaFile, 'utf8') !== json) { console.error(`out of date: ${metaFile}`); stale++; }
    if (stale) process.exit(1);
  } else fs.writeFileSync(metaFile, json);
  console.log(check ? 'portraits: up to date' : `portraits: wrote ${Object.keys(meta).length}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
