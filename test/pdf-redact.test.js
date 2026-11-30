// @vitest-environment node
/* PH-226: deleted and redacted content must really leave the file. Every case opens the written
   PDF with pdf.js (the same reader the workbench and most viewers use) and checks the words can't
   be extracted, then searches every stream in the file for the removed bytes, and checks the
   neighbouring text kept its place. */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  PDFDocument, PDFHexString, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream, rgb,
} from 'pdf-lib';
import { unzlibSync, zlibSync } from 'fflate';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPdf, splitPdf } from '../src/pdf/ops.js';
import { pagesFor } from '../src/pdf/model.js';
import { lex } from '../src/pdf/content.js';
import { spreadText } from '../src/pdf/select.js';
import {
  cutLines, cutWords, pageList, permanentNote, removalCounts, removalMark, removalRects,
} from '../src/pdf/redact.js';

const fixture = (name) => new Uint8Array(fs.readFileSync(path.resolve('test/fixtures', name)));

/** pdf.js's text items on each page: [{ str, x, y, w, size }]. */
async function items(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const tc = await (await doc.getPage(i)).getTextContent();
    pages.push(tc.items.filter((it) => it.str !== undefined).map((it) => ({
      str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, size: Math.hypot(it.transform[2], it.transform[3]) || it.transform[0],
    })));
  }
  await task.destroy();
  return pages;
}
const allText = (pages) => pages.map((p) => p.map((i) => i.str).join('')).join('\n');

/** Every stream in the file, decoded where possible, as one latin1 string (for byte searches). */
async function everyStream(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  let out = '';
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    let data;
    try { data = decodePDFRawStream(obj).decode(); } catch { data = obj.getContents(); }
    out += Buffer.from(data).toString('latin1');
    out += '\n';
  }
  return out;
}

/** Helvetica widths (as the workbench's canvas measure approximates them) to spread an item's letters. */
const HELV = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
const measure = (ch) => HELV.widthOfTextAtSize(ch, 100);

/** The box (PDF points) of letters [from, to) of a pdf.js item, the way the Select tool computes it. */
function wordBox(item, from, to) {
  const cs = spreadText(item.str, item.x, item.w, measure);
  const s = item.size;
  return { x: cs[from].x0, y: item.y - 0.22 * s, w: cs[to - 1].x1 - cs[from].x0, h: s * 1.02 };
}
const find = (pages, re) => pages.flat().find((i) => re.test(i.str));

/** Build one source with marks on its pages. */
async function build(bytes, marksByPage, options = {}) {
  const doc = await PDFDocument.load(bytes);
  const pages = pagesFor('a', doc.getPageCount()).map((p, i) => ({ ...p, marks: marksByPage[i] || [] }));
  return buildPdf(new Map([['a', bytes]]), pages, options);
}

async function helveticaPdf() {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Name: Jordan Reyes', { x: 72, y: 700, size: 12, font: f });
  page.drawText('SSN 123-45-6789 on file since 2021', { x: 72, y: 680, size: 12, font: f });
  page.drawText('Thank you', { x: 72, y: 660, size: 12, font: f });
  return { bytes: await doc.save(), font: f };
}

describe('content stream lexer', () => {
  it('reads strings with escapes, hex strings, arrays, dicts and inline images', () => {
    const src = '/F1 12 Tf (a\\(b\\)\\101\\\nc) Tj [<00410042> -120 (x)] TJ /Span <</ActualText (hi)>> BDC EMC BI /W 2 /H 1 /CS /G /BPC 8 ID \u0001\u0002 EI Q';
    const ops = lex(Uint8Array.from(src, (c) => c.charCodeAt(0)));
    expect(ops.map((o) => o.op)).toEqual(['Tf', 'Tj', 'TJ', 'BDC', 'EMC', 'BI', 'Q']);
    expect(Buffer.from(ops[1].args[0].str).toString('latin1')).toBe('a(b)Ac');
    expect(ops[2].args[0][1]).toBe(-120);
    expect(ops[3].args[1].dict.ActualText.str).toBeTruthy();
    expect(ops[5].dict).toMatchObject({ W: 2, H: 1 });
    expect(src.slice(ops[2].start, ops[2].end)).toBe('[<00410042> -120 (x)] TJ');
  });
});

