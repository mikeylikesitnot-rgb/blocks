// A child process of scripts/pdf-corpus.mjs: checks the PDFs it is sent, one after another. A PDF that hangs or runs out
// of memory takes this process down, not the run.
import fs from 'node:fs';

// pdf.js reports what it can't do (a missing font table, an image it can't decode) as console warnings.
let warnings = new Set();
const note = (...args) => { const t = args.join(' '); if (/^Warning: /.test(t) && warnings.size < 20) warnings.add(t.slice(9, 200)); };
for (const k of ['log', 'info', 'warn', 'error']) console[k] = note;
process.on('unhandledRejection', (err) => note(`Warning: unhandled: ${err?.message || err}`));

const { checkPdf } = await import('./check.mjs');
const { warningProblems } = await import('./compare.mjs');
process.on('message', async ({ file, password, maxPages }) => {
  warnings = new Set();
  let result;
  let sofar = { pages: 0, problems: [], images: [], edits: 0, redactions: 0, slowPages: 0 };
  try {
    result = await checkPdf(new Uint8Array(fs.readFileSync(file)), { password, maxPages, onStage: (stage, found) => { sofar = found; process.send({ stage, found }); } });
  } catch (err) {
    result = { ...sofar, problems: [...sofar.problems, { stage: 'check', kind: 'fails', detail: String(err?.stack || err).slice(0, 400) }] };
  }
  const seen = [...warnings];
  process.send({ result: { ...result, problems: [...result.problems, ...warningProblems(seen)], warnings: seen } });
});
process.send({ ready: true });
