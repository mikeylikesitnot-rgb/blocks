import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument, PDFArray, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

// Story 2 in the workbench: pdf.js drawing and canvas work are stubbed; pdf-lib writes for real.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const saved = [];
let fields = [];
vi.mock('../src/pdf/render.js', () => ({
  openPdf: vi.fn(async (bytes) => ({ numPages: (await PDFDocument.load(bytes)).getPageCount(), destroy: vi.fn() })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async () => false),
  pageAsJpeg: vi.fn(),
  saveFile: vi.fn((name, bytes, type) => saved.push({ name, bytes, type })),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async (_doc, index) => (index === 0 ? fields : [])),
  pageTextLines: vi.fn(async () => ({ lines: [], view: [0, 0, 612, 792] })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#1d1d1f', bg: '#ffffff' }))),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
}));
vi.mock('../src/pdf/sigImage.js', () => ({
  INK: '#0b2a6b',
  loadSignatureFonts: vi.fn(async () => [{ name: 'Caveat', family: 'mk-pdf-caveat', weight: '600' }]),
  typedToPng: vi.fn(() => ({ src: PNG, w: 300, h: 90 })),
  trimToPng: vi.fn(() => null),
  imageToPng: vi.fn(),
}));

// jsdom has no PointerEvent (clientX would be dropped) and no File.arrayBuffer.
if (!window.PointerEvent) {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; this.pointerType = init.pointerType ?? 'mouse'; this.pressure = 0.5; }
  };
}
if (!File.prototype.arrayBuffer) {
  File.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsArrayBuffer(this); });
  };
}

const { OverlayProvider } = await import('../src/index.js');
const { PdfWorkbench } = await import('../src/pdf/index.js');

beforeEach(() => { fields = []; localStorage.clear(); });
afterEach(() => { cleanup(); saved.length = 0; });

async function formPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  form.createTextField('buyer').addToPage(page, { x: 100, y: 700, width: 200, height: 20 });
  form.createCheckBox('cash').addToPage(page, { x: 100, y: 660, width: 14, height: 14 });
  doc.addPage([612, 792]);
  return doc.save();
}
const hex = (t) => Buffer.from(t, 'latin1').toString('hex').toUpperCase();
async function ops(bytes, i = 0) {
  const doc = await PDFDocument.load(bytes);
  const c = doc.getPage(i).node.Contents();
  if (!c) return '';
  const refs = c instanceof PDFArray ? c.asArray() : [doc.getPage(i).node.get(PDFName.of('Contents'))];
  return refs.map((r) => { const st = doc.context.lookup(r); return Buffer.from(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents()).toString('latin1'); }).join('');
}

async function open(bytes) {
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" /></OverlayProvider>);
  const file = new File([bytes], 'Deal.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(/Deal\.pdf · 2 pages/);
  return waitFor(() => { const l = document.querySelector('.mk-pdf-layer'); if (!l) throw new Error('no layer'); return l; });
}
const tool = (name) => fireEvent.click(screen.getByRole('button', { name }));
const down = async () => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
  await waitFor(() => expect(saved).toHaveLength(1));
  return saved[0].bytes;
};
const blank = async () => { const d = await PDFDocument.create(); d.addPage([612, 792]); d.addPage([612, 792]); return d.save(); };

