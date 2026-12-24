// Round twenty-three (Deovandski, Dec 24, 2026: "Build it"): keeps a copy of every model file the page downloads, so
// SoundAlike runs on this computer even if Hugging Face or WebLLM's files on GitHub go away. tools/offline.ps1 runs
// this for you on Windows; on any computer with Node:
//
//   node tools/offline.ts download --to <folder> [--f32] [--only large|xl|match]
//       copies the Large and Extra large AI models (their 16-bit builds; --f32 adds the 32-bit ones for graphics cards
//       without 16-bit maths), their graphics code, and the two matching models into <folder>, then writes
//       <folder>/local.json. Files already there at the right size are skipped, so a stopped download picks up again.
//   node tools/i18n.ts serve --models <folder>
//       serves the built site with that folder at <base>/models/. The page finds models/local.json and loads every
//       model from this computer (src/scripts/soundalike/local-models.ts).
//
// Where the files come from: each AI model's address and graphics code file are read from the installed WebLLM
// (node_modules/@mlc-ai/web-llm), so they always match the WebLLM version the site is built with. The files are laid
// out the way Hugging Face serves them (<folder>/hf/<repo>/resolve/main/<file>), and the graphics code goes in
// <folder>/libs/. All of these models are under the Apache 2.0 license (Qwen3.5 by the Qwen team, the two MiniLM
// models by sentence-transformers, converted by Xenova), which allows keeping a copy; each repo's LICENSE or README
// is copied with it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELS, modelId, type ModelSize } from '../src/scripts/soundalike/models.ts';
import { EMBED_MODELS } from '../src/scripts/soundalike/voice.ts';
import { filesToCopy, readLocal, type LocalModels } from '../src/scripts/soundalike/local-models.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HF = 'https://huggingface.co';

/** One AI model as the installed WebLLM lists it: its Hugging Face repo and its graphics code file's address. */
export interface MlcRecord { id: string; repo: string; lib: string }

/**
 * Finds a model's record in WebLLM's built file (lib/index.js) without loading WebLLM, which only runs in a browser:
 * the `model: "https://huggingface.co/<repo>"` just before its `model_id`, and the `.wasm` file name just after it,
 * joined to the file's `modelLibURLPrefix` and `modelVersion`.
 */
export function mlcRecord(source: string, id: string): MlcRecord {
  const prefix = source.match(/const modelLibURLPrefix = "([^"]+)"/)?.[1];
  const version = source.match(/const modelVersion = "([^"]+)"/)?.[1];
  const at = source.indexOf(`model_id: "${id}"`);
  if (!prefix || !version || at < 0) throw new Error(`WebLLM's model list has no ${id} (or its layout changed)`);
  const before = source.slice(Math.max(0, at - 400), at);
  const repo = [...before.matchAll(/model: "https:\/\/huggingface\.co\/([^"]+)"/g)].pop()?.[1];
  const wasm = source.slice(at, at + 400).match(/"\/([^"]+\.wasm)"/)?.[1];
  if (!repo || !wasm) throw new Error(`couldn't read ${id}'s repo or graphics code from WebLLM's model list`);
  return { id, repo: repo.replace(/\/$/, ''), lib: `${prefix}${version}/${wasm}` };
}

/** What local.json says, relative to the folder: see LocalModels in local-models.ts. */
export function localJson(records: MlcRecord[]): LocalModels & { about: string[]; saved: string } {
  return {
    about: [
      'The model files SoundAlike needs, copied by tools/offline.ts. Serve this folder with `node tools/i18n.ts serve --models <folder>`.',
      'The models are under the Apache 2.0 license: Qwen3.5 by the Qwen team (run with WebLLM), all-MiniLM-L6-v2 and paraphrase-multilingual-MiniLM-L12-v2 by sentence-transformers (converted by Xenova).',
    ],
    saved: new Date().toISOString(),
    hf: 'hf/',
    mlc: Object.fromEntries(records.map((r) => [r.id, { model: `hf/${r.repo}/resolve/main/`, lib: `libs/${path.posix.basename(r.lib)}` }])),
  };
}

interface TreeEntry { type: string; path: string; size?: number; lfs?: { size?: number } }

