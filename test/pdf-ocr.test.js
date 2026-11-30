// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { unzipSync, strFromU8 } from 'fflate';
import { createWorker } from 'tesseract.js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ocrToText } from '../src/pdf/ocr.js';
import { buildPdf } from '../src/pdf/ops.js';
import { pagesFor } from '../src/pdf/model.js';
import { cellValue, colName, rowsOf, toDocx, toText, toXlsx } from '../src/pdf/export.js';

const SCAN = path.resolve('test/fixtures/scan.png');
const LANG = path.resolve('node_modules/@tesseract.js-data/eng/4.0.0_best_int');

/** pdf.js's reading of a PDF's text, joined per page. */
async function readText(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false });
  const doc = await task.promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.map((it) => it.str).join(' '));
  }
  await task.destroy();
  return out;
}

describe('OCR on a scan (real tesseract, English best_int)', () => {
  let worker;
  let result;
  // The PNG is 1275x900 px; it is placed on a 612pt-wide page, so 1 pt = 1275/612 px.
  const pxPerPt = 1275 / 612;
  const pageH = 900 / pxPerPt;
  const toPdf = (x, y) => [x / pxPerPt, pageH - y / pxPerPt];

  beforeAll(async () => {
    worker = await createWorker('eng', 1, { langPath: LANG, cacheMethod: 'none', gzip: true, logger: () => {} });
    const { data } = await worker.recognize(fs.readFileSync(SCAN), {}, { blocks: true, text: false });
    result = ocrToText(data.blocks, toPdf, pxPerPt, { rotate: 0, view: [0, 0, 612, pageH] });
  }, 120000);
  afterAll(async () => { await worker?.terminate(); });

  it('reads the lines, in order, with positions on the page', () => {
    const text = result.lines.map((l) => l.text);
    expect(text[0]).toMatch(/Certificate of Title/);
    expect(text.join('\n')).toMatch(/JORDAN REYES/);
    expect(text.join('\n')).toMatch(/1FTEW1EP5KFA18842/);
    expect(text).toContain('Price');
    expect(text.some((t) => /^\$27,450\.00$/.test(t))).toBe(true); // the wide gap splits it into its own line
    const title = result.lines[0];
    expect(title.x).toBeGreaterThan(40);
    expect(title.x).toBeLessThan(60);
    expect(title.size).toBeGreaterThan(14);
    expect(result.conf).toBeGreaterThan(70);
  });

  it('writes a hidden text layer that PDF readers find', async () => {
    const doc = await PDFDocument.create();
    const png = await doc.embedPng(fs.readFileSync(SCAN));
    doc.addPage([612, pageH]).drawImage(png, { x: 0, y: 0, width: 612, height: pageH });
    const scanPdf = await doc.save();
    expect((await readText(scanPdf))[0].trim()).toBe(''); // a scan: no text yet
    const sources = new Map([['a', scanPdf]]);
    const out = await buildPdf(sources, pagesFor('a', 1), { textLayers: new Map([['a:0', result.words]]) });
    const [text] = await readText(out);
    expect(text).toMatch(/Certificate/);
    expect(text).toMatch(/REYES/);
  });
});

describe('ocrToText', () => {
  const block = (lines) => [{ paragraphs: [{ lines }] }];
  const word = (text, x0, x1, conf = 95) => ({ text, confidence: conf, bbox: { x0, y0: 80, x1, y1: 104 } });

  it('maps words and lines to PDF points and flags unsure lines', () => {
    const r = ocrToText(block([
      { confidence: 96, baseline: { x0: 0, y0: 100, x1: 400, y1: 100 }, words: [word('Owner', 50, 120), word('JORDAN', 130, 220)] },
      { confidence: 41, baseline: { x0: 0, y0: 200, x1: 400, y1: 200 }, words: [word('Issued', 50, 110, 40)] },
    ]), (x, y) => [x / 2, 400 - y / 2], 2);
    expect(r.words).toHaveLength(3);
    expect(r.words[0]).toMatchObject({ text: 'Owner', x0: 25, y0: 350 });
    expect(r.lines[0]).toMatchObject({ text: 'Owner JORDAN', x: 25, y: 350, low: false });
    expect(r.lines[1].low).toBe(true);
    const gap = ocrToText(block([{ confidence: 90, baseline: { x0: 0, y0: 100, x1: 900, y1: 100 }, words: [word('Price', 50, 120), word('$27,450.00', 600, 760)] }]), (x, y) => [x, y], 1);
    expect(gap.lines.map((l) => l.text)).toEqual(['Price', '$27,450.00']);
  });

  it('a turned page: words and text for export, but no editable lines', () => {
    const r = ocrToText(block([
      { confidence: 90, baseline: { x0: 0, y0: 100, x1: 400, y1: 100 }, words: [word('Owner', 50, 120)] },
      { confidence: 60, baseline: { x0: 0, y0: 200, x1: 400, y1: 200 }, words: [word('Issued', 50, 110, 60)] },
    ]), (x, y) => [x, y], 1, { rotate: 90 });
    expect(r.words).toHaveLength(2);
    expect(r.lines).toHaveLength(0);
    expect(rowsOf(r.textLines).map((row) => row.cells)).toEqual([['Owner'], ['Issued']]);
    expect(r.textLines[1].low).toBe(true);
  });
});

