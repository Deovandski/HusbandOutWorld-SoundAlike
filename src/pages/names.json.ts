// The story names the page watches for, each with its spelling in every language (src/data/names.json, made by
// tools/linebank.ts). Fetched with the first rewrite: names are taken out of the book lines the model sees, and an
// answer's sentence that brings in a name the reader didn't use is dropped.
import type { APIRoute } from 'astro';
import names from '../data/names.json';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(Object.values(names)), { headers: { 'Content-Type': 'application/json' } });
