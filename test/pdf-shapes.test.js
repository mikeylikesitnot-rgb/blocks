import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFArray, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { buildPdf } from '../src/pdf/ops.js';
import { pagesFor, rotatePages } from '../src/pdf/model.js';
import { addMark, shiftMark } from '../src/pdf/marks.js';
import {
  arrowHead, calloutAnchor, calloutHeight, drawableMark, helveticaWidth, lineBounds, resizeRect, snap45, squareFrom, wrapText, CALLOUT_PAD, LINE_HEIGHT,
} from '../src/pdf/shapes.js';
import { commentGroups, kindCounts, markDate, markName, markSnippet, withCreated } from '../src/pdf/comments.js';

// PH-229: shapes (geometry, PDF output) and the Comments panel's list.
async function ops(bytes, i = 0) {
  const doc = await PDFDocument.load(bytes);
  const c = doc.getPage(i).node.Contents();
  if (!c) return '';
  const refs = c instanceof PDFArray ? c.asArray() : [doc.getPage(i).node.get(PDFName.of('Contents'))];
  return refs.map((r) => { const st = doc.context.lookup(r); return Buffer.from(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents()).toString('latin1'); }).join('');
}
const hex = (s) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();
const box = (x, y, w, h) => ({ x, y, w, h });
const blank = async (n = 1) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i += 1) d.addPage([612, 792]); return d.save(); };
const shape = (id, s, extra) => ({ id, type: 'shape', shape: s, color: '#c4161c', width: 2, fill: null, fillOpacity: 1, rot: 0, ...extra });

describe('shape geometry', () => {
  it('Shift makes squares and 45° lines', () => {
    expect(squareFrom([10, 10], [40, 20])).toEqual([40, 40]);
    expect(squareFrom([10, 10], [0, 30])).toEqual([-10, 30]);
    const [x, y] = snap45([0, 0], [100, 10]);
    expect(y).toBeCloseTo(0, 3);
    expect(x).toBeCloseTo(Math.hypot(100, 10), 3);
    const d = snap45([0, 0], [50, 45]);
    expect(d[0]).toBeCloseTo(d[1], 3);
  });

  it('arrow heads point at the end and the shaft stops short of the tip', () => {
    const { end, head } = arrowHead([0, 0], [100, 0], 2);
    expect(head[0]).toEqual([100, 0]);
    expect(end[0]).toBeLessThan(100);
    expect(head[1][1]).toBeCloseTo(-head[2][1], 6);
    const b = lineBounds([[0, 0], [100, 0]], 2, true);
    expect(b.h).toBeGreaterThan(2);
    expect(b.x).toBeLessThan(0);
  });

  it('a callout leader leaves the box edge toward the tip, none when the tip is inside', () => {
    const b = box(100, 100, 100, 40);
    expect(calloutAnchor(b, [150, 120])).toBeNull();
    expect(calloutAnchor(b, [150, 0])).toEqual([150, 100]);
    const left = calloutAnchor(b, [0, 120]);
    expect(left).toEqual([100, 120]);
  });

  it('wraps words to the width and splits a word that is too long', () => {
    const w = (s) => s.length * 10; // 10 per letter
    expect(wrapText('one two three', 75, w)).toEqual(['one two', 'three']);
    expect(wrapText('abcdefghij', 40, w)).toEqual(['abcd', 'efgh', 'ij']);
    expect(wrapText('a\n\nb', 100, w)).toEqual(['a', '', 'b']);
    expect(calloutHeight('one two three', 10, 75 + CALLOUT_PAD * 2, w)).toBeCloseTo(2 * 10 * LINE_HEIGHT + CALLOUT_PAD * 2);
  });

  it('resizes by any of the 8 handles, flips past the far edge, and Shift keeps the proportions on a corner', () => {
    const r = { left: 10, top: 10, width: 100, height: 50 };
    expect(resizeRect(r, 'e', 20, 99)).toEqual({ left: 10, top: 10, width: 120, height: 50 });
    expect(resizeRect(r, 'n', 99, -10)).toEqual({ left: 10, top: 0, width: 100, height: 60 });
    expect(resizeRect(r, 'nw', 10, 10)).toEqual({ left: 20, top: 20, width: 90, height: 40 });
    expect(resizeRect(r, 'w', 150, 0)).toEqual({ left: 110, top: 10, width: 50, height: 50 });
    const k = resizeRect(r, 'se', 100, 0, { keepRatio: true });
    expect(k.width / k.height).toBeCloseTo(2, 6);
    expect(k.width).toBe(200);
  });

  it('measures with the PDF font (what the download wraps by) and checks kept shapes before drawing them', () => {
    expect(helveticaWidth('Sign here', 12)).toBeCloseTo(51.36, 2);
    expect(helveticaWidth('a😀', 10)).toBeCloseTo(helveticaWidth('a?', 10), 6);
    expect(drawableMark({ id: 'm1', type: 'note', box: box(0, 0, 1, 1) })).toBe(true);
    expect(drawableMark(shape('m2', 'rect', { box: box(0, 0, 10, 10) }))).toBe(true);
    expect(drawableMark(shape('m3', 'line', { box: box(0, 0, 10, 10) }))).toBe(false); // no ends
    expect(drawableMark(shape('m4', 'arrow', { box: box(0, 0, 10, 10), pts: [[0, 0], [1, 'x']] }))).toBe(false);
    expect(drawableMark(shape('m5', 'oval', { box: { x: 0, y: 0, w: null, h: 1 } }))).toBe(false);
    expect(drawableMark(shape('m6', 'callout', { box: box(0, 0, 10, 10), tip: [1, 2] }))).toBe(true);
    expect(drawableMark(null)).toBe(false);
  });

  it('moving a shape moves its line ends and callout tip', () => {
    const m = shiftMark(shape('a', 'arrow', { pts: [[0, 0], [10, 10]], box: box(0, 0, 10, 10) }), 5, -5);
    expect(m.pts).toEqual([[5, -5], [15, 5]]);
    const c = shiftMark(shape('c', 'callout', { tip: [1, 2], box: box(0, 0, 10, 10) }), 1, 1);
    expect(c.tip).toEqual([2, 3]);
    expect(c.box).toEqual(box(1, 1, 10, 10));
  });
});

