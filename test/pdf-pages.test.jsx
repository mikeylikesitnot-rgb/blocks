import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';

// PH-232: Combine and page tools in the workbench. pdf.js is stubbed (each "document" knows its page sizes);
// the in-memory store stands in for IndexedDB.
const saved = [];
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => {
    const d = await PDFDocument.load(bytes);
    const sizes = d.getPages().map((p) => [p.getWidth(), p.getHeight()]);
    return { numPages: sizes.length, sizes, destroy: vi.fn(), getOutline: vi.fn(async () => []) };
  }),
  pageGeometry: vi.fn(async (doc, i) => ({ view: [0, 0, ...doc.sizes[i]], rotate: 0 })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async () => false),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(),
  saveFile: vi.fn((name, bytes, type) => saved.push({ name, bytes, type })),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  pageImages: vi.fn(async () => []),
  pageTextLines: vi.fn(async () => ({ lines: [], view: [0, 0, 612, 792] })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#1d1d1f', bg: '#ffffff' }))),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
}));

if (!window.PointerEvent) {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; this.pointerType = init.pointerType ?? 'mouse'; }
  };
}
if (!File.prototype.arrayBuffer) {
  File.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsArrayBuffer(this); });
  };
}

const { OverlayProvider } = await import('../src/index.js');
const { PdfWorkbench, memoryPdfStore } = await import('../src/pdf/index.js');

afterEach(() => { cleanup(); saved.length = 0; });

async function makePdf(n, w = 612, h = 792) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < n; i += 1) doc.addPage([w, h]);
  return doc.save();
}
const pdfFile = async (name, n, w, h) => new File([await makePdf(n, w, h)], name, { type: 'application/pdf' });
const mount = (store = false) => render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" store={store} /></OverlayProvider>);
async function openFile(name = 'Deal.pdf', n = 3) {
  const file = await pdfFile(name, n);
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(new RegExp(`^${n} pages?`));
}
const pagesTool = (name) => {
  fireEvent.click(screen.getByRole('tab', { name: 'Pages' }));
  fireEvent.click(within(screen.getByRole('toolbar', { name: 'Pages tools' })).getByRole('button', { name }));
};
const dialog = () => screen.getByRole('dialog');
const count = (n) => waitFor(() => expect(document.querySelector('.mk-pdf-file')?.textContent).toMatch(new RegExp(`(^|· )${n} pages?\\b`)));
const download = async () => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
  await waitFor(() => expect(saved.length).toBe(1));
  return PDFDocument.load(saved[0].bytes);
};
const sizes = (doc) => doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
const dropIn = async (input, files) => { await act(async () => { fireEvent.change(input, { target: { files } }); }); };

describe('PH-232 Combine', () => {
  it('lists files with pages and size, reorders with ↑/↓, removes, and combines them in that order', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Combine files…' }));
    const dlg = dialog();
    await dropIn(dlg.querySelector('input[type=file]'), [await pdfFile('A.pdf', 1, 300, 400), await pdfFile('B.pdf', 2, 500, 500), await pdfFile('C.pdf', 1, 612, 792)]);
    await within(dlg).findByText(/^3 files/);
    await waitFor(() => expect(within(dlg).getByText(/^2 pages ·/)).toBeTruthy());
    const names = () => [...dlg.querySelectorAll('.mk-pdf-combine-name b')].map((b) => b.textContent);
    expect(names()).toEqual(['A.pdf', 'B.pdf', 'C.pdf']);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Move A.pdf down' }));
    expect(names()).toEqual(['B.pdf', 'A.pdf', 'C.pdf']);
    // Focus stays on the moved file's button, so it can be moved again from the keyboard.
    expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: 'Move A.pdf down' }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Move C.pdf up' }));
    expect(names()).toEqual(['B.pdf', 'C.pdf', 'A.pdf']);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Remove A.pdf' }));
    expect(names()).toEqual(['B.pdf', 'C.pdf']);
    expect(within(dlg).getByText(/2 files · 3 pages/)).toBeTruthy();
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: 'Combine' })); });
    await count(3);
    const out = await download();
    expect(sizes(out)).toEqual([[500, 500], [500, 500], [612, 792]]);
  });

  it('with a document open, Combine asks: replace it, or add the files after the current page (undoable)', async () => {
    mount();
    await openFile('Deal.pdf', 2);
    pagesTool('Combine');
    const dlg = dialog();
    expect(within(dlg).getByRole('radio', { name: /Replace the open document/ }).checked).toBe(true);
    await dropIn(dlg.querySelector('input[type=file]'), [await pdfFile('X.pdf', 2, 300, 300)]);
    await within(dlg).findByText(/^2 pages ·/);
    fireEvent.click(within(dlg).getByRole('radio', { name: /Add after page 1/ }));
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: 'Add after page 1' })); });
    await count(4);
    expect(screen.getByText(/1 file combined · 2 pages added after page 1/)).toBeTruthy();
    const out = await download();
    expect(sizes(out)).toEqual([[612, 792], [300, 300], [300, 300], [612, 792]]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await count(2);
  });
});

