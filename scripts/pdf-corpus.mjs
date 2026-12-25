// Stress test for the PDF page's engine (src/pdf): every PDF in the pdf.js project's test folder is opened, drawn,
// saved, edited (Edit text) and redacted, and whatever goes wrong is listed. On demand only: not in verify or CI.
//
//   npm run pdf:corpus                       all of them (the first run downloads about 150 MB)
//   npm run pdf:corpus -- --only issue31     only files whose name contains this
//   npm run pdf:corpus -- --dir ~/some/pdfs  your own folder instead
//   --pages 3    pages checked in each file   --timeout 30   seconds one step may take (a file: 5 times that)   --workers 6
//
// The PDFs belong to their authors and are never committed: they are kept in ~/.cache/mn-blocks/pdf-corpus (or
// $PDF_CORPUS_DIR), fetched with git at one pinned commit, so git checks every file. Needs git and Node 22.15+.
// The report goes to report.md there; the one before it is kept as report-previous.md and compared with. Runs of a few
// files or your own folder go to report-partial.md. Ctrl-C stops the run and writes what it has.
// It exits 0 however many problems it lists: it reports, it doesn't gate.
import { execFileSync, fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/mozilla/pdf.js.git';
export const TAG = 'v6.5.438';
export const COMMIT = '0a4153349dc473ba950fc17941c5ca7eda43c1de';
const WORKER = fileURLToPath(new URL('./pdf-corpus/worker.mjs', import.meta.url));

/** The pinned PDFs' folder, downloaded the first time. Returns { dir, passwords: Map(file name -> password) }. */
function corpus(cache) {
  const home = path.join(cache, TAG);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (!fs.existsSync(path.join(home, '.complete'))) {
    fs.mkdirSync(cache, { recursive: true });
    // A download that was cut off leaves its folder; one from today may still be running.
    for (const d of fs.readdirSync(cache)) if (d.startsWith('download-') && Date.now() - fs.statSync(path.join(cache, d)).mtimeMs > 864e5) fs.rmSync(path.join(cache, d), { recursive: true, force: true });
    const tmp = fs.mkdtempSync(path.join(cache, 'download-'));
    try {
      console.log(`Downloading the pdf.js ${TAG} test PDFs (about 150 MB, once; takes a few minutes)…`);
      git('clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', '--branch', TAG, REPO, tmp);
      const got = git('-C', tmp, 'rev-parse', 'HEAD').trim();
      if (got !== COMMIT) throw new Error(`pdf.js ${TAG} is now commit ${got}, not ${COMMIT}. Nothing was run.`);
      git('-C', tmp, 'sparse-checkout', 'set', '--no-cone', '/test/pdfs/*.pdf', '/test/test_manifest.json');
      git('-C', tmp, 'checkout', '-q');
      fs.writeFileSync(path.join(tmp, '.complete'), '');
      fs.renameSync(tmp, home);
    } catch (err) {
      fs.rmSync(tmp, { recursive: true, force: true });
      throw err;
    }
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(home, 'test/test_manifest.json'), 'utf8'));
  return { dir: path.join(home, 'test/pdfs'), passwords: new Map(manifest.filter((m) => m.password).map((m) => [path.basename(m.file), m.password])) };
}

const EMPTY = { pages: 0, problems: [], images: [], edits: 0, redactions: 0, slowPages: 0, warnings: [] };
const children = new Set();
process.on('exit', () => { for (const c of children) c.kill('SIGKILL'); });

/**
 * Check `files` in child processes. A step past `timeout` seconds, a file past five times that, or a file that kills its
 * process is a problem of its own, listed after whatever was already found in it. Every file gets a row, whatever happens.
 */
