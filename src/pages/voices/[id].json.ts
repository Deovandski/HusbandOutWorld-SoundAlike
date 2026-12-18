// One file per character (voices/gabiro.json, …) with the voice card and the real lines, fetched by the page only
// when the reader picks that character, so the page itself stays small.
import type { APIRoute, GetStaticPaths } from 'astro';
import { VOICES } from '../../lib/voices';

export const getStaticPaths: GetStaticPaths = () => VOICES.map((v) => ({ params: { id: v.id }, props: { voice: v } }));

export const GET: APIRoute = ({ props }) =>
  new Response(JSON.stringify(props.voice), { headers: { 'Content-Type': 'application/json' } });
