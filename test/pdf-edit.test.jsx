import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { PDFDocument, PDFArray, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';

// Story 3 in the workbench: pdf.js reading and drawing are stubbed; pdf-lib writes for real.
const JPEG = new Uint8Array(fs.readFileSync(path.resolve('test/fixtures/px.jpg')));
const saved = [];
const lineFor = (id, text, x, y, w) => ({ id, text, x, y, w, size: 12, family: 'serif', bold: false, italic: false, ascent: 0.9, descent: -0.22 });
const LINES = [
  [lineFor('a', 'Jordan Reyez', 60, 700, 70), lineFor('b', '2019 Ford F150 XLT', 60, 660, 110)],
  [lineFor('c', 'Buyers Guide · Ford F150', 60, 700, 140)],
  [],
];
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => ({ numPages: (await PDFDocument.load(bytes)).getPageCount(), destroy: vi.fn() })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async () => false),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(async () => ({ jpeg: JPEG, width: 612, height: 792 })),
  saveFile: vi.fn((name, bytes, type) => saved.push({ name, bytes, type })),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
  pageTextLines: vi.fn(async (_doc, index) => ({ lines: LINES[index] || [], view: [0, 0, 612, 792] })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#1d1d1f', bg: '#ffffff' }))),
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
afterEach(() => { cleanup(); saved.length = 0; });

async function threePages() {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.TimesRoman);
  doc.addPage([612, 792]).drawText('Jordan Reyez', { x: 60, y: 700, size: 12, font: f });
  doc.addPage([612, 792]).drawText('Buyers Guide', { x: 60, y: 700, size: 12, font: f });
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
async function open() {
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" /></OverlayProvider>);
  const file = new File([await threePages()], 'Deal.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(/^3 pages/);
  await waitFor(() => { if (!document.querySelector('.mk-pdf-layer')) throw new Error('no layer'); });
  fireEvent.click(screen.getByRole('button', { name: 'Edit text' }));
}
const editLine = async (name, value, key = 'Enter') => {
  fireEvent.click(await screen.findByRole('button', { name: `Edit line: ${name}` }));
  const box = await screen.findByRole('textbox', { name: 'Edit line' });
  expect(box.value).toBe(name);
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key });
};
const download = async (choice) => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
  if (choice) {
    fireEvent.click(await screen.findByLabelText(new RegExp(choice)));
    fireEvent.click(screen.getAllByRole('button', { name: 'Download' }).at(-1));
  }
  await waitFor(() => expect(saved).toHaveLength(1));
  return saved[0].bytes;
};

