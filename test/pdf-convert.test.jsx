import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { unzipSync, strFromU8 } from 'fflate';

// Story 4 in the workbench: OCR, pdf.js and canvas work are stubbed; pdf-lib and the exports run for real.
const saved = [];
const read = { calls: 0, hang: null };
const OCR_LINES = [
  { id: 'ocr0', text: 'Certificate of Title', x: 60, y: 720, w: 200, size: 18, family: 'sans', bold: false, italic: false, ascent: 0.8, descent: -0.22, conf: 96, low: false },
  { id: 'ocr1', text: 'Owner', x: 60, y: 680, w: 40, size: 12, family: 'sans', bold: false, italic: false, ascent: 0.8, descent: -0.22, conf: 90, low: false },
  { id: 'ocr2', text: 'JORDAN REYES', x: 300, y: 680, w: 90, size: 12, family: 'sans', bold: false, italic: false, ascent: 0.8, descent: -0.22, conf: 52, low: true },
];
const OCR_WORDS = [{ text: 'Certificate', x0: 60, y0: 720, x1: 150, y1: 720, size: 18, conf: 96 }];
vi.mock('../src/pdf/ocr.js', () => ({
  readPage: vi.fn(async () => {
    read.calls += 1;
    if (read.hang) await read.hang;
    return { lines: OCR_LINES, words: OCR_WORDS, view: [0, 0, 612, 792], rotate: 0, conf: 88 };
  }),
  stopOcr: vi.fn(async () => {}),
}));
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => ({ numPages: (await PDFDocument.load(bytes)).getPageCount(), destroy: vi.fn() })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  // Page 1 and 2 are scans; page 3 has text.
  isScanned: vi.fn(async (_doc, index) => index < 2),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(),
  pageAsPng: vi.fn(async (_doc, i) => new Uint8Array([137, 80, 78, 71, i])),
  imageToPdfBytes: vi.fn(async () => { const d = await PDFDocument.create(); d.addPage([792, 612]); return d.save(); }),
  saveFile: vi.fn((name, bytes, type) => saved.push({ name, bytes, type })),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
  pageTextLines: vi.fn(async (_doc, index) => ({ lines: index === 2 ? [{ id: 't1', text: 'Odometer 68,214', x: 60, y: 700, w: 100, size: 12, family: 'sans', bold: false, italic: false, ascent: 0.8, descent: -0.22 }] : [], view: [0, 0, 612, 792] })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#000000', bg: '#ffffff' }))),
}));
if (!File.prototype.arrayBuffer) {
  File.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsArrayBuffer(this); });
  };
}

const { OverlayProvider } = await import('../src/index.js');
const { PdfWorkbench } = await import('../src/pdf/index.js');
afterEach(() => { cleanup(); saved.length = 0; read.calls = 0; read.hang = null; });

const OCR = { workerPath: '/ocr/worker.min.js', corePath: '/ocr/core', langPath: '/ocr/lang' };
async function threePages() {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([612, 792]); doc.addPage([612, 792]);
  doc.addPage([612, 792]).drawText('Odometer 68,214', { x: 60, y: 700, size: 12, font: f });
  return doc.save();
}
async function open({ ocr = OCR, file } = {}) {
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" ocr={ocr} /></OverlayProvider>);
  const f = file || new File([await threePages()], 'Title.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [f] } }); });
  await waitFor(() => { if (!document.querySelector('.mk-pdf-file')) throw new Error('not open'); });
}
// Export lives on the ribbon's Convert tab: Word, Excel, Text, Images.
const pickExport = (label) => {
  fireEvent.click(screen.getByRole('tab', { name: 'Convert' }));
  fireEvent.click(within(screen.getByRole('toolbar', { name: 'Convert tools' })).getByRole('button', { name: label }));
};
const exportAs = async (label, { readFirst } = {}) => {
  pickExport(label);
  if (readFirst === false) fireEvent.click(await screen.findByLabelText(/Read \d scanned page/));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }));
  await waitFor(() => expect(saved).toHaveLength(1));
  return saved[0];
};

describe('PdfWorkbench reading scans and exports', () => {
  it('offers to read a scanned page, reads it, and shows how sure it was', async () => {
    await open();
    expect(await screen.findByText('Page 1 is a scan.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Read all 2 scanned pages' }));
    expect(await screen.findByText(/Page 1 was read · 88% sure/)).toBeTruthy();
    expect(screen.getByText(/1 line is unsure/)).toBeTruthy();
    expect(read.calls).toBe(2);
  });

  it('read pages are editable and searchable, and the download carries the text layer', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Read this page' }));
    await screen.findByText(/Page 1 was read/);
    fireEvent.click(screen.getByRole('button', { name: 'Edit text' }));
    expect(await screen.findByRole('button', { name: 'Edit line: Owner' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit line: JORDAN REYES \(unsure reading\)/ })).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
    await waitFor(() => expect(saved).toHaveLength(1));
    const page = (await PDFDocument.load(saved[0].bytes)).getPage(0);
    expect(page.node.Contents()).toBeTruthy(); // the hidden text was written on the scan page
  });

  it('Cancel stops reading; a page read before keeps its text even when read again is cancelled', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Read all 2 scanned pages' }));
    await screen.findByText(/Page 1 was read/);
    read.hang = new Promise(() => {}); // like tesseract after terminate(): never settles
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText(/Page 1 was read/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open…' }).disabled).toBe(false);
  });

  it('Cancel during Export → read first still finishes the export', async () => {
    await open();
    read.hang = new Promise(() => {});
    pickExport('Text');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); // the dialog steps aside for the banner
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(new TextDecoder().decode(saved[0].bytes)).toContain('Odometer 68,214');
  });

  it('Excel export reads scans first and puts each page on a sheet', async () => {
    await open();
    const file = await exportAs('Excel');
    expect(file.name).toBe('Title.xlsx');
    const z = unzipSync(file.bytes);
    expect(strFromU8(z['xl/workbook.xml'])).toContain('name="Page 3"');
    expect(strFromU8(z['xl/worksheets/sheet1.xml'])).toContain('JORDAN REYES');
    expect(strFromU8(z['xl/worksheets/sheet3.xml'])).toContain('Odometer 68,214');
    expect(read.calls).toBe(2);
  });

  it('Word and text exports without reading leave scans empty', async () => {
    await open();
    const docx = await exportAs('Word', { readFirst: false });
    expect(strFromU8(unzipSync(docx.bytes)['word/document.xml'])).toContain('Odometer 68,214');
    saved.length = 0;
    const txt = await exportAs('Text', { readFirst: false });
    expect(new TextDecoder().decode(txt.bytes)).toBe('\n\f\n\n\f\nOdometer 68,214');
    expect(read.calls).toBe(0);
  });

  it('page images come out as a zip with a PNG per page', async () => {
    await open();
    const zip = await exportAs('Images');
    expect(Object.keys(unzipSync(zip.bytes))).toEqual(['Title p1.png', 'Title p2.png', 'Title p3.png']);
  });

  it('a photo opens as a page', async () => {
    const photo = new File([new Uint8Array([255, 216, 255])], 'license.jpg', { type: 'image/jpeg' });
    await open({ file: photo });
    expect(screen.getByText(/^1 page$/)).toBeTruthy();
    expect(screen.getByText("license.pdf")).toBeTruthy();
  });

  it('without the ocr setting there is no Read banner', async () => {
    await open({ ocr: null });
    await screen.findByText(/3 pages/);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/is a scan/)).toBeNull();
  });
});
