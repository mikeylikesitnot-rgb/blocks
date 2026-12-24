// @vitest-environment node
/* BLK-132: an edited line's old words must really leave the file. Each case reads the written PDF back with pdf.js and
   checks the old words are gone, the new ones are there and the lines around them did not move. */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { unzlibSync } from 'fflate';
import { PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream, degrees } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPdf, splitPdf } from '../src/pdf/ops.js';
import { pagesFor } from '../src/pdf/model.js';
import { editMark } from '../src/pdf/marks.js';
import { ocrToText } from '../src/pdf/ocr.js';
import { lineSlope } from '../src/pdf/render.js';
import { pageTextFor } from '../src/pdf/smart.js';
import { cutEditedWords, removalMark } from '../src/pdf/redact.js';

const fixture = (name) => new Uint8Array(fs.readFileSync(path.resolve('test/fixtures', name)));
const VIEW = [0, 0, 612, 792];
const asImage = async () => ({ jpeg: fixture('px.jpg'), view: VIEW });

async function items(bytes, page = 1) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 });
  const tc = await (await (await task.promise).getPage(page)).getTextContent();
  await task.destroy();
  return tc.items.filter((it) => it.str?.trim()).map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, size: Math.hypot(it.transform[2], it.transform[3]), slope: it.transform[1] / it.transform[0] }));
}
const text = (its) => its.map((i) => i.str).join('\n');
/** A pdf.js item as the line Edit text would open. */
const lineOf = (i) => ({ id: 'l', text: i.str, x: i.x, y: i.y, w: i.w, size: i.size, slope: i.slope, family: 'sans', bold: false, italic: false, ascent: 0.9, descent: -0.22 });
async function build(bytes, marks, options = {}) {
  const pages = pagesFor('a', (await PDFDocument.load(bytes)).getPageCount()).map((p, i) => (i ? p : { ...p, marks }));
  return buildPdf(new Map([['a', bytes]]), pages, options);
}
async function images(bytes) {
  const doc = await PDFDocument.load(bytes);
  return doc.context.enumerateIndirectObjects().map(([, o]) => o).filter((o) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.toString() === '/Image');
}
async function textPdf(lines, { size = 12, setup } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  await setup?.(doc, page);
  for (const [t, x, y, extra] of lines) page.drawText(t, { x, y, size, font, ...extra });
  return doc.save();
}
/** Draw the page's text with a render mode (3 = a scan's hidden text layer). */
async function withMode(bytes, mode) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  const all = page.node.Contents().asArray().map((r) => Buffer.from(decodePDFRawStream(doc.context.lookup(r)).decode()).toString('latin1')).join('\n');
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(all.replace(/\bBT\b/g, `BT ${mode} Tr`))));
  return doc.save();
}