/** Every file in a Hugging Face repo, with its size, following the API's next-page links. */
async function listRepo(repo: string): Promise<{ path: string; size: number }[]> {
  const out: { path: string; size: number }[] = [];
  let next: string | undefined = `${HF}/api/models/${repo}/tree/main?recursive=true`;
  while (next) {
    const res: Response = await fetch(next);
    if (!res.ok) throw new Error(`${repo}: Hugging Face answered ${res.status} for the file list`);
    for (const e of (await res.json()) as TreeEntry[]) if (e.type === 'file') out.push({ path: e.path, size: e.lfs?.size ?? e.size ?? -1 });
    next = res.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
  }
  return out;
}

/** Downloads one file to `to`, unless it is already there at `size` bytes. Written to a .part file first. */
export async function fetchFile(from: string, to: string, size: number): Promise<'kept' | 'copied'> {
  if (fs.existsSync(to) && (size < 0 || fs.statSync(to).size === size)) return 'kept';
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const res = await fetch(from);
  if (!res.ok || !res.body) throw new Error(`${from}: ${res.status}`);
  const part = `${to}.part`;
  const file = fs.createWriteStream(part);
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    if (!file.write(chunk)) await new Promise<void>((r) => { file.once('drain', () => r()); });
  }
  await new Promise<void>((resolve, reject) => file.end((err?: Error | null) => (err ? reject(err) : resolve())));
  if (size >= 0 && fs.statSync(part).size !== size) throw new Error(`${from}: got ${fs.statSync(part).size} bytes, expected ${size}`);
  fs.renameSync(part, to);
  return 'copied';
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

// Round twenty-five: --only match copies the matching models alone, for the AI in the local server (tools/local-ai.ts),
// where Ollama keeps the AI models itself.
async function download(to: string, f32: boolean, only?: ModelSize | 'match'): Promise<void> {
  const webllm = path.join(ROOT, 'node_modules', '@mlc-ai', 'web-llm', 'lib', 'index.js');
  if (!fs.existsSync(webllm)) throw new Error('No WebLLM in node_modules: run `npm ci` first.');
  const source = fs.readFileSync(webllm, 'utf8');
  const sizes = (only === 'match' ? [] : only ? [only] : Object.keys(MODELS)) as ModelSize[];
  const records = sizes.flatMap((s) => (f32 ? [true, false] : [true]).map((f16) => mlcRecord(source, modelId(s, f16))));
  const repos = [...records.map((r) => r.repo), ...Object.values(EMBED_MODELS)];
  let total = 0;
  for (const repo of repos) {
    const files = await listRepo(repo);
    const want = new Set(filesToCopy(repo, files.map((f) => f.path)));
    const list = files.filter((f) => want.has(f.path));
    const bytes = list.reduce((n, f) => n + Math.max(0, f.size), 0);
    total += bytes;
    console.log(`${repo}: ${list.length} files, ${gb(bytes)}`);
    let copied = 0;
    for (const f of list) {
      if ((await fetchFile(`${HF}/${repo}/resolve/main/${f.path}`, path.join(to, 'hf', repo, 'resolve', 'main', ...f.path.split('/')), f.size)) === 'copied') copied++;
    }
    console.log(`  ${copied} downloaded, ${list.length - copied} already there`);
  }
  for (const r of records) {
    const state = await fetchFile(r.lib, path.join(to, 'libs', path.posix.basename(r.lib)), -1);
    console.log(`graphics code for ${r.id}: ${state === 'copied' ? 'downloaded' : 'already there'}`);
  }
  // An earlier download's AI models stay listed (copying the matching models alone keeps them).
  const json = localJson(records);
  try {
    const before = readLocal(JSON.parse(fs.readFileSync(path.join(to, 'local.json'), 'utf8')));
    if (before) json.mlc = { ...before.mlc, ...json.mlc };
  } catch { /* no earlier download */ }
  fs.writeFileSync(path.join(to, 'local.json'), `${JSON.stringify(json, null, 1)}\n`);
  console.log(`done: ${gb(total)} of model files in ${to}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const arg = (name: string) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined; };
  const to = arg('to');
  const only = arg('only') as ModelSize | 'match' | undefined;
  if (cmd !== 'download' || !to || (only && only !== 'match' && !(only in MODELS))) {
    console.error('usage: node tools/offline.ts download --to <folder> [--f32] [--only large|xl|match] (see the top of tools/offline.ts)');
    process.exit(2);
  }
  download(path.resolve(to), rest.includes('--f32'), only).catch((err) => { console.error(String(err?.message ?? err)); process.exit(1); });
}
