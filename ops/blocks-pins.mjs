#!/usr/bin/env node
/*
 * Check that an app's Blocks (@mn/blocks, or the older @mn/kit) is the same version everywhere.
 *
 *   node node_modules/@mn/blocks/ops/blocks-pins.mjs [app-dir] [--json]
 *
 * Why: an app with a server and a client folder keeps TWO package.json files (TuroApp: `.` and `client`).
 * Bumping only one ships the old UI while a test against the other copy stays green. This looks at
 * every package.json that names Blocks (the app folder and one folder down; never node_modules) and
 * reports, per folder, the pinned tag, the version the lockfile resolves, and the version installed.
 * It also reads the `blocks:` line in CLAUDE.md. Exit 1 when any of them disagree. Nothing is changed.
 * Add it to the app's `verify`, e.g. `node node_modules/@mn/blocks/ops/blocks-pins.mjs`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAMES = ['@mn/blocks', '@mn/kit'];
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
/** "github:owner/blocks#v0.79.0" -> "0.79.0"; anything that is not a version tag -> null. */
export const tagOf = (spec) => /#v?(\d+\.\d+\.\d+)\s*$/.exec(spec || '')?.[1] ?? null;

/** Folders holding a package.json that names Blocks: the app folder, then each folder directly under it. */
export function blocksFolders(dir) {
  const candidates = [dir];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const sub = join(dir, name);
    if (statSync(sub).isDirectory()) candidates.push(sub);
  }
  const found = [];
  for (const folder of candidates) {
    const pkg = readJson(join(folder, 'package.json'));
    if (!pkg) continue;
    const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies };
    const name = NAMES.find((n) => deps[n]);
    if (name) found.push({ folder, name, pin: tagOf(deps[name]), spec: deps[name] });
  }
  return found;
}

/** The `blocks:` line of the CLAUDE.md Process block, e.g. `blocks:     v0.78.0` -> "0.78.0". */
export function claudeMdVersion(dir) {
  const file = join(dir, 'CLAUDE.md');
  if (!existsSync(file)) return null;
  return /^[ \t>*-]*blocks:[ \t]*`?v?(\d+\.\d+\.\d+)/m.exec(readFileSync(file, 'utf8'))?.[1] ?? null;
}

/** Returns { folders: [{ folder, pin, locked, installed }], claudeMd, problems: [string] }. */
export function checkPins(dir) {
  const root = resolve(dir);
  const problems = [];
  const folders = blocksFolders(root).map(({ folder, name, pin }) => {
    const where = relative(root, folder) || '.';
    const lock = readJson(join(folder, 'package-lock.json'));
    const locked = lock?.packages?.[`node_modules/${name}`]?.version ?? null;
    const installed = readJson(join(folder, 'node_modules', ...name.split('/'), 'package.json'))?.version ?? null;
    if (!pin) problems.push(`${where}: ${name} is not pinned to a version tag`);
    if (pin && locked && locked !== pin) problems.push(`${where}: pinned ${pin} but package-lock.json has ${locked} (run npm install "${name}@github:mikeylikesitnot-rgb/blocks#v${pin}")`);
    if (pin && installed && installed !== pin) problems.push(`${where}: pinned ${pin} but ${installed} is installed (run npm ci in ${where})`);
    return { folder: where, pin, locked, installed };
  });
  const pins = [...new Set(folders.map((f) => f.pin).filter(Boolean))];
  if (pins.length > 1) problems.push(`the folders pin different versions: ${folders.map((f) => `${f.folder} ${f.pin}`).join(', ')}`);
  const claudeMd = claudeMdVersion(root);
  if (claudeMd && pins.length === 1 && claudeMd !== pins[0]) problems.push(`CLAUDE.md says blocks: v${claudeMd} but the app pins ${pins[0]}`);
  return { folders, claudeMd, problems };
}

export function main(argv = process.argv.slice(2), out = console) {
  const json = argv.includes('--json');
  const dir = argv.find((a) => !a.startsWith('--')) ?? process.cwd();
  const result = checkPins(dir);
  if (json) out.log(JSON.stringify(result, null, 2));
  else {
    if (!result.folders.length) out.log('blocks-pins: no package.json here names @mn/blocks');
    for (const f of result.folders) out.log(`${f.folder.padEnd(10)} pin ${f.pin ?? '?'}  lock ${f.locked ?? '-'}  installed ${f.installed ?? '-'}`);
    if (result.claudeMd) out.log(`CLAUDE.md  blocks: v${result.claudeMd}`);
    for (const p of result.problems) out.log(`PROBLEM: ${p}`);
    if (!result.problems.length && result.folders.length) out.log('blocks-pins: ok');
  }
  return result.problems.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