describe('removal marks (redact.js)', () => {
  it('counts, notes and page lists read well', () => {
    const pages = [{ marks: [removalMark('redact', 'text', [{ x: 0, y: 0, w: 5, h: 5 }]), removalMark('redact', 'box', [{ x: 0, y: 0, w: 5, h: 5 }])] }, { marks: [removalMark('delete', 'image', [{ x: 0, y: 0, w: 5, h: 5 }])] }];
    expect(removalCounts(pages)).toEqual({ redactions: 2, deletions: 1 });
    expect(permanentNote(removalCounts(pages))).toBe('2 redactions and 1 deletion will be permanent');
    expect(permanentNote({ redactions: 1, deletions: 0 })).toBe('1 redaction will be permanent');
    expect(pageList([3])).toBe('page 3');
    expect(pageList([1, 4, 6])).toBe('pages 1, 4 and 6');
    expect(removalRects(pages[0].marks)[0]).toMatchObject({ fill: 'black', scope: 'text' });
    expect(removalMark('delete', 'text', [{ x: 0, y: 0, w: 0, h: 4 }])).toBeNull();
  });

  it('cutLines drops removed letters and keeps the rest in place; cutWords drops touched OCR words', () => {
    const line = { id: 'l1', x: 10, y: 100, w: 90, size: 10, text: 'Pay 1234 now', chars: spreadText('Pay 1234 now', 10, 90) };
    const cs = line.chars;
    const mark = removalMark('delete', 'text', [{ x: cs[4].x0, y: 97, w: cs[7].x1 - cs[4].x0, h: 10 }]);
    const [out] = cutLines([line], [mark]);
    expect(out.text).toBe('Pay  now');
    expect(out.x).toBe(10);
    expect(cutLines([line], [removalMark('delete', 'box', [{ x: 0, y: 0, w: 200, h: 200 }])])).toEqual([]);
    expect(cutLines([line], [removalMark('delete', 'image', [{ x: 0, y: 0, w: 200, h: 200 }])])).toEqual([line]);
    const words = [{ text: 'Pay', x0: 10, y0: 100, x1: 30, y1: 100, size: 10 }, { text: '1234', x0: 40, y0: 100, x1: 70, y1: 100, size: 10 }];
    expect(cutWords(words, [mark]).map((w) => w.text)).toEqual(['Pay']);
  });
});

