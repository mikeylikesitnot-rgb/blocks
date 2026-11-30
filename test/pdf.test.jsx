import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';
import { unzipSync } from 'fflate';

// pdf.js needs a canvas and a worker; the workbench's drawing is stubbed and
// the PDF writing (pdf-lib) runs for real.
const saved = [];
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => {
    const doc = await PDFDocument.load(bytes);
    return { numPages: doc.getPageCount(), destroy: vi.fn() };
  }),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async (_doc, index) => index === 1),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(),
  saveFile: vi.fn((name, bytes, type) => saved.push({ name, bytes, type })),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  // A 612x792 page at the view's width, not rotated: PDF y grows upward, pixels downward.
  pageTextLines: vi.fn(async () => ({ lines: [], view: [0, 0, 612, 792] })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#1d1d1f', bg: '#ffffff' }))),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
}));

const { OverlayProvider } = await import('../src/index.js');
const {
  PdfWorkbench, buildPdf, splitPdf, zipFiles, pageCount, parseRanges, pagesFor, rotatePages,
  removePages, movePage, insertPages, selectedInOrder, baseName, pushHistory,
} = await import('../src/pdf/index.js');

afterEach(() => { cleanup(); saved.length = 0; });

// jsdom's File has no arrayBuffer(); browsers do.
if (!File.prototype.arrayBuffer) {
  File.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsArrayBuffer(this); });
  };
}

/** A PDF whose pages have different widths (100, 200, 300…) so order can be checked. */
async function makePdf(n, start = 100) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < n; i += 1) doc.addPage([start + i * 100, 500]);
  return doc.save();
}
const widths = async (bytes) => (await PDFDocument.load(bytes)).getPages().map((p) => p.getWidth());
const angles = async (bytes) => (await PDFDocument.load(bytes)).getPages().map((p) => p.getRotation().angle);

describe('page model', () => {
  it('rotates, removes, moves and inserts by key', () => {
    const pages = pagesFor('a', 3);
    expect(pages.map((p) => p.index)).toEqual([0, 1, 2]);
    const turned = rotatePages(pages, [pages[1].key], -90);
    expect(turned.map((p) => p.rotate)).toEqual([0, 270, 0]);
    expect(rotatePages(turned, [pages[1].key], 90)[1].rotate).toBe(0);
    expect(removePages(pages, [pages[0].key]).map((p) => p.index)).toEqual([1, 2]);
    expect(movePage(pages, 0, 2).map((p) => p.index)).toEqual([1, 2, 0]);
    expect(movePage(pages, 5, 0)).toBe(pages);
    const extra = pagesFor('b', 2);
    expect(insertPages(pages, 1, extra).map((p) => p.src)).toEqual(['a', 'b', 'b', 'a', 'a']);
    expect(selectedInOrder(pages, [pages[2].key, pages[0].key]).map((p) => p.index)).toEqual([0, 2]);
  });

  it('reads page ranges and explains bad ones', () => {
    expect(parseRanges('1-2, 3, 4-5', 5)).toEqual([[0, 1], [2], [3, 4]]);
    expect(parseRanges(' 2 - 3 ', 3)).toEqual([[1, 2]]);
    expect(() => parseRanges('', 3)).toThrow(/Type page ranges/);
    expect(() => parseRanges('1-9', 3)).toThrow(/outside pages 1-3/);
    expect(() => parseRanges('3-1', 3)).toThrow(/backwards/);
    expect(() => parseRanges('a', 3)).toThrow(/not a page/);
  });

  it('names files and caps the undo stack', () => {
    expect(baseName('Deal 2291.PDF')).toBe('Deal 2291');
    expect(baseName('')).toBe('document');
    let h = [];
    for (let i = 0; i < 40; i += 1) h = pushHistory(h, [i]);
    expect(h).toHaveLength(30);
    expect(h[0]).toEqual([10]);
  });
});

describe('pdf-lib writers', () => {
  it('builds pages in the new order with added rotation, across two files', async () => {
    const sources = new Map([['a', await makePdf(3)], ['b', await makePdf(2, 1000)]]);
    let pages = insertPages(pagesFor('a', 3), 1, pagesFor('b', 2));
    pages = rotatePages(pages, [pages[0].key], 90);
    pages = removePages(pages, [pages[4].key]);
    const out = await buildPdf(sources, pages);
    expect(await widths(out)).toEqual([100, 1000, 1100, 200]);
    expect(await angles(out)).toEqual([90, 0, 0, 0]);
  });

  it('adds to a rotation the page already had', async () => {
    const doc = await PDFDocument.create();
    const { degrees } = await import('pdf-lib');
    doc.addPage([100, 100]).setRotation(degrees(90));
    const sources = new Map([['a', await doc.save()]]);
    const out = await buildPdf(sources, [{ ...pagesFor('a', 1)[0], rotate: 270 }]);
    expect(await angles(out)).toEqual([0]);
  });

  it('splits by groups and zips the parts', async () => {
    const sources = new Map([['a', await makePdf(5)]]);
    const pages = pagesFor('a', 5);
    const parts = await splitPdf(sources, pages, parseRanges('1-2, 3, 4-5', 5), 'Deal.pdf');
    expect(parts.map((p) => p.name)).toEqual(['Deal p1-2.pdf', 'Deal p3.pdf', 'Deal p4-5.pdf']);
    expect(await widths(parts[2].bytes)).toEqual([400, 500]);
    const zip = unzipSync(zipFiles(parts));
    expect(Object.keys(zip)).toEqual(['Deal p1-2.pdf', 'Deal p3.pdf', 'Deal p4-5.pdf']);
    expect(await pageCount(zip['Deal p1-2.pdf'])).toBe(2);
  });

  it('refuses an empty page list', async () => {
    await expect(buildPdf(new Map(), [])).rejects.toThrow(/no pages/);
  });
});

