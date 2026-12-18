// Downloads the Godot editor (and export templates) for a repo that has a Godot project, and installs a file only when
// its SHA-512 matches the one written down in tools/godot.sha512. A plain `curl` of a release trusts whatever the
// download returns; here a swapped, damaged or cut-off download stops the build and is deleted. CI runs this only when
// the repo has a `project.godot` (the "Godot" job in .github/workflows/ci.yml). A website-only repo never needs it.
//
//   node tools/godot.ts                           the editor for this machine, into ~/godot (godot, godot.exe or Godot.app)
//   node tools/godot.ts --templates web           plus the web export templates (several kinds: web android; or all)
//   node tools/godot.ts --no-editor --templates web
//   node tools/godot.ts --version                 print the pinned version (4.7.2-stable)
//   node tools/godot.ts --check                   is tools/godot.sha512 well formed? (no download)
//   node tools/godot.ts --pin 4.7.3-stable        write tools/godot.sha512 for another version
//   options: --dest <folder> (default ~/godot), --sums <file>, --cache <folder>, --keep (keep the downloads)
//
// tools/godot.sha512 is the one place the Godot version is written (its file names carry it), in `sha512sum` format, so
// `sha512sum --check tools/godot.sha512` works on files you downloaded yourself. --pin reads the release's own
// SHA512-SUMS.txt from GitHub: that is the one moment something from the network is trusted, so compare the new lines
// with the release page and commit them like any other change.
//
// The same tool, in Python, is in Deovandski/sinoi-the-fisherman (tools/get_godot.py) and Deovandski/Deo-Scripts
// (Python/Get-GodotVerified): a fix in one goes to the others. It unpacks with `unzip` (Linux, macOS) or `tar` (Windows).
// Node runs this file directly: `node tools/godot.ts`.
import { execFileSync } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const RELEASES = 'https://github.com/godotengine/godot/releases/download';
// What --pin writes down: the standard editors and the export templates.
const PIN_FILES = ['linux.x86_64.zip', 'linux.arm64.zip', 'win64.exe.zip', 'windows_arm64.exe.zip', 'macos.universal.zip', 'export_templates.tpz'];
const LINE = /^([0-9a-fA-F]{128}) [ *](\S+)$/;
const NAME = /^Godot_v(\d+(?:\.\d+)+-[A-Za-z0-9]+)_(.+)$/;
const VERSION = /^\d+(?:\.\d+)+-[A-Za-z0-9]+$/;
const HERE = path.dirname(fileURLToPath(import.meta.url));

function fail(message: string): never {
  console.error(`godot: ${message}`);
  process.exit(1);
}

/** The pinned version and each file's SHA-512, or exit saying what's wrong with the checksum file. */
function readSums(file: string): { version: string; sums: Map<string, string> } {
  if (!fs.existsSync(file)) fail(`no checksum file at ${file}. Make one with --pin <version>, for example --pin 4.7.2-stable`);
  const sums = new Map<string, string>();
  const versions = new Set<string>();
  fs.readFileSync(file, 'utf8').split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = LINE.exec(line);
    if (!m) fail(`${file}:${i + 1} isn't '<128 hex characters>  <file name>'`);
    const name = NAME.exec(m[2]);
    if (!name) fail(`${file}:${i + 1}: '${m[2]}' isn't a Godot release file (Godot_v<version>_...)`);
    if (sums.has(m[2])) fail(`${file}:${i + 1}: '${m[2]}' is listed twice`);
    sums.set(m[2], m[1].toLowerCase());
    versions.add(name[1]);
  });
  if (!sums.size) fail(`${file} lists no files`);
  if (versions.size > 1) fail(`${file} mixes Godot versions (${[...versions].sort().join(', ')}); it pins one version`);
  return { version: [...versions][0], sums };
}

/** The editor download for this machine, as the release names it. */
function editorAsset(): string {
  const arm = process.arch === 'arm64';
  if (process.platform === 'linux') return arm ? 'linux.arm64.zip' : 'linux.x86_64.zip';
  if (process.platform === 'win32') return arm ? 'windows_arm64.exe.zip' : 'win64.exe.zip';
  if (process.platform === 'darwin') return 'macos.universal.zip';
  return fail(`no Godot editor download known for ${process.platform} ${process.arch}`);
}

