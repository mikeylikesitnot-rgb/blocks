import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';

// PH-235 / PH-236: the Nitro-style chrome. pdf.js is stubbed; pdf-lib makes the files.
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => ({ numPages: (await PDFDocument.load(bytes)).getPageCount(), destroy: vi.fn(), getOutline: vi.fn(async () => []) })),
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
const { PdfWorkbench } = await import('../src/pdf/index.js');

afterEach(() => { cleanup(); localStorage.clear(); delete window.matchMedia; });

const wide = () => {
  window.matchMedia = (q) => ({ matches: q.includes('min-width: 1100px'), media: q, addEventListener() {}, removeEventListener() {} });
};
let S = 1;
const px = (x, y) => ({ clientX: x * S, clientY: (792 - y) * S });
async function open(pages = 3) {
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" /></OverlayProvider>);
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) d.addPage([612, 792]);
  const file = new File([await d.save()], 'Deal.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(new RegExp(`^${pages} pages`));
  const layer = await waitFor(() => { const l = document.querySelector('.mk-pdf-layer'); if (!l) throw new Error('no layer'); return l; });
  S = parseFloat(layer.style.width) / 612;
  return layer;
}
const tab = (name) => fireEvent.click(screen.getByRole('tab', { name }));
const ribbon = () => screen.getByRole('toolbar', { name: / tools$/ });
const drag = (el, a, b) => { fireEvent.pointerDown(el, a); fireEvent.pointerMove(el, b); fireEvent.pointerUp(el, b); };
async function drawRect(layer) {
  tab('Edit');
  fireEvent.click(within(ribbon()).getByRole('button', { name: 'Rectangle' }));
  drag(layer, px(100, 700), px(200, 640));
  await screen.findByText(/1 mark/);
}