describe('exports', () => {
  const L = (text, x, y, size = 12) => ({ text, x, y, size });
  const pages = [
    { lines: [L('Bill of Sale', 60, 720, 20), L('Price', 60, 650), L('$27,450.00', 300, 650), L('Issued', 60, 620), L('03/14/2023', 300, 620), L('Thanks & welcome <back>', 60, 560)] },
    { lines: [L('VIN', 60, 700), L('1FTEW1EP5KFA18842', 300, 700), L('ZIP', 60, 680), L('07030', 300, 680)] },
  ];

  it('groups rows by baseline and cells left to right', () => {
    expect(rowsOf(pages[0].lines).map((r) => r.cells)).toEqual([['Bill of Sale'], ['Price', '$27,450.00'], ['Issued', '03/14/2023'], ['Thanks & welcome <back>']]);
    expect(toText(pages)).toBe('Bill of Sale\nPrice\t$27,450.00\nIssued\t03/14/2023\nThanks & welcome <back>\n\f\nVIN\t1FTEW1EP5KFA18842\nZIP\t07030');
  });

  it('cell values: money, negatives, percent and dates become numbers; IDs stay text', () => {
    expect(cellValue('$27,450.00')).toEqual({ type: 'number', value: 27450, percent: false, decimals: true, money: true });
    expect(cellValue('05/06/85')).toEqual({ type: 'date', value: 31173 }); // 1985, not 2085
    expect(cellValue('123456789012').type).toBe('text'); // account numbers stay text
    expect(cellValue('12.5%')).toMatchObject({ value: 0.125, percent: true, decimals: true });
    expect(cellValue('(150)')).toMatchObject({ type: 'number', value: -150 });
    expect(cellValue('12%')).toMatchObject({ type: 'number', value: 0.12, percent: true });
    expect(cellValue('03/14/2023')).toEqual({ type: 'date', value: 44999 });
    expect(cellValue('02/30/2023').type).toBe('text');
    expect(cellValue('07030').type).toBe('text');
    expect(cellValue('1FTEW1EP5KFA18842').type).toBe('text');
    expect(colName(0) + colName(25) + colName(26) + colName(701)).toBe('AZAAZZ');
  });

  it('Word: paragraphs, a table for the columns, a page break, escaped text', () => {
    const files = unzipSync(toDocx(pages));
    expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    const doc = strFromU8(files['word/document.xml']);
    expect(doc).toContain('Bill of Sale');
    expect(doc.match(/<w:tbl>/g)).toHaveLength(2);
    expect(doc).toContain('<w:br w:type="page"/>');
    expect(doc).toContain('Thanks &amp; welcome &lt;back&gt;');
  });

  it('Excel: a sheet per page with numbers, dates and text cells', () => {
    const files = unzipSync(toXlsx(pages));
    const wb = strFromU8(files['xl/workbook.xml']);
    expect(wb).toContain('name="Page 1"');
    expect(wb).toContain('name="Page 2"');
    const s1 = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(s1).toContain('<c r="B2" s="3"><v>27450</v></c>');
    expect(s1).toContain('<c r="B3" s="1"><v>44999</v></c>');
    const s2 = strFromU8(files['xl/worksheets/sheet2.xml']);
    expect(s2).toContain('<is><t xml:space="preserve">07030</t></is>');
  });

  it('the text layer is drawn inside a save/restore wrap of a scanner page', async () => {
    const { PDFName } = await import('pdf-lib');
    const { decodePDFRawStream, PDFRawStream, PDFArray } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream('612 0 0 792 0 0 cm')));
    const out = await PDFDocument.load(await buildPdf(new Map([['a', await doc.save()]]), pagesFor('a', 1), {
      textLayers: new Map([['a:0', [{ text: 'Hello', x0: 60, y0: 700, x1: 100, y1: 700, size: 12 }]]]),
    }));
    const c = out.getPage(0).node.Contents();
    const ops = (c instanceof PDFArray ? c.asArray() : [c]).map((r) => { const st = out.context.lookup(r); return Buffer.from(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents()).toString('latin1'); }).join('\n');
    const cm = ops.indexOf('612 0 0 792 0 0 cm');
    expect(ops.slice(0, cm).trim().startsWith('q')).toBe(true);
    expect(ops.indexOf('Q', cm)).toBeLessThan(ops.indexOf('3 Tr'));
  });
});
