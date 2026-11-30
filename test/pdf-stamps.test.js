import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, StandardFonts, degrees } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPdf, splitPdf } from '../src/pdf/ops.js';
import { movePage, pagesFor, removePages, rotatePages } from '../src/pdf/model.js';
import { addMark } from '../src/pdf/marks.js';
import { removalMark } from '../src/pdf/redact.js';
import {
  batesLabel, cleanStamp, defaultStamp, fillTokens, inRange, rangeError, stampPlan, stampSummary, stampUnsupported,
} from '../src/pdf/stamps.js';

// PH-231: stamps on every page. Output text is read back with pdf.js.

/** A PDF whose pages say "Body 1", "Body 2"… so each output page shows where it came from. */
async function source(n = 4, size = [612, 792]) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i += 1) d.addPage(size).drawText(`Body ${i + 1}`, { x: 200, y: 400, size: 12, font: f });
  return new Uint8Array(await d.save());
}

/** pdf.js text items on each page: [{ str, x, y, a (angle, degrees) }] in the page's unrotated space. */
async function items(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const tc = await (await doc.getPage(i)).getTextContent();
    pages.push(tc.items.filter((it) => it.str).map((it) => ({
      str: it.str, x: it.transform[4], y: it.transform[5], a: Math.round((Math.atan2(it.transform[1], it.transform[0]) * 180) / Math.PI),
    })));
  }
  await task.destroy();
  return pages;
}
const texts = (pages) => pages.map((p) => p.map((i) => i.str));
const st = (kind, extra) => ({ ...defaultStamp(kind), id: `st-${kind}`, ...extra });
const numbering = (pages) => new Map(pages.map((p, i) => [p.key, i + 1]));
const build = (bytes, pages, list, extra = {}) => buildPdf(new Map([['a', bytes]]), pages, {
  stamps: { list, total: pages.length, file: 'Deal.pdf', date: '11/30/2026', numbers: numbering(pages), ...extra },
});

describe('stamp model (stamps.js)', () => {
  it('ranges: all, odd, even and custom (parts past the end ignored)', () => {
    expect([1, 2, 3, 4].filter((n) => inRange({ mode: 'odd' }, n, 4))).toEqual([1, 3]);
    expect([1, 2, 3, 4].filter((n) => inRange({ mode: 'even' }, n, 4))).toEqual([2, 4]);
    expect([1, 2, 3, 4, 5, 6, 7].filter((n) => inRange({ mode: 'custom', custom: '1-3, 7' }, n, 7))).toEqual([1, 2, 3, 7]);
    expect([1, 2, 3].filter((n) => inRange({ mode: 'custom', custom: '2, 9-12' }, n, 3))).toEqual([2]);
    expect(rangeError({ mode: 'custom', custom: '1-3, 7' }, 7)).toBe('');
    expect(rangeError({ mode: 'custom', custom: '3-1' }, 7)).toMatch(/backwards/);
    expect(rangeError({ mode: 'custom', custom: 'x' }, 7)).toMatch(/not a page/);
    expect(rangeError({ mode: 'custom', custom: '9' }, 7)).toMatch(/None of those/);
    expect(rangeError({ mode: 'custom', custom: '' }, 7)).toMatch(/Type pages/);
  });

  it('tokens, Bates labels, summaries and the Helvetica warning', () => {
    expect(fillTokens('Page {page} of {pages} · {file} · {date} · {bates}', { n: 2, total: 5, file: 'a.pdf', date: 'today', bates: 'X01' }))
      .toBe('Page 2 of 5 · a.pdf · today · X01');
    expect(batesLabel({ prefix: 'ABC', start: 7, digits: 4, suffix: '-C' }, 2)).toBe('ABC0009-C');
    expect(stampSummary(st('pages'))).toMatch(/Page \{page\} of \{pages\}.*bottom centre.*all pages/);
    expect(stampUnsupported(st('watermark', { text: 'Черновик' }))).not.toBe('');
    expect(stampUnsupported(st('watermark', { text: 'DRAFT' }))).toBe('');
    expect(stampUnsupported(st('watermark', { text: '{file}' }), 'Отчёт.pdf')).not.toBe('');
  });

  it('cleanStamp keeps settings inside their limits and rejects junk', () => {
    expect(cleanStamp(null)).toBeNull();
    expect(cleanStamp({ kind: 'nope' })).toBeNull();
    const c = cleanStamp({ kind: 'watermark', opacity: 9, angle: 999, size: -1, color: 'red', layer: 'x', range: { mode: 'weird' } });
    expect(c).toMatchObject({ opacity: 1, angle: 180, size: 4, color: '#c4161c', layer: 'over', range: { mode: 'all' } });
    expect(cleanStamp({ kind: 'hf', header: ['a'] }).header).toEqual(['a', '', '']);
  });

  it('lays header text at the margins and centres a watermark on the page middle', () => {
    const w = (t, s) => t.length * s * 0.5;
    const plan = stampPlan([st('hf', { header: ['L', 'C', 'R'], footer: ['', '', ''], size: 10, mx: 30, my: 20 })], 1, {}, w);
    const [l, c, r] = plan(1, 600, 800);
    expect(l).toMatchObject({ text: 'L', x: 30 });
    expect(c.x).toBeCloseTo((600 - 5) / 2);
    expect(r.x).toBeCloseTo(600 - 30 - 5);
    expect(l.y).toBeCloseTo(800 - 20 - 7.2);
    const [wm] = stampPlan([st('watermark', { text: 'AB', size: 40, angle: 0 })], 1, {}, w)(1, 600, 800);
    expect(wm.x + 40 / 2).toBeCloseTo(300); // text 40 wide, centred
  });
});

