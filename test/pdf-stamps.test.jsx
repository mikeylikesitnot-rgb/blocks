import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';

// PH-231: Stamp every page in the workbench: dialog, live preview, one undo step, kept, written on download.
// pdf.js is stubbed (as in pdf-keep.test.jsx); the in-memory store stands in for IndexedDB.
const saved = [];
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => ({ numPages: (await PDFDocument.load(bytes)).getPageCount(), destroy: vi.fn(), getOutline: vi.fn(async () => []) })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async () => false),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(),
  saveFile: vi.fn((name, bytes, type) => saved.push({ name, bytes, type })),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  pageTextLines: vi.fn(async () => ({ lines: [], view: [0, 0, 612, 792] })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#1d1d1f', bg: '#ffffff' }))),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
}));

const { OverlayProvider } = await import('../src/index.js');
const { PdfWorkbench, memoryPdfStore } = await import('../src/pdf/index.js');
import { PDFArray, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

afterEach(() => { cleanup(); saved.length = 0; });

if (!File.prototype.arrayBuffer) {
  File.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsArrayBuffer(this); });
  };
}

async function makePdf(n) {
  // No creation/modification dates: the same pages give the same bytes (and size) every time.
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < n; i += 1) doc.addPage([300 + i * 100, 500]);
  return doc.save();
}
const mount = (store) => render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" store={store} /></OverlayProvider>);
async function openFile(name = 'Deal.pdf', n = 3) {
  const file = new File([await makePdf(n)], name, { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(new RegExp(`^${n} pages?`));
}
const tool = (name) => within(screen.getByRole('toolbar', { name: /^(Home|Edit|Pages|Sign|Convert) tools$/ })).getByRole('button', { name });
const pageBox = () => screen.getByRole('textbox', { name: 'Page number' });
/** Wait until the debounced write has landed in the store. */
const settled = (store, test) => waitFor(async () => expect(test(await store.list())).toBe(true), { timeout: 2000 });


const stampTexts = () => [...document.querySelectorAll('svg.mk-pdf-stamps')].flatMap((svg) => [...svg.childNodes].map((t) => t.textContent));
const ribbonTool = (name) => within(screen.getByRole('toolbar', { name: 'Pages tools' })).getByRole('button', { name });
const dialog = () => screen.getByRole('dialog');
/** Every content stream of page i, decoded, latin1. */
async function pageOps(bytes, i = 0) {
  const doc = await PDFDocument.load(bytes);
  const c = doc.getPage(i).node.Contents();
  const refs = c instanceof PDFArray ? c.asArray() : [doc.getPage(i).node.get(PDFName.of('Contents'))];
  return refs.map((r) => { const st = doc.context.lookup(r); return Buffer.from(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents()).toString('latin1'); }).join('');
}
const hex = (s) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();

describe('PdfWorkbench stamps', () => {
  it('previews while the dialog is open, applies as one undo step, redoes, and keeps the stamp', async () => {
    const store = memoryPdfStore();
    const first = mount(store);
    await openFile('Deal.pdf', 3);
    fireEvent.click(screen.getByRole('tab', { name: 'Pages' }));
    fireEvent.click(ribbonTool('Page numbers'));
    // Live preview before Apply.
    await waitFor(() => expect(stampTexts()).toContain('Page 1 of 3'));
    fireEvent.change(within(dialog()).getByLabelText('Format'), { target: { value: '{page} / {pages}' } });
    await waitFor(() => expect(stampTexts()).toContain('1 / 3'));
    // Cancel takes the preview away.
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(stampTexts()).toEqual([]));
    expect(screen.getByRole('button', { name: 'Undo' }).disabled).toBe(true);

    fireEvent.click(ribbonTool('Page numbers'));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(stampTexts()).toContain('Page 1 of 3');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(stampTexts()).toEqual([]));
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    await waitFor(() => expect(stampTexts()).toContain('Page 1 of 3'));
    await waitFor(async () => {
      const rows = await store.list();
      expect((await store.load(rows[0].id)).state.stamps?.length).toBe(1);
    }, { timeout: 2000 });
    first.unmount();

    mount(store);
    await screen.findByText(/^3 pages/);
    await waitFor(() => expect(stampTexts()).toContain('Page 1 of 3'));
    // Written into the download, numbered after a page is deleted.
    fireEvent.click(screen.getByRole('button', { name: 'Delete picked pages' }));
    await screen.findByText(/^2 pages/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
    await waitFor(() => expect(saved.length).toBe(1));
    expect(await pageOps(saved[0].bytes, 1)).toContain(hex('Page 2 of 2'));
  });

  it('edits and removes an applied stamp from the Stamps list; custom ranges are checked', async () => {
    mount(memoryPdfStore());
    await openFile('Deal.pdf', 3);
    fireEvent.click(screen.getByRole('tab', { name: 'Pages' }));
    fireEvent.click(ribbonTool('Watermark'));
    fireEvent.change(within(dialog()).getByLabelText('Text'), { target: { value: 'DRAFT' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Custom' }));
    fireEvent.change(within(dialog()).getByLabelText('Custom pages'), { target: { value: '7' } });
    expect(within(dialog()).getByText(/None of those pages/)).toBeTruthy();
    fireEvent.change(within(dialog()).getByLabelText('Custom pages'), { target: { value: '1-2' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(stampTexts().filter((t) => t === 'DRAFT').length).toBeGreaterThan(0));

    fireEvent.click(ribbonTool('Bates numbers'));
    expect(within(within(dialog()).getByRole('list', { name: 'Applied stamps' })).getByText('Watermark')).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Edit watermark' }));
    fireEvent.change(within(dialog()).getByLabelText('Text'), { target: { value: 'COPY' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(stampTexts()).toContain('COPY'));
    expect(stampTexts()).not.toContain('DRAFT');

    fireEvent.click(ribbonTool('Header & footer'));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove watermark' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(stampTexts()).not.toContain('COPY'));
    // Undo brings the removed one back.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(stampTexts()).toContain('COPY'));
  });

  it('warns when Helvetica cannot draw the text', async () => {
    mount(memoryPdfStore());
    await openFile('Deal.pdf', 1);
    fireEvent.click(screen.getByRole('tab', { name: 'Pages' }));
    fireEvent.click(ribbonTool('Watermark'));
    fireEvent.change(within(dialog()).getByLabelText('Text'), { target: { value: 'Черновик' } });
    expect(within(dialog()).getByText(/Helvetica can’t draw/)).toBeTruthy();
  });
});

describe('Stamp dialog review fixes', () => {
  it('number boxes take typed values past the minimum, clamp on leaving, and ⌘Z does nothing under the dialog', async () => {
    mount(memoryPdfStore());
    await openFile('Deal.pdf', 2);
    fireEvent.click(screen.getByRole('tab', { name: 'Pages' }));
    fireEvent.click(ribbonTool('Page numbers'));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(ribbonTool('Watermark'));
    const size = within(dialog()).getByLabelText('Font size (pt)');
    fireEvent.change(size, { target: { value: '1' } });
    fireEvent.change(size, { target: { value: '12' } });
    expect(size.value).toBe('12');
    const op = within(dialog()).getByLabelText('Opacity (%)');
    fireEvent.change(op, { target: { value: '3' } });
    fireEvent.change(op, { target: { value: '30' } });
    expect(op.value).toBe('30');
    fireEvent.change(op, { target: { value: '2' } });
    fireEvent.blur(op);
    expect(op.value).toBe('5');
    // Undo keys don't reach the pages while the dialog is open.
    fireEvent.keyDown(within(dialog()).getByRole('button', { name: 'Apply' }), { key: 'z', metaKey: true });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(stampTexts()).toContain('Page 1 of 2'));
  });
});
