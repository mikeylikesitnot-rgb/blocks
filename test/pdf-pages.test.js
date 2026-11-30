import { describe, it, expect } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { blankPdf, buildPdf } from '../src/pdf/ops.js';
import { pagesFor, rotatePages } from '../src/pdf/model.js';
import { addMark } from '../src/pdf/marks.js';
import { defaultStamp } from '../src/pdf/stamps.js';
import {
  cleanPage, copyMarks, cropFromFrac, duplicatePages, fitFor, fitTransform, fracOfRect, fromShown, keptRect, outSize, pageFrame,
  paperSize, rectOfFrac, replacePagesWith, setOnPages, toShown,
} from '../src/pdf/pagetools.js';

// PH-232: combine and page tools. Geometry helpers, duplicate/replace on the page list, and what the writer does with
// crop, resize and duplicated pages (read back with pdf-lib and pdf.js).

const G = { view: [0, 0, 612, 792], rotate: 0 };
const close = (a, b, d = 0.01) => Math.abs(a - b) < d;

async function source(n = 2, size = [612, 792], { field = false } = {}) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i += 1) {
    const pg = d.addPage(size);
    pg.drawText(`Body ${i + 1}`, { x: 100, y: 100, size: 12, font: f });
    pg.drawText(`Top ${i + 1}`, { x: 100, y: size[1] - 100, size: 12, font: f });
  }
  if (field) d.getForm().createTextField('buyer').addToPage(d.getPage(0), { x: 50, y: 300, width: 200, height: 20 });
  return new Uint8Array(await d.save());
}
async function items(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.filter((it) => it.str).map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], size: Math.hypot(it.transform[0], it.transform[1]) })));
  }
  await task.destroy();
  return out;
}
const box = (b) => [b.x, b.y, b.width, b.height].map((n) => Math.round(n * 100) / 100);

describe('PH-232 geometry', () => {
  it('maps page points to shown fractions and back at every turn', () => {
    for (const turn of [0, 90, 180, 270]) {
      for (const pt of [[0, 0], [612, 792], [100, 700], [500, 20]]) {
        const back = fromShown(G, turn, toShown(G, turn, pt));
        expect(close(back[0], pt[0]) && close(back[1], pt[1])).toBe(true);
      }
    }
    // Top-left of the page is shown top-left upright, top-right when turned 90° clockwise.
    expect(toShown(G, 0, [0, 792])).toEqual([0, 0]);
    expect(toShown(G, 90, [0, 792])).toEqual([1, 0]);
    const r = { x: 100, y: 200, w: 300, h: 400 };
    for (const turn of [0, 90, 180, 270]) {
      const got = rectOfFrac(G, turn, fracOfRect(G, turn, r));
      expect([got.x, got.y, got.w, got.h].every((n, i) => close(n, [r.x, r.y, r.w, r.h][i]))).toBe(true);
    }
  });

  it('frames a cropped page (its slot has the crop shape) and a resized page (the kept part centred on the paper)', () => {
    const p = { key: 'p', src: 's', index: 0, rotate: 0, marks: [] };
    expect(pageFrame(G, p).plain).toBe(true);
    const cropped = { ...p, crop: { x: 0, y: 396, w: 612, h: 396 } }; // the top half
    const f = pageFrame(G, cropped);
    expect(f.plain).toBe(false);
    expect(close(f.aspect, 396 / 612)).toBe(true);
    expect(f.crop).toEqual({ l: 0, t: 0, r: 1, b: 0.5 });
    // Resized to A4: the half page is wide, so the paper is landscape; the half page fills its width, centred.
    const fit = fitFor(G, cropped, paperSize('a4'));
    expect(fit.w > fit.h).toBe(true);
    const g = pageFrame(G, { ...cropped, fit });
    expect(close(g.aspect, fit.h / fit.w)).toBe(true);
    expect(close(g.box.w, 1)).toBe(true);
    expect(close(g.box.y + g.box.h / 2, 0.5)).toBe(true);
    expect(outSize(G, { ...cropped, fit })).toEqual({ w: fit.w, h: fit.h });
    // A page turned 90° shows sideways: its paper is stored unrotated, so it turns with the page.
    const turned = { ...p, rotate: 90 };
    const tf = fitFor(G, turned, paperSize('letter'));
    expect(tf).toEqual({ w: 612, h: 792 }); // shown landscape (792 wide), stored as the page's own portrait
  });

  it('puts a crop drawn on one page at the same place on another, ignores a crop outside a page, and reads kept pages safely', () => {
    const small = { view: [0, 0, 300, 400], rotate: 0 };
    const c = cropFromFrac(small, { rotate: 0 }, { l: 0.1, t: 0.1, r: 0.9, b: 0.5 });
    expect(c).toEqual({ x: 30, y: 200, w: 240, h: 160 });
    expect(cropFromFrac(small, { rotate: 0 }, { l: 0, t: 0, r: 1, b: 1 })).toBeNull();
    expect(keptRect(small, { crop: { x: 900, y: 900, w: 10, h: 10 } })).toEqual({ x: 0, y: 0, w: 300, h: 400 });
    expect(cleanPage({ key: 'p', crop: { x: 'a' }, fit: { w: 612, h: 792 } })).toEqual({ key: 'p', fit: { w: 612, h: 792 } });
    const t = fitTransform({ x: 0, y: 0, w: 300, h: 400 }, { w: 612, h: 792 });
    expect(close(t.s, 1.98)).toBe(true);
    expect(close(t.tx, (612 - 300 * 1.98) / 2)).toBe(true);
  });
});