describe('PdfWorkbench markup', () => {
  it('highlights by dragging, and Undo takes it away', async () => {
    const layer = await open(await blank());
    tool('Highlight');
    fireEvent.pointerDown(layer, { clientX: 50, clientY: 100 });
    fireEvent.pointerMove(layer, { clientX: 250, clientY: 102 });
    fireEvent.pointerUp(layer, { clientX: 250, clientY: 102 });
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.queryByText(/1 mark/)).toBeNull();
  });

  it('types text where you click and writes it into the PDF', async () => {
    const layer = await open(await blank());
    tool('Text');
    fireEvent.pointerDown(layer, { clientX: 100, clientY: 200 });
    const box = await screen.findByRole('textbox', { name: 'Text' });
    fireEvent.change(box, { target: { value: 'Delivered with 2 keys' } });
    fireEvent.blur(box);
    expect(await ops(await down())).toContain(hex('Delivered with 2 keys'));
  });

  it('an empty text box is dropped when you click away', async () => {
    const layer = await open(await blank());
    tool('Text');
    fireEvent.pointerDown(layer, { clientX: 100, clientY: 200 });
    fireEvent.blur(await screen.findByRole('textbox', { name: 'Text' }));
    expect(screen.queryByText(/mark/)).toBeNull();
  });

  it('places a stamp and a date, and moves a mark by keyboard', async () => {
    const layer = await open(await blank());
    tool('Stamp');
    fireEvent.change(screen.getByRole('combobox', { name: 'Stamp' }), { target: { value: 'SOLD' } });
    fireEvent.pointerDown(layer, { clientX: 300, clientY: 300 });
    tool('Date');
    fireEvent.pointerDown(layer, { clientX: 300, clientY: 400 });
    expect(await screen.findByText(/2 marks/)).toBeTruthy();
    tool('Select');
    const stamp = screen.getByRole('button', { name: /Stamp: SOLD/ });
    fireEvent.focus(stamp);
    fireEvent.keyDown(stamp, { key: 'ArrowRight', shiftKey: true });
    const out = await ops(await down());
    expect(out).toContain(hex('SOLD'));
    expect(out).toMatch(/\d\d\/\d\d\/\d{4}|3[0-9]2F/);
  });

  it('a note opens an editor and is saved as a PDF comment', async () => {
    const layer = await open(await blank());
    tool('Note');
    fireEvent.pointerDown(layer, { clientX: 500, clientY: 60 });
    fireEvent.change(await screen.findByRole('textbox', { name: 'Note text' }), { target: { value: 'Cash paid in full' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const doc = await PDFDocument.load(await down());
    const annot = doc.context.lookup(doc.getPage(0).node.Annots().get(0));
    expect(annot.get(PDFName.of('Contents')).decodeText()).toBe('Cash paid in full');
  });

  it('signs: type a name, place it, remember it on this browser', async () => {
    const layer = await open(await blank());
    fireEvent.click(screen.getByRole('button', { name: /Sign/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Signature' }));
    fireEvent.click(screen.getByRole('button', { name: 'Type' }));
    fireEvent.change(await screen.findByLabelText('Full name'), { target: { value: 'Michael Nguyen' } });
    await screen.findByRole('radio', { name: /Michael Nguyen/ });
    fireEvent.click(screen.getByLabelText('Remember on this browser'));
    fireEvent.click(screen.getByRole('button', { name: 'Place signature' }));
    expect(await screen.findByText(/where the signature goes/)).toBeTruthy();
    fireEvent.pointerDown(layer, { clientX: 150, clientY: 650 });
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('mk-pdf-signatures'))).toHaveLength(1);
    expect(await ops(await down())).toMatch(/ Do\b/);
  });

  it('a saved signature can be reused and deleted', async () => {
    localStorage.setItem('mk-pdf-signatures', JSON.stringify([{ id: 's1', kind: 'signature', src: PNG, w: 300, h: 90 }]));
    await open(await blank());
    fireEvent.click(screen.getByRole('button', { name: /Sign/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Signature' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete saved signature' }));
    expect(JSON.parse(localStorage.getItem('mk-pdf-signatures'))).toEqual([]);
  });

  it('fills form fields and can lock the form', async () => {
    fields = [
      { id: 'f1', name: 'buyer', kind: 'text', rect: [100, 700, 300, 720], readOnly: false, multiline: false, maxLen: 0, exportValue: 'Yes', options: [], initial: '' },
      { id: 'f2', name: 'cash', kind: 'checkbox', rect: [100, 660, 114, 674], readOnly: false, multiline: false, maxLen: 0, exportValue: 'Yes', options: [], initial: false },
    ];
    await open(await formPdf());
    expect(screen.getByText(/2 form fields/)).toBeTruthy();
    fireEvent.change(await screen.findByRole('textbox', { name: 'buyer' }), { target: { value: 'Jordan Reyes' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'cash' }));
    let form = (await PDFDocument.load(await down())).getForm();
    expect(form.getTextField('buyer').getText()).toBe('Jordan Reyes');
    expect(form.getCheckBox('cash').isChecked()).toBe(true);
    saved.length = 0;
    fireEvent.click(screen.getByLabelText('Lock form on download'));
    form = (await PDFDocument.load(await down())).getForm();
    expect(form.getFields()).toHaveLength(0);
  });

  it('Delete removes the selected mark, not the page, even after clicking a thumbnail', async () => {
    const layer = await open(await blank());
    const thumbs = () => within(screen.getByRole('listbox', { name: 'Pages' })).getAllByRole('option');
    fireEvent.click(thumbs()[0]);
    tool('Stamp');
    fireEvent.pointerDown(layer, { clientX: 300, clientY: 300 });
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    fireEvent.keyDown(thumbs()[0], { key: 'Delete' });
    expect(thumbs()).toHaveLength(2);
    expect(screen.queryByText(/1 mark/)).toBeNull();
  });

  it('an empty text box closed by the next click leaves no mark and no dead undo step', async () => {
    const layer = await open(await blank());
    tool('Text');
    fireEvent.pointerDown(layer, { clientX: 100, clientY: 200 });
    await screen.findByRole('textbox', { name: 'Text' });
    fireEvent.pointerDown(layer, { clientX: 100, clientY: 400 });
    const box = await screen.findByRole('textbox', { name: 'Text' });
    fireEvent.blur(box);
    await waitFor(() => expect(screen.queryByText(/· \d+ marks?/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Undo' }).disabled).toBe(true);
  });

  it('Remember starts unticked every time the dialog opens', async () => {
    await open(await blank());
    const openSign = async () => { fireEvent.click(screen.getByRole('button', { name: /Sign/ })); fireEvent.click(await screen.findByRole('menuitem', { name: 'Signature' })); };
    await openSign();
    fireEvent.click(screen.getByLabelText('Remember on this browser'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await openSign();
    expect(screen.getByLabelText('Remember on this browser').checked).toBe(false);
  });
});
