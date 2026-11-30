import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFArray, PDFDict, StandardFonts, decodePDFRawStream, PDFRawStream } from 'pdf-lib';
import { buildPdf, splitPdf } from '../src/pdf/ops.js';
import { pagesFor, movePage, rotatePages, removePages } from '../src/pdf/model.js';
import {
  addMark, updateMark, removeMark, shiftMark, anchorFor, uprightSize, boxFrom, inkBox, hexToRgb, unsupportedChars, markCount,
} from '../src/pdf/marks.js';

// A real 1x1 PNG, for signature images.
export const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function formPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  form.createTextField('buyer').addToPage(page, { x: 100, y: 700, width: 200, height: 20 });
  form.createCheckBox('cash').addToPage(page, { x: 100, y: 660, width: 14, height: 14 });
  const pay = form.createRadioGroup('payment');
  pay.addOptionToPage('Cash', page, { x: 100, y: 620, width: 14, height: 14 });
  pay.addOptionToPage('Financed', page, { x: 140, y: 620, width: 14, height: 14 });
  const dd = form.createDropdown('state');
  dd.addOptions(['TX', 'OK']);
  dd.addToPage(page, { x: 100, y: 580, width: 80, height: 20 });
  doc.addPage([612, 792]);
  return doc.save();
}

/** Every content stream of a page, decoded, as one latin1 string. */
async function pageOps(bytes, i = 0) {
  const doc = await PDFDocument.load(bytes);
  const node = doc.getPage(i).node;
  const contents = node.Contents();
  if (!contents) return '';
  const refs = contents instanceof PDFArray ? contents.asArray() : [node.get(PDFName.of('Contents'))];
  let text = '';
  for (const ref of refs) {
    const s = doc.context.lookup(ref);
    const data = s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
    text += Buffer.from(data).toString('latin1');
  }
  return text;
}
const hex = (s) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();
const box = (x, y, w, h) => ({ x, y, w, h });

describe('mark model', () => {
  it('marks ride with their page through move, rotate and delete', () => {
    let pages = pagesFor('a', 3);
    expect(pages[0].marks).toEqual([]);
    pages = addMark(pages, pages[0].key, { id: 'm1', type: 'hl', box: box(0, 0, 10, 10), color: '#ffd60a' });
    pages = movePage(pages, 0, 2);
    expect(pages[2].marks.map((m) => m.id)).toEqual(['m1']);
    pages = rotatePages(pages, [pages[2].key], 90);
    expect(pages[2].marks).toHaveLength(1);
    pages = updateMark(pages, pages[2].key, 'm1', (m) => shiftMark(m, 5, -2));
    expect(pages[2].marks[0].box).toEqual(box(5, -2, 10, 10));
    expect(markCount(pages)).toBe(1);
    expect(markCount(removePages(pages, [pages[2].key]))).toBe(0);
    expect(removeMark(pages, pages[2].key, 'm1')[2].marks).toEqual([]);
  });

  it('anchors upright content for each page rotation', () => {
    const b = box(100, 200, 40, 20);
    expect(anchorFor(b, 0)).toEqual({ x: 100, y: 200 });
    expect(anchorFor(b, 90)).toEqual({ x: 140, y: 200 });
    expect(anchorFor(b, 180)).toEqual({ x: 140, y: 220 });
    expect(anchorFor(b, 270)).toEqual({ x: 100, y: 220 });
    expect(uprightSize(b, 90)).toEqual({ w: 20, h: 40 });
    expect(uprightSize(b, 180)).toEqual({ w: 40, h: 20 });
  });

  it('boxes, ink bounds, colours and unsupported characters', () => {
    expect(boxFrom([10, 50], [4, 20])).toEqual(box(4, 20, 6, 30));
    expect(inkBox([[0, 0], [10, 4]], 2)).toEqual(box(-1, -1, 12, 6));
    expect(shiftMark({ box: box(0, 0, 1, 1), points: [[1, 1]] }, 2, 3).points).toEqual([[3, 4]]);
    expect(hexToRgb('#ff0000')).toEqual([1, 0, 0]);
    expect(unsupportedChars('Café “ok” – 5€')).toBe('');
    expect(unsupportedChars('Hi 😀 你')).toBe('😀你');
  });
});