describe('PH-232 page list', () => {
  it('duplicates picked pages right after them, with copied marks (new ids, unique field names, signature follows its field)', () => {
    let pages = pagesFor('s', 3);
    pages = addMark(pages, pages[1].key, { id: 'f1', type: 'field', kind: 'signature', name: 'Buyer', box: { x: 0, y: 0, w: 10, h: 10 } });
    pages = addMark(pages, pages[1].key, { id: 'i1', type: 'image', fieldId: 'f1', box: { x: 0, y: 0, w: 10, h: 10 } });
    pages = setOnPages(pages, [pages[1].key], 'crop', () => ({ x: 0, y: 0, w: 100, h: 100 }));
    const taken = new Set(['Buyer']);
    const { pages: next, added, ids } = duplicatePages(pages, [pages[1].key], taken);
    expect(next.map((p) => p.index)).toEqual([0, 1, 1, 2]);
    expect(added).toEqual([next[2].key]);
    const copy = next[2];
    expect(copy.key).not.toBe(pages[1].key);
    expect(copy.crop).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    const [field, image] = copy.marks;
    expect(field.id).not.toBe('f1');
    expect(field.name).toBe('Buyer_2');
    expect(image.fieldId).toBe(field.id);
    expect(ids.get('f1')).toBe(field.id);
    expect(next[1].marks[0].name).toBe('Buyer'); // the original keeps its name
    const again = copyMarks(next[1].marks, taken);
    expect(again.marks[0].name).toBe('Buyer_3');
  });

  it('replaces pages in place one for one, else puts the new pages where the first picked page was', () => {
    let pages = pagesFor('a', 4);
    pages = addMark(pages, pages[1].key, { id: 'm1', type: 'hl', box: { x: 0, y: 0, w: 1, h: 1 } });
    const fresh = pagesFor('b', 2);
    const one = replacePagesWith(pages, [pages[1].key, pages[3].key], fresh);
    expect(one.pages.map((p) => `${p.src}${p.index}`)).toEqual(['a0', 'b0', 'a2', 'b1']);
    expect(one.dropped).toBe(1);
    const three = pagesFor('c', 3);
    const two = replacePagesWith(pages, [pages[1].key, pages[2].key], three);
    expect(two.pages.map((p) => `${p.src}${p.index}`)).toEqual(['a0', 'c0', 'c1', 'c2', 'a3']);
  });
});

