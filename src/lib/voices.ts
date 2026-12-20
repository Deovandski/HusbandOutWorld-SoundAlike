// The characters the site can speak as, read at build time from content/characters/<id>.json (the voice card) and
// src/data/lines/<id>.json (real lines from the books, made by tools/linebank.ts). Add a character by adding both files.
import type { Line, Voice } from '../scripts/soundalike/voice.ts';

interface Card extends Omit<Voice, 'id' | 'lines'> { blurb: string; age: number; spoiler: string }

const cards = import.meta.glob<Card>('../../content/characters/*.json', { eager: true, import: 'default' });
const banks = import.meta.glob<Line[]>('../data/lines/*.json', { eager: true, import: 'default' });

const idOf = (path: string) => path.split('/').pop()!.replace(/\.json$/, '');

export interface SiteVoice extends Voice { blurb: string }

/** Every character with both a card and a line bank, in the order of their file names. */
export const VOICES: SiteVoice[] = Object.entries(cards)
  .map(([path, card]): SiteVoice | undefined => {
    const id = idOf(path);
    const lines = Object.entries(banks).find(([p]) => idOf(p) === id)?.[1];
    if (!lines) return undefined;
    // Only the published story goes on the site (see "spoiler" in CLAUDE.md).
    if (card.spoiler !== 'published') return undefined;
    const { blurb, name, short, adult, crudeness, directness, author, rules, swaps, gold, dialect, tics } = card;
    return {
      id, name, short, adult, crudeness, author, rules, swaps, gold: gold ?? [],
      ...(directness !== undefined ? { directness } : {}), ...(dialect ? { dialect } : {}), ...(tics ? { tics } : {}), lines, blurb,
    };
  })
  .filter((v) => v !== undefined)
  .sort((a, b) => a.id.localeCompare(b.id));
