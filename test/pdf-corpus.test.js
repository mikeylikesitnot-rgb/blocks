// @vitest-environment node
/* The PDF stress test (npm run pdf:corpus) is only run by hand; this keeps the tool itself working. */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { StandardFonts, PDFDocument } from 'pdf-lib';
import { blockChange, isPainted, mayChange, missingLetters, pixelChange, placed, textChange, warningProblems, where } from '../scripts/pdf-corpus/compare.mjs';
import { report, runAll, since } from '../scripts/pdf-corpus.mjs';

const item = (str, x, y, width = str.length * 6, size = 10) => ({ str, width, transform: [size, 0, 0, size, x, y] });
const page = placed([item('Total 10', 50, 710), item('Price 20', 50, 700), item('Fees 30', 50, 690), item('Right', 300, 700)]);
const zone = { line: { x: 50, y: 700, w: 48, size: 10, slope: 0 } };

describe('comparing a page before and after', () => {
  it('a clean edit reports nothing', () => {
    const after = placed([item('Total 10', 50, 710), item('Zq 7', 50, 700), item('Fees 30', 50, 690), item('Right', 300, 700)]);
    expect(textChange(page, after, zone, 'Zq 7')).toEqual({ left: '', lost: '' });
  });
  it('old words still there, and a neighbour that went, are both caught', () => {
    const after = placed([item('Price 20', 50, 700), item('Zq 7', 50, 700), item('Fees 30', 50, 690), item('Right', 300, 700)]);
    expect(textChange(page, after, zone, 'Zq 7')).toEqual({ left: expect.stringContaining('Price 20'), lost: 'Total10' });
  });
  it('the same letters grouped another way are not a loss', () => {
    const after = placed([item('Total', 50, 710), item('10', 86, 710), item('Zq 7', 50, 700), item('Fees 30', 50, 690), item('Right', 300, 700)]);
    expect(textChange(page, after, zone, 'Zq 7').lost).toBe('');
    expect(missingLetters('Total 10', 'To tal')).toBe('10');
  });
  it('knows what is inside, outside and on the edge', () => {
    expect(page.map((i) => where(i, zone))).toEqual(['out', 'in', 'out', 'out']);
    expect(where(page[3], { x0: 310, y0: 690, x1: 400, y1: 720 })).toBe('edge');
  });
  it('words that survive a redaction are caught, alone on a line or inside a longer one', () => {
    const box = { x0: 49.5, y0: 697.8, x1: 98.5, y1: 708 }; // what Select marks: less tall than the item's own box
    expect(textChange(page, page, box).left).toBe('Price 20');
    const long = placed([item('one two three four five six', 50, 500)]);
    const middle = { x0: 80, y0: 495, x1: 160, y1: 512 };
    expect(textChange(long, long, middle).left).toContain('three');
    expect(textChange(long, placed([item('one t', 50, 500), item('ve six', 176, 500)]), middle)).toEqual({ left: '', lost: '' });
  });
  it('a page that became a picture must have the area painted and the rest unchanged', () => {
    const pic = (at) => { const data = new Uint8ClampedArray(40 * 40 * 4); for (let i = 0; i < 1600; i += 1) data.fill(at(i % 40, Math.floor(i / 40)), i * 4, i * 4 + 4); return { width: 40, height: 40, data }; };
    const box = { l: 0, t: 0, r: 20, b: 20 };
    const painted = pic((x, y) => (x <= 20 && y <= 20 ? 0 : 255));
    expect(isPainted(painted, box, true)).toBe(true);
    expect(isPainted(pic((x, y) => (x <= 20 && y <= 20 && x % 3 ? 0 : 255)), box, true)).toBe(false);
    expect(isPainted(pic(() => 255), box, true)).toBe(false);
    expect(isPainted(pic(() => 255), box, false)).toBe(true);
    expect(blockChange(pic(() => 255), painted, [box])).toBe(0);
    expect(blockChange(pic(() => 255), painted)).toBeGreaterThan(0);
  });
  it('pixels count only outside the parts that may change', () => {
    const pic = (dark) => { const data = new Uint8ClampedArray(400).fill(255); for (const i of dark) data.fill(0, i * 4, i * 4 + 3); return { width: 10, height: 10, data }; };
    expect(pixelChange(pic([]), pic([0, 55]))).toBe(2);
    expect(pixelChange(pic([]), pic([0, 55]), [{ l: 4, t: 4, r: 6, b: 6 }])).toBe(1);
    expect(pixelChange(pic([]), { width: 9, height: 10, data: [] })).toBe(Infinity);
    const note = { x0: 0, y0: 0, x1: 20, y1: 20 };
    const box = { x: 10, y: 10, w: 20, h: 20 };
    expect(mayChange({ x0: 10, y0: 10, x1: 30, y1: 30 }, box, [], [note])).toContainEqual(note);
  });
});

