#!/usr/bin/env node
// Blocks: move an app to another Blocks release in one step.
//
//   node <apps>/blocks/ops/bump-blocks.mjs vX.Y.Z [--dir <app repo>]   (default: the current folder)
//
// For every package.json in the repo (the root and one level down, e.g. client/, web/)
// that depends on @mn/blocks, it:
//   1. points the dependency at github:<repo>#vX.Y.Z and installs exactly that release
//      (a plain `npm install` keeps the commit the lockfile already pins);
//   2. keeps the lockfile diff to the Blocks lines, unless Blocks' own dependencies or
//      peers changed, then it keeps npm's whole new lockfile and says so;
// then sets the `blocks:` line in CLAUDE.md and prints the README release notes for
// every version in between, so you see what changed before running verify.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = '@mn/blocks';
const REPO = 'github:mikeylikesitnot-rgb/blocks';

/** "v0.78.0" / "0.78.0" / "github:…#v0.78.0" -> [0, 78, 0], or null. */
export function parseVersion(s) {
  const m = String(s ?? '').match(/(\d+)\.(\d+)\.(\d+)\s*$/) || String(s ?? '').match(/#v?(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** CLAUDE.md with its `blocks:` line set to `version`, keeping the line's v-prefix and any note after it. */
export function setClaudeBlocks(text, version) {
  const bare = String(version).replace(/^v/, '');
  return String(text).replace(/^(\s*(?:-\s*)?blocks:\s*)(v?)\d+\.\d+\.\d+/m, (_, lead, v) => `${lead}${v}${bare}`);
}

/** The README paragraphs headed **vX.Y.Z …** for versions after `from` up to and including `to`. */
export function notesBetween(readme, from, to) {
  const a = parseVersion(from);
  const b = parseVersion(to);
  if (!a || !b) return [];
  const paras = String(readme).split(/\n\s*\n/);
  return paras
    .map((p) => p.trim())
    .filter((p) => {
      const m = p.match(/^\*\*v(\d+)\.(\d+)\.(\d+)/);
      if (!m) return false;
      const v = [Number(m[1]), Number(m[2]), Number(m[3])];
      return cmp(v, a) > 0 && cmp(v, b) <= 0;
    });
}

const sameJson = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

/**
 * The environment for the npm install. npm 12 refuses git dependencies (Blocks is one) unless allow-git is set;
 * as an env setting older npm ignores it, where an --allow-git flag would make them warn. A value the caller
 * already set (npm_config_allow_git or NPM_CONFIG_ALLOW_GIT) is kept.
 */
export function installEnv(env) {
  if (env.npm_config_allow_git || env.NPM_CONFIG_ALLOW_GIT) return env;
  return { ...env, npm_config_allow_git: 'all' };
}

/**
 * The old lockfile with only the Blocks entries taken from the new one, or null when
 * Blocks' own dependencies or peers changed (then npm's whole new lockfile is needed).
 */
export function spliceLock(oldLock, newLock) {
  const key = `node_modules/${NAME}`;
  const before = oldLock?.packages?.[key];
  const after = newLock?.packages?.[key];
  if (!before || !after) return null;
  for (const f of ['dependencies', 'peerDependencies', 'optionalDependencies', 'peerDependenciesMeta']) {
    if (!sameJson(before[f], after[f])) return null;
  }
  const out = structuredClone(oldLock);
  out.packages[key] = after;
  const root = out.packages[''];
  const newRoot = newLock.packages[''];
  for (const f of ['dependencies', 'devDependencies']) {
    if (root?.[f]?.[NAME] != null && newRoot?.[f]?.[NAME] != null) root[f][NAME] = newRoot[f][NAME];
  }
  return out;
}

function packageDirs(root) {
  const dirs = [root];
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') dirs.push(join(root, e.name));
  }
  return dirs.filter((d) => {
    const p = join(d, 'package.json');
    if (!existsSync(p)) return false;
    const pkg = JSON.parse(readFileSync(p, 'utf8'));
    return pkg.dependencies?.[NAME] != null || pkg.devDependencies?.[NAME] != null;
  });
}

function main(argv) {
  const want = argv.find((a) => /^v?\d+\.\d+\.\d+$/.test(a));
  const di = argv.indexOf('--dir');
  const root = resolve(di >= 0 ? argv[di + 1] : process.cwd());
  if (!want) {
    console.error('usage: bump-blocks.mjs vX.Y.Z [--dir <app repo>]');
    process.exit(64);
  }
  const tag = `v${want.replace(/^v/, '')}`;
  const spec = `${REPO}#${tag}`;
  const dirs = packageDirs(root);
  if (!dirs.length) {
    console.error(`bump-blocks: no package.json under ${root} depends on ${NAME}`);
    process.exit(1);
  }
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let from = null;
  let readme = '';
  for (const dir of dirs) {
    const where = relative(root, dir) || '.';
    const lockPath = join(dir, 'package-lock.json');
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const old = pkg.dependencies?.[NAME] ?? pkg.devDependencies?.[NAME];
    from = from ?? old;
    const oldLock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : null;
    console.log(`== ${where}: ${old} -> ${spec}`);
    try {
      execFileSync(npm, ['install', '--no-audit', '--no-fund', `${NAME}@${spec}`], { cwd: dir, env: installEnv(process.env), stdio: 'inherit', shell: process.platform === 'win32' });
    } catch {
      console.error(`bump-blocks: npm install failed in ${where}. If npm names a peer (e.g. @tiptap/*), raise that package to the version it asks for and run this again.`);
      process.exit(1);
    }
    const installed = JSON.parse(readFileSync(join(dir, 'node_modules', NAME, 'package.json'), 'utf8')).version;
    if (`v${installed}` !== tag) {
      console.error(`bump-blocks: ${where} installed ${installed}, not ${tag}`);
      process.exit(1);
    }
    if (oldLock) {
      const newLock = JSON.parse(readFileSync(lockPath, 'utf8'));
      const spliced = spliceLock(oldLock, newLock);
      if (spliced) {
        writeFileSync(lockPath, `${JSON.stringify(spliced, null, 2)}\n`);
        console.log(`   lockfile: only the ${NAME} lines changed`);
      } else {
        console.log(`   lockfile: ${NAME}'s own dependencies or peers changed, so npm's whole new lockfile is kept; read its diff`);
      }
    }
    readme = readFileSync(join(dir, 'node_modules', NAME, 'README.md'), 'utf8');
  }
  const claude = join(root, 'CLAUDE.md');
  if (existsSync(claude)) {
    const text = readFileSync(claude, 'utf8');
    const next = setClaudeBlocks(text, tag);
    if (next !== text) { writeFileSync(claude, next); console.log(`== CLAUDE.md: blocks: ${tag}`); }
    else console.log('== CLAUDE.md: no `blocks:` version line to update');
  }
  const notes = notesBetween(readme, from, tag);
  console.log(`\n== Release notes after ${from} up to ${tag} (${notes.length}):\n`);
  console.log(notes.length ? notes.join('\n\n') : '(none in the README; see BACKLOG.md Done in the blocks repo)');
  console.log('\nNext: run the app\'s verify, then fix anything the notes call out.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
