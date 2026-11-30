import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument, PDFArray, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

// PH-225 Select tool in the workbench: pdf.js is stubbed (lines and image placements given); pdf-lib writes for real.
const saved = [];
const line = (id, text, x, y, w) => ({ id, text, x, y, w, size: 12, family: 'sans', bold: false, italic: false, ascent: 0.8, descent: -0.2 });
// Page 1: two lines, 10pt per letter (no chars given, so letters share the width evenly).
const LINES = [line('a', 'VIN WBANW135', 60, 700, 120), line('b', 'Owner Jordan', 60, 680, 120)];
const IMAGES = [{ id: 'img0', kind: 'image', ref: 'img_p0_1', op: 3, box: { x: 300, y: 400, w: 100, h: 100 }, quad: [[300, 400], [400, 400], [400, 500], [300, 500]] }];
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
  pageTextLines: vi.fn(async (_d, index) => ({ lines: index === 0 ? LINES : [], view: [0, 0, 612, 792] })),
  pageImages: vi.fn(async (_d, index) => (index === 0 ? IMAGES : [])),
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

const copied = [];
beforeEach(() => {
  copied.length = 0;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t) => { copied.push(t); }) } });
});
afterEach(() => { cleanup(); saved.length = 0; });

async function ops(bytes, i = 0) {
  const doc = await PDFDocument.load(bytes);
  const c = doc.getPage(i).node.Contents();
  if (!c) return '';
  const refs = c instanceof PDFArray ? c.asArray() : [doc.getPage(i).node.get(PDFName.of('Contents'))];
  return refs.map((r) => { const st = doc.context.lookup(r); return Buffer.from(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents()).toString('latin1'); }).join('');
}
const blank = async () => { const d = await PDFDocument.create(); d.addPage([612, 792]); d.addPage([612, 792]); return d.save(); };

let S = 1; // pixels per point (the layer is 640px wide in jsdom)
// Pixel position of a PDF point; jsdom's layer sits at 0,0.
const px = (x, y) => ({ clientX: x * S, clientY: (792 - y) * S });
// Just inside letter k of a line (letters are 10pt wide), a little above the baseline: the caret goes before it.
const at = (l, k) => px(l.x + k * 10 + 2, l.y + 3);