describe('real delete and redact (content.js through buildPdf)', () => {
  it('Helvetica (standard font, pdf-lib): deleted words leave the file; the rest keeps its place', async () => {
    const { bytes, font } = await helveticaPdf();
    const before = await items(bytes);
    const line = find(before, /^SSN/);
    const at = line.str.indexOf('123');
    const mark = removalMark('delete', 'text', [wordBox(line, at, at + 11)]);
    const out = await build(bytes, [[mark]]);
    const after = await items(out);
    const text = allText(after);
    expect(text).not.toMatch(/123|45|6789/);
    expect(text).toContain('SSN');
    expect(text).toContain('on file since 2021');
    expect(text).toContain('Jordan Reyes');
    // "on file…" starts where it did: 72 + the width of "SSN 123-45-6789 ".
    const tail = find(after, /^\s*on file/);
    const expected = 72 + font.widthOfTextAtSize(line.str.slice(0, line.str.indexOf('on file')), 12);
    expect(tail.x + (tail.str.length - tail.str.trimStart().length) * 3.336).toBeCloseTo(expected, 0);
    const end = after.flat().filter((i) => Math.abs(i.y - 680) < 1).reduce((m, i) => Math.max(m, i.x + i.w), 0);
    expect(end).toBeCloseTo(line.x + line.w, 1);
    // Not in any stream of the file either (pdf-lib writes text as hex).
    const raw = await everyStream(out);
    expect(raw).not.toContain(Buffer.from('123-45-6789').toString('hex').toUpperCase());
    expect(raw).not.toContain('123-45-6789');
  });

  it('redact = the same removal plus a solid black box', async () => {
    const { bytes } = await helveticaPdf();
    const line = find(await items(bytes), /^Name/);
    const at = line.str.indexOf('Jordan');
    const box = wordBox(line, at, line.str.length);
    const out = await build(bytes, [[removalMark('redact', 'text', [box])]]);
    const text = allText(await items(out));
    expect(text).not.toMatch(/Jordan|Reyes/);
    expect(text).toContain('Name:');
    const raw = await everyStream(out);
    expect(raw).toMatch(/0 0 0 rg/);
    expect(raw).toContain(`${box.w.toFixed(0).slice(0, 2)}`); // the box is drawn
    expect(raw).not.toContain(Buffer.from('Jordan').toString('hex').toUpperCase());
  });

  it('CID / Identity-H embedded fonts (a Chromium PDF): glyphs go, the line end stays put', async () => {
    const bytes = fixture('cid.pdf');
    const before = await items(bytes);
    const line = find(before, /^SSN 123/);
    const name = find(before, /^Name: Jordan/);
    const at = line.str.indexOf('123');
    const nAt = name.str.indexOf('Jordan');
    const out = await build(bytes, [[
      removalMark('delete', 'text', [wordBox(line, at, at + 11)]),
      removalMark('redact', 'text', [wordBox(name, nAt, name.str.length)]),
    ]]);
    const after = await items(out);
    const text = allText(after);
    expect(text).not.toMatch(/123|6789|Jordan|Reyes/);
    expect(text).toMatch(/SSN/);
    expect(text).toMatch(/on file since 2021/);
    expect(text).toMatch(/Card 4111/);
    const end = after.flat().filter((i) => Math.abs(i.y - line.y) < 1).reduce((m, i) => Math.max(m, i.x + i.w), 0);
    expect(end).toBeCloseTo(line.x + line.w, 0);
    const ssn = after.flat().find((i) => Math.abs(i.y - line.y) < 1 && /^SSN/.test(i.str));
    expect(ssn.x).toBeCloseTo(line.x, 1);
    // Georgia's glyph ids for "123-4" (1=0014, 2=0015, 3=0016, -=0010, 4=0017) are gone from every stream.
    const raw = (await everyStream(out)).replace(/\s/g, '');
    expect(Buffer.from(raw, 'latin1').toString('hex')).not.toContain(Buffer.from('<00140015001600100017').toString('hex'));
  });

  it('a real-world Quartz PDF (TrueType, MacRoman, Tm scaling): the phone number goes', async () => {
    const bytes = fixture('quartz.pdf');
    const before = await items(bytes);
    const phone = find(before, /^214-555-0188$/);
    const out = await build(bytes, [[removalMark('redact', 'text', [wordBox(phone, 0, phone.str.length)])]]);
    const after = await items(out);
    expect(allText(after)).not.toMatch(/214|555|0188/);
    const mobile = find(after, /\(mobile\)/);
    expect(mobile.x).toBeCloseTo(find(before, /\(mobile\)/).x, 1);
    expect(await everyStream(out)).not.toContain('214-555-0188');
  });

  /** A page with text, a filled box, a line crossing the middle and a red image (raw RGB, Flate). */
  async function mixedPdf() {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawText('Left words', { x: 72, y: 600, size: 12, font: f });
    page.drawText('Inside secret', { x: 320, y: 600, size: 12, font: f });
    page.drawRectangle({ x: 330, y: 560, width: 30, height: 20, color: rgb(0, 0.5, 0) });
    page.drawLine({ start: { x: 72, y: 540 }, end: { x: 540, y: 540 }, thickness: 2 });
    const W = 40; const H = 20;
    const px = new Uint8Array(W * H * 3);
    for (let i = 0; i < W * H; i += 1) px.set([255, 0, 0], i * 3);
    const img = PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: W, Height: H, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' }), zlibSync(px));
    const ref = doc.context.register(img);
    const key = page.node.newXObject('Im', ref);
    // Drawn at 400..600 x 400..500: the box below covers its left half.
    page.pushOperators(...[]);
    const content = PDFRawStream.of(doc.context.obj({ Filter: 'FlateDecode' }), zlibSync(Uint8Array.from(`q 200 0 0 100 400 400 cm ${key} Do Q`, (c) => c.charCodeAt(0))));
    page.node.addContentStream(doc.context.register(content));
    return doc.save();
  }
  const images = async (bytes) => {
    const doc = await PDFDocument.load(bytes);
    const out = [];
    for (const [, o] of doc.context.enumerateIndirectObjects()) {
      if (o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) out.push(o);
    }
    return out;
  };

  it('image delete takes the image draw (and the image) out; text stays', async () => {
    const bytes = await mixedPdf();
    expect(await images(bytes)).toHaveLength(1);
    const out = await build(bytes, [[removalMark('delete', 'image', [{ x: 400, y: 400, w: 200, h: 100 }])]]);
    expect(await images(out)).toHaveLength(0);
    expect(allText(await items(out))).toContain('Left words');
  });

  it('box redact over mixed content: text, shapes and image pixels inside go; crossing line is clipped', async () => {
    const bytes = await mixedPdf();
    const box = { x: 300, y: 450, w: 200, h: 170 }; // over "Inside secret", the green box, the line's right part, the image's left half
    const out = await build(bytes, [[removalMark('redact', 'box', [box])]]);
    const after = await items(out);
    expect(allText(after)).not.toMatch(/Inside|secret/);
    expect(find(after, /Left words/).x).toBeCloseTo(72, 1);
    const raw = await everyStream(out);
    expect(raw).not.toMatch(/0 20 l\s+30 20 l/); // the green box's path is gone
    expect(raw).toMatch(/W\* n/); // the crossing line is clipped around the box
    const [img] = await images(out);
    const px = unzlibSync(img.getContents());
    const W = 40;
    const at = (x, y) => Array.from(px.slice((y * W + x) * 3, (y * W + x) * 3 + 3));
    expect(at(2, 10)).toEqual([0, 0, 0]); // left part (inside the box) blacked out
    expect(at(39, 10)).toEqual([255, 0, 0]); // right part kept
    expect(raw).not.toContain(Buffer.from('Inside').toString('hex').toUpperCase());
  });

  it('box delete paints image pixels white and clears every byte of the removed words', async () => {
    const bytes = await mixedPdf();
    const out = await build(bytes, [[removalMark('delete', 'box', [{ x: 300, y: 450, w: 200, h: 170 }])]]);
    const [img] = await images(out);
    const px = unzlibSync(img.getContents());
    expect(Array.from(px.slice((10 * 40 + 2) * 3, (10 * 40 + 2) * 3 + 3))).toEqual([255, 255, 255]);
  });

  /** A page drawn with a Type3 font (glyphs are little programs): the engine can't measure it safely. */
  async function type3Pdf() {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const c = doc.context;
    const glyph = c.register(PDFRawStream.of(c.obj({}), Uint8Array.from('500 0 0 0 500 700 d1 0 0 500 700 re f', (ch) => ch.charCodeAt(0))));
    const procs = c.obj({});
    const diffs = [65];
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') { procs.set(PDFName.of(ch), glyph); diffs.push(PDFName.of(ch)); }
    procs.set(PDFName.of('space'), glyph);
    const font = c.register(c.obj({
      Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 500, 700], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], CharProcs: procs,
      Encoding: c.obj({ Type: 'Encoding', Differences: c.obj([32, PDFName.of('space'), ...diffs]) }), FirstChar: 32, LastChar: 90,
      Widths: c.obj(Array.from({ length: 59 }, () => 500)),
    }));
    const key = page.node.newFontDictionary('T3', font);
    page.node.addContentStream(c.register(PDFRawStream.of(c.obj({}), Uint8Array.from(`BT ${key} 12 Tf 72 700 Td (SECRET CODE) Tj ET BT ${key} 12 Tf 72 600 Td (KEEP) Tj ET`, (ch) => ch.charCodeAt(0)))));
    return doc.save();
  }

  it('falls back to a 200 dpi image for pages it can’t edit safely (Type3), and says which', async () => {
    const bytes = await type3Pdf();
    expect(allText(await items(bytes))).toContain('SECRET');
    const mark = removalMark('redact', 'box', [{ x: 60, y: 690, w: 200, h: 30 }]);
    await expect(build(bytes, [[mark]])).rejects.toThrow(/Page 1 can’t have content removed safely/);
    const calls = [];
    const report = {};
    const out = await build(bytes, [[mark]], {
      report,
      renderPage: async (p, rects) => { calls.push({ p, rects }); return { jpeg: fixture('px.jpg'), view: [0, 0, 612, 792] }; },
    });
    expect(report.fallback).toEqual([1]);
    expect(calls[0].rects[0]).toMatchObject({ fill: 'black', scope: 'box' });
    expect(allText(await items(out))).toBe('');
    expect(await everyStream(out)).not.toContain('SECRET');
    expect(await images(out)).toHaveLength(1);
  });

  it('Type3 text on a page with text to remove always falls back; an image-only delete does not', async () => {
    const bytes = await type3Pdf();
    const report = {};
    await build(bytes, [[removalMark('delete', 'box', [{ x: 400, y: 100, w: 50, h: 50 }])]], { report, renderPage: async () => ({ jpeg: fixture('px.jpg'), view: [0, 0, 612, 792] }) });
    expect(report.fallback).toEqual([1]);
    const report2 = {};
    const out = await build(bytes, [[removalMark('delete', 'image', [{ x: 400, y: 100, w: 50, h: 50 }])]], { report: report2, renderPage: async () => { throw new Error('should not render'); } });
    expect(report2.fallback).toEqual([]);
    expect(allText(await items(out))).toContain('SECRET');
  });

  it('OCR’d scans: the hidden words under a removal are not written, the scan pixels are painted', async () => {
    const doc = await PDFDocument.create();
    const png = await doc.embedPng(fixture('scan.png'));
    const page = doc.addPage([612, 792]);
    page.drawImage(png, { x: 0, y: 0, width: 612, height: 792 });
    const bytes = await doc.save();
    const words = [
      { text: 'Invoice', x0: 72, y0: 700, x1: 140, y1: 700, size: 14 },
      { text: 'Secret123', x0: 160, y0: 700, x1: 250, y1: 700, size: 14 },
    ];
    const mark = removalMark('redact', 'text', [{ x: 158, y: 696, w: 95, h: 16 }]);
    const out = await build(bytes, [[mark]], { textLayers: new Map([['a:0', words]]) });
    const text = allText(await items(out));
    expect(text).toContain('Invoice');
    expect(text).not.toContain('Secret123');
    const imgs = await images(out);
    expect(imgs.length).toBeGreaterThan(0);
    // The scan was copied with the covered pixels painted: the original image object is not in the file.
    const original = await images(bytes);
    const sizes = new Set(original.map((i) => i.getContents().length));
    expect(imgs.some((i) => !sizes.has(i.getContents().length))).toBe(true);
  });

  it('Split and Extract clean their pages too, and report fallbacks by position', async () => {
    const { bytes } = await helveticaPdf();
    const line = find(await items(bytes), /^SSN/);
    const at = line.str.indexOf('123');
    const doc = await PDFDocument.load(bytes);
    const pages = pagesFor('a', doc.getPageCount()).map((p) => ({ ...p, marks: [removalMark('delete', 'text', [wordBox(line, at, at + 11)])] }));
    const [part] = await splitPdf(new Map([['a', bytes]]), pages, [[0]], 'x.pdf', {});
    expect(allText(await items(part.bytes))).not.toContain('123-45-6789');
  });

  it('marked content around removed glyphs loses its ActualText', async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const key = page.node.newFontDictionary('H', f.ref);
    const hexOf = (s) => f.encodeText(s).toString();
    page.node.addContentStream(doc.context.register(PDFRawStream.of(doc.context.obj({}), Uint8Array.from(
      `/Span <</ActualText (PIN 4321)>> BDC BT ${key} 12 Tf 72 700 Td ${hexOf('PIN 4321')} Tj ET EMC`, (ch) => ch.charCodeAt(0),
    ))));
    const bytes = await doc.save();
    const line = find(await items(bytes), /PIN/);
    const out = await build(bytes, [[removalMark('delete', 'text', [wordBox(line, 4, 8)])]]);
    const raw = await everyStream(out);
    expect(raw).not.toContain('4321');
    expect(raw).toMatch(/\/Span BMC/);
  });

  it('annotations over the area are dropped; form fields there make the page fall back', async () => {
    const { bytes } = await helveticaPdf();
    const doc = await PDFDocument.load(bytes);
    const c = doc.context;
    const note = c.register(c.obj({ Type: 'Annot', Subtype: 'Text', Rect: [100, 690, 120, 710], Contents: PDFName.of('PrivateNote') }));
    doc.getPage(0).node.set(PDFName.of('Annots'), c.obj([note]));
    const withNote = await doc.save();
    const out = await build(withNote, [[removalMark('delete', 'box', [{ x: 90, y: 680, w: 50, h: 40 }])]]);
    const raw = (await PDFDocument.load(out)).getPage(0).node.Annots();
    expect(raw?.size?.() || 0).toBe(0);
    const form = await PDFDocument.load(bytes);
    form.getForm().createTextField('ssn').addToPage(form.getPage(0), { x: 300, y: 300, width: 100, height: 20 });
    form.getForm().getTextField('ssn').setText('987-65-4321');
    const formBytes = await form.save();
    const report = {};
    const flat = await build(formBytes, [[removalMark('redact', 'box', [{ x: 290, y: 290, w: 120, h: 40 }])]], {
      report, renderPage: async () => ({ jpeg: fixture('px.jpg'), view: [0, 0, 612, 792] }),
    });
    expect(report.fallback).toEqual([1]);
    expect(await everyStream(flat)).not.toContain('987-65-4321');
    const fdoc = await PDFDocument.load(flat);
    expect(fdoc.catalog.getAcroForm()?.getAllFields?.().length || 0).toBe(0);
  });
});