describe('PH-235 ribbon, canvas and status bar', () => {
  it('quick-access bar holds Open, Print, Undo and Redo next to the file name', async () => {
    await open();
    const qat = screen.getByRole('toolbar', { name: 'Quick access' });
    for (const name of ['Open…', 'Print…', 'Undo', 'Redo']) expect(within(qat).getByRole('button', { name })).toBeTruthy();
  });

  it('groups of up to three tools are all large; bigger groups show two large and stack the rest small', async () => {
    await open();
    tab('Pages');
    const turn = within(ribbon()).getByRole('group', { name: 'Turn' });
    expect(turn.querySelectorAll('.mk-pdf-tool-sm')).toHaveLength(0);
    tab('Edit');
    const shapes = within(ribbon()).getByRole('group', { name: 'Shapes' });
    const small = (n) => within(shapes).getByRole('button', { name: n }).classList.contains('mk-pdf-tool-sm');
    expect([small('Rectangle'), small('Oval'), small('Line'), small('Arrow'), small('Callout')]).toEqual([false, false, true, true, true]);
    expect(shapes.querySelector('.mk-pdf-group-stack')).toBeTruthy();
  });

  it('minimises the ribbon to its tabs; a tab opens it as a pop-over that closes after a tool or Esc; remembered', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Minimise the ribbon' }));
    expect(screen.queryByRole('toolbar', { name: / tools$/ })).toBeNull();
    expect(JSON.parse(localStorage.getItem('mk-pdf-ribbon'))).toEqual({ min: true });
    tab('Edit');
    expect(document.querySelector('.mk-pdf-ribbon-peek')).toBeTruthy();
    fireEvent.click(within(ribbon()).getByRole('button', { name: 'Highlight' }));
    expect(screen.queryByRole('toolbar', { name: / tools$/ })).toBeNull();
    expect(within(document.querySelector('.mk-pdf-strip')).getByText('Highlight')).toBeTruthy();
    tab('Pages');
    expect(ribbon()).toBeTruthy();
    fireEvent.keyDown(ribbon(), { key: 'Escape' });
    expect(screen.queryByRole('toolbar', { name: / tools$/ })).toBeNull();
    // Double-clicking a tab expands it again.
    fireEvent.doubleClick(screen.getByRole('tab', { name: 'Home' }));
    expect(ribbon().classList.contains('mk-pdf-ribbon-peek')).toBe(false);
    expect(localStorage.getItem('mk-pdf-ribbon')).toBeNull();
    cleanup();
    localStorage.setItem('mk-pdf-ribbon', JSON.stringify({ min: true }));
    await open();
    expect(screen.getByRole('button', { name: 'Expand the ribbon' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('status bar: first and last page, Single page / Continuous / Pages grid, the zoom slider and Fit page', async () => {
    await open();
    const box = () => screen.getByRole('textbox', { name: 'Page number' });
    fireEvent.click(screen.getByRole('button', { name: 'Last page' }));
    expect(box().value).toBe('3');
    expect(screen.getByRole('button', { name: 'Last page' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'First page' }));
    expect(box().value).toBe('1');
    expect(document.querySelectorAll('.mk-pdf-slot')).toHaveLength(3);
    expect(document.querySelector('.mk-pdf-slot').classList.contains('mk-pdf-slot-cur')).toBe(true);

    const layouts = screen.getByRole('group', { name: 'Page layout' });
    fireEvent.click(within(layouts).getByRole('button', { name: 'Single page' }));
    expect(document.querySelectorAll('.mk-pdf-slot')).toHaveLength(1);
    expect(within(layouts).getByRole('button', { name: 'Single page' }).getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(localStorage.getItem('mk-pdf-layout'))).toEqual({ layout: 'single' });
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(document.querySelector('.mk-pdf-slot').dataset.mkPdfSlot).toBe('1');
    fireEvent.click(within(layouts).getByRole('button', { name: 'Pages grid' }));
    expect(document.querySelector('.mk-pdf-grid')).toBeTruthy();
    fireEvent.click(within(layouts).getByRole('button', { name: 'Continuous' }));
    expect(document.querySelectorAll('.mk-pdf-slot')).toHaveLength(3);
    expect(localStorage.getItem('mk-pdf-layout')).toBeNull();

    fireEvent.change(screen.getByRole('slider', { name: 'Zoom' }), { target: { value: '200' } });
    expect(screen.getByText('200%')).toBeTruthy();
    const fitPage = screen.getByRole('button', { name: 'Fit page' });
    fireEvent.click(fitPage);
    expect(fitPage.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /^Zoom: Fit page/ })).toBeTruthy();
  });
});

describe('PH-236 side panels, Format tab and Properties panel', () => {
  it('rail buttons show their names; the side panel edge resizes it (arrow keys) and the width is kept', async () => {
    await open();
    const rail = screen.getByRole('toolbar', { name: 'Side panels' });
    expect(within(rail).getByText('Bookmarks')).toBeTruthy();
    const panel = screen.getByRole('complementary', { name: 'Pages' });
    const edge = within(panel).getByRole('separator', { name: 'Resize panel' });
    expect(edge.getAttribute('aria-valuenow')).toBe('196');
    fireEvent.keyDown(edge, { key: 'ArrowRight' });
    fireEvent.keyDown(edge, { key: 'ArrowRight' });
    expect(edge.getAttribute('aria-valuenow')).toBe('228');
    expect(panel.style.width).toBe('228px');
    expect(JSON.parse(localStorage.getItem('mk-pdf-panels'))).toEqual({ pages: 228 });
    for (let i = 0; i < 30; i += 1) fireEvent.keyDown(edge, { key: 'ArrowLeft' });
    expect(edge.getAttribute('aria-valuenow')).toBe('160');
  });

  it('picking a shape adds a Format tab and switches to it; styling is one undo step; Delete; it goes back after', async () => {
    const layer = await open();
    await drawRect(layer);
    const fmt = screen.getByRole('tab', { name: 'Format' });
    expect(fmt.getAttribute('aria-selected')).toBe('true');
    expect(within(ribbon()).getByRole('group', { name: 'Stroke' })).toBeTruthy();
    expect(within(ribbon()).getByRole('group', { name: 'Fill' })).toBeTruthy();
    // The strip under the ribbon no longer has the picked shape's controls.
    expect(within(document.querySelector('.mk-pdf-strip')).queryByRole('radiogroup')).toBeNull();
    fireEvent.click(within(within(ribbon()).getByRole('radiogroup', { name: 'Stroke colour' })).getByRole('radio', { name: 'Green' }));
    await waitFor(() => expect(document.querySelector('[data-mk-mark] rect:not(.mk-pdf-ink-hit)').getAttribute('stroke')).toBe('#34c759'));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(document.querySelector('[data-mk-mark] rect:not(.mk-pdf-ink-hit)').getAttribute('stroke')).not.toBe('#34c759'));
    expect(screen.getByText(/1 mark/)).toBeTruthy();
    fireEvent.click(within(ribbon()).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText(/· 1 mark/)).toBeNull());
    expect(screen.queryByRole('tab', { name: 'Format' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Edit' }).getAttribute('aria-selected')).toBe('true');
  });

  it('wide screens get a Properties panel: "Nothing selected", then the picked shape; it can be hidden and stays hidden', async () => {
    wide();
    const layer = await open();
    const props = () => screen.queryByRole('complementary', { name: 'Properties' });
    expect(within(props()).getByText('Nothing selected')).toBeTruthy();
    await drawRect(layer);
    expect(within(props()).getByText('Rectangle')).toBeTruthy();
    expect(within(props()).getByRole('radiogroup', { name: 'Fill colour' })).toBeTruthy();
    // Both sets of swatches work on their own (separate radio groups).
    fireEvent.click(within(within(props()).getByRole('radiogroup', { name: 'Fill colour' })).getByRole('radio', { name: 'Yellow' }));
    await waitFor(() => expect(document.querySelector('[data-mk-mark] rect:not(.mk-pdf-ink-hit)').getAttribute('fill')).toBe('#ffd60a'));
    expect(within(within(ribbon()).getByRole('radiogroup', { name: 'Fill colour' })).getByRole('radio', { name: 'Yellow' }).checked).toBe(true);
    const toggle = screen.getByRole('button', { name: 'Hide Properties panel', pressed: true });
    fireEvent.click(toggle);
    expect(props()).toBeNull();
    expect(JSON.parse(localStorage.getItem('mk-pdf-props'))).toEqual({ open: false });
    fireEvent.click(screen.getByRole('button', { name: 'Show Properties panel' }));
    expect(props()).toBeTruthy();
  });

  it('a text box takes colour and size from the Format tab, and its box grows with the size', async () => {
    const layer = await open();
    tab('Home');
    fireEvent.click(within(ribbon()).getByRole('button', { name: 'Text' }));
    fireEvent.pointerDown(layer, px(100, 600));
    fireEvent.pointerUp(layer, px(100, 600));
    const input = await screen.findByRole('textbox', { name: /text/i });
    fireEvent.change(input, { target: { value: 'Paid' } });
    fireEvent.blur(input);
    await screen.findByText(/1 mark/);
    tab('Home');
    fireEvent.click(within(ribbon()).getByRole('button', { name: 'Select' }));
    const mark = await waitFor(() => { const m = document.querySelector('.mk-pdf-mark'); if (!m) throw new Error('none'); return m; });
    fireEvent.pointerDown(mark, px(105, 600));
    fireEvent.pointerUp(mark, px(105, 600));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Format' })).toBeTruthy());
    const w0 = parseFloat(document.querySelector('.mk-pdf-mark').style.width);
    const size = within(ribbon()).getByRole('combobox', { name: 'Text size' });
    fireEvent.change(size, { target: { value: String(Number(size.value) * 2) } });
    await waitFor(() => expect(parseFloat(document.querySelector('.mk-pdf-mark').style.width)).toBeCloseTo(w0 * 2, 0));
  });

  it('in Single page, turning the page lets go of a mark picked on the old one', async () => {
    const layer = await open();
    fireEvent.click(within(screen.getByRole('group', { name: 'Page layout' })).getByRole('button', { name: 'Single page' }));
    await drawRect(document.querySelector('.mk-pdf-layer') || layer);
    expect(screen.getByRole('tab', { name: 'Format' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Format' })).toBeNull());
  });
});