describe('PH-232 page tools', () => {
  it('inserts a blank Letter / A4 / same-size page before or after, kept like any file, and Undo takes it away', async () => {
    const store = memoryPdfStore();
    mount(store);
    await openFile('Deal.pdf', 2);
    pagesTool('Blank page');
    fireEvent.click(within(dialog()).getByRole('radio', { name: /A4/ }));
    fireEvent.click(within(dialog()).getByRole('radio', { name: /Before page 1/ }));
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Insert' })); });
    await count(3);
    expect(screen.getByText(/Blank page inserted as page 1/)).toBeTruthy();
    // The blank file is kept in the browser with the document.
    await waitFor(async () => expect((await store.list())[0]?.files).toBe(2), { timeout: 2000 });
    pagesTool('Blank page');
    fireEvent.click(within(dialog()).getByRole('radio', { name: /Letter/ }));
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Insert' })); }); // after page 1
    await count(4);
    const out = await download();
    expect(sizes(out)).toEqual([[595, 842], [612, 792], [612, 792], [612, 792]]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await count(3);
  });

  it('duplicates the picked page with its marks, and the thumbnail ⋯ menu (right-click, keyboard) reaches the page tools', async () => {
    mount();
    await openFile('Deal.pdf', 2);
    // A text mark on page 1.
    fireEvent.click(screen.getByRole('tab', { name: 'Home' }));
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Home tools' })).getByRole('button', { name: 'Date' }));
    const layer = await waitFor(() => { const l = document.querySelector('.mk-pdf-layer'); if (!l) throw new Error('no layer'); return l; });
    fireEvent.pointerDown(layer, { clientX: 50, clientY: 50 });
    await waitFor(() => expect(document.querySelector('.mk-pdf-file').textContent).toMatch(/· 1 mark\b/));
    pagesTool('Duplicate');
    await count(3);
    expect(document.querySelector('.mk-pdf-file').textContent).toMatch(/· 2 marks/);
    expect(screen.getByText(/1 page duplicated/)).toBeTruthy();
    // Right-click a thumbnail: its menu opens with the page tools.
    const thumb = document.querySelector('[data-mk-pdf-pos="2"]');
    await act(async () => { fireEvent.contextMenu(thumb); await new Promise((r) => { setTimeout(r, 10); }); });
    const menu = await screen.findByRole('menu');
    for (const label of ['Insert blank page…', 'Duplicate page 3', 'Replace page 3…', 'Crop…', 'Resize…', 'Delete page 3']) {
      expect(within(menu).getByRole('menuitem', { name: label })).toBeTruthy();
    }
    await act(async () => { fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete page 3' })); });
    await count(2);
    // The context-menu key on the focused page opens it too.
    const first = document.querySelector('[data-mk-pdf-pos="0"]');
    first.focus();
    await act(async () => { fireEvent.keyDown(first, { key: 'ContextMenu' }); await new Promise((r) => { setTimeout(r, 10); }); });
    expect(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Duplicate page 1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await count(3);
  });

  it('replaces the picked page with a page from another file, in place; its marks go (with a toast) and Undo brings them back', async () => {
    mount();
    await openFile('Deal.pdf', 3);
    fireEvent.click(screen.getByRole('tab', { name: 'Home' }));
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Home tools' })).getByRole('button', { name: 'Date' }));
    const layer = await waitFor(() => { const l = document.querySelector('.mk-pdf-layer'); if (!l) throw new Error('no layer'); return l; });
    fireEvent.pointerDown(layer, { clientX: 50, clientY: 50 });
    await waitFor(() => expect(document.querySelector('.mk-pdf-file').textContent).toMatch(/· 1 mark\b/));
    pagesTool('Replace');
    const dlg = dialog();
    await dropIn(dlg.querySelector('input[type=file]'), [await pdfFile('New.pdf', 2, 400, 400)]);
    await within(dlg).findByText(/1 of 2 pages picked/);
    fireEvent.click(within(dlg).getByRole('checkbox', { name: /Page 2/ }));
    fireEvent.click(within(dlg).getByRole('checkbox', { name: /Page 1/ }));
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: 'Replace with 1 page' })); });
    await screen.findByText(/1 page replaced · 1 mark on it dropped/);
    expect(document.querySelector('.mk-pdf-file').textContent).not.toMatch(/mark/);
    const out = await download();
    expect(sizes(out)).toEqual([[400, 400], [612, 792], [612, 792]]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(document.querySelector('.mk-pdf-file').textContent).toMatch(/· 1 mark\b/));
  });

  it('resizes all pages to Letter (scaled to fit) and crops a box onto every page, each one undo step', async () => {
    mount();
    const file = await pdfFile('Small.pdf', 2, 300, 400);
    await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
    await count(2);
    pagesTool('Resize');
    fireEvent.click(within(dialog()).getByRole('radio', { name: /All pages/ }));
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Resize' })); });
    await screen.findByText(/2 pages resized to Letter/);
    let out = await download();
    expect(sizes(out)).toEqual([[612, 792], [612, 792]]);
    saved.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    // Crop: draw a box (top half) on page 1 and apply it to all pages.
    pagesTool('Crop');
    const crop = await waitFor(() => { const c = document.querySelector('[data-mk-crop]'); if (!c) throw new Error('no crop layer'); return c; });
    crop.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 400, right: 300, bottom: 400 });
    fireEvent.pointerDown(crop, { clientX: 0, clientY: 0 });
    fireEvent.pointerMove(crop, { clientX: 300, clientY: 200 });
    fireEvent.pointerUp(crop, { clientX: 300, clientY: 200 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'All pages' })); });
    await screen.findByText(/Cropped 2 pages/);
    out = await download();
    expect(out.getPages().map((p) => { const b = p.getCropBox(); return [b.x, b.y, b.width, b.height]; })).toEqual([[0, 200, 300, 200], [0, 200, 300, 200]]);
    // The kept part shows as the thumbnail and the page (cropped tag).
    expect(screen.getAllByText(/· cropped/).length).toBe(2);
  });

  it('crop "Picked pages" crops the picked pages wherever the box was drawn; ribbon Duplicate copies the picked pages', async () => {
    mount();
    await openFile('Deal.pdf', 4);
    fireEvent.click(document.querySelector('[data-mk-pdf-pos="2"]'), { metaKey: true });
    fireEvent.click(document.querySelector('[data-mk-pdf-pos="3"]'), { metaKey: true });
    pagesTool('Crop');
    const crop = await waitFor(() => { const c = document.querySelector('[data-mk-crop]'); if (!c) throw new Error('no crop layer'); return c; });
    crop.getBoundingClientRect = () => ({ left: 0, top: 0, width: 612, height: 792, right: 612, bottom: 792 });
    fireEvent.pointerDown(crop, { clientX: 0, clientY: 0 });
    fireEvent.pointerMove(crop, { clientX: 612, clientY: 396 });
    fireEvent.pointerUp(crop, { clientX: 612, clientY: 396 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Picked pages \(3\)/ })); });
    await screen.findByText(/Cropped 3 pages/);
    pagesTool('Duplicate');
    await count(7);
    expect(screen.getByText(/3 pages duplicated/)).toBeTruthy();
  });
});
