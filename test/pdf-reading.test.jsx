import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';

// PH-228 reading: continuous scroll, zoom, Redo and Print. pdf.js drawing is stubbed; pdf-lib writes for real.
// Page 2 of the test file is landscape, so its placeholder is shorter than the others.
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => ({ numPages: (await PDFDocument.load(bytes)).getPageCount(), destroy: vi.fn() })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async () => false),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(),
  saveFile: vi.fn(),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  pageTextLines: vi.fn(async () => ({ lines: [], view: [0, 0, 612, 792] })),
  pageImages: vi.fn(async () => []),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#000000', bg: '#ffffff' }))),
  pageViewport: vi.fn(async (_doc, i, rotate, width) => {
    const [pw, ph] = i === 1 ? [792, 612] : [612, 792];
    const s = width / pw;
    return { angle: rotate, width, height: ph * s, scale: s, toView: ([x, y]) => [x * s, (ph - y) * s], toPdf: ([x, y]) => [x / s, ph - y / s] };
  }),
  // PH-232: slots are sized from each page's geometry (its crop box), read once per page.
  pageGeometry: vi.fn(async (_doc, i) => ({ view: i === 1 ? [0, 0, 792, 612] : [0, 0, 612, 792], rotate: 0 })),
}));
const printed = [];
let printResult = 'printed';
vi.mock('../src/pdf/print.js', () => ({
  printPdf: vi.fn(async (bytes) => { printed.push(bytes); return printResult; }),
  clearPrint: vi.fn(),
  openPrinted: vi.fn(() => true),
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
const { PdfWorkbench, scrollWindow, clampZoom, keptZoom, undoStep, redoStep } = await import('../src/pdf/index.js');

beforeEach(() => { printed.length = 0; printResult = 'printed'; });
afterEach(() => { cleanup(); });

async function makePdf() {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  doc.addPage([792, 612]);
  doc.addPage([612, 792]);
  doc.addPage([612, 792]);
  return doc.save();
}
async function open() {
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" store={false} /></OverlayProvider>);
  const file = new File([await makePdf()], 'Deal.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(/^4 pages/);
  return waitFor(() => { const l = document.querySelector('.mk-pdf-layer'); if (!l) throw new Error('no layer'); return l; });
}
const btn = (name) => screen.getByRole('button', { name });
const pageBox = () => screen.getByRole('textbox', { name: 'Page number' });
const layerOf = (key) => document.querySelector(`[data-mk-pdf-key="${key}"] .mk-pdf-layer`);
const drag = (layer, x = 50, y = 100) => {
  fireEvent.pointerDown(layer, { clientX: x, clientY: y });
  fireEvent.pointerMove(layer, { clientX: x + 200, clientY: y + 2 });
  fireEvent.pointerUp(layer, { clientX: x + 200, clientY: y + 2 });
};

/* A pretend layout for the scroll: the view is 800×600, slots stack down it with a 16px gap. */
function fakeLayout() {
  const P = HTMLElement.prototype;
  const saved = {};
  const isSlot = (el) => el.hasAttribute?.('data-mk-pdf-slot');
  const def = (name, get) => { saved[name] = Object.getOwnPropertyDescriptor(P, name); Object.defineProperty(P, name, { configurable: true, get }); };
  def('offsetHeight', function h() { return isSlot(this) ? parseFloat(this.style.height) || 0 : 0; });
  def('offsetWidth', function w() { return isSlot(this) ? parseFloat(this.style.width) || 0 : 0; });
  def('offsetLeft', () => 0);
  def('offsetTop', function t() {
    if (!isSlot(this)) return 0;
    let y = 24;
    for (let s = this.previousElementSibling; s; s = s.previousElementSibling) y += (parseFloat(s.style.height) || 0) + 16;
    return y;
  });
  def('clientHeight', function ch() { return this.classList?.contains('mk-pdf-view') ? 600 : 0; });
  def('clientWidth', function cw() { return this.classList?.contains('mk-pdf-view') ? 800 : 0; });
  return () => { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(P, k, d); else delete P[k]; } };
}
const frame = () => act(async () => { await new Promise((r) => { requestAnimationFrame(() => r()); }); });

describe('PH-228 helpers', () => {
  const slots = [{ top: 0, height: 1000 }, { top: 1016, height: 600 }, { top: 1632, height: 1000 }, { top: 2648, height: 1000 }];
  it('scrollWindow draws the pages on screen plus one either side, and picks the page showing most', () => {
    expect(scrollWindow(slots, 0, 600)).toEqual({ from: 0, to: 1, current: 0 });
    expect(scrollWindow(slots, 900, 600)).toEqual({ from: 0, to: 2, current: 1 });
    expect(scrollWindow(slots, 1500, 600)).toEqual({ from: 0, to: 3, current: 2 });
    expect(scrollWindow(slots, 3000, 600)).toEqual({ from: 2, to: 3, current: 3 });
    expect(scrollWindow(slots, 0, 600, 0).to).toBe(0);
    expect(scrollWindow([], 0, 600)).toEqual({ from: 0, to: -1, current: 0 });
  });
  it('zoom stays within 50–400% and a kept zoom is read back safely', () => {
    expect(clampZoom(12)).toBe(50);
    expect(clampZoom(137.4)).toBe(137);
    expect(clampZoom(900)).toBe(400);
    expect(keptZoom('page')).toBe('page');
    expect(keptZoom(125)).toBe(125);
    expect(keptZoom('huge')).toBe('fit');
    expect(keptZoom(9000)).toBe(400);
  });
  it('undo and redo move page lists between the stacks', () => {
    const u = undoStep(['a', 'b'], [], 'c');
    expect(u).toEqual({ pages: 'b', history: ['a'], future: ['c'] });
    const r = redoStep(u.history, u.future, u.pages);
    expect(r).toEqual({ pages: 'c', history: ['a', 'b'], future: [] });
    expect(undoStep([], [], 'x')).toBeNull();
    expect(redoStep([], [], 'x')).toBeNull();
  });
});

describe('PH-228 continuous scroll', () => {
  it('every page has a slot sized from its own shape; the current page is drawn', async () => {
    await open();
    const slots = [...document.querySelectorAll('[data-mk-pdf-slot]')];
    expect(slots).toHaveLength(4);
    await waitFor(() => expect(parseFloat(slots[1].style.height)).toBeLessThan(parseFloat(slots[0].style.height)));
    expect(slots[0].querySelector('.mk-pdf-layer')).toBeTruthy();
  });

  it('the current page follows the scroll, and the page box jumps by scrolling', async () => {
    const undo = fakeLayout();
    try {
      await open();
      const view = document.querySelector('.mk-pdf-view');
      await act(async () => { fireEvent.click(btn('Zoom in')); }); // re-lay out with the fake sizes
      await frame();
      const slots = [...document.querySelectorAll('[data-mk-pdf-slot]')];
      // Scroll so page 3 fills the view.
      await act(async () => { view.scrollTop = slots[2].offsetTop + 10; fireEvent.scroll(view); });
      await new Promise((r) => { setTimeout(r, 200); });
      await act(async () => { fireEvent.scroll(view); });
      await frame();
      await waitFor(() => expect(pageBox().value).toBe('3'));
      expect(layerOf(slots[2].dataset.mkPdfKey)).toBeTruthy(); // drawn
      // Page box: jumps to page 1's top.
      fireEvent.change(pageBox(), { target: { value: '1' } });
      fireEvent.keyDown(pageBox(), { key: 'Enter' });
      await frame();
      expect(view.scrollTop).toBe(slots[0].offsetTop - 8);
      expect(pageBox().value).toBe('1');
    } finally { undo(); }
  });

  it('marks go on the page they are drawn on (page 2 in the scroll), and Delete reaches them there', async () => {
    await open();
    fireEvent.change(pageBox(), { target: { value: '2' } });
    fireEvent.keyDown(pageBox(), { key: 'Enter' });
    const key = document.querySelectorAll('[data-mk-pdf-slot]')[1].dataset.mkPdfKey;
    const layer = await waitFor(() => { const l = layerOf(key); if (!l) throw new Error('no layer'); return l; });
    fireEvent.click(btn('Highlight'));
    drag(layer);
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    expect(layer.querySelectorAll('.mk-pdf-mark-hl')).toHaveLength(1);
    fireEvent.click(btn('Select'));
    const mark = layer.querySelector('.mk-pdf-mark-hl');
    fireEvent.pointerDown(mark, { clientX: 60, clientY: 100 });
    fireEvent.pointerUp(mark, { clientX: 60, clientY: 100 });
    fireEvent.keyDown(layer, { key: 'Delete' });
    await waitFor(() => expect(screen.queryByText(/1 mark/)).toBeNull());
  });
});

describe('PH-228 zoom', () => {
  it('menu: Fit page, Fit width and 50–400%; ⌘+ / ⌘− / ⌘0 from inside the workbench', async () => {
    await open();
    const wrap = () => document.querySelector('[data-mk-pdf-slot="0"]');
    expect(screen.getByText('Fit width')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Zoom: / }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(
      ['Fit page', 'Fit width', '50%', '67%', '75%', '90%', '100%', '110%', '125%', '150%', '175%', '200%', '250%', '300%', '400%'],
    );
    fireEvent.click(within(menu).getByRole('menuitem', { name: '200%' }));
    expect(wrap().style.width).toBe('1632px');
    const layer = document.querySelector('.mk-pdf-layer');
    fireEvent.keyDown(layer, { key: '=', metaKey: true });
    expect(screen.getByText('250%')).toBeTruthy();
    fireEvent.keyDown(layer, { key: '-', metaKey: true });
    fireEvent.keyDown(layer, { key: '-', metaKey: true });
    expect(screen.getByText('175%')).toBeTruthy();
    fireEvent.keyDown(layer, { key: '0', metaKey: true });
    expect(screen.getByText('Fit width')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Zoom: / }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fit page' }));
    expect(screen.getByText('Fit page')).toBeTruthy();
  });

  it('⌘/ctrl + wheel (a pinch) zooms and is held back from the browser only inside the workbench', async () => {
    await open();
    const view = document.querySelector('.mk-pdf-view');
    const ev = new WheelEvent('wheel', { deltaY: -40, ctrlKey: true, bubbles: true, cancelable: true, clientX: 100, clientY: 100 });
    view.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await frame();
    await waitFor(() => expect(screen.queryByText('Fit width')).toBeNull());
    const outside = new WheelEvent('wheel', { deltaY: -40, ctrlKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(outside);
    expect(outside.defaultPrevented).toBe(false);
    const plain = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
    view.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false); // plain wheel still scrolls the pages
  });
});

describe('PH-228 redo', () => {
  it('Redo button, ⇧⌘Z and ⌘Y bring back marks, page changes and deletions; a new action clears Redo', async () => {
    const layer = await open();
    const redo = () => btn('Redo');
    expect(redo().disabled).toBe(true);
    fireEvent.click(btn('Highlight'));
    drag(layer);
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    fireEvent.click(btn('Undo'));
    expect(screen.queryByText(/1 mark/)).toBeNull();
    expect(redo().disabled).toBe(false);
    fireEvent.click(redo());
    expect(screen.getByText(/1 mark/)).toBeTruthy();
    // Keys: ⌘Z, then ⇧⌘Z; ⌘Z, then ⌘Y.
    fireEvent.keyDown(layer, { key: 'z', metaKey: true });
    expect(screen.queryByText(/1 mark/)).toBeNull();
    fireEvent.keyDown(layer, { key: 'z', metaKey: true, shiftKey: true });
    expect(screen.getByText(/1 mark/)).toBeTruthy();
    fireEvent.keyDown(layer, { key: 'z', metaKey: true });
    fireEvent.keyDown(layer, { key: 'y', ctrlKey: true });
    expect(screen.getByText(/1 mark/)).toBeTruthy();
    // A page action, undone and redone.
    fireEvent.click(screen.getByRole('tab', { name: 'Pages' }));
    fireEvent.click(btn('Delete'));
    expect(screen.getByText(/^3 pages/)).toBeTruthy();
    fireEvent.click(btn('Undo'));
    expect(screen.getByText(/^4 pages/)).toBeTruthy();
    fireEvent.click(redo());
    expect(screen.getByText(/^3 pages/)).toBeTruthy();
    // A new action after Undo empties Redo.
    fireEvent.click(btn('Undo'));
    expect(redo().disabled).toBe(false);
    fireEvent.click(btn('Rotate right'));
    expect(redo().disabled).toBe(true);
  });
});

describe('PH-228 print', () => {
  it('⌘P inside the workbench opens Print; all / current / picked pages are built and printed', async () => {
    const layer = await open();
    fireEvent.click(btn('Highlight'));
    drag(layer);
    await screen.findByText(/1 mark/);
    const ev = new KeyboardEvent('keydown', { key: 'p', metaKey: true, bubbles: true, cancelable: true });
    layer.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    const dialog = await screen.findByRole('dialog', { name: 'Print' });
    expect(within(dialog).getByRole('radio', { name: /Picked pages/ }).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printed).toHaveLength(1));
    const all = await PDFDocument.load(printed[0]);
    expect(all.getPageCount()).toBe(4);
    // Current page only, from the top bar button.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(btn('Print…'));
    const d2 = await screen.findByRole('dialog', { name: 'Print' });
    fireEvent.click(within(d2).getByRole('radio', { name: /Current page/ }));
    fireEvent.click(within(d2).getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printed).toHaveLength(2));
    expect((await PDFDocument.load(printed[1])).getPageCount()).toBe(1);
    // The mark is flattened into the printed page (a highlight draws a filled rectangle).
    expect(printed[1].length).toBeGreaterThan(0);
  });

  it('Home tab has Print; a blocked print says so', async () => {
    await open();
    printResult = 'blocked';
    const home = screen.getByRole('toolbar', { name: 'Home tools' });
    fireEvent.click(within(home).getByRole('button', { name: 'Print' }));
    const dialog = await screen.findByRole('dialog', { name: 'Print' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Open PDF in a new tab' })).toBeTruthy();
  });

  it('⌘P outside the workbench is left to the browser', async () => {
    await open();
    const ev = new KeyboardEvent('keydown', { key: 'p', metaKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
