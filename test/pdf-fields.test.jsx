import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument, PDFName, PDFSignature, PDFTextField } from 'pdf-lib';

// PH-230 form fields in the workbench: pdf.js is stubbed (a page with a labelled blank line, a date blank and a
// checkbox square); pdf-lib writes for real.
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
  fireEvent.click(screen.getByRole('tab', { name: 'Sign' }));
  fireEvent.click(screen.getByRole('button', { name }));
};
const drag = (el, a, b, extra = {}) => {
  fireEvent.pointerDown(el, { ...a, ...extra });
  fireEvent.pointerMove(el, { ...b, ...extra });
  fireEvent.pointerUp(el, { ...b, ...extra });
};
const download = async () => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
  await waitFor(() => expect(saved).toHaveLength(1));
  return PDFDocument.load(saved[0].bytes);
};

describe('PH-230 create form fields', () => {
  it('draws a text field named after its label, fills it, renames it, and downloads a real field', async () => {
    const layer = await open();
    tool('Text field');
    drag(layer, px(140, 716), px(340, 701));
    // Named after the label before it, fillable at once, with its properties and 8 handles.
    const input = await screen.findByRole('textbox', { name: 'Buyer name' });
    expect(await screen.findByText(/1 form field/)).toBeTruthy();
    const props = screen.getByRole('group', { name: 'Text field properties' });
    expect(document.querySelectorAll('.mk-pdf-handle-pt')).toHaveLength(8);
    fireEvent.change(input, { target: { value: 'Jordan Reyes' } });
    // A name already in use is refused; a new one is saved.
    const name = within(props).getByRole('textbox', { name: 'Name' });
    fireEvent.change(name, { target: { value: '  ' } });
    expect(within(props).getByRole('alert').textContent).toMatch(/needs a name/);
    // Esc puts the name back, even though the blur that follows would save it.
    fireEvent.change(name, { target: { value: 'Typo' } });
    fireEvent.keyDown(name, { key: 'Escape' });
    fireEvent.blur(name);
    expect(screen.queryByRole('textbox', { name: 'Typo' })).toBeNull();
    fireEvent.click(document.querySelector('.mk-pdf-fieldtag'));
    fireEvent.focus(document.querySelector('.mk-pdf-fieldtag'));
    const name2 = within(screen.getByRole('group', { name: 'Text field properties' })).getByRole('textbox', { name: 'Name' });
    fireEvent.change(name2, { target: { value: 'Buyer' } });
    fireEvent.keyDown(name2, { key: 'Enter' });
    await screen.findByRole('textbox', { name: 'Buyer' });
    const props2 = screen.getByRole('group', { name: 'Text field properties' });
    fireEvent.click(within(props2).getByRole('checkbox', { name: 'Required' }));
    fireEvent.change(within(props2).getByRole('combobox', { name: 'Font size' }), { target: { value: '12' } });
    // Fields aren't comments, and don't count as marks.
    expect(screen.queryByText(/\bmarks?\b/)).toBeNull();
    const doc = await download();
    const tf = doc.getForm().getField('Buyer');
    expect(tf).toBeInstanceOf(PDFTextField);
    expect(tf.getText()).toBe('Jordan Reyes');
    expect(tf.isRequired()).toBe(true);
    expect(tf.acroField.getDefaultAppearance()).toContain('12 Tf');
  });

  it('resizes with the shapes’ handles, moves by its tag, and Undo/Redo cover it', async () => {
    const layer = await open();
    tool('Checkbox');
    fireEvent.pointerDown(layer, px(300, 400));
    fireEvent.pointerUp(layer, px(300, 400));
    const box = await screen.findByRole('checkbox', { name: 'checkbox_1' });
    const wrap = box.closest('[data-mk-mark]');
    expect(parseFloat(wrap.style.width)).toBeCloseTo(14 * S, 3);
    drag(document.querySelector('.mk-pdf-handle-se'), px(307, 393), px(317, 383));
    await waitFor(() => expect(parseFloat(document.querySelector('.mk-pdf-mark-field').style.width)).toBeCloseTo(24 * S, 3));
    const left = parseFloat(document.querySelector('.mk-pdf-mark-field').style.left);
    drag(document.querySelector('.mk-pdf-fieldtag'), px(300, 410), px(350, 410));
    await waitFor(() => expect(parseFloat(document.querySelector('.mk-pdf-mark-field').style.left)).toBeCloseTo(left + 50 * S, 3));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(parseFloat(document.querySelector('.mk-pdf-mark-field').style.left)).toBeCloseTo(left, 3));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'checkbox_1' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(await screen.findByRole('checkbox', { name: 'checkbox_1' })).toBeTruthy();
    // ⌫ on the picked field deletes it.
    fireEvent.focus(document.querySelector('.mk-pdf-fieldtag'));
    fireEvent.keyDown(layers()[0], { key: 'Delete' });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'checkbox_1' })).toBeNull());
  });

  it('date and signature fields: format, placeholder, and the download writes a date action and a /Sig field', async () => {
    const layer = await open();
    tool('Date field');
    drag(layer, px(400, 300), px(500, 280));
    const date = await screen.findByRole('textbox', { name: 'date_1' });
    expect(date.getAttribute('placeholder')).toBe('mm/dd/yyyy');
    const props = screen.getByRole('group', { name: 'Date field properties' });
    fireEvent.change(within(props).getByRole('combobox', { name: 'Date format' }), { target: { value: 'yyyy-mm-dd' } });
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'date_1' }).getAttribute('placeholder')).toBe('yyyy-mm-dd'));
    tool('Signature field');
    drag(layer, px(100, 200), px(280, 164));
    expect(await screen.findByRole('button', { name: 'signature_1' })).toBeTruthy();
    expect(await screen.findByText(/2 form fields/)).toBeTruthy();
    const doc = await download();
    const form = doc.getForm();
    const aa = form.getField('date_1').acroField.dict.lookup(PDFName.of('AA'));
    expect(aa.lookup(PDFName.of('F')).lookup(PDFName.of('JS')).decodeText()).toBe('AFDate_FormatEx("yyyy-mm-dd");');
    expect(form.getField('signature_1')).toBeInstanceOf(PDFSignature);
  });

  it('Sign here in a signature field fits the signature into its box', async () => {
    const layer = await open();
    tool('Signature field');
    drag(layer, px(100, 236), px(280, 200)); // 180 × 36
    fireEvent.click(await screen.findByRole('button', { name: 'signature_1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Type' }));
    fireEvent.change(await screen.findByLabelText('Full name'), { target: { value: 'Michael Nguyen' } });
    await screen.findByRole('radio', { name: /Michael Nguyen/ });
    fireEvent.click(screen.getByRole('button', { name: 'Place signature' }));
    const sig = await waitFor(() => { const m = document.querySelector('.mk-pdf-mark-image'); if (!m) throw new Error('none'); return m; });
    // 300 × 90 fitted into 180 × 36: 120 × 36, centred.
    expect(parseFloat(sig.style.width)).toBeCloseTo(120 * S, 3);
    expect(parseFloat(sig.style.height)).toBeCloseTo(36 * S, 3);
    expect(parseFloat(sig.style.left)).toBeCloseTo(130 * S, 3);
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
  });

  it('Detect fields suggests the blanks on the page; Reject drops one, Accept all adds the rest as one undo step', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Sign' }));
    fireEvent.click(screen.getByRole('button', { name: 'Detect fields' }));
    expect((await screen.findAllByText(/3 suggested fields/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('group', { name: 'Suggested Text field: Buyer name' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Suggested Date field: Date' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Suggested Checkbox: Extended warranty' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reject Date' }));
    await waitFor(() => expect(document.querySelectorAll(".mk-pdf-suggest")).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));
    expect(await screen.findByRole('textbox', { name: 'Buyer name' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Extended warranty' })).toBeTruthy();
    expect(document.querySelector('.mk-pdf-suggest')).toBeNull();
    expect(screen.getByText(/2 form fields/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByText(/2 form fields/)).toBeNull());
    expect(screen.queryByRole('checkbox', { name: 'Extended warranty' })).toBeNull();
  });

  it('a new field is kept in this browser with its value', async () => {
    const store = memoryPdfStore();
    const layer = await open(store);
    tool('Text field');
    drag(layer, px(100, 400), px(250, 380));
    const input = await screen.findByRole('textbox', { name: 'text_1' });
    fireEvent.change(input, { target: { value: 'Kept' } });
    await waitFor(async () => {
      const st = (await store.load((await store.list())[0].id)).state;
      const m = st.pages[0].marks[0];
      expect(m).toMatchObject({ type: 'field', kind: 'text', name: 'text_1' });
      expect(st.formValues['@fields'][m.id]).toBe('Kept');
    }, { timeout: 3000 });
  });
});