async function open() {
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" /></OverlayProvider>);
  const file = new File([await blank()], 'Deal.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(/^2 pages/);
  const layer = await waitFor(() => { const l = document.querySelector('.mk-pdf-layer'); if (!l) throw new Error('no layer'); return l; });
  S = parseFloat(layer.style.width) / 612;
  // The Select tool reads the page's lines and images when it is on (it is the default tool).
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return layer;
}
let t = 1000;
const press = (layer, p, extra = {}) => { t += 1000; fireEvent.pointerDown(layer, { ...p, timeStamp: t, ...extra }); };
const drag = (layer, a, b, extra = {}) => {
  press(layer, a, extra);
  fireEvent.pointerMove(layer, b);
  fireEvent.pointerUp(layer, b);
};
const popup = () => screen.queryByRole('toolbar', { name: 'Selected text' });
const act1 = (name, bar = popup()) => fireEvent.click(within(bar).getByRole('button', { name }));

describe('PH-225 Select tool', () => {
  it('drag selects text by letter across lines; Copy and ⌘C copy it', async () => {
    const layer = await open();
    drag(layer, at(LINES[0], 4), at(LINES[1], 5)); // from "W" of the VIN to before "Jordan"
    expect(document.querySelectorAll('.mk-pdf-textsel')).toHaveLength(2);
    expect(popup()).toBeTruthy();
    act1('Copy');
    await waitFor(() => expect(copied).toEqual(['WBANW135\nOwner']));
    fireEvent.keyDown(layer, { key: 'c', metaKey: true });
    await waitFor(() => expect(copied).toHaveLength(2));
  });

  it('double-click picks a word, triple-click the line, Shift-click extends', async () => {
    const layer = await open();
    const p = at(LINES[0], 6);
    // Presses close together in time count as double and triple clicks.
    t += 1000;
    fireEvent.pointerDown(layer, { ...p, timeStamp: t }); fireEvent.pointerUp(layer, p);
    fireEvent.pointerDown(layer, { ...p, timeStamp: t + 100 });
    act1('Copy');
    await waitFor(() => expect(copied.at(-1)).toBe('WBANW135'));
    fireEvent.pointerDown(layer, { ...p, timeStamp: t + 200 });
    act1('Copy');
    await waitFor(() => expect(copied.at(-1)).toBe('VIN WBANW135'));

    drag(layer, at(LINES[0], 0), at(LINES[0], 2)); // "VI"
    press(layer, at(LINES[1], 2), { shiftKey: true }); // extend to "Ow|ner"
    fireEvent.pointerUp(layer, at(LINES[1], 2));
    act1('Copy');
    await waitFor(() => expect(copied.at(-1)).toBe('VIN WBANW135\nOw'));
  });

  it('Highlight, Underline and Strike add undoable marks that are drawn into the download', async () => {
    const layer = await open();
    for (const name of ['Highlight', 'Underline', 'Strike']) {
      drag(layer, at(LINES[0], 4), at(LINES[0], 11));
      act1(name);
    }
    expect(await screen.findByText(/3 marks/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Highlight: WBANW13' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Strike: WBANW13' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/2 marks/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
    await waitFor(() => expect(saved).toHaveLength(1));
    const content = await ops(saved[0].bytes);
    expect(content.match(/\nf\nQ/g)?.length).toBe(2); // two filled shapes: the highlight and the underline
    expect(content).toMatch(/0\.0431\d* 0\.1647\d* 0\.4196\d* rg/); // the underline's blue
  });

  it('Edit opens the selected words in Edit text', async () => {
    const layer = await open();
    drag(layer, at(LINES[1], 6), at(LINES[1], 12));
    act1('Edit');
    const box = await screen.findByRole('textbox', { name: 'Edit line' });
    expect(box.value).toBe('Owner Jordan');
    expect(screen.getByRole('button', { name: 'Edit text' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.focus(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([6, 12]);
  });

  it('clicking an image outlines it and offers Redact and Delete (PH-226); Delete is an undoable deletion', async () => {
    const layer = await open();
    press(layer, px(350, 450));
    fireEvent.pointerUp(layer, px(350, 450));
    expect(document.querySelector('.mk-pdf-objsel')).toBeTruthy();
    const bar = screen.getByRole('toolbar', { name: 'Selected image' });
    expect([...bar.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Redact', 'Delete']);
    act1('Delete', bar);
    const mark = await screen.findByRole('button', { name: 'Deletion' });
    expect(mark.querySelector('.mk-pdf-remove-bar')).toBeTruthy();
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Deletion' })).toBeNull());
  });

  it('Redact on words: a black box, the words leave the text layer, and Download says it is permanent', async () => {
    const layer = await open();
    drag(layer, at(LINES[0], 4), at(LINES[0], 11)); // "WBANW13"
    act1('Redact');
    const mark = await screen.findByRole('button', { name: 'Redaction: WBANW13' });
    expect(mark.className).toMatch(/mk-pdf-remove-redact/);
    // The redacted letters can't be selected or copied any more.
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const p = at(LINES[0], 1);
    t += 1000;
    fireEvent.pointerDown(layer, { ...p, timeStamp: t }); fireEvent.pointerUp(layer, p);
    fireEvent.pointerDown(layer, { ...p, timeStamp: t + 100 }); fireEvent.pointerUp(layer, p);
    fireEvent.pointerDown(layer, { ...p, timeStamp: t + 200 });
    act1('Copy');
    await waitFor(() => expect(copied.at(-1)).toBe('VIN 5'));
    fireEvent.keyDown(layer, { key: 'Escape' });
    // Delete key on a selection deletes it.
    drag(layer, at(LINES[1], 6), at(LINES[1], 12));
    fireEvent.keyDown(layer, { key: 'Delete' });
    expect(await screen.findByRole('button', { name: 'Deletion: Jordan' })).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/1 redaction and 1 deletion will be permanent/)).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(await ops(saved[0].bytes)).toMatch(/0 0 0 rg/); // the redaction's black box
  });

  it('a box on empty space picks the marks inside; ⌫ deletes them in one step; Esc clears', async () => {
    const layer = await open();
    for (let k = 0; k < 2; k += 1) {
      drag(layer, at(LINES[k], 0), at(LINES[k], 5));
      act1('Highlight');
    }
    expect(await screen.findByText(/2 marks/)).toBeTruthy();
    drag(layer, px(20, 760), px(250, 600));
    expect(document.querySelector('.mk-pdf-boxsel')).toBeTruthy();
    expect(screen.getByRole('toolbar', { name: 'Selected area' })).toBeTruthy();
    const area = screen.getByRole('toolbar', { name: 'Selected area' });
    expect([...area.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Copy', 'Redact', 'Delete']);
    fireEvent.keyDown(layer, { key: 'Escape' });
    expect(document.querySelector('.mk-pdf-boxsel')).toBeNull();
    // ⌫ on a box: the PDF content inside is marked for deletion and my marks inside go, in one step.
    drag(layer, px(20, 760), px(250, 600));
    fireEvent.keyDown(layer, { key: 'Backspace' });
    expect(await screen.findByRole('button', { name: /^Deletion/ })).toBeTruthy();
    await waitFor(() => expect(document.querySelectorAll('.mk-pdf-mark-markup')).toHaveLength(0));
    expect(screen.getByText(/1 mark\b/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/2 marks/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Deletion/ })).toBeNull());
  });

  it('a drag across only a line break selects nothing; Shift-click extends from a plain click', async () => {
    const layer = await open();
    drag(layer, px(178, 703), at(LINES[1], 0)); // after the last letter of line 1 to before the first of line 2
    expect(popup()).toBeNull();
    expect(document.querySelector('.mk-pdf-textsel')).toBeNull();
    press(layer, at(LINES[0], 4)); fireEvent.pointerUp(layer, at(LINES[0], 4)); // a caret before "W"
    press(layer, at(LINES[0], 9), { shiftKey: true }); fireEvent.pointerUp(layer, at(LINES[0], 9));
    act1('Copy');
    await waitFor(() => expect(copied.at(-1)).toBe('WBANW'));
  });

  it('on my highlight a drag still selects the words; a plain click picks the mark', async () => {
    const layer = await open();
    drag(layer, at(LINES[0], 0), at(LINES[0], 12));
    act1('Highlight');
    const mark = await screen.findByRole('button', { name: 'Highlight: VIN WBANW135' });
    fireEvent.pointerDown(mark, at(LINES[0], 4));
    fireEvent.pointerMove(layer, at(LINES[0], 9));
    fireEvent.pointerUp(layer, at(LINES[0], 9));
    act1('Copy');
    await waitFor(() => expect(copied.at(-1)).toBe('WBANW'));
    fireEvent.pointerDown(mark, { ...at(LINES[0], 2), timeStamp: 99999 });
    fireEvent.pointerUp(layer, at(LINES[0], 2));
    expect(screen.getByRole('toolbar', { name: 'Highlight' })).toBeTruthy();
  });

  it('a picked mark gets a Delete popup; the popup is keyboard reachable and Esc closes it', async () => {
    const layer = await open();
    drag(layer, at(LINES[0], 0), at(LINES[0], 3));
    const bar = popup();
    const btns = bar.querySelectorAll('button');
    expect([...btns].map((b) => b.textContent)).toEqual(['Copy', 'Highlight', 'Underline', 'Strike', 'Edit', 'Redact', 'Delete']);
    // The popup comes first inside the layer, so Tab from the page reaches it; arrows move along it.
    expect(layer.querySelector('button')).toBe(btns[0]);
    btns[0].focus();
    fireEvent.keyDown(btns[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(btns[1]);
    fireEvent.keyDown(btns[1], { key: 'Escape' });
    expect(popup()).toBeNull();
    // A mark keeps Delete (popup and ⌫).
    drag(layer, at(LINES[0], 0), at(LINES[0], 3));
    act1('Strike');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Strike: VIN' }), at(LINES[0], 1));
    fireEvent.pointerUp(layer, at(LINES[0], 1));
    expect(screen.getByRole('toolbar', { name: 'Strike' })).toBeTruthy();
    act1('Delete', screen.getByRole('toolbar', { name: 'Strike' }));
    await waitFor(() => expect(screen.queryByText(/\d marks?\b/)).toBeNull());
  });
});