describe('PdfWorkbench', () => {
  const open = async (n = 3) => {
    render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" /></OverlayProvider>);
    const input = document.querySelector('input[type=file]');
    const file = new File([await makePdf(n)], 'Deal 2291.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
    await screen.findByText(/^3 pages/);
    // Page tools live on the ribbon's Pages tab.
    fireEvent.click(screen.getByRole('tab', { name: 'Pages' }));
  };
  const download = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    return saved[0];
  };

  it('starts with a drop zone and opens a PDF', async () => {
    await open();
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
  });

  it('rotates and deletes the picked pages, undoes, and downloads the result', async () => {
    await open();
    const opts = () => screen.getAllByRole('option');
    fireEvent.click(opts()[1]);
    fireEvent.click(screen.getByRole('button', { name: /Rotate right/ }));
    fireEvent.click(opts()[2], { metaKey: true });
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(opts()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(opts()).toHaveLength(3);
    const file = await download();
    expect(file.name).toBe('Deal 2291.pdf');
    expect(await widths(file.bytes)).toEqual([100, 200, 300]);
    expect(await angles(file.bytes)).toEqual([0, 90, 0]);
  });

  it('moves the current page with the Move buttons and Alt+arrow', async () => {
    await open();
    fireEvent.click(screen.getAllByRole('option')[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Move page later' }));
    fireEvent.keyDown(screen.getAllByRole('option')[1], { key: 'ArrowRight', altKey: true });
    const file = await download();
    expect(await widths(file.bytes)).toEqual([200, 300, 100]);
  });

  it('keys work only inside the workbench, with Shift+arrows, Space and ⌘A', async () => {
    await open();
    const opts = () => screen.getAllByRole('option');
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(opts()).toHaveLength(3);
    fireEvent.keyDown(opts()[0], { key: 'ArrowDown', shiftKey: true });
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.keyDown(opts()[1], { key: ' ' });
    expect(screen.getByText('Page 2 of 3')).toBeTruthy();
    fireEvent.keyDown(opts()[1], { key: 'a', metaKey: true });
    expect(screen.getByText('3 selected')).toBeTruthy();
  });

  it('refuses to delete every page', async () => {
    await open();
    fireEvent.keyDown(screen.getAllByRole('option')[0], { key: 'a', metaKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(await screen.findByText(/needs at least one page/)).toBeTruthy();
  });

  it('keeps the open PDF when another file fails to open', async () => {
    await open();
    const input = document.querySelector('input[type=file]');
    const bad = new File([new Uint8Array([1, 2, 3])], 'broken.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(input, { target: { files: [bad] } }); });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.getByText(/^3 pages/)).toBeTruthy();
  });

  it('adds a second PDF after the current page', async () => {
    await open();
    const add = document.querySelectorAll('input[type=file]')[1];
    const extra = new File([await makePdf(2, 1000)], 'Credit app.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(add, { target: { files: [extra] } }); });
    await screen.findByText(/\+ 1 more · 5 pages/);
    const file = await download();
    expect(await widths(file.bytes)).toEqual([100, 1000, 1100, 200, 300]);
  });

  it('extracts the picked pages in document order', async () => {
    await open();
    fireEvent.click(screen.getAllByRole('option')[2]);
    fireEvent.click(screen.getAllByRole('option')[0], { metaKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Extract' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].name).toBe('Deal 2291 pages.pdf');
    expect(await widths(saved[0].bytes)).toEqual([100, 300]);
  });

  it('splits by typed ranges and shows range errors', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    fireEvent.click(screen.getByLabelText(/By ranges/));
    const box = screen.getByLabelText('Ranges');
    fireEvent.change(box, { target: { value: '1-7' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Split' }).at(-1));
    expect(await screen.findByText(/outside pages 1-3/)).toBeTruthy();
    fireEvent.change(box, { target: { value: '1, 2-3' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Split' }).at(-1));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].name).toBe('Deal 2291 split.zip');
    expect(Object.keys(unzipSync(saved[0].bytes))).toEqual(['Deal 2291 p1.pdf', 'Deal 2291 p2-3.pdf']);
  });

  it('compress shows the new size before downloading', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Compress' }));
    expect(await screen.findByText(/Redraw 1 scanned page at 150 dpi/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check size' }));
    await waitFor(() => expect(document.querySelector('.mk-pdf-size')).toBeTruthy());
    fireEvent.click(screen.getAllByRole('button', { name: 'Download' }).at(-1));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].name).toBe('Deal 2291 compressed.pdf');
    expect(await pageCount(saved[0].bytes)).toBe(3);
  });
});