describe('writing marks and forms', () => {
  it('fills text, checkbox, radio and dropdown fields that other apps can read', async () => {
    const src = await formPdf();
    const sources = new Map([['a', src]]);
    const forms = new Map([['a', { buyer: 'Jordan Reyes', cash: true, payment: 'Financed', state: 'OK', missing: 'x' }]]);
    const out = await buildPdf(sources, pagesFor('a', 2), { forms });
    const form = (await PDFDocument.load(out)).getForm();
    expect(form.getTextField('buyer').getText()).toBe('Jordan Reyes');
    expect(form.getCheckBox('cash').isChecked()).toBe(true);
    expect(form.getRadioGroup('payment').getSelected()).toBe('Financed');
    expect(form.getDropdown('state').getSelected()).toEqual(['OK']);
  });

  it('keeps form fields working after pages are reordered (they used to be dropped)', async () => {
    const sources = new Map([['a', await formPdf()]]);
    const out = await buildPdf(sources, movePage(pagesFor('a', 2), 0, 1));
    const fields = (await PDFDocument.load(out)).getForm().getFields().map((f) => f.getName()).sort();
    expect(fields).toEqual(['buyer', 'cash', 'payment', 'state']);
  });

  it('Lock form flattens the fields into the page', async () => {
    const sources = new Map([['a', await formPdf()]]);
    const forms = new Map([['a', { buyer: 'Jordan Reyes' }]]);
    const out = await buildPdf(sources, pagesFor('a', 2), { forms, lockForms: true });
    expect((await PDFDocument.load(out)).getForm().getFields()).toHaveLength(0);
  });

  it('draws highlight, ink, text, stamp and signature, and saves a note as a comment', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const sources = new Map([['a', await doc.save()]]);
    let pages = pagesFor('a', 1);
    const k = pages[0].key;
    pages = addMark(pages, k, { id: '1', type: 'hl', box: box(50, 700, 200, 14), color: '#ffd60a', rot: 0 });
    pages = addMark(pages, k, { id: '2', type: 'ink', box: box(0, 0, 1, 1), points: [[60, 600], [80, 620], [100, 600]], color: '#0b2a6b', width: 2, rot: 0 });
    pages = addMark(pages, k, { id: '3', type: 'text', box: box(60, 500, 100, 14), text: 'Delivered 😀', size: 12, color: '#0b2a6b', rot: 0 });
    pages = addMark(pages, k, { id: '4', type: 'stamp', box: box(300, 400, 110, 36), label: 'PAID', date: 'Nov 29, 2026', rot: 0 });
    pages = addMark(pages, k, { id: '5', type: 'image', box: box(60, 100, 160, 48), src: PNG, kind: 'signature', rot: 90 });
    pages = addMark(pages, k, { id: '6', type: 'note', box: box(500, 740, 20, 20), text: 'Cash paid in full', rot: 0 });
    const out = await buildPdf(sources, pages);
    const ops = await pageOps(out);
    expect(ops).toContain(hex('Delivered ?'));
    expect(ops).toContain(hex('PAID'));
    expect(ops).toContain(hex('Nov 29, 2026'));
    expect(ops).toMatch(/\/GS-?\d+ gs/); // highlight opacity
    expect(ops).toMatch(/ Do\b/); // the signature image
    const loaded = await PDFDocument.load(out);
    const annots = loaded.getPage(0).node.Annots();
    const note = loaded.context.lookup(annots.get(0), PDFDict);
    expect(note.get(PDFName.of('Subtype'))).toBe(PDFName.of('Text'));
    expect(note.get(PDFName.of('Contents')).decodeText()).toBe('Cash paid in full');
  });

  it('marks follow their page into Split files', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.addPage([612, 792]);
    const sources = new Map([['a', await doc.save()]]);
    let pages = pagesFor('a', 2);
    pages = addMark(pages, pages[1].key, { id: 't', type: 'text', box: box(60, 500, 100, 14), text: 'Page two', size: 12, color: '#0b2a6b', rot: 0 });
    const [one, two] = await splitPdf(sources, pages, [[0], [1]], 'Deal.pdf');
    expect(await pageOps(one.bytes)).not.toContain(hex('Page two'));
    expect(await pageOps(two.bytes)).toContain(hex('Page two'));
  });

  it('embeds standard fonts only once per file', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.embedStandardFont(StandardFonts.Helvetica);
    const sources = new Map([['a', await doc.save()]]);
    let pages = pagesFor('a', 1);
    for (let i = 0; i < 5; i += 1) pages = addMark(pages, pages[0].key, { id: `t${i}`, type: 'text', box: box(60, 500 - i * 20, 100, 14), text: `Line ${i}`, size: 12, color: '#0b2a6b', rot: 0 });
    const out = await PDFDocument.load(await buildPdf(sources, pages));
    const fonts = out.getPage(0).node.Resources().lookup(PDFName.of('Font'), PDFDict);
    const refs = new Set(fonts.keys().map((k) => fonts.get(k).toString()));
    expect(refs.size).toBe(1);
  });
});
