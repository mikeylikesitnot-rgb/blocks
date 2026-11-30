import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';

// PH-220: the ribbon layout. pdf.js is stubbed; each page has one line of text, and the outline is set per test.
const saved = [];
const state = { outline: [] };
const LINES = ['Bill of sale 2009 BMW', 'Odometer 139,698 miles', 'Owner signature: Jordan Reyes'];
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => ({
    numPages: (await PDFDocument.load(bytes)).getPageCount(),
    destroy: vi.fn(),
    getOutline: vi.fn(async () => state.outline),
    getDestination: vi.fn(async (name) => (name === 'owner' ? [{ num: 9 }] : null)),
    getPageIndex: vi.fn(async (ref) => (ref.num === 9 ? 2 : 0)),
  })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async () => false),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(),
  saveFile: vi.fn((name, bytes, type) => saved.push({ name, bytes, type })),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  pageTextLines: vi.fn(async (_doc, index) => ({ lines: [{ id: `l${index}`, text: LINES[index] || '' }], view: [0, 0, 612, 792] })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#1d1d1f', bg: '#ffffff' }))),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
}));

const { OverlayProvider } = await import('../src/index.js');
const { PdfWorkbench, nextZoom, parsePageBox, outlineItems, ZOOM_STEPS } = await import('../src/pdf/index.js');

afterEach(() => { cleanup(); saved.length = 0; state.outline = []; delete window.matchMedia; });

if (!File.prototype.arrayBuffer) {
  File.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsArrayBuffer(this); });
  };
}