describe('PH-232 writing', () => {
  it('a blank page has the size asked for', async () => {
    const d = await PDFDocument.load(await blankPdf(595.28, 841.89));
    expect(d.getPageCount()).toBe(1);
    expect(box(d.getPage(0).getMediaBox())).toEqual([0, 0, 595.28, 841.89]);
  });

  it('crop writes the media and crop boxes; what is outside stays in the file, hidden', async () => {
    const bytes = await source(2);
    let pages = pagesFor('a', 2);
    pages = setOnPages(pages, [pages[0].key], 'crop', () => ({ x: 0, y: 396, w: 612, h: 396 }));
    const out = await PDFDocument.load(await buildPdf(new Map([['a', bytes]]), pages));
    expect(box(out.getPage(0).getMediaBox())).toEqual([0, 396, 612, 396]);
    expect(box(out.getPage(0).getCropBox())).toEqual([0, 396, 612, 396]);
    expect(box(out.getPage(1).getMediaBox())).toEqual([0, 0, 612, 792]);
  });

  it('resize scales the page (marks, notes and form fields too) onto Letter, centred, and stamps lay out on the new paper', async () => {
    const bytes = await source(1, [300, 400], { field: true });
    let pages = pagesFor('a', 1);
    pages = addMark(pages, pages[0].key, { id: 'n1', type: 'note', text: 'hi', box: { x: 10, y: 10, w: 20, h: 20 } });
    pages = addMark(pages, pages[0].key, { id: 't1', type: 'text', text: 'Mark', size: 10, color: '#000000', box: { x: 100, y: 200, w: 50, h: 12 } });
    pages = setOnPages(pages, [pages[0].key], 'fit', () => ({ w: 612, h: 792 }));
    const stamp = { ...defaultStamp('pages'), id: 'st1' };
    const built = await buildPdf(new Map([['a', bytes]]), pages, { stamps: { list: [stamp], total: 1, file: 'x.pdf', date: '11/30/2026', numbers: new Map([[pages[0].key, 1]]) } });
    const out = await PDFDocument.load(built);
    const pg = out.getPage(0);
    expect(box(pg.getMediaBox())).toEqual([0, 0, 612, 792]);
    const s = Math.min(612 / 300, 792 / 400);
    const tx = (612 - 300 * s) / 2;
    const ty = (792 - 400 * s) / 2;
    const [txt] = await items(built);
    const body = txt.find((i) => i.str === 'Body 1');
    expect(close(body.x, 100 * s + tx, 0.5) && close(body.y, 100 * s + ty, 0.5)).toBe(true);
    expect(close(body.size, 12 * s, 0.05)).toBe(true);
    const mark = txt.find((i) => i.str === 'Mark');
    expect(close(mark.x, 100 * s + tx, 0.5)).toBe(true);
    // The stamp is not scaled: page numbers sit at the new paper's bottom in their own size.
    const num = txt.find((i) => /Page 1 of 1/.test(i.str));
    expect(num.y < 60 && close(num.size, stamp.size, 0.05)).toBe(true);
    const annots = pg.node.Annots();
    const rects = annots.asArray().map((r) => out.context.lookup(r, PDFDict).lookup(PDFName.of('Rect'), PDFArray).asArray().map((n) => n.asNumber()));
    expect(rects.some((r) => close(r[0], 10 * s + tx, 0.01) && close(r[1], 10 * s + ty, 0.01))).toBe(true); // the note
    expect(rects.some((r) => close(r[0], 50 * s + tx, 2) && close(r[1], 300 * s + ty, 2) && close(r[2] - r[0], 200 * s, 4))).toBe(true); // the form field (pdf-lib pads it by its border)
  });

  it('a duplicated page gets its own form fields (name_2), not the original widgets', async () => {
    const bytes = await source(1, [612, 792], { field: true });
    const [p] = pagesFor('a', 1);
    const { pages } = duplicatePages([p], [p.key]);
    const out = await PDFDocument.load(await buildPdf(new Map([['a', bytes]]), rotatePages(pages, [], 0), { forms: new Map([['a', { buyer: 'Ann' }]]) }));
    const names = out.getForm().getFields().map((f) => f.getName()).sort();
    expect(names).toEqual(['buyer', 'buyer_2']);
    const w0 = out.getPage(0).node.Annots().get(0).toString();
    const w1 = out.getPage(1).node.Annots().get(0).toString();
    expect(w0).not.toBe(w1);
    expect(out.getForm().getTextField('buyer_2').getText()).toBe('Ann');
  });
});