describe('PdfWorkbench edit text', () => {
  it('edits a line in place and writes the new words in its place', async () => {
    await open();
    await editLine('Jordan Reyez', 'Jordan Reyes');
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
    const out = await ops(await download());
    expect(out).toContain(hex('Jordan Reyes'));
    expect(out).not.toContain(hex('Jordan Reyez'));
    expect(out).toMatch(/1 1 1 rg/); // the page's background behind the new line
  });

  it('Esc cancels, and Undo change puts the original back', async () => {
    await open();
    await editLine('Jordan Reyez', 'Nobody', 'Escape');
    expect(screen.queryByText(/· \d+ marks?/)).toBeNull();
    await editLine('Jordan Reyez', 'Jordan Reyes');
    await screen.findByText(/1 mark/);
    fireEvent.keyDown(screen.getByRole('button', { name: /Edited line: Jordan Reyes/ }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Undo change' }));
    await waitFor(() => expect(screen.queryByText(/· 1 mark/)).toBeNull());
  });

  it('a scanned page says so', async () => {
    await open();
    fireEvent.keyDown(screen.getAllByRole('option')[0], { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getAllByRole('option')[1], { key: 'ArrowDown' });
    expect(await screen.findByText(/No text on this page: it’s a scan/)).toBeTruthy();
  });

  it('find & replace changes every page in one undo step', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Find & replace' }));
    fireEvent.change(await screen.findByLabelText('Find'), { target: { value: 'F150' } });
    fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'F-150' } });
    expect(await screen.findByText('2 matches on 2 pages')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Replace all' }));
    expect(await screen.findByText(/2 marks/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByText(/· \d+ marks?$/)).toBeNull());
  });

  it('Download saves straight away, without asking what to do with the old words', async () => {
    await open();
    expect(screen.queryByText(/cover the old words/)).toBeNull();
    await editLine('Jordan Reyez', 'Jordan Reyes');
    await screen.findByText(/1 mark/);
    const bytes = await download();
    expect(await ops(bytes, 0)).not.toContain(hex('Reyez'));
    expect(await ops(bytes, 0)).toContain(hex('Jordan Reyes'));
    expect(await ops(bytes, 1)).toContain(hex('Buyers Guide'));
  });

  it('a page whose old words can’t be found becomes an image, and says so', async () => {
    const { pageWithout } = await import('../src/pdf/render.js');
    pageWithout.mockResolvedValueOnce({ jpeg: JPEG, view: [0, 0, 612, 792] });
    LINES[0].push(lineFor('z', 'Not in the file', 60, 300, 90));
    try {
      await open();
      await editLine('Not in the file', 'Changed');
      await screen.findByText(/1 mark/);
      const bytes = await download();
      expect(await ops(bytes, 0)).toContain(hex('Changed'));
      expect(await ops(bytes, 0)).not.toContain(hex('Jordan Reyez'));
      expect((await screen.findAllByText(/Page 1 was saved as an image/)).length).toBeGreaterThan(0);
    } finally { LINES[0].pop(); }
  });

  it('a page with a part that can’t be read is saved as an image, and says why', async () => {
    const { pageWithout } = await import('../src/pdf/render.js');
    pageWithout.mockResolvedValueOnce({ jpeg: JPEG, view: [0, 0, 612, 792] });
    const doc = await PDFDocument.load(await threePages());
    const raw = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1').replace('/BaseFont /Times-Roman', '/BaseFont /Times,Unicode MS /FontDescriptor 1 0 R');
    render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" /></OverlayProvider>);
    const file = new File([Buffer.from(raw, 'latin1')], 'Odd.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
    await screen.findByText(/^3 pages/);
    pageWithout.mockResolvedValue({ jpeg: JPEG, view: [0, 0, 612, 792] });
    await download();
    // Pages 1 and 2 use the font, page 3 is empty.
    expect((await screen.findAllByText(/Pages 1 and 2 were saved as images \(200 dpi\) because part of the page is damaged/)).length).toBeGreaterThan(0);
    // One page on its own keeps its number.
    saved.length = 0;
    fireEvent.click(screen.getAllByRole('option')[1]);
    fireEvent.click(screen.getAllByRole('button', { name: /^Extract/ })[0]);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect((await screen.findAllByText(/Page 2 was saved as an image \(200 dpi\) because part of the page is damaged/)).length).toBeGreaterThan(0);
    pageWithout.mockReset();
  });

  it('a page nothing can read is saved blank and named, and Extract saves the page that was picked', async () => {
    const { openPdf } = await import('../src/pdf/render.js');
    const bytes = await threePages();
    const own = (await PDFDocument.load(bytes)).getPages();
    // The viewer counts four pages: page 1 is damaged, so the save library only has the other three.
    openPdf.mockResolvedValueOnce({
      numPages: 4, destroy: vi.fn(),
      getPage: vi.fn(async (n) => { if (n === 1) throw new Error('Illegal character: 41'); return { ref: { num: own[n - 2].ref.objectNumber, gen: 0 } }; }),
    });
    render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" /></OverlayProvider>);
    await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [new File([bytes], 'Shifted.pdf', { type: 'application/pdf' })] } }); });
    await screen.findByText(/^4 pages/);
    const all = await download();
    expect((await PDFDocument.load(all)).getPageCount()).toBe(4);
    expect(await ops(all, 2)).toContain(hex('Buyers Guide'));
    expect((await screen.findAllByText(/Page 1 is damaged in this PDF and can’t be read, so it was saved as a blank page/)).length).toBeGreaterThan(0);
    saved.length = 0;
    fireEvent.click(screen.getAllByRole('option')[2]);
    fireEvent.click(screen.getAllByRole('button', { name: /^Extract/ })[0]);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(await ops(saved[0].bytes, 0)).toContain(hex('Buyers Guide'));
  });

  it('clicks inside the editor keep it open, so Undo change works with a mouse', async () => {
    await open();
    await editLine('Jordan Reyez', 'Jordan Reyes');
    await screen.findByText(/1 mark/);
    fireEvent.keyDown(screen.getByRole('button', { name: /Edited line: Jordan Reyes/ }), { key: 'Enter' });
    const box = await screen.findByRole('textbox', { name: 'Edit line' });
    fireEvent.pointerDown(box);
    fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Font' }));
    const undo = screen.getByRole('button', { name: 'Undo change' });
    fireEvent.pointerDown(undo);
    fireEvent.click(undo);
    await waitFor(() => expect(screen.queryByText(/· 1 mark/)).toBeNull());
  });

  it('switching tools saves the line being typed instead of dropping it', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit line: Jordan Reyez' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Edit line' }), { target: { value: 'Jordan Reyes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));
    expect(await screen.findByText(/1 mark/)).toBeTruthy();
  });

  it('warns before saving when a new line is too long for the page', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit line: Jordan Reyez' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Edit line' }), { target: { value: 'x'.repeat(400) } });
    expect(await screen.findByText(/Too long for the page/)).toBeTruthy();
  });
});