async function makePdf(n) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < n; i += 1) doc.addPage([612, 792]);
  return doc.save();
}
async function open(props = {}) {
  const r = render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" {...props} /></OverlayProvider>);
  const file = new File([await makePdf(3)], 'Deal.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(/^3 pages/);
  return r;
}
const tab = (name) => fireEvent.click(screen.getByRole('tab', { name }));
const ribbon = () => screen.getByRole('toolbar', { name: /^(Home|Edit|Pages|Sign|Convert) tools$/ });
const tool = (name) => within(ribbon()).getByRole('button', { name });
const pageBox = () => screen.getByRole('textbox', { name: 'Page number' });

describe('PH-220 helpers', () => {
  it('steps zoom in and out and stops at the ends', () => {
    expect(nextZoom(100, 1)).toBe(110);
    expect(nextZoom(100, -1)).toBe(90);
    expect(nextZoom(117, 1)).toBe(125); // from a Fit width percent
    expect(nextZoom(117, -1)).toBe(110);
    expect(nextZoom(400, 1)).toBe(400);
    expect(nextZoom(50, -1)).toBe(50);
    expect(ZOOM_STEPS[0]).toBe(50);
  });

  it('reads a typed page number, clamped to the document', () => {
    expect(parsePageBox('3', 8)).toBe(2);
    expect(parsePageBox(' 12 ', 8)).toBe(7);
    expect(parsePageBox('0', 8)).toBe(0);
    expect(parsePageBox('', 8)).toBeNull();
    expect(parsePageBox('2.5', 8)).toBeNull();
    expect(parsePageBox('x', 8)).toBeNull();
  });

  it('flattens a PDF outline with page indexes from named and explicit destinations', async () => {
    const doc = {
      getOutline: async () => [
        { title: 'Vehicle', dest: [{ num: 1 }], items: [{ title: '  Owners\n', dest: 'owner', items: [] }] },
        { title: '', dest: [4] },
        { title: 'Website', dest: null, url: 'https://example.com' },
      ],
      getDestination: async (n) => (n === 'owner' ? [{ num: 9 }] : null),
      getPageIndex: async (ref) => (ref.num === 9 ? 2 : 0),
    };
    expect(await outlineItems(doc)).toEqual([
      { title: 'Vehicle', depth: 0, index: 0 },
      { title: 'Owners', depth: 1, index: 2 },
      { title: 'Untitled', depth: 0, index: 4 },
      { title: 'Website', depth: 0, index: null },
    ]);
    expect(await outlineItems({ getOutline: async () => null })).toEqual([]);
  });
});

describe('PH-220 ribbon layout', () => {
  it('top bar: file name, page and mark count, Open, Undo, Add PDF and Download', async () => {
    await open();
    expect(screen.getByText('Deal.pdf')).toBeTruthy();
    for (const name of ['Open…', 'Undo', 'Add PDF', 'Download']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' }).disabled).toBe(true);
  });

  it('ribbon tabs hold every action in named groups; mode tools show as pressed and fill the options strip', async () => {
    await open();
    const tabs = within(screen.getByRole('tablist', { name: 'Ribbon' })).getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['Home', 'Edit', 'Pages', 'Sign', 'Convert']);
    const want = {
      Home: ['Select', 'Edit text', 'Highlight', 'Text', 'Draw', 'Note', 'Stamp', 'Date', 'Signature', 'Initials'],
      Edit: ['Edit text', 'Find & replace', 'Text', 'Date', 'Highlight', 'Draw', 'Note', 'Stamp', 'Read scans'],
      Pages: ['Rotate left', 'Rotate right', 'Move page earlier', 'Move page later', 'Insert PDF', 'Delete', 'Extract', 'Split', 'Compress', 'Pages grid', 'Read view'],
      Sign: ['Signature', 'Initials', 'Date', 'Fill form', 'Text'],
      Convert: ['Word', 'Excel', 'Text', 'Images', 'Read scans'],
    };
    for (const [t, names] of Object.entries(want)) {
      tab(t);
      for (const name of names) expect(tool(name)).toBeTruthy();
      expect(within(ribbon()).getAllByRole('group').length).toBeGreaterThan(1);
    }
    tab('Home');
    fireEvent.click(tool('Highlight'));
    expect(tool('Highlight').getAttribute('aria-pressed')).toBe('true');
    expect(tool('Select').getAttribute('aria-pressed')).toBe('false');
    const strip = document.querySelector('.mk-pdf-strip');
    expect(within(strip).getByText('Highlight')).toBeTruthy();
    expect(within(strip).getByText(/Drag across the text/)).toBeTruthy();
    expect(within(strip).getByRole('radiogroup', { name: 'Highlight colour' })).toBeTruthy();
  });

  it('disables tools that cannot run: mark tools in the grid, Move earlier on page 1, Read scans without OCR', async () => {
    await open();
    tab('Pages');
    expect(tool('Move page earlier').disabled).toBe(true);
    expect(tool('Move page later').disabled).toBe(false);
    fireEvent.click(tool('Pages grid'));
    expect(tool('Pages grid').getAttribute('aria-pressed')).toBe('true');
    tab('Home');
    expect(tool('Highlight').disabled).toBe(true);
    expect(within(document.querySelector('.mk-pdf-strip')).getByText('Pages grid')).toBeTruthy();
    tab('Edit');
    expect(tool('Read scans').disabled).toBe(true);
    tab('Pages');
    fireEvent.click(tool('Read view'));
    tab('Home');
    expect(tool('Highlight').disabled).toBe(false);
  });

  it('a ribbon page action is one undo step and the top bar Undo takes it back', async () => {
    await open();
    tab('Pages');
    fireEvent.click(tool('Rotate right'));
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.disabled).toBe(false);
    fireEvent.click(undo);
    expect(undo.disabled).toBe(true);
  });

  it('left rail: Pages panel shows thumbnails and its own page bar; clicking the open icon closes it', async () => {
    await open();
    const rail = screen.getByRole('toolbar', { name: 'Side panels' });
    const pagesBtn = within(rail).getByRole('button', { name: 'Pages' });
    expect(pagesBtn.getAttribute('aria-pressed')).toBe('true');
    const panel = screen.getByRole('complementary', { name: 'Pages' });
    expect(within(panel).getAllByRole('option')).toHaveLength(3);
    for (const name of ['Rotate picked pages left', 'Rotate picked pages right', 'Delete picked pages', 'Extract picked pages', 'Insert a PDF after this page']) {
      expect(within(panel).getByRole('button', { name })).toBeTruthy();
    }
    fireEvent.click(within(panel).getAllByRole('option')[1]);
    fireEvent.click(within(panel).getByRole('button', { name: 'Delete picked pages' }));
    expect(within(panel).getAllByRole('option')).toHaveLength(2);
    fireEvent.click(pagesBtn);
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(pagesBtn.getAttribute('aria-pressed')).toBe('false');
  });

  it('Search finds words on every page, and a result jumps to its page', async () => {
    await open();
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Side panels' })).getByRole('button', { name: 'Search' }));
    const panel = screen.getByRole('complementary', { name: 'Search' });
    fireEvent.change(within(panel).getByRole('searchbox', { name: 'Search this PDF' }), { target: { value: 'owner' } });
    expect(await within(panel).findByText('1 match on 1 page')).toBeTruthy();
    fireEvent.change(within(panel).getByRole('searchbox'), { target: { value: 'o' } });
    expect(await within(panel).findByText('3 matches on 3 pages')).toBeTruthy();
    fireEvent.change(within(panel).getByRole('searchbox'), { target: { value: 'jordan' } });
    expect(await within(panel).findByText('1 match on 1 page')).toBeTruthy();
    const hit = await within(panel).findByRole('button', { name: /Jordan.*p3/ });
    fireEvent.click(hit);
    expect(pageBox().value).toBe('3');
    expect(screen.getByText('Page 3 of 3')).toBeTruthy();
  });

  it('Bookmarks lists the outline and jumps; a PDF without one says so', async () => {
    state.outline = [{ title: 'Owner history', dest: 'owner', items: [] }];
    await open();
    const bm = within(screen.getByRole('toolbar', { name: 'Side panels' })).getByRole('button', { name: 'Bookmarks' });
    fireEvent.click(bm);
    fireEvent.click(await screen.findByRole('button', { name: /Owner history/ }));
    expect(pageBox().value).toBe('3');
    cleanup();
    state.outline = [];
    await open();
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Side panels' })).getByRole('button', { name: 'Bookmarks' }));
    expect(await screen.findByText('This PDF has no bookmarks.')).toBeTruthy();
  });

  it('status bar: previous / next, a typed page box, and zoom out / in / Fit width', async () => {
    await open();
    const next = screen.getByRole('button', { name: 'Next page' });
    const prev = screen.getByRole('button', { name: 'Previous page' });
    expect(prev.disabled).toBe(true);
    fireEvent.click(next);
    expect(pageBox().value).toBe('2');
    fireEvent.change(pageBox(), { target: { value: '3' } });
    fireEvent.keyDown(pageBox(), { key: 'Enter' });
    expect(screen.getByText('Page 3 of 3')).toBeTruthy();
    expect(next.disabled).toBe(true);
    fireEvent.change(pageBox(), { target: { value: '99' } });
    fireEvent.blur(pageBox());
    expect(pageBox().value).toBe('3');
    fireEvent.change(pageBox(), { target: { value: '' } });
    fireEvent.keyDown(pageBox(), { key: 'Enter' });
    expect(pageBox().value).toBe('3');

    expect(screen.getByText('Fit width')).toBeTruthy(); // a new file opens at Fit width
    const fit = screen.getByRole('button', { name: 'Fit width' });
    expect(fit.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText(/^\d+%$/)).toBeTruthy();
    expect(fit.getAttribute('aria-pressed')).toBe('false');
    const zoomed = document.querySelector('.mk-pdf-pagewrap').style.width;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(parseInt(document.querySelector('.mk-pdf-pagewrap').style.width, 10)).toBeGreaterThan(parseInt(zoomed, 10));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(document.querySelector('.mk-pdf-pagewrap').style.width).toBe(zoomed);
    fireEvent.click(fit);
    expect(screen.getByText('Fit width')).toBeTruthy();
  });

  it('opening another file goes back to Fit width', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.queryByText('Fit width')).toBeNull();
    const file = new File([await makePdf(2)], 'Other.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
    await screen.findByText(/^2 pages/);
    expect(screen.getByText('Fit width')).toBeTruthy();
  });

  it('keyboard shortcuts still work: ⌘Z undoes, arrows move through the thumbnails', async () => {
    await open();
    const opts = () => screen.getAllByRole('option');
    fireEvent.keyDown(opts()[0], { key: 'ArrowDown' });
    expect(pageBox().value).toBe('2');
    fireEvent.keyDown(opts()[1], { key: 'Delete' });
    expect(opts()).toHaveLength(2);
    fireEvent.keyDown(opts()[0], { key: 'z', metaKey: true });
    expect(opts()).toHaveLength(3);
  });

  it('fill makes it take its container height; on a phone the side panel starts closed (a drawer)', async () => {
    window.matchMedia = (q) => ({ matches: q.includes('max-width: 640px'), media: q, addEventListener() {}, removeEventListener() {} });
    await open({ fill: true });
    expect(document.querySelector('.mk-pdf').classList.contains('mk-pdf-fill')).toBe(true);
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Side panels' })).getByRole('button', { name: 'Search' }));
    const panel = screen.getByRole('complementary', { name: 'Search' });
    fireEvent.change(within(panel).getByRole('searchbox'), { target: { value: 'odometer' } });
    fireEvent.click(await within(panel).findByRole('button', { name: /Odometer.*p2/ }));
    expect(screen.queryByRole('complementary')).toBeNull(); // the drawer closes so the page shows
    expect(pageBox().value).toBe('2');
  });

  it('review fixes: Split needs two pages, the Pages icon leaves the grid, ←/→ on the page turn pages, the search query is kept', async () => {
    await open();
    tab('Pages');
    expect(tool('Split').disabled).toBe(false);
    fireEvent.click(tool('Pages grid'));
    const rail = screen.getByRole('toolbar', { name: 'Side panels' });
    const pagesBtn = within(rail).getByRole('button', { name: 'Pages' });
    expect(pagesBtn.getAttribute('aria-pressed')).toBe('false'); // no panel is shown in the grid
    fireEvent.click(pagesBtn);
    expect(screen.getByRole('complementary', { name: 'Pages' })).toBeTruthy(); // back in Read view with the panel
    const view = document.querySelector('.mk-pdf-view');
    fireEvent.keyDown(view, { key: 'ArrowRight' });
    expect(pageBox().value).toBe('2');
    fireEvent.keyDown(view, { key: 'PageUp' });
    expect(pageBox().value).toBe('1');
    fireEvent.click(within(rail).getByRole('button', { name: 'Search' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search this PDF' }), { target: { value: 'odometer' } });
    fireEvent.click(within(rail).getByRole('button', { name: 'Bookmarks' }));
    fireEvent.click(within(rail).getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('searchbox', { name: 'Search this PDF' }).value).toBe('odometer');
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    await waitFor(() => expect(document.activeElement).toBe(within(rail).getByRole('button', { name: 'Search' })));
  });

  it('on a phone, picking a page in the drawer or tapping the page closes it; Esc closes it too', async () => {
    window.matchMedia = (q) => ({ matches: q.includes('max-width: 640px'), media: q, addEventListener() {}, removeEventListener() {} });
    await open();
    const rail = screen.getByRole('toolbar', { name: 'Side panels' });
    fireEvent.click(within(rail).getByRole('button', { name: 'Pages' }));
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Pages' })).getAllByRole('option')[2]);
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(pageBox().value).toBe('3');
    fireEvent.click(within(rail).getByRole('button', { name: 'Bookmarks' }));
    fireEvent.pointerDown(document.querySelector('.mk-pdf-view'));
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(within(rail).getByRole('button', { name: 'Search' }));
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Search this PDF' }), { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
