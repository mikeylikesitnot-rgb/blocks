import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument, PDFArray, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

// PH-229 shapes and the Comments panel in the workbench: pdf.js is stubbed; pdf-lib writes for real.
const saved = [];
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => ({ numPages: (await PDFDocument.load(bytes)).getPageCount(), destroy: vi.fn() })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async () => false),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(),
  saveFile: vi.fn((name, bytes, type) => saved.push({ name, bytes, type })),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  pageTextLines: vi.fn(async () => ({ lines: [], view: [0, 0, 612, 792] })),
  pageImages: vi.fn(async () => []),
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

async function ops(bytes, i = 0) {
  const doc = await PDFDocument.load(bytes);
  const c = doc.getPage(i).node.Contents();
  if (!c) return '';
  const refs = c instanceof PDFArray ? c.asArray() : [doc.getPage(i).node.get(PDFName.of('Contents'))];
  return refs.map((r) => { const st = doc.context.lookup(r); return Buffer.from(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents()).toString('latin1'); }).join('');
}
const blank = async () => { const d = await PDFDocument.create(); d.addPage([612, 792]); d.addPage([612, 792]); return d.save(); };

let S = 1;
const px = (x, y) => ({ clientX: x * S, clientY: (792 - y) * S });
const layers = () => [...document.querySelectorAll('.mk-pdf-layer')];
async function open(store = false) {
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" store={store} /></OverlayProvider>);
  const file = new File([await blank()], 'Deal.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(/^2 pages/);
  const layer = await waitFor(() => { const l = document.querySelector('.mk-pdf-layer'); if (!l) throw new Error('no layer'); return l; });
  S = parseFloat(layer.style.width) / 612;
  return layer;
}
const tool = (name) => {
  fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
  fireEvent.click(screen.getByRole('button', { name }));
};
const drag = (el, a, b, extra = {}) => {
  fireEvent.pointerDown(el, { ...a, ...extra });
  fireEvent.pointerMove(el, { ...b, ...extra });
  fireEvent.pointerUp(el, { ...b, ...extra });
};

describe('PH-229 shapes', () => {
  it('draws a rectangle, picks it with 8 handles, resizes, nudges, deletes and undoes', async () => {
    const layer = await open();
    tool('Rectangle');
    expect(screen.getByRole('radiogroup', { name: 'Stroke colour' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Fill colour' })).toBeTruthy();
    drag(layer, px(100, 700), px(200, 640));
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    // The Select tool is back on with the new rectangle picked.
    fireEvent.click(screen.getByRole('tab', { name: 'Home' }));
    expect(screen.getByRole('button', { name: 'Select' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelectorAll('.mk-pdf-handle-pt')).toHaveLength(8);
    const rect = document.querySelector('[data-mk-mark] rect:not(.mk-pdf-ink-hit)');
    expect(parseFloat(rect.getAttribute('width'))).toBeCloseTo(100 * S, 3);
    // Drag the east handle 50pt right.
    const east = document.querySelector('.mk-pdf-handle-e');
    drag(east, px(200, 670), px(250, 670));
    await waitFor(() => expect(parseFloat(document.querySelector('[data-mk-mark] rect:not(.mk-pdf-ink-hit)').getAttribute('width'))).toBeCloseTo(150 * S, 3));
    // Arrow keys nudge; ⌫ deletes; Undo brings it back.
    const x0 = parseFloat(document.querySelector('[data-mk-mark] rect:not(.mk-pdf-ink-hit)').getAttribute('x'));
    fireEvent.keyDown(layers()[0], { key: 'ArrowRight', shiftKey: true });
    await waitFor(() => expect(parseFloat(document.querySelector('[data-mk-mark] rect:not(.mk-pdf-ink-hit)').getAttribute('x'))).toBeCloseTo(x0 + 10 * S, 3));
    fireEvent.keyDown(layers()[0], { key: 'Delete' });
    await waitFor(() => expect(screen.queryByText(/1 mark/)).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
  });

  it('Shift makes a circle; a picked shape takes new colours from the strip as one undo step', async () => {
    const layer = await open();
    tool('Oval');
    drag(layer, px(100, 700), px(200, 680), { shiftKey: true });
    const el = await waitFor(() => { const e = document.querySelector('[data-mk-mark] ellipse:not(.mk-pdf-ink-hit)'); if (!e) throw new Error('none'); return e; });
    expect(parseFloat(el.getAttribute('rx'))).toBeCloseTo(parseFloat(el.getAttribute('ry')), 3);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Fill colour' })).getByRole('radio', { name: 'Yellow' }));
    await waitFor(() => expect(document.querySelector('[data-mk-mark] ellipse:not(.mk-pdf-ink-hit)').getAttribute('fill')).toBe('#ffd60a'));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(document.querySelector('[data-mk-mark] ellipse:not(.mk-pdf-ink-hit)').getAttribute('fill')).toBe('none'));
  });

  it('draws an arrow with end handles and a callout with typed text, and both go into the download as vector', async () => {
    const layer = await open();
    tool('Arrow');
    drag(layer, px(100, 500), px(300, 500));
    await waitFor(() => expect(document.querySelectorAll('.mk-pdf-handle-end')).toHaveLength(2));
    expect(document.querySelector('[data-mk-mark] polygon')).toBeTruthy();
    // Lines and arrows have no fill; each shape has its own SVG and can be reached by keyboard.
    expect(screen.queryByRole('radiogroup', { name: 'Fill colour' })).toBeNull();
    expect(document.querySelector('g[role="button"][aria-label="Arrow"]').getAttribute('tabindex')).toBe('0');
    tool('Callout');
    drag(layer, px(100, 300), px(250, 350));
    const box = await screen.findByRole('textbox', { name: 'Callout text' });
    fireEvent.change(box, { target: { value: 'Sign here' } });
    fireEvent.blur(box);
    expect(await screen.findByText(/2 marks/)).toBeTruthy();
    expect(document.querySelector('.mk-pdf-handle-tip')).toBeTruthy();
    // Opening the callout again and closing it unchanged leaves no empty Undo step.
    const callout = screen.getByRole('button', { name: 'Callout: Sign here' });
    fireEvent.doubleClick(callout);
    fireEvent.blur(await screen.findByRole('textbox', { name: 'Callout text' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/1 mark\b/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(await screen.findByText(/2 marks/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
    await waitFor(() => expect(saved).toHaveLength(1));
    const content = await ops(saved[0].bytes);
    expect(content).toContain(Buffer.from('Sign here', 'latin1').toString('hex').toUpperCase());
    expect(content).toMatch(/\nf\n/); // the arrow head
    const doc = await PDFDocument.load(saved[0].bytes);
    expect(doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
  });
});

describe('PH-229 shapes are kept', () => {
  it('a shape is kept in this browser with its date and comes back after a reload', async () => {
    const store = memoryPdfStore();
    const layer = await open(store);
    tool('Line');
    drag(layer, px(100, 500), px(300, 400));
    await screen.findByText(/1 mark/);
    await waitFor(async () => {
      const st = (await store.load((await store.list())[0].id)).state;
      const m = st.pages[0].marks[0];
      expect(m).toMatchObject({ type: 'shape', shape: 'line', width: 2 });
      expect(m.pts).toHaveLength(2);
      expect(typeof m.created).toBe('number');
    });
    cleanup();
    render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" store={store} /></OverlayProvider>);
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-mk-mark] line:not(.mk-pdf-ink-hit)')).toBeTruthy());
  });
});

describe('PH-229 Comments panel', () => {
  it('lists marks by page with type and date, filters, jumps and picks, and deletes', async () => {
    const layer = await open();
    tool('Rectangle');
    drag(layer, px(100, 700), px(200, 640));
    tool('Note');
    fireEvent.pointerDown(layer, px(400, 700));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Note text' }), { target: { value: 'Check the VIN' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByText(/2 marks/);
    fireEvent.click(screen.getByRole('button', { name: 'Comments' }));
    const panel = await screen.findByRole('complementary', { name: 'Comments' });
    expect(within(panel).getByText('Page 1')).toBeTruthy();
    expect(within(panel).getByText('Rectangle')).toBeTruthy();
    expect(within(panel).getByText('Check the VIN')).toBeTruthy();
    expect(within(panel).getAllByText(/\d{1,2}:\d{2} [AP]M/)).toHaveLength(2);
    // Filter to notes only.
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Show' }), { target: { value: 'note' } });
    expect(within(panel).queryByText('Rectangle')).toBeNull();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Show' }), { target: { value: 'all' } });
    // A click picks the mark (Select tool on, the mark's handles show).
    fireEvent.click(screen.getByRole('tab', { name: 'Home' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(document.querySelectorAll('.mk-pdf-handle-pt')).toHaveLength(0);
    fireEvent.click(within(panel).getByText('Rectangle').closest('button'));
    await waitFor(() => expect(document.querySelectorAll('.mk-pdf-handle-pt')).toHaveLength(8));
    expect(within(panel).getByText('Rectangle').closest('li').className).toMatch(/mk-pdf-comment-on/);
    // Delete from the list.
    fireEvent.click(within(panel).getByRole('button', { name: 'Delete rectangle' }));
    await screen.findByText(/1 mark\b/);
    expect(within(panel).queryByText('Rectangle')).toBeNull();
  });
});