describe('edited lines leave the file', () => {
  it('only the edited line goes: tight neighbours and the same word elsewhere stay put', async () => {
    const bytes = await textPdf([['Total 4,500', 72, 710], ['Price 4,500', 72, 700], ['Fees 4,500', 72, 690], ['Same row', 300, 700]], { size: 11 });
    const before = await items(bytes);
    const line = before.find((i) => i.str === 'Price 4,500');
    const report = {};
    const after = await items(await build(bytes, [editMark(lineOf(line), 'Price 3,900', { view: VIEW })], { report }));
    expect(report.fallback).toEqual([]);
    expect(text(after)).not.toContain('Price 4,500');
    expect(after.find((i) => i.str === 'Price 3,900').y).toBeCloseTo(700, 1);
    for (const keep of ['Total 4,500', 'Fees 4,500', 'Same row']) {
      const [a, b] = [before, after].map((l) => l.find((i) => i.str === keep));
      expect(b.x).toBeCloseTo(a.x, 1);
      expect(b.y).toBeCloseTo(a.y, 1);
    }
  });

  it.each(['cid.pdf', 'quartz.pdf'])('real files: each line of %s can be changed without its page becoming an image', async (name) => {
    const bytes = fixture(name);
    const before = await items(bytes);
    const upright = before.filter((i) => i.str.trim().length > 3).slice(0, 12);
    expect(upright.length).toBeGreaterThan(2);
    for (const it of upright) {
      const report = {};
      const same = (l) => l.filter((i) => i.str === it.str).length;
      const after = await items(await build(bytes, [editMark(lineOf(it), 'Zq', { view: VIEW })], { report, renderPage: asImage }));
      expect(report.fallback, it.str).toEqual([]);
      expect(same(after), it.str).toBe(same(before) - 1);
      expect(text(after)).toContain('Zq');
    }
  });

  it('a slightly tilted line goes to its end', async () => {
    const long = 'A long slightly tilted line of words that runs most of the way across the page SECRET';
    const bytes = await textPdf([[long, 60, 500, { rotate: degrees(1) }]]);
    const [it] = await items(bytes);
    const after = await items(await build(bytes, [editMark(lineOf(it), 'Straight', { view: VIEW })]));
    expect(text(after)).toBe('Straight');
  });

  it('links and form fields on or by the line stay', async () => {
    const bytes = await textPdf([['Call Jordan', 72, 700]], { setup: async (doc, page) => {
      page.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 698, 140, 712], A: { S: 'URI', URI: PDFString.of('https://example.com') } })));
      const field = doc.getForm().createTextField('phone');
      field.addToPage(page, { x: 130, y: 696, width: 80, height: 16 });
    } });
    const [it] = await items(bytes);
    const report = {};
    const out = await PDFDocument.load(await build(bytes, [editMark(lineOf(it), 'Call Sam', { view: VIEW })], { report }));
    expect(report.fallback).toEqual([]);
    expect(out.getPage(0).node.Annots().size()).toBe(2);
    expect(out.getForm().getFields().map((f) => f.getName())).toEqual(['phone']);
  });

  it('works next to a delete on the same line', async () => {
    const bytes = await textPdf([['Price 4,500', 72, 700]]);
    const [it] = await items(bytes);
    const report = {};
    const out = await build(bytes, [removalMark('delete', 'text', [{ x: 70, y: 697, w: 90, h: 14 }]), editMark(lineOf(it), 'Price 1', { view: VIEW })], { report });
    expect(report.fallback).toEqual([]);
    expect(text(await items(out))).toBe('Price 1');
  });

  it('Split files are clean too', async () => {
    const bytes = await textPdf([['Old name', 72, 700]]);
    const [it] = await items(bytes);
    const pages = pagesFor('a', 1).map((p) => ({ ...p, marks: [editMark(lineOf(it), 'New name', { view: VIEW })] }));
    const [part] = await splitPdf(new Map([['a', bytes]]), pages, [[0]], 'x.pdf', {});
    expect(text(await items(part.bytes))).toBe('New name');
  });
});

describe('edited lines on scans', () => {
  const scan = async (doc, page) => { page.drawImage(await doc.embedPng(fixture('scan.png')), { x: 0, y: 0, width: 612, height: 792 }); };
  const line = { id: 'l', text: 'Secret123', x: 160, y: 700, w: 90, size: 14, family: 'sans', bold: false, italic: false, ascent: 0.9, descent: -0.22 };

  const paintedCopy = async (before, after) => {
    const sizes = new Set((await images(before)).map((i) => i.getContents().length));
    return (await images(after)).filter((i) => !sizes.has(i.getContents().length));
  };

  it('a page read here: the pixels under the line are painted and its old words are not in the hidden text', async () => {
    const bytes = await textPdf([], { setup: scan });
    const words = [{ text: 'Invoice', x0: 72, y0: 700, x1: 140, y1: 700, size: 14 }, { text: 'Secret123', x0: 160, y0: 700, x1: 250, y1: 700, size: 14 }, { text: 'Below', x0: 160, y0: 685, x1: 200, y1: 685, size: 14 }];
    const mark = editMark(line, 'Public', { view: VIEW });
    expect(cutEditedWords(words, [mark]).map((w) => w.text)).toEqual(['Invoice', 'Below']);
    const report = {};
    const out = await build(bytes, [mark], { report, textLayers: new Map([['a:0', words]]) });
    expect(report.fallback).toEqual([]);
    const got = text(await items(out));
    expect(got).toContain('Invoice');
    expect(got).toContain('Public');
    expect(got).not.toContain('Secret123');
    expect((await paintedCopy(bytes, out)).length).toBeGreaterThan(0);
  });

  it('a searchable scan (hidden text over a picture): text and pixels both go', async () => {
    const bytes = await withMode(await textPdf([['Secret123', 160, 700]], { size: 14, setup: scan }), 3);
    const [it] = await items(bytes);
    const report = {};
    const out = await build(bytes, [editMark(lineOf(it), 'Public', { view: VIEW })], { report });
    expect(report.fallback).toEqual([]);
    expect(text(await items(out))).toBe('Public');
    expect((await paintedCopy(bytes, out)).length).toBeGreaterThan(0);
  });

  it('visible text over a picture leaves the picture alone', async () => {
    const bytes = await textPdf([['Secret123', 160, 700]], { size: 14, setup: scan });
    const [it] = await items(bytes);
    const out = await build(bytes, [editMark(lineOf(it), 'Public', { view: VIEW })]);
    expect(text(await items(out))).toBe('Public');
    expect(await paintedCopy(bytes, out)).toEqual([]);
  });
});

