// A character's real lines in one of the site's other languages (voices/ja/gabiro.json, …): [{ h, text }], the same
// lines as voices/<id>.json, taken from HusbandOutWorld's own translation of the books by tools/linebank.ts. A line
// that couldn't be matched in that translation is left out. The page fetches the file for its own language only.
import type { APIRoute, GetStaticPaths } from 'astro';
import { VOICES } from '../../../lib/voices';

const banks = import.meta.glob<{ h: string; text: string }[]>('../../../data/lines/*/*.json', { eager: true, import: 'default' });

export const getStaticPaths: GetStaticPaths = () => {
  const ids = new Set(VOICES.map((v) => v.id));
  return Object.entries(banks).flatMap(([path, lines]) => {
    const [lang, file] = path.split('/').slice(-2);
    const id = file.replace(/\.json$/, '');
    return ids.has(id) ? [{ params: { lang, id }, props: { lines } }] : [];
  });
};

export const GET: APIRoute = ({ props }) =>
  new Response(JSON.stringify(props.lines), { headers: { 'Content-Type': 'application/json' } });