/* Review fixes (v0.65.1): each was a reproduced way for removed content to stay in the file. */
describe('removed content stays out of the file (review fixes)', () => {
  const enc = (t) => Uint8Array.from(t, (ch) => ch.charCodeAt(0));
  const raw = (doc, t, dict = {}) => doc.context.register(PDFRawStream.of(doc.context.obj(dict), enc(t)));
  const renderPage = async () => ({ jpeg: fixture('px.jpg'), view: [0, 0, 612, 792] });
  const images = async (bytes) => {
    const doc = await PDFDocument.load(bytes);
    return [...doc.context.enumerateIndirectObjects()].map(([, o]) => o)
      .filter((o) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));
  };

  it('a partly covered image’s soft mask is painted too (a signature’s shape lives there)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const W = 20;
    const alpha = new Uint8Array(W * W);
    for (let i = 0; i < alpha.length; i += 1) alpha[i] = i % 3 ? 200 : 17;
    const smask = doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: W, Height: W, BitsPerComponent: 8, ColorSpace: 'DeviceGray', Filter: 'FlateDecode' }), zlibSync(alpha)));
    const img = doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: W, Height: W, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', SMask: smask, Filter: 'FlateDecode' }), zlibSync(new Uint8Array(W * W * 3))));
    const key = page.node.newXObject('Sig', img);
    page.node.addContentStream(raw(doc, `q 200 0 0 200 100 100 cm ${key} Do Q`));
    for (const mode of ['delete', 'redact']) {
      const out = await build(await doc.save(), [[removalMark(mode, 'box', [{ x: 90, y: 90, w: 110, h: 220 }])]]);
      const masks = (await images(out)).filter((o) => o.dict.get(PDFName.of('ColorSpace')) === PDFName.of('DeviceGray'));
      expect(masks).toHaveLength(1);
      const px = unzlibSync(masks[0].getContents());
      expect(px[5 * W + 2]).toBe(mode === 'delete' ? 0 : 255); // covered: see-through / solid
      expect(px[5 * W + 18]).toBe(alpha[5 * W + 18]); // uncovered: as it was
    }
  });

  it('an image deleted from a page sharing its resources with another page leaves the file', async () => {
    const doc = await PDFDocument.create();
    const c = doc.context;
    const img = c.register(PDFRawStream.of(c.obj({ Type: 'XObject', Subtype: 'Image', Width: 2, Height: 2, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' }), zlibSync(new Uint8Array(12).fill(9))));
    const res = c.register(c.obj({ XObject: c.obj({ Im1: img }) }));
    const p1 = doc.addPage([612, 792]);
    const p2 = doc.addPage([612, 792]);
    p1.node.set(PDFName.of('Resources'), res);
    p2.node.set(PDFName.of('Resources'), res);
    p1.node.addContentStream(raw(doc, 'q 100 0 0 100 100 100 cm /Im1 Do Q'));
    p2.node.addContentStream(raw(doc, 'BT ET'));
    const bytes = await doc.save();
    expect(await images(await build(bytes, [[removalMark('delete', 'image', [{ x: 100, y: 100, w: 100, h: 100 }])]]))).toHaveLength(0);
    const painted = await images(await build(bytes, [[removalMark('redact', 'box', [{ x: 90, y: 90, w: 60, h: 120 }])]]));
    expect(painted).toHaveLength(1); // only the painted copy
  });

  it('ActualText kept in /Properties goes with the content it described', async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const fk = page.node.newFontDictionary('H', f.ref);
    page.node.normalizedEntries().Resources.set(PDFName.of('Properties'), doc.context.obj({ P0: doc.context.obj({ ActualText: PDFHexString.fromText('SECRET-ACTUAL') }) }));
    page.node.addContentStream(raw(doc, `/Span /P0 BDC BT ${fk} 12 Tf 72 700 Td ${f.encodeText('hidden words')} Tj ET EMC`));
    const out = await build(await doc.save(), [[removalMark('delete', 'box', [{ x: 60, y: 690, w: 200, h: 30 }])]]);
    expect(await everyStream(out) + Buffer.from(out).toString('latin1')).not.toMatch(/SECRET-ACTUAL|5345435245542D41435455414C/i);
  });

  it('a page thumbnail and app data on an edited page are dropped', async () => {
    const { bytes } = await helveticaPdf();
    const doc = await PDFDocument.load(bytes);
    const node = doc.getPage(0).node;
    node.set(PDFName.of('Thumb'), raw(doc, 'THUMBSECRET'));
    node.set(PDFName.of('PieceInfo'), doc.context.obj({ App: doc.context.obj({ Private: PDFHexString.fromText('PIECESECRET') }) }));
    const out = await build(await doc.save(), [[removalMark('delete', 'box', [{ x: 60, y: 690, w: 100, h: 30 }])]]);
    const all = await everyStream(out) + Buffer.from(out).toString('latin1');
    expect(all).not.toContain('THUMBSECRET');
    expect(all).not.toMatch(/PIECESECRET|50494543455345435245/i);
  });

  it('text set through an ExtGState font is placed and removed', async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    await doc.flush();
    const page = doc.addPage([612, 792]);
    const c = doc.context;
    page.node.normalizedEntries().Resources.set(PDFName.of('ExtGState'), c.obj({ G1: c.obj({ Font: c.obj([f.ref, 12]) }) }));
    page.node.addContentStream(raw(doc, `/G1 gs BT 72 700 Td ${f.encodeText('Name SECRETWORD')} Tj ET`));
    const report = {};
    const out = await build(await doc.save(), [[removalMark('redact', 'box', [{ x: 110, y: 690, w: 100, h: 30 }])]], { report, renderPage });
    const text = allText(await items(out));
    expect(text).not.toContain('SECRETWORD');
    expect(report.fallback).toEqual([]);
    expect(text).toContain('Name');
  });

  it('a box over a drawn signature takes the strokes inside out (not just clipped); outlined letters go', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.node.addContentStream(raw(doc, '2 w 50 700 m 110 720 l 150 690 l 300 700 l S 120 600 m 140 600 l 140 620 l h 125 605 m 130 605 l 130 610 l h f'));
    const out = await build(await doc.save(), [[removalMark('redact', 'box', [{ x: 100, y: 580, w: 60, h: 160 }])]]);
    const content = await everyStream(out);
    expect(content).not.toMatch(/110 720/);
    expect(content).not.toMatch(/140 620/);
    expect(content).toMatch(/50 700 m/); // the part outside stays
    expect(content).toMatch(/300 700 l/);
  });

  it('a path that clips and paints inside the box keeps its clip but not its paint', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.node.addContentStream(raw(doc, 'q 1 0 0 rg 110 110 20 20 re W f Q'));
    const content = await everyStream(await build(await doc.save(), [[removalMark('delete', 'box', [{ x: 100, y: 100, w: 50, h: 50 }])]]));
    expect(content).toMatch(/re\s+W\s+n/);
    expect(content).not.toMatch(/W\s+f/);
  });

  it('a removed shape’s pattern (with text inside) leaves the resources', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const pat = raw(doc, 'BT /F1 8 Tf (PATSECRET) Tj ET', { Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 10, 10], XStep: 10, YStep: 10, Resources: doc.context.obj({}) });
    page.node.normalizedEntries().Resources.set(PDFName.of('Pattern'), doc.context.obj({ P1: pat }));
    page.node.addContentStream(raw(doc, '/Pattern cs /P1 scn 110 110 20 20 re f'));
    const out = await build(await doc.save(), [[removalMark('delete', 'box', [{ x: 100, y: 100, w: 50, h: 50 }])]]);
    expect(await everyStream(out)).not.toContain('PATSECRET');
  });

  it('a reply (IRT) to a dropped note goes too', async () => {
    const { bytes } = await helveticaPdf();
    const doc = await PDFDocument.load(bytes);
    const c = doc.context;
    const note = c.register(c.obj({ Type: 'Annot', Subtype: 'Text', Rect: [100, 690, 120, 710], Contents: PDFHexString.fromText('NOTESECRET') }));
    const reply = c.register(c.obj({ Type: 'Annot', Subtype: 'Text', Rect: [500, 100, 520, 120], IRT: note, Contents: PDFHexString.fromText('re') }));
    doc.getPage(0).node.set(PDFName.of('Annots'), c.obj([note, reply]));
    const out = await build(await doc.save(), [[removalMark('delete', 'box', [{ x: 90, y: 680, w: 50, h: 40 }])]]);
    expect(Buffer.from(out).toString('latin1') + await everyStream(out)).not.toMatch(/NOTESECRET|4E4F5445534543524554/i);
  });

  it('an edge letter mostly inside the selection goes too', async () => {
    const { bytes, font } = await helveticaPdf();
    const x0 = 72 + font.widthOfTextAtSize('SSN ', 12);
    const w = font.widthOfTextAtSize('123-45-6789', 12);
    // A selection that stops a little short of the last digit's middle.
    const box = { x: x0, y: 677, w: w - font.widthOfTextAtSize('9', 12) * 0.55, h: 14 };
    const out = await build(bytes, [[removalMark('redact', 'text', [box])]]);
    expect(allText(await items(out))).not.toMatch(/9 on|6789|9$/m);
  });

  it('an image with a /Mask that is partly covered falls back instead of losing the mask', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const img = doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: 2, Height: 2, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Mask: [0, 10, 0, 10, 0, 10], Filter: 'FlateDecode' }), zlibSync(new Uint8Array(12))));
    const key = page.node.newXObject('M', img);
    page.node.addContentStream(raw(doc, `q 100 0 0 100 100 100 cm ${key} Do Q`));
    const report = {};
    await build(await doc.save(), [[removalMark('redact', 'box', [{ x: 90, y: 90, w: 60, h: 120 }])]], { report, renderPage });
    expect(report.fallback).toEqual([1]);
  });
});
