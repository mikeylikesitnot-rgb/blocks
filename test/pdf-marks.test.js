import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFHexString, PDFBool, StandardFonts, decodePDFRawStream, PDFRawStream } from 'pdf-lib';
import { buildPdf, splitPdf, replacePages } from '../src/pdf/ops.js';
import fs from 'node:fs';
import path from 'node:path';
import { pagesFor, movePage, rotatePages, removePages } from '../src/pdf/model.js';
import {
  addMark, updateMark, removeMark, shiftMark, anchorFor, uprightSize, boxFrom, inkBox, hexToRgb, unsupportedChars, markCount,
  editMark, fitSize, findRegex, splitHits, standardFontName,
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

  it('dropdown export values that differ from their labels are kept', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const dd = doc.getForm().createDropdown('state');
    dd.addOptions(['Texas', 'Oklahoma']);
    dd.addToPage(page, { x: 100, y: 580, width: 120, height: 20 });
    dd.acroField.dict.set(PDFName.of('Opt'), doc.context.obj([[PDFHexString.fromText('TX'), PDFHexString.fromText('Texas')], [PDFHexString.fromText('OK'), PDFHexString.fromText('Oklahoma')]]));
    const sources = new Map([['a', await doc.save()]]);
    const out = await buildPdf(sources, pagesFor('a', 1), { forms: new Map([['a', { state: 'OK' }]]) });
    const field = (await PDFDocument.load(out)).getForm().getDropdown('state');
    expect(field.acroField.getValues().map((v) => v.decodeText())).toEqual(['OK']);
  });

  it('text the PDF font cannot draw: values kept for viewers, and Lock form says which field', async () => {
    const sources = new Map([['a', await formPdf()]]);
    const forms = new Map([['a', { buyer: 'Nguyễn 😀', cash: true }]]);
    const out = await PDFDocument.load(await buildPdf(sources, pagesFor('a', 2), { forms }));
    expect(out.getForm().getTextField('buyer').getText()).toBe('Nguyễn 😀');
    expect(out.getForm().acroForm.dict.get(PDFName.of('NeedAppearances'))).toBe(PDFBool.True);
    await expect(buildPdf(sources, pagesFor('a', 2), { forms, lockForms: true })).rejects.toThrow(/in buyer/);
  });

  it('a field on several pages is copied once; same-named fields from two files stay separate', async () => {
    const doc = await PDFDocument.create();
    const p1 = doc.addPage([612, 792]);
    const p2 = doc.addPage([612, 792]);
    const name = doc.getForm().createTextField('dealno');
    name.addToPage(p1, { x: 400, y: 750, width: 100, height: 18 });
    name.addToPage(p2, { x: 400, y: 750, width: 100, height: 18 });
    const one = await doc.save();
    const sources = new Map([['a', one], ['b', await formPdf()], ['c', await formPdf()]]);
    const pages = [...pagesFor('a', 2), ...pagesFor('b', 1), ...pagesFor('c', 1)];
    const fields = (await PDFDocument.load(await buildPdf(sources, pages))).getForm().getFields().map((f) => f.getName());
    expect(fields.filter((n) => n === 'dealno')).toHaveLength(1);
    expect(fields).toContain('buyer');
    expect(fields).toContain('buyer_2');
  });

  it('wraps the page’s own drawing so a leftover transform cannot move the marks', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream('2 0 0 2 0 0 cm')));
    const sources = new Map([['a', await doc.save()]]);
    let pages = pagesFor('a', 1);
    pages = addMark(pages, pages[0].key, { id: 't', type: 'text', box: box(60, 500, 100, 14), text: 'Mark', size: 12, color: '#0b2a6b', rot: 0 });
    const out = await pageOps(await buildPdf(sources, pages));
    const cm = out.indexOf('2 0 0 2 0 0 cm');
    expect(out.slice(0, cm).trim().startsWith('q')).toBe(true);
    expect(out.indexOf('Q', cm)).toBeLessThan(out.indexOf(hex('Mark')));
  });

  it('an edited line loses its old words, keeps the page colour behind it and writes the new ones', async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.TimesRoman);
    doc.addPage([612, 792]).drawText('Jordan Reyez', { x: 60, y: 700, size: 12, font: f });
    const sources = new Map([['a', await doc.save()]]);
    let pages = pagesFor('a', 1);
    const line = { id: 'l1', text: 'Jordan Reyez', x: 60, y: 700, w: 70, size: 12, family: 'serif', bold: true, italic: false, ascent: 0.9, descent: -0.22 };
    pages = addMark(pages, pages[0].key, editMark(line, 'Jordan Reyes', { color: '#112233', bg: '#eeeeee' }));
    const out = await PDFDocument.load(await buildPdf(sources, pages));
    const opsText = await pageOps(await out.save());
    expect(opsText).toContain(hex('Jordan Reyes'));
    expect(opsText).not.toContain(hex('Reyez'));
    expect(opsText).toMatch(/0\.93\d* 0\.93\d* 0\.93\d* rg/); // cover in the sampled background
    const fonts = out.getPage(0).node.Resources().lookup(PDFName.of('Font'), PDFDict);
    const names = fonts.keys().map((k) => out.context.lookup(fonts.get(k)).get(PDFName.of('BaseFont')).toString());
    expect(names).toContain('/Times-Bold');
  });

  it('replacePages swaps chosen pages for images and leaves the rest', async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([612, 792]).drawText('Old words', { x: 60, y: 700, size: 12, font: f });
    doc.addPage([612, 792]).drawText('Keep me', { x: 60, y: 700, size: 12, font: f });
    const jpeg = new Uint8Array(fs.readFileSync(path.resolve('test/fixtures/px.jpg')));
    const out = await replacePages(await doc.save(), new Map([[0, { jpeg, width: 612, height: 792 }]]));
    expect(await pageOps(out, 0)).not.toContain(hex('Old words'));
    expect(await pageOps(out, 0)).toMatch(/ Do\b/);
    expect(await pageOps(out, 1)).toContain(hex('Keep me'));
  });
});

describe('edit text helpers', () => {
  it('fits a long line by shrinking to 70% and says when it still runs over', () => {
    expect(fitSize(0.5, 12, 100)).toEqual({ size: 12, over: false });
    expect(fitSize(10, 12, 100)).toEqual({ size: 10, over: false }); // 120 wide -> shrinks to fit 100
    const f = fitSize(20, 12, 100); // 240 wide: 70% floor is 8.4, still 168 wide
    expect(f.size).toBeCloseTo(8.4);
    expect(f.over).toBe(true);
  });

  it('find: whole word, case and literal characters', () => {
    expect('Ford F150 and F1500'.match(findRegex('F150', { wholeWord: true }))).toEqual(['F150']);
    expect('f150 F150'.match(findRegex('F150', { matchCase: true }))).toEqual(['F150']);
    expect('$27,450.00'.match(findRegex('$27,450.00'))).toEqual(['$27,450.00']);
    expect(findRegex('')).toBeNull();
    expect(splitHits('a F150 b', findRegex('f150'))).toEqual([{ text: 'a ', hit: false }, { text: 'F150', hit: true }, { text: ' b', hit: false }]);
  });

  it('picks the standard font for family and style', () => {
    expect(standardFontName('serif', true, true)).toBe('Times-BoldItalic');
    expect(standardFontName('mono', false, true)).toBe('Courier-Oblique');
    expect(standardFontName('sans', false, false)).toBe('Helvetica');
  });
});