describe('stamps in the written PDF', () => {
  it('page numbers count the pages as they are after a move and a delete', async () => {
    const bytes = await source(4);
    let pages = pagesFor('a', 4);
    pages = movePage(pages, 3, 0); // Body 4 first
    pages = removePages(pages, [pages[2].key]); // drop Body 2
    const out = texts(await items(await build(bytes, pages, [st('pages')])));
    expect(out.map((p) => p.find((s) => s.startsWith('Body')))).toEqual(['Body 4', 'Body 1', 'Body 3']);
    expect(out.map((p) => p.find((s) => s.startsWith('Page')))).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3']);
  });

  it('header & footer tokens, and only on the pages in range', async () => {
    const bytes = await source(4);
    const pages = pagesFor('a', 4);
    const out = texts(await items(await build(bytes, pages, [
      st('hf', { header: ['{file}', '', '{date}'], footer: ['', '{page}/{pages}', ''], range: { mode: 'even', custom: '' } }),
    ])));
    expect(out[0]).toEqual(['Body 1']);
    expect(out[1]).toEqual(expect.arrayContaining(['Deal.pdf', '11/30/2026', '2/4']));
    expect(out[2]).toEqual(['Body 3']);
    expect(out[3]).toEqual(expect.arrayContaining(['4/4']));
  });

  it('Bates numbers run over the custom range only, and {bates} repeats them', async () => {
    const bytes = await source(4);
    const pages = pagesFor('a', 4);
    const out = texts(await items(await build(bytes, pages, [
      st('bates', { prefix: 'NG', start: 100, digits: 5, range: { mode: 'custom', custom: '2-4' } }),
      st('hf', { header: ['', 'ID {bates}', ''], footer: ['', '', ''] }),
    ])));
    expect(out[0]).toEqual(['Body 1']);
    expect(out[1]).toEqual(expect.arrayContaining(['NG00100', 'ID NG00100']));
    expect(out[3]).toEqual(expect.arrayContaining(['NG00102']));
  });

  it('a printed or extracted part keeps the document numbering', async () => {
    const bytes = await source(3);
    const pages = pagesFor('a', 3);
    const out = texts(await items(await buildPdf(new Map([['a', bytes]]), [pages[2]], {
      stamps: { list: [st('pages')], total: 3, numbers: numbering(pages) },
    })));
    expect(out[0]).toContain('Page 3 of 3');
    const parts = await splitPdf(new Map([['a', bytes]]), pages, [[0], [1, 2]], 'x.pdf', { stamps: { list: [st('pages')], total: 3, numbers: numbering(pages) } });
    expect(texts(await items(parts[1].bytes))[0]).toContain('Page 2 of 3');
  });

  it('follows page rotation: upright on a turned page, at the bottom as shown', async () => {
    const bytes = await source(1);
    const fresh = pagesFor('a', 1);
    const pages = rotatePages(fresh, [fresh[0].key], 90);
    const pdf = await build(bytes, pages, [st('pages', { pos: 'bc' })]);
    const [p] = await items(pdf);
    const num = p.find((i) => i.str === 'Page 1 of 1');
    // Shown turned 90° clockwise, the view's bottom edge is the page's right edge and the text runs up the page.
    expect(num.a).toBe(90);
    expect(num.x).toBeGreaterThan(580);
    expect(num.x).toBeLessThan(595);
    expect(num.y).toBeGreaterThan(250);
    expect(num.y).toBeLessThan(400);
  });

  it('follows a rotation the file already had', async () => {
    const d = await PDFDocument.load(await source(1));
    d.getPage(0).setRotation(degrees(180));
    const bytes = new Uint8Array(await d.save());
    const [p] = await items(await build(bytes, pagesFor('a', 1), [st('pages', { pos: 'tl' })]));
    const num = p.find((i) => i.str === 'Page 1 of 1');
    expect(Math.abs(num.a)).toBe(180);
    expect(num.y).toBeLessThan(60); // the top as shown is the page's bottom
  });

  it('watermark behind goes before the page content, over goes after; opacity is set', async () => {
    const bytes = await source(1);
    const pages = pagesFor('a', 1);
    const read = async (layer) => (await items(await build(bytes, pages, [st('watermark', { text: 'DRAFT', layer })])))[0].map((i) => i.str);
    expect(await read('behind')).toEqual(['DRAFT', 'Body 1']);
    expect(await read('over')).toEqual(['Body 1', 'DRAFT']);
    const doc = await PDFDocument.load(await build(bytes, pages, [st('watermark', { text: 'DRAFT', opacity: 0.3 })]));
    expect(doc.getPage(0).node.Resources().get(PDFName.of('ExtGState'))).toBeTruthy();
  });

  it('stamps survive a redaction on the page, and non-Latin text prints as ?', async () => {
    const bytes = await source(1);
    let pages = pagesFor('a', 1);
    pages = addMark(pages, pages[0].key, removalMark('redact', 'box', [{ x: 190, y: 390, w: 100, h: 30 }]));
    const out = texts(await items(await buildPdf(new Map([['a', bytes]]), pages, {
      stamps: { list: [st('pages'), st('watermark', { text: 'Ω' })], total: 1 },
    })));
    expect(out[0]).toContain('Page 1 of 1');
    expect(out[0]).not.toContain('Body 1');
    expect(out[0]).toContain('?');
  });

  it('no stamps, no change to the page content', async () => {
    const bytes = await source(1);
    const out = texts(await items(await buildPdf(new Map([['a', bytes]]), pagesFor('a', 1), { stamps: { list: [], total: 1 } })));
    expect(out[0]).toEqual(['Body 1']);
  });
});
