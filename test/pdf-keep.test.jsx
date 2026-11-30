import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';

// PH-227: keep work and Recent files. pdf.js is stubbed; the store is the in-memory one passed through the prop
// (fake-indexeddb isn't a devDependency), so the same store survives an unmount, like IndexedDB survives a reload.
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
const { PdfWorkbench, memoryPdfStore, pdfStore } = await import('../src/pdf/index.js');
const { highestId, recentRow, workState } = await import('../src/pdf/keep.js');
const { newMarkId } = await import('../src/pdf/marks.js');
const { newKey } = await import('../src/pdf/model.js');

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
  await screen.findByText(new RegExp(`^${n} pages`));
}
const tool = (name) => within(screen.getByRole('toolbar', { name: /^(Home|Edit|Pages|Sign|Convert) tools$/ })).getByRole('button', { name });
const pageBox = () => screen.getByRole('textbox', { name: 'Page number' });
/** Wait until the debounced write has landed in the store. */
const settled = (store, test) => waitFor(async () => expect(test(await store.list())).toBe(true), { timeout: 2000 });

describe('keep.js', () => {
  it('finds the highest id and builds the Recent row and state', () => {
    expect(highestId(['p1', 'p12', 'x99', 'p3'], 'p')).toBe(12);
    expect(highestId([], 'm')).toBe(0);
    expect(recentRow([{ name: 'A.pdf', size: 10 }, { name: 'B.pdf', size: 5 }], [{}, {}, {}], 7)).toEqual({ name: 'A.pdf', files: 2, pages: 3, size: 15, opened: 7 });
    const st = workState({ files: [], pages: [], formValues: {}, lockForms: false, ocr: new Map([['s1:0', { lines: [] }]]), current: 0, tool: 'select', view: 'read', zoom: 'fit', panel: 'pages', opts: {} });
    expect(st.ocr).toEqual([['s1:0', { lines: [] }]]);
    expect(st).not.toHaveProperty('history');
  });

  it('memory store: newest first, remove forgets one (and the last-open pointer), clear forgets all', async () => {
    const s = memoryPdfStore();
    await s.save('a', { name: 'a.pdf', opened: 1 }, { v: 1 });
    await s.save('b', { name: 'b.pdf', opened: 2 }, { v: 1 });
    await s.saveBytes('a', 's1', new Uint8Array([1, 2]));
    await s.setLast('a');
    expect((await s.list()).map((r) => r.id)).toEqual(['b', 'a']);
    expect([...(await s.load('a')).bytes.keys()]).toEqual(['s1']);
    await s.remove('a');
    expect(await s.last()).toBe(null);
    expect(await s.load('a')).toBe(null);
    await s.clear();
    expect(await s.list()).toEqual([]);
  });

  it('IndexedDB store rejects plainly where there is no IndexedDB (the workbench shows its banner)', async () => {
    await expect(pdfStore('t').list()).rejects.toThrow(/IndexedDB/);
  });
});