export async function runAll(files, { workers = 4, timeout = 30, maxPages = 3, passwords = new Map(), onDone = () => {}, worker = WORKER } = {}) {
  const queue = files.slice();
  const results = [];
  const add = (row) => { results.push(row); onDone(row, results.length); };
  const lane = () => new Promise((resolve) => {
    let child = null;
    let job = null;
    let step = null;
    let whole = null;
    let badStarts = 0;
    const finish = (result) => {
      clearTimeout(step);
      clearTimeout(whole);
      const { file, at } = job;
      job = null;
      add({ file: path.basename(file), seconds: (Date.now() - at) / 1000, ...EMPTY, ...result });
    };
    const failed = (kind, detail) => ({ ...job.found, problems: [...(job.found?.problems || []), { stage: job.stage, kind, detail }] });
    const stop = (seconds) => {
      child.removeAllListeners();
      child.kill('SIGKILL');
      children.delete(child);
      finish(failed('takes too long', `stopped after ${seconds} s`));
      start();
    };
    const watch = () => { clearTimeout(step); step = setTimeout(stop, timeout * 1000, timeout); };
    const next = () => {
      const file = queue.shift();
      if (!file) { child.removeAllListeners(); child.kill(); children.delete(child); resolve(); return; }
      job = { file, at: Date.now(), stage: 'open', found: null };
      watch();
      whole = setTimeout(stop, timeout * 5000, timeout * 5);
      child.send({ file, password: passwords.get(path.basename(file)) || '', maxPages });
    };
    const start = () => {
      if (!queue.length) { resolve(); return; }
      const me = fork(worker, [], { execArgv: ['--max-old-space-size=2048'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      child = me;
      children.add(me);
      let err = '';
      let ready = false;
      me.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      me.on('error', () => {}); // 'exit' follows, or the step's time runs out
      me.on('message', (m) => {
        if (m.ready) { ready = true; badStarts = 0; next(); } else if (m.stage && job) { job.stage = m.stage; job.found = m.found; watch(); } else if (m.result && job) { finish(m.result); next(); }
      });
      me.on('exit', (code, signal) => {
        children.delete(me);
        if (job) finish(failed('crashes', /heap out of memory/i.test(err) ? 'ran out of memory (2 GB)' : `process ended (${signal || code})`));
        else if (!ready) {
          badStarts += 1;
          if (badStarts > 2) { console.error(`A checking process could not start (${signal || code}).\n${err}`); resolve(); return; }
        }
        start();
      });
    };
    start();
  });
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, files.length)) }, lane));
  for (const file of queue.splice(0)) add({ file: path.basename(file), seconds: 0, ...EMPTY, problems: [{ stage: 'check', kind: 'not checked', detail: 'no checking process would start' }] });
  return results.sort((a, b) => a.file.localeCompare(b.file));
}