describe('shapes in the download', () => {
  it('draws every shape as vector paths in the page (no annotations), fill and opacity too', async () => {
    const sources = new Map([['a', await blank()]]);
    let pages = pagesFor('a', 1);
    const k = pages[0].key;
    pages = addMark(pages, k, shape('1', 'rect', { box: box(50, 600, 120, 80), fill: '#ffd60a', fillOpacity: 0.5 }));
    pages = addMark(pages, k, shape('2', 'oval', { box: box(250, 600, 100, 100), color: '#0b2a6b' }));
    pages = addMark(pages, k, shape('3', 'line', { pts: [[50, 500], [300, 500]], box: lineBounds([[50, 500], [300, 500]]) }));
    pages = addMark(pages, k, shape('4', 'arrow', { pts: [[50, 450], [300, 400]], box: lineBounds([[50, 450], [300, 400]], 2, true), width: 4 }));
    pages = addMark(pages, k, shape('5', 'callout', { box: box(350, 300, 150, 40), tip: [300, 250], text: 'Sign here please', size: 12 }));
    const out = await buildPdf(sources, pages);
    const content = await ops(out);
    expect(content).toMatch(/0\.7686\d* 0\.0862\d* 0\.1098\d* RG/); // the red stroke
    expect(content).toMatch(/0\.0431\d* 0\.1647\d* 0\.4196\d* RG/); // the oval's blue
    expect(content).toMatch(/\/GS-?\d+ gs/); // the rectangle's 50% fill
    expect(content).toMatch(/ c\n/); // the oval's curves
    expect(content).toMatch(/\n4 w\n/); // the arrow's width
    expect(content).toContain(hex('Sign here please'));
    expect((content.match(/\nB\n/g) || []).length).toBeGreaterThanOrEqual(1); // filled and stroked rectangle
    const doc = await PDFDocument.load(out);
    expect(doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
  });

  it('a callout keeps its text upright on a turned page and wraps it in the box', async () => {
    const sources = new Map([['a', await blank()]]);
    let pages = rotatePages(pagesFor('a', 1), [pagesFor('a', 1)[0].key], 90);
    pages = addMark(pages, pages[0].key, shape('c', 'callout', { rot: 90, box: box(300, 300, 40, 90), tip: [250, 250], text: 'one two three four five', size: 12 }));
    const content = await ops(await buildPdf(sources, pages));
    // Text drawn turned 90°: the text matrix is [0 1 -1 0 …].
    expect(content).toMatch(/\n[\d.e-]+ 1 -1 [\d.e-]+ [\d.]+ [\d.]+ Tm/);
    expect((content.match(/ Tj/g) || []).length).toBeGreaterThan(1);
  });
});

describe('Comments panel list', () => {
  const pagesWith = () => {
    let pages = pagesFor('a', 3);
    pages = addMark(pages, pages[0].key, { id: 'n', type: 'note', text: 'Check the VIN', box: box(0, 0, 20, 20), created: Date.UTC(2026, 10, 30, 15, 4) });
    pages = addMark(pages, pages[0].key, { id: 'h', type: 'markup', style: 'ul', text: 'WBANW135', rects: [], box: box(0, 0, 1, 1) });
    pages = addMark(pages, pages[2].key, shape('s', 'callout', { text: 'Initial', box: box(0, 0, 1, 1) }));
    pages = addMark(pages, pages[2].key, { id: 'r', type: 'remove', mode: 'redact', text: 'SSN 123', rects: [], box: box(0, 0, 1, 1) });
    pages = addMark(pages, pages[2].key, { id: 'i', type: 'image', kind: 'initials', src: '', box: box(0, 0, 1, 1) });
    return pages;
  };

  it('groups every mark by page with its name and words, and filters by type', () => {
    const pages = pagesWith();
    const all = commentGroups(pages);
    expect(all.map((g) => g.pageIndex)).toEqual([0, 2]);
    expect(all[0].marks.map((m) => [m.name, m.text])).toEqual([['Note', 'Check the VIN'], ['Underline', 'WBANW135']]);
    expect(all[1].marks.map((m) => m.name)).toEqual(['Callout', 'Redaction', 'Initials']);
    expect(commentGroups(pages, 'shape')).toEqual([expect.objectContaining({ pageIndex: 2, marks: [expect.objectContaining({ id: 's' })] })]);
    expect(kindCounts(pages)).toEqual({ all: 5, note: 1, markup: 1, shape: 1, remove: 1, image: 1 });
  });

  it('dates new marks and leaves older ones without', () => {
    expect(withCreated({ id: 'x' }, 5).created).toBe(5);
    expect(withCreated({ id: 'x', created: 3 }, 5).created).toBe(3);
    expect(markDate(null)).toBe('');
    expect(markDate(Date.UTC(2026, 10, 30, 15, 4), new Date(Date.UTC(2026, 11, 1)))).toMatch(/^Nov 30, \d{1,2}:04 [AP]M$/);
    expect(markDate(Date.UTC(2025, 0, 2, 12), new Date(Date.UTC(2026, 11, 1)))).toMatch(/2025/);
  });

  it('names and snippets', () => {
    expect(markName({ type: 'remove', mode: 'delete' })).toBe('Deletion');
    expect(markName(shape('a', 'arrow'))).toBe('Arrow');
    expect(markSnippet({ type: 'edit', orig: 'Old', text: 'New' })).toBe('Old → New');
    expect(markSnippet({ type: 'stamp', label: 'PAID', date: 'Nov 30, 2026' })).toBe('PAID · Nov 30, 2026');
    expect(markSnippet({ type: 'note', text: 'x'.repeat(200) })).toHaveLength(120);
  });
});