/** Where Godot looks for export templates on this machine (4.7.2-stable -> 4.7.2.stable). */
function templatesDir(version: string): string {
  const folder = version.replace('-', '.');
  const home = os.homedir();
  const base = process.platform === 'win32' ? path.join(process.env.APPDATA || path.join(home, 'AppData/Roaming'), 'Godot')
    : process.platform === 'darwin' ? path.join(home, 'Library/Application Support/Godot')
      : path.join(process.env.XDG_DATA_HOME || path.join(home, '.local/share'), 'godot');
  return path.join(base, 'export_templates', folder);
}

async function sha512Of(file: string): Promise<string> {
  const hash = createHash('sha512');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Downloads url into out and returns its SHA-512. Three tries on a network error. */
async function fetchTo(url: string, out: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const hash = createHash('sha512');
      const body = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
      body.on('data', (chunk: Buffer) => hash.update(chunk));
      await pipeline(body, fs.createWriteStream(out));
      return hash.digest('hex');
    } catch (e) {
      if (attempt === 3) fail(`couldn't download ${url}: ${(e as Error).message}`);
      console.log(`  try ${attempt} failed (${(e as Error).message}); trying again`);
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}

/** The release file `name`, downloaded into cache and matching its pinned checksum. Never returns an unchecked file. */
async function verified(name: string, version: string, sums: Map<string, string>, cache: string): Promise<string> {
  const full = `Godot_v${version}_${name}`;
  const want = sums.get(full);
  if (!want) fail(`no pinned checksum for ${full}. Add its line from ${RELEASES}/${version}/SHA512-SUMS.txt (or run --pin ${version}) and review the change`);
  fs.mkdirSync(cache, { recursive: true });
  const file = path.join(cache, full);
  if (fs.existsSync(file) && same(await sha512Of(file), want)) {
    console.log(`${full}: already downloaded, checksum OK`);
    return file;
  }
  const part = `${file}.part`;
  console.log(`${full}: downloading`);
  const got = await fetchTo(`${RELEASES}/${version}/${full}`, part);
  if (!same(got, want)) {
    fs.rmSync(part, { force: true });
    fail(`CHECKSUM MISMATCH for ${full}\n  expected ${want}\n  got      ${got}\nThe download was deleted and nothing was installed. `
      + 'If you meant to change the Godot version, update the checksum file (--pin) in a reviewed change.');
  }
  fs.renameSync(part, file);
  console.log(`${full}: checksum OK`);
  return file;
}

/** Unpacks a zip into a folder: everything, or only the members named (shell-style patterns). */
function unpack(archive: string, into: string, members: string[] = []): void {
  fs.mkdirSync(into, { recursive: true });
  try {
    if (process.platform === 'win32') execFileSync('tar', ['-xf', archive, '-C', into, ...members], { stdio: 'inherit' });
    else execFileSync('unzip', ['-q', '-o', archive, ...members, '-d', into], { stdio: 'inherit' });
  } catch (e) {
    fail(`couldn't unpack ${path.basename(archive)} (needs ${process.platform === 'win32' ? 'tar' : 'unzip'}): ${(e as Error).message}`);
  }
}

/** Unpacks the editor into dest under a fixed name (godot, godot.exe or Godot.app); returns what to run. */
function installEditor(archive: string, dest: string): string {
  fs.mkdirSync(dest, { recursive: true });
  if (process.platform === 'darwin') {
    fs.rmSync(path.join(dest, 'Godot.app'), { recursive: true, force: true });
    unpack(archive, dest);
    return path.join(dest, 'Godot.app/Contents/MacOS/Godot');
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'godot-editor-'));
  try {
    unpack(archive, tmp);
    const files = fs.readdirSync(tmp, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    if (process.platform === 'win32') {
      for (const f of files) {
        fs.copyFileSync(path.join(f.parentPath, f.name), path.join(dest, /console/i.test(f.name) ? 'godot_console.exe' : 'godot.exe'));
      }
      return path.join(dest, 'godot.exe');
    }
    if (files.length !== 1) fail(`expected one file in ${path.basename(archive)}, found ${files.length}`);
    const out = path.join(dest, 'godot');
    fs.copyFileSync(path.join(files[0].parentPath, files[0].name), out);
    fs.chmodSync(out, 0o755);
    return out;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Unpacks templates/<kind>_* (or everything for "all") and version.txt where Godot looks for them. */
function installTemplates(archive: string, kinds: string[], version: string): string {
  const out = templatesDir(version);
  const all = kinds.includes('all');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'godot-templates-'));
  let count = 0;
  try {
    unpack(archive, tmp, all ? [] : ['templates/version.txt', ...kinds.map((k) => `templates/${k}_*`)]);
    const from = path.join(tmp, 'templates');
    fs.mkdirSync(out, { recursive: true });
    for (const name of fs.existsSync(from) ? fs.readdirSync(from) : []) {
      if (!fs.statSync(path.join(from, name)).isFile()) continue;
      fs.copyFileSync(path.join(from, name), path.join(out, name));
      count++;
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  for (const k of kinds) {
    if (k !== 'all' && !fs.readdirSync(out).some((n) => n.startsWith(`${k}_`))) {
      fail(`${path.basename(archive)} has no '${k}_*' templates (kinds are the start of the file names: web, android, linux, windows, macos, ios)`);
    }
  }
  console.log(`export templates: ${count} files in ${out}`);
  return out;
}

/** Writes the checksum file for `version` from the release's own SHA512-SUMS.txt. */
async function pin(version: string, file: string): Promise<void> {
  if (!VERSION.test(version)) fail(`'${version}' isn't a release name like 4.7.2-stable`);
  const url = `${RELEASES}/${version}/SHA512-SUMS.txt`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'godot-sums-'));
  const lines = new Map<string, string>();
  try {
    await fetchTo(url, path.join(tmp, 'SHA512-SUMS.txt'));
    for (const raw of fs.readFileSync(path.join(tmp, 'SHA512-SUMS.txt'), 'utf8').split('\n')) {
      const m = LINE.exec(raw.trim());
      if (m) lines.set(m[2], m[1].toLowerCase());
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const found = PIN_FILES.map((name) => `Godot_v${version}_${name}`).filter((name) => lines.has(name));
  if (!found.length) fail(`${url} lists none of the files this tool uses`);
  const text = [
    `# Godot ${version}: SHA-512 of the release files this project downloads.`,
    `# From ${url}`,
    '# The Godot version is set here and nowhere else. To change it, run the download script with',
    '# --pin <version>, compare the lines with the release page, and commit the change.',
    '# Check files by hand with: sha512sum --check godot.sha512',
    ...found.map((name) => `${lines.get(name)}  ${name}`),
  ];
  fs.writeFileSync(file, `${text.join('\n')}\n`);
  console.log(`wrote ${file}: ${found.length} files for Godot ${version}. Review the diff before committing.`);
}

// ---------------------------------------------------------------- command line
const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(name);
const value = (name: string): string | null => (argv.includes(name) ? argv[argv.indexOf(name) + 1] ?? fail(`${name} needs a value`) : null);
const list = (name: string): string[] => {
  const out: string[] = [];
  for (let i = argv.indexOf(name) + 1; i > 0 && i < argv.length && !argv[i].startsWith('--'); i++) out.push(argv[i]);
  return out;
};
const known = ['--templates', '--no-editor', '--version', '--check', '--pin', '--dest', '--sums', '--cache', '--keep'];
const unknown = argv.filter((a) => a.startsWith('--') && !known.includes(a));
if (unknown.length) fail(`unknown option ${unknown.join(', ')}. Options: ${known.join(' ')}`);

const sumsFile = path.resolve(value('--sums') ?? path.join(HERE, 'godot.sha512'));
const dest = path.resolve(value('--dest') ?? path.join(os.homedir(), 'godot'));
const cache = path.resolve(value('--cache') ?? path.join(os.tmpdir(), 'godot-downloads'));
const kinds = list('--templates');
if (flag('--templates') && !kinds.length) fail('--templates needs a kind: web, android, linux, windows, macos, ios or all');

if (flag('--pin')) {
  await pin(value('--pin')!, sumsFile);
} else {
  const { version, sums } = readSums(sumsFile);
  if (flag('--version')) console.log(version);
  else if (flag('--check')) console.log(`${sumsFile}: Godot ${version}, ${sums.size} files pinned`);
  else {
    const used: string[] = [];
    if (!flag('--no-editor')) {
      const archive = await verified(editorAsset(), version, sums, cache);
      used.push(archive);
      console.log(`editor: ${installEditor(archive, dest)}`);
    }
    if (kinds.length) {
      const archive = await verified('export_templates.tpz', version, sums, cache);
      used.push(archive);
      installTemplates(archive, kinds, version);
    }
    if (!flag('--keep')) for (const archive of used) fs.rmSync(archive, { force: true });
    console.log(`Godot ${version} is ready.`);
  }
}