describe('pages that can’t be edited safely become images', () => {
  it.each([
    ['the words aren’t where the line says', {}, null],
    ['text off the line’s baseline over a picture', { y: 706 }, 'scan'],
    ['far more letters than were found', { text: 'Old words and many more that were drawn some other way' }, null],
    ['text used as a clip', {}, 7],
  ])('%s', async (label, patch, how) => {
    let bytes = await textPdf([['Old words', 72, 700]], { setup: how === 'scan' ? async (doc, page) => { page.drawImage(await doc.embedPng(fixture('scan.png')), { x: 0, y: 0, width: 612, height: 792 }); } : undefined });
    if (how === 7) bytes = await withMode(bytes, 7);
    const [it] = await items(await textPdf([['Old words', 72, 700]]));
    const base = { ...lineOf(it), ...patch };
    if (label.startsWith('the words')) base.y = 400;
    const mark = editMark(base, 'New words', { view: VIEW });
    await expect(build(bytes, [mark])).rejects.toThrow(/Page 1 can’t have content removed safely/);
    const report = {};
    let rects;
    const out = await build(bytes, [mark], { report, renderPage: async (_p, r) => { rects = r; return asImage(); } });
    expect(report.fallback).toEqual([1]);
    expect(rects[0]).toMatchObject({ ...mark.box, fill: 'white' });
    expect(text(await items(out))).toBe('New words');
  });
});