const tally = (list) => [...list.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
const cell = (s) => String(s).replace(/[|\r\n\0]+/g, ' ').replace(/`/g, "'");

const steps = (r) => new Set(r.problems.map((p) => `${p.stage.split(/[ ,]/)[0]}: ${p.kind}${p.page ? ` (page ${p.page})` : ''}`));
/** What changed since `old` results, for the files in both: [{ file, change: 'new' | 'gone', what }]. */
export function since(old, results) {
  const was = new Map(old.map((r) => [r.file, steps(r)]));
  return results.filter((r) => was.has(r.file)).flatMap((r) => {
    const [a, b] = [was.get(r.file), steps(r)];
    return [...[...b].filter((k) => !a.has(k)).map((what) => ({ file: r.file, change: 'new', what })), ...[...a].filter((k) => !b.has(k)).map((what) => ({ file: r.file, change: 'gone', what }))];
  });
}

/** How each step went, by file: { step: { passed, image, failed, skipped } }. Skipped: never reached, or nothing to try. */
export function byStep(results) {
  const out = {};
  const names = ['open', 'draw', 'save', 'edit', 'redact'];
  for (const name of names) {
    const t = { passed: 0, image: 0, failed: 0, skipped: 0 };
    for (const r of results) {
      const bad = new Set(r.problems.map((p) => p.stage.split(/[ ,]/)[0]));
      const ended = r.problems.some((p) => /does not (open|save)|takes too long|crashes|fails|not checked/.test(p.kind) && names.indexOf(p.stage.split(/[ ,]/)[0]) < names.indexOf(name));
      if (bad.has(name)) t.failed += 1;
      else if (r.skipped || (name === 'edit' && !r.edits) || (name === 'redact' && !r.redactions) || (ended && !(name === 'edit' && r.edits) && !(name === 'redact' && r.redactions))) t.skipped += 1;
      else if (r.images.some((i) => i.stage === name)) t.image += 1;
      else t.passed += 1;
    }
    out[name] = t;
  }
  return out;
}

/** The report as Markdown: totals first, then every problem by step. `previous`: an earlier run's results. */
export function report(results, { source, seconds, stopped = 0, previous }) {
  const diff = previous && since(previous, results);
  const bad = results.filter((r) => r.problems.length);
  const skipped = results.filter((r) => r.skipped);
  const sum = (k) => results.reduce((n, r) => n + r[k], 0);
  const images = results.flatMap((r) => r.images);
  const kinds = tally(results.flatMap((r) => [...new Set(r.problems.map((p) => `${p.stage.split(/[ ,]/)[0]}: ${p.kind}`))]));
  const lines = [
    '# PDF stress test', '',
    ...(stopped ? [`**Stopped early: ${results.length} of ${stopped} files.**`, ''] : []),
    `${source}. ${results.length} files in ${Math.round(seconds)} s: **${results.length - bad.length - skipped.length} without a problem, ${bad.length} with one or more**, ${skipped.length} skipped${skipped.length ? ` (${tally(skipped.map((r) => r.skipped)).map(([k, n]) => `${n} ${k}`).join(', ')})` : ''}.`,
    `${sum('edits')} lines edited and ${sum('redactions')} areas redacted; ${images.filter((i) => i.stage === 'edit').length} of the edits and ${images.filter((i) => i.stage === 'redact').length} of the redactions made the page an image (allowed: that is the safe way out). On ${sum('slowPages')} pages with very large pictures only the text was compared.`, '',
    ...(diff ? ['## Since the last full run', '', ...(diff.length ? ['| File | | Problem |', '|---|---|---|', ...diff.map((d) => `| ${cell(d.file)} | ${d.change} | ${d.what} |`)] : ['The same problems.']), ''] : []),
    '## By step', '', '| Step | Passed | Page became an image | Failed | Skipped |', '|---|---|---|---|---|', ...Object.entries(byStep(results)).map(([k, t]) => `| ${k} | ${t.passed} | ${t.image} | ${t.failed} | ${t.skipped} |`), '',
    '## Problems by kind', '', '| Problem | Files |', '|---|---|', ...kinds.map(([k, n]) => `| ${k} | ${n} |`), '',
    '## Why pages became images', '', '| Reason | Times |', '|---|---|', ...tally(images.map((i) => i.reason)).map(([k, n]) => `| ${cell(k)} | ${n} |`), '',
    '## Files', '', '| File | Page | Step | Problem | Detail |', '|---|---|---|---|---|',
    ...bad.flatMap((r) => r.problems.map((p) => `| ${cell(r.file)} | ${p.page || ''} | ${p.stage} | ${p.kind} | ${cell(p.detail)} |`)), '',
    '## What pdf.js warned about', '', '| Warning | Files |', '|---|---|', ...tally(results.flatMap((r) => [...new Set((r.warnings || []).map((w) => cell(w).replace(/\d+/g, 'N').slice(0, 110)))])).slice(0, 25).map(([k, n]) => `| ${k} | ${n} |`), '',
  ];
  return lines.join('\n');
}

async function main(argv) {
  const known = { only: '', dir: '', pages: 3, timeout: 30, workers: Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 2))) };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !(key in known) || argv[i + 1] === undefined) throw new Error(`Not an option: ${argv[i]}. Options: ${Object.keys(known).map((k) => `--${k} <value>`).join(', ')}.`);
    if (typeof known[key] === 'number') {
      known[key] = Number(argv[i + 1]);
      if (!(known[key] >= 1)) throw new Error(`--${key} needs a number, 1 or more.`);
    } else known[key] = argv[i + 1];
  }
  const cache = path.resolve(process.env.PDF_CORPUS_DIR || path.join(os.homedir(), '.cache/mn-blocks/pdf-corpus'));
  const { dir, passwords } = known.dir ? { dir: path.resolve(known.dir), passwords: new Map() } : corpus(cache);
  const files = fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f) && f.includes(known.only)).map((f) => path.join(dir, f));
  if (!files.length) throw new Error(`No PDFs in ${dir}${known.only ? ` with “${known.only}” in the name` : ''}.`);
  // Biggest first, so one slow file doesn't run alone at the end.
  const size = new Map(files.map((f) => [f, fs.statSync(f).size]));
  files.sort((a, b) => size.get(b) - size.get(a));
  console.log(`Checking ${files.length} PDFs, ${known.workers} at a time…`);
  const at = Date.now();
  const source = known.dir ? `PDFs in ${dir}` : `pdf.js ${TAG} test PDFs`;
  const full = !known.dir && !known.only && known.pages === 3;
  const out = path.join(cache, full ? 'report' : 'report-partial');
  const write = (results, stopped = 0) => {
    const seconds = (Date.now() - at) / 1000;
    let previous = null;
    let name = out;
    if (stopped) name = path.join(cache, 'report-partial');
    else if (full && fs.existsSync(`${out}.json`)) {
      previous = JSON.parse(fs.readFileSync(`${out}.json`, 'utf8')).results;
      for (const e of ['md', 'json']) if (fs.existsSync(`${out}.${e}`)) fs.renameSync(`${out}.${e}`, `${out}-previous.${e}`);
    }
    const md = report(results, { source, seconds, stopped, previous });
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(`${name}.md`, md);
    fs.writeFileSync(`${name}.json`, JSON.stringify({ source, at: new Date(at).toISOString(), seconds, results }, null, 1));
    console.log(`\n${md.slice(0, md.indexOf('## Files')).trim()}\n\nEvery file: ${name}.md (and .json)`);
  };
  const done = [];
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { write(done, files.length); process.exit(130); });
  write(await runAll(files, { ...known, maxPages: known.pages, passwords, onDone: (row, n) => { done.push(row); if (n % 100 === 0) console.log(`  ${n} of ${files.length}`); } }));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exit(1); });
}