describe('PdfWorkbench keeps work', () => {
  it('puts the last document back after a reload: pages, order, rotation, page, tool and view', async () => {
    const store = memoryPdfStore();
    const first = mount(store);
    expect(screen.getByText(/kept in this browser until you remove it/)).toBeTruthy();
    await openFile();
    // Turn page 1, delete page 3, go to page 2, pick Highlight.
    fireEvent.click(screen.getByRole('button', { name: 'Rotate picked pages right' }));
    fireEvent.change(pageBox(), { target: { value: '3' } });
    fireEvent.keyDown(pageBox(), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Delete picked pages' }));
    await screen.findByText(/^2 pages/);
    fireEvent.change(pageBox(), { target: { value: '2' } });
    fireEvent.keyDown(pageBox(), { key: 'Enter' });
    fireEvent.click(tool('Highlight'));
    await settled(store, (rows) => rows.length === 1 && rows[0].pages === 2);
    await waitFor(async () => expect((await store.load((await store.list())[0].id)).state.tool).toBe('hl'));
    first.unmount();

    mount(store);
    await screen.findByText(/^2 pages/);
    expect(screen.getByText('Deal.pdf')).toBeTruthy();
    await waitFor(() => expect(pageBox().value).toBe('2'));
    expect(tool('Highlight').getAttribute('aria-pressed')).toBe('true');
    // Undo starts fresh after a restore.
    expect(screen.getByRole('button', { name: 'Undo' }).disabled).toBe(true);
    // The download is built from the kept bytes: page 1 turned, page 3 gone.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
    await waitFor(() => expect(saved.length).toBe(1));
    const out = await PDFDocument.load(saved[0].bytes);
    expect(out.getPages().map((p) => [p.getWidth(), p.getRotation().angle])).toEqual([[300, 90], [400, 0]]);
  });

  it('keeps marks, pending removals and form values, and new marks get fresh ids', async () => {
    const store = memoryPdfStore();
    const bytes = new Uint8Array(await makePdf(1));
    const pages = [{ key: 'p40', src: 's9', index: 0, rotate: 0, marks: [
      { id: 'm70', type: 'stamp', label: 'PAID', date: '11/30/2026', rot: 0, box: { x: 10, y: 10, w: 120, h: 40 } },
      { id: 'm71', type: 'remove', mode: 'redact', scope: 'box', rects: [{ x: 50, y: 50, w: 40, h: 20 }], box: { x: 50, y: 50, w: 40, h: 20 }, text: '', rot: 0 },
    ] }];
    await store.saveBytes('w1', 's9', bytes);
    await store.save('w1', recentRow([{ id: 's9', name: 'Kept.pdf', size: bytes.length }], pages, 1), workState({
      files: [{ id: 's9', name: 'Kept.pdf', size: bytes.length, fields: 0 }], pages, formValues: { s9: { Buyer: 'Jordan' } }, lockForms: true,
      ocr: new Map(), current: 0, tool: 'select', view: 'read', zoom: 125, panel: 'pages', opts: {},
    }));
    await store.setLast('w1');
    mount(store);
    await screen.findByText(/^1 page · 2 marks/);
    expect(screen.getByText('125%')).toBeTruthy();
    expect(Number(newMarkId().slice(1))).toBeGreaterThan(71);
    expect(Number(newKey().slice(1))).toBeGreaterThan(40);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
    expect(await screen.findByText(/1 redaction will be permanent/)).toBeTruthy();
    await waitFor(async () => expect((await store.load('w1')).state.formValues).toEqual({ s9: { Buyer: 'Jordan' } }));
  });

  it('lists Recent files after Close; a click reopens, Remove forgets one, Clear all asks first', async () => {
    const store = memoryPdfStore();
    mount(store);
    await openFile('Deal.pdf', 3);
    await settled(store, (rows) => rows.length === 1);
    fireEvent.click(screen.getByRole('button', { name: /^Close PDF/ }));
    await screen.findByRole('heading', { name: 'Recent files' });
    await openFile('Title.pdf', 2);
    await settled(store, (rows) => rows.length === 2);
    fireEvent.click(screen.getByRole('button', { name: /^Close PDF/ }));
    const list = await screen.findByRole('list');
    await waitFor(() => expect(within(list).getAllByRole('listitem').length).toBe(2));
    expect(within(list).getAllByRole('listitem')[0].textContent).toMatch(/Title\.pdf.*2 pages · .*B · opened just now/);

    // Reopen Deal.pdf from Recent.
    await act(async () => { fireEvent.click(within(list).getByText('Deal.pdf')); });
    await screen.findByText(/^3 pages/);
    fireEvent.click(screen.getByRole('button', { name: /^Close PDF/ }));
    await screen.findByRole('heading', { name: 'Recent files' });

    // Remove one.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove Title.pdf from Recent' })); });
    await waitFor(() => expect(screen.getAllByRole('listitem').length).toBe(1));
    expect((await store.list()).map((r) => r.name)).toEqual(['Deal.pdf']);

    // Clear all asks; Cancel keeps it, Clear all empties it.
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect((await store.list()).length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await act(async () => { fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear all' })); });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Recent files' })).toBeNull());
    expect(await store.list()).toEqual([]);
  });

  it('a full or blocked store shows the banner and the page still works', async () => {
    const fail = () => Promise.reject(Object.assign(new Error('quota'), { name: 'QuotaExceededError' }));
    const store = { list: fail, load: fail, save: fail, saveBytes: fail, remove: fail, clear: fail, last: fail, setLast: fail };
    mount(store);
    await screen.findByText(/Work isn’t being kept in this browser/);
    await openFile();
    fireEvent.click(screen.getByRole('button', { name: 'Rotate picked pages right' }));
    expect(screen.getByText(/Work isn’t being kept in this browser/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
    await waitFor(() => expect(saved.length).toBe(1));
  });

  it('store={false} keeps nothing and says nothing about keeping', async () => {
    mount(false);
    expect(screen.queryByText(/kept in this browser/)).toBeNull();
    expect(screen.getByText(/nothing is uploaded/)).toBeTruthy();
    await openFile();
    expect(screen.queryByText(/Work isn’t being kept/)).toBeNull();
  });

  it('files that can\'t be stored: the banner stays, no half-kept Recent entry, and the state is never written', async () => {
    const store = memoryPdfStore();
    const save = vi.spyOn(store, 'save');
    store.saveBytes = () => Promise.reject(Object.assign(new Error('quota'), { name: 'QuotaExceededError' }));
    mount(store);
    await openFile();
    await screen.findByText(/Work isn’t being kept in this browser/);
    fireEvent.click(screen.getByRole('button', { name: 'Rotate picked pages right' }));
    await new Promise((r) => { setTimeout(r, 700); });
    expect(screen.getByText(/Work isn’t being kept in this browser/)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    expect(await store.list()).toEqual([]);
    expect(await store.last()).toBe(null);
  });

  it('turning a page writes only the small view record, not the pages and marks', async () => {
    const store = memoryPdfStore();
    mount(store);
    await openFile();
    await settled(store, (rows) => rows.length === 1);
    const save = vi.spyOn(store, 'save');
    const saveView = vi.spyOn(store, 'saveView');
    fireEvent.change(pageBox(), { target: { value: '3' } });
    fireEvent.keyDown(pageBox(), { key: 'Enter' });
    await waitFor(() => expect(saveView).toHaveBeenCalled());
    expect(save).not.toHaveBeenCalled();
    expect((await store.load((await store.list())[0].id)).state.current).toBe(2);
  });

  it('opening a file that is already kept offers the kept copy with its marks', async () => {
    const store = memoryPdfStore();
    mount(store);
    await openFile('Deal.pdf', 3);
    fireEvent.click(screen.getByRole('button', { name: 'Rotate picked pages right' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete picked pages' }));
    await screen.findByText(/^2 pages/);
    await settled(store, (rows) => rows.length === 1 && rows[0].pages === 2);
    const file = new File([await makePdf(3)], 'Deal.pdf', { type: 'application/pdf' });
    const kept = (await store.list())[0];
    // Same name and size as the kept original (makePdf is deterministic).
    expect(kept.size).toBe(file.size);
    await act(async () => { fireEvent.change(document.querySelectorAll('input[type=file]')[0], { target: { files: [file] } }); });
    const dialog = await screen.findByRole('dialog');
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Open kept copy' })); });
    await screen.findByText(/^2 pages/);
    expect((await store.list()).length).toBe(1);
  });
});