describe('found in review', () => {
  // A white page picture with a crooked "line" of black ink, as a scanner fed at an angle makes it.
  const inkPage = async (deg, more) => {
    const T = Math.tan((deg * Math.PI) / 180);
    const px = new Uint8Array(612 * 792).fill(255);
    for (let x = 60; x < 500; x += 1) for (let h = 0; h < 8; h += 1) px[(791 - (500 + Math.round((x - 60) * T) + h)) * 612 + x] = 0;
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const dict = doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: 612, Height: 792, BitsPerComponent: 8, ColorSpace: 'DeviceGray' });
    page.node.setXObject(PDFName.of('Im'), doc.context.register(PDFRawStream.of(dict, px)));
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(`q 612 0 0 792 0 0 cm /Im Do Q ${more || ''}`)));
    return doc.save();
  };
  const ink = async (bytes) => {
    const [img] = await images(bytes);
    return unzlibSync(img.getContents()).filter((v) => v === 0).length;
  };
  /** tesseract's answer for that line: one box per word, a sloped baseline. Pixels here are points. */
  const readLine = (deg, words) => {
    const T = Math.tan((deg * Math.PI) / 180);
    const step = 440 / words.length;
    const y = (x) => 292 - (x - 60) * T;
    return ocrToText([{ paragraphs: [{ lines: [{
      baseline: { x0: 60, y0: y(60), x1: 500, y1: y(500) },
      words: words.map((t, i) => { const x0 = 60 + i * step; const x1 = i === words.length - 1 ? 500 : x0 + step - 6; return { text: t, confidence: 95, bbox: { x0, x1, y0: y(x0) - 8, y1: y(x0) } }; }),
    }] }] }], (x, py) => [x, 792 - py], 1);
  };

  it.each([0, 0.5, 1, -1])('a scan tilted %s degrees: no old word in the hidden text, no old ink in the picture', async (deg) => {
    const words = 'Buyer name and address of record is Jordan Reyes SECRET'.split(' ');
    const read = readLine(deg, words);
    expect(read.lines).toHaveLength(1);
    const bytes = await inkPage(deg);
    const report = {};
    let rects;
    const mark = editMark(read.lines[0], 'NEW', { view: VIEW });
    const out = await build(bytes, [mark], { report, textLayers: new Map([['a:0', read.words]]), renderPage: async (_p, r) => { rects = r; return asImage(); } });
    expect(report.fallback).toEqual([]);
    expect(rects).toBeUndefined();
    expect(text(await items(out))).toBe('NEW');
    expect(await ink(out)).toBe(0);
  });

  it('a tilted line on a page that falls back is painted over along its slope', async () => {
    const line = { id: 'l', text: 'Nowhere to be found', x: 60, y: 500, w: 440, size: 11, slope: Math.tan(Math.PI / 180), ascent: 0.8, descent: -0.22 };
    let rects;
    await build(await textPdf([]), [editMark(line, 'NEW', { view: VIEW })], { renderPage: async (_p, r) => { rects = r; return asImage(); } });
    for (let x = 60; x <= 500; x += 5) {
      const y = 500 + (x - 60) * line.slope;
      for (const at of [y, y + 7.9]) expect(rects.some((r) => x >= r.x && x <= r.x + r.w && at >= r.y && at <= r.y + r.h), `${x}`).toBe(true);
    }
  });

  it('a line’s slope: from its own angle, or from words that step along it, never from one raised word', () => {
    const at = (...ys) => ys.map((y, i) => ({ x: i * 50, y, slope: 0 }));
    expect(lineSlope([{ x: 0, y: 0, slope: 0.01 }], 12)).toBe(0.01);
    expect(lineSlope(at(0, 0.5, 1, 1.5, 2), 12)).toBeCloseTo(0.01, 4);
    expect(lineSlope(at(0, 0, 0, 0, 4), 12)).toBe(0);
    expect(lineSlope(at(0, 0, 0, 0), 12)).toBe(0);
  });

  it.each([[24, 6, 8], [36, 10, 14], [48, 12, 18]])('a %spt heading: the %spt caption %spt below stays, outside the cover', async (big, small, gap) => {
    const bytes = await textPdf([['$4,500 down', 72, 600, { size: big }], ['plus tax and title', 72, 600 - gap, { size: small }]]);
    const its = await items(bytes);
    const lines = its.map((i, k) => ({ ...lineOf(i), id: `l${k}` }));
    const head = lines.find((l) => l.text.startsWith('$'));
    const mark = editMark(head, '$3,900 down', { view: VIEW, others: lines });
    expect(mark.box.y).toBeGreaterThanOrEqual(600 - gap + 0.72 * small);
    const report = {};
    const after = text(await items(await build(bytes, [mark], { report })));
    expect(report.fallback).toEqual([]);
    expect(after).toContain('plus tax and title');
    expect(after).toContain('$3,900 down');
    expect(after).not.toContain('$4,500');
  });

  it('sideways text crossing the line keeps its letters', async () => {
    const bytes = await textPdf([['Price 4,500 today only', 72, 500], ['CONFIDENTIAL COPY', 110, 440, { rotate: degrees(90) }], ['UPSIDE', 150, 506, { rotate: degrees(180) }]]);
    const it0 = (await items(bytes)).find((i) => i.str.startsWith('Price'));
    const after = text(await items(await build(bytes, [editMark(lineOf(it0), 'Price 1', { view: VIEW })])));
    expect(after).toContain('CONFIDENTIAL COPY');
    expect(after).toContain('UPSIDE');
    expect(after).not.toContain('4,500');
  });

  const line = { id: 'l', text: 'III', x: 100, y: 500, w: 40, size: 14, ascent: 0.8, descent: -0.22 };
  it('words drawn as shapes over a picture leave the file with the line', async () => {
    const bytes = await inkPage(0, '0 g 102 500 m 106 500 l 106 509 l 102 509 l h f 112 500 m 116 500 l 116 509 l 112 509 l h f');
    const report = {};
    const out = await build(bytes, [editMark(line, 'New', { view: VIEW })], { report });
    expect(report.fallback).toEqual([]);
    const doc = await PDFDocument.load(out);
    const streams = doc.context.enumerateIndirectObjects().map(([, o]) => o).filter((o) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.toString() !== '/Image')
      .map((o) => { try { return Buffer.from(decodePDFRawStream(o).decode()).toString('latin1'); } catch { return ''; } }).join('\n');
    expect(streams).not.toMatch(/102 500 m|112 500 m/);
  });

  it('shapes that stick out of the line, or a picture under only part of it, make the page an image', async () => {
    const sticking = await inkPage(0, '0 g 102 500 m 106 500 l 106 520 l 102 520 l h f');
    const partial = await textPdf([], { setup: async (doc, page) => { page.drawImage(await doc.embedPng(fixture('scan.png')), { x: 90, y: 480, width: 20, height: 40 }); } });
    for (const bytes of [sticking, partial]) {
      const report = {};
      await build(bytes, [editMark(line, 'New', { view: VIEW })], { report, renderPage: asImage });
      expect(report.fallback).toEqual([1]);
    }
  });

  it('a picture that only touches the line’s box is left alone', async () => {
    const bytes = await textPdf([['Price 4,500', 72, 500]], {});
    const doc = await PDFDocument.load(bytes);
    doc.getPage(0).drawImage(await doc.embedPng(fixture('scan.png')), { x: 60, y: 300, width: 300, height: 197.5 });
    const src = await doc.save();
    const it0 = (await items(src))[0];
    const report = {};
    const out = await build(src, [editMark(lineOf(it0), 'Price 1', { view: VIEW })], { report });
    expect(report.fallback).toEqual([]);
    const sizes = async (b) => (await images(b)).map((i) => i.getContents().length).sort();
    expect(await sizes(out)).toEqual(await sizes(src));
  });

  it('a redaction over an edited line takes the new words under it, and only those', async () => {
    const bytes = await textPdf([['Name OLD', 72, 500]]);
    const [it0] = await items(bytes);
    const mark = editMark(lineOf(it0), 'Name SECRETNEW', { view: VIEW });
    const box = { x: 108, y: 495, w: 120, h: 16 };
    const after = text(await items(await build(bytes, [mark, removalMark('redact', 'box', [box])])));
    expect(after).toContain('Name');
    expect(after).not.toMatch(/SECRET|NEW|OLD/);
  });

  it('a removal on the next line leaves an edited line alone, in the PDF and in exports', async () => {
    const bytes = await textPdf([['Price 4,500 OLD', 72, 712], ['Fees 200', 72, 700]]);
    const lines = (await items(bytes)).map((i, k) => ({ ...lineOf(i), id: `l${k}`, ascent: 1.07 }));
    const [top, low] = lines;
    const marks = [editMark(top, 'Price 3,900 NEW', { view: VIEW, others: lines }), removalMark('redact', 'text', [{ x: 70, y: 700 - 0.22 * 12, w: low.w + 4, h: 1.29 * 12 }])];
    expect(text(await items(await build(bytes, marks)))).toBe('Price 3,900 NEW');
    expect(pageTextFor(lines, marks).map((l) => l.text)).toEqual(['Price 3,900 NEW']);
  });

  it('deleting part of an edited line: PDF and exports agree, and the old words come back in neither', async () => {
    const bytes = await textPdf([['Price 4,500 OLD', 72, 700]]);
    const [line0] = (await items(bytes)).map(lineOf);
    const edit = editMark(line0, 'Price 3,900 NEW', { view: VIEW });
    const cut = removalMark('delete', 'text', [{ x: 137, y: 697, w: 60, h: 12 }]);
    const pdf = text(await items(await build(bytes, [edit, cut]))).trim();
    expect(pdf).toBe('Price 3,900');
    expect(pageTextFor([line0], [edit, cut]).map((l) => l.text)).toEqual([pdf]);
    // Deleted first, then retyped: the new words stay.
    expect(pageTextFor([line0], [cut, edit]).map((l) => l.text)).toEqual(['Price 3,900 NEW']);
  });

  it('a raised "st" at the size browsers use doesn’t turn the page into an image', async () => {
    const bytes = await textPdf([['Sale ends May 1', 72, 700], ['st', 158, 704.5, { size: 10 }], ['at noon', 170, 700]]);
    const its = await items(bytes);
    const end = its.find((i) => i.str === 'at noon');
    const line0 = { ...lineOf(its.find((i) => i.str.startsWith('Sale'))), text: 'Sale ends May 1 at noon', w: end.x + end.w - 72 };
    const report = {};
    const after = text(await items(await build(bytes, [editMark(line0, 'Sale is over', { view: VIEW })], { report })));
    expect(report.fallback).toEqual([]);
    expect(after).toBe('Sale is over');
  });

  it('ligatures count as one letter', async () => {
    const bytes = await textPdf([['*e *irty *ieves', 72, 700]]);
    const [it0] = await items(bytes);
    const report = {};
    await build(bytes, [editMark({ ...lineOf(it0), text: 'The Thirty Thieves' }, 'New', { view: VIEW })], { report });
    expect(report.fallback).toEqual([]);
  });
});
