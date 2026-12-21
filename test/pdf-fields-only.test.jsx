import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument, PDFName, PDFSignature, PDFTextField } from 'pdf-lib';

// BLK-121 fields only: the workbench as a layout editor that hands back JSON. pdf.js is stubbed.
//
const saved = [];
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const line = (id, x, y, text, size = 10) => ({ id, x, y, w: text.length * size * 0.5, size, ascent: 0.75, descent: -0.25, text });
const LINES = [line('l1', 72, 700, 'Buyer name:'), line('l2', 72, 650, 'Date: ________'), line('l3', 90, 600, 'Extended warranty')];
const RULES = { hlines: [{ x0: 140, x1: 340, y: 700 }], rects: [{ x: 72, y: 598, w: 12, h: 12 }] };
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async (_d, index) => (index === 0 ? RULES : { hlines: [], rects: [] })),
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

vi.mock('../src/pdf/sigImage.js', () => ({
  INK: '#0b2a6b',
  loadSignatureFonts: vi.fn(async () => [{ name: 'Caveat', family: 'mk-pdf-caveat', weight: '600' }]),
  typedToPng: vi.fn(() => ({ src: PNG, w: 300, h: 90 })),
  trimToPng: vi.fn(() => null),
  imageToPng: vi.fn(),
}));

afterEach(() => { cleanup(); saved.length = 0; });

const blank = async () => { const d = await PDFDocument.create(); d.addPage([612, 792]); d.addPage([612, 792]); return d.save(); };
let S = 1;
const px = (x, y) => ({ clientX: x * S, clientY: (792 - y) * S });
const layers = () => [...document.querySelectorAll('.mk-pdf-layer')];
const { exportFields, importFields } = await import('../src/pdf/index.js');
const SIGNERS = [{ value: 'buyer', label: 'Buyer', color: '#1a56db' }, { value: 'dealer', label: 'Dealer', color: '#c4161c' }];

async function openFieldsOnly(props = {}) {
  const file = new File([await blank()], 'Deal.pdf', { type: 'application/pdf' });
  const onSave = vi.fn();
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" file={file} fieldsOnly={{ signers: SIGNERS, onSave, ...props }} /></OverlayProvider>);
  await screen.findByText(/^2 pages/);
  const layer = await waitFor(() => { const l = document.querySelector('.mk-pdf-layer'); if (!l) throw new Error('no layer'); return l; });
  S = parseFloat(layer.style.width) / 612;
  return { layer, onSave };
}
const drag = (el, a, b) => {
  fireEvent.pointerDown(el, a);
  fireEvent.pointerMove(el, b);
  fireEvent.pointerUp(el, b);
};

describe('BLK-121 PdfWorkbench fields only', () => {
  it('opens the given file with one Fields tab, no Download, and hands the fields back as JSON per signer', async () => {
    const { layer, onSave } = await openFieldsOnly();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Fields']);
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Open/ })).toBeNull();
    expect(screen.queryByText('Lock form on download')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Signature' }));
    drag(layer, px(100, 200), px(280, 164));
    // The new field is picked, which shows the Format tab: back to Fields to change the signer.
    fireEvent.click(screen.getByRole('tab', { name: 'Fields' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'New fields are for' }), { target: { value: 'dealer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Initials' }));
    expect(document.querySelector('.mk-pdf-mark-field-signer')).not.toBeNull();
    drag(layer, px(400, 200), px(460, 170));
    fireEvent.click(screen.getByRole('button', { name: 'Save fields' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    const [fields, meta] = onSave.mock.calls[0];
    expect(meta).toEqual({ pages: 2 });
    expect(fields.map((f) => [f.kind, f.signer, f.page])).toEqual([['signature', 'buyer', 0], ['initials', 'dealer', 0]]);
    expect(fields[0]).toMatchObject({ x: expect.any(Number), y: expect.any(Number), w: expect.any(Number), h: expect.any(Number), required: false });
    expect(saved).toHaveLength(0);
  });

  it('puts back a saved layout, coloured by signer', async () => {
    const fields = [{ page: 0, kind: 'date', name: 'Date', required: true, signer: 'dealer', x: 72, y: 100, w: 100, h: 20, rot: 0 }];
    const { onSave } = await openFieldsOnly({ fields });
    await waitFor(() => expect(document.querySelectorAll('.mk-pdf-mark-field-signer')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Save fields' }));
    expect(onSave.mock.calls[0][0]).toEqual([expect.objectContaining({ page: 0, kind: 'date', name: 'Date', required: true, signer: 'dealer', x: 72, y: 100 })]);
  });
});

describe('exportFields / importFields', () => {
  it('round-trips, keyed by the original page, and skips unusable rows', () => {
    const byPage = importFields([
      { page: 2, kind: 'initials', name: 'B init', signer: 'buyer', x: 1, y: 2, w: 30, h: 20 },
      { page: 0, kind: 'nope', name: 'x', x: 1, y: 1, w: 1, h: 1 },
      { page: -1, kind: 'text', name: 'y', x: 1, y: 1, w: 1, h: 1 },
    ]);
    expect(Object.keys(byPage)).toEqual(['2']);
    const pages = [{ index: 2, marks: byPage[2] }];
    expect(exportFields(pages)).toEqual([{ page: 2, kind: 'initials', name: 'B init', required: false, signer: 'buyer', x: 1, y: 2, w: 30, h: 20, rot: 0 }]);
  });
});