it('checks a folder end to end: a good file, a broken one, and a report of both', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-corpus-'));
  try {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([612, 792]);
    ['Buyer Jordan Reyes', 'Price 4,500', 'Paid in full'].forEach((t, i) => p.drawText(t, { x: 72, y: 700 - i * 40, size: 12, font }));
    fs.mkdirSync(path.join(tmp, 'pdfs'));
    fs.writeFileSync(path.join(tmp, 'pdfs/good.pdf'), await doc.save());
    fs.writeFileSync(path.join(tmp, 'pdfs/broken.pdf'), 'not a PDF');
    const out = execFileSync(process.execPath, ['scripts/pdf-corpus.mjs', '--dir', path.join(tmp, 'pdfs'), '--workers', '1'], { encoding: 'utf8', env: { ...process.env, PDF_CORPUS_DIR: path.join(tmp, 'cache') } });
    expect(out).toContain('1 without a problem, 1 with one or more');
    const { results } = JSON.parse(fs.readFileSync(path.join(tmp, 'cache/report-partial.json'), 'utf8'));
    const [broken, good] = results;
    expect(broken.problems).toEqual([expect.objectContaining({ stage: 'open', kind: 'does not open' })]);
    expect(good).toMatchObject({ file: 'good.pdf', pages: 1, problems: [], images: [], edits: 3, redactions: 2 });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}, 30000);

it('a picture pdf.js could not decode is a problem, a repaired table is not', () => {
  expect(warningProblems(['TT: undefined function: 32'])).toEqual([]);
  expect(warningProblems(['Unable to decode image "img_p0_1": "Jbig2Error: JBig2 failed to initialize".'])).toEqual([expect.objectContaining({ stage: 'draw', kind: 'a picture is left out' })]);
});

it('text from a PDF can’t break the report’s tables', () => {
  const row = { file: 'a|b.pdf', pages: 1, problems: [{ stage: 'edit 1, page 1', kind: 'fails', page: 1, detail: 'x | y\nz' }], images: [], edits: 1, redactions: 0, slowPages: 0, warnings: [] };
  const md = report([row], { source: 'Test', seconds: 1 });
  expect(md).toContain('| a b.pdf | 1 | edit 1, page 1 | fails | x   y z |');
  expect(md).toContain('| edit: fails | 1 |');
});

it('says what is new and what is gone since the last run', () => {
  const row = (file, ...kinds) => ({ file, problems: kinds.map((kind) => ({ stage: 'edit 1, page 1', kind, page: 1 })) });
  expect(since([row('a.pdf', 'x'), row('b.pdf')], [row('a.pdf'), row('b.pdf', 'y'), row('c.pdf', 'z')])).toEqual([
    { file: 'a.pdf', change: 'gone', what: 'edit: x (page 1)' }, { file: 'b.pdf', change: 'new', what: 'edit: y (page 1)' }]);
});

describe('a checking process that goes wrong', () => {
  const withWorker = async (code, files, options) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-corpus-'));
    try { fs.writeFileSync(path.join(dir, 'w.mjs'), code); return await runAll(files, { workers: 2, timeout: 0.4, worker: path.join(dir, 'w.mjs'), ...options }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  const FOUND = "{ pages: 1, problems: [{ stage: 'edit', kind: 'old words left', detail: 'x' }], images: [], edits: 1, redactions: 0, slowPages: 0 }";
  it('a hang or a crash keeps what was found, and the other files still run', async () => {
    const rows = await withWorker(`process.on('message', ({ file }) => {
      if (file === 'ok') { process.send({ result: { pages: 1, problems: [] } }); return; }
      process.send({ stage: 'redact', found: ${FOUND} }, () => { if (file === 'hang') for (;;); process.exit(3); });
    }); process.send({ ready: true });`, ['hang', 'crash', 'ok', 'ok']);
    expect(rows.map((r) => [r.file, r.problems.map((p) => p.kind)])).toEqual([
      ['crash', ['old words left', 'crashes']], ['hang', ['old words left', 'takes too long']], ['ok', []], ['ok', []]]);
  });
  it('a file that keeps taking new steps is stopped too', async () => {
    const [row] = await withWorker(`process.on('message', () => setInterval(() => process.send({ stage: 'edit' }), 50)); process.send({ ready: true });`, ['slow'], { timeout: 0.2 });
    expect(row.problems[0]).toMatchObject({ kind: 'takes too long', detail: 'stopped after 1 s' });
  });
  it('one that never starts still gives every file a row', async () => {
    const rows = await withWorker('process.exit(1);', ['a', 'b', 'c']);
    expect(rows.map((r) => r.problems[0].kind)).toEqual(['not checked', 'not checked', 'not checked']);
  });
});
