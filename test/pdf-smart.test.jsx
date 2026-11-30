import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within, waitFor } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';

// PH-234: Smart Tools. pdf.js is stubbed: each page has one line of text (or none, per test).
const state = { lines: ['Bill of sale 2009 BMW', 'VIN WBAPH5C55BA123456 Odometer 139,698', 'Owner signature'] };
vi.mock('../src/pdf/render.js', () => ({
  formFieldNames: vi.fn(async () => []),
  pageRules: vi.fn(async () => ({ hlines: [], rects: [] })),
  openPdf: vi.fn(async (bytes) => ({
    numPages: (await PDFDocument.load(bytes)).getPageCount(),
    destroy: vi.fn(),
    getOutline: vi.fn(async () => []),
  })),
  drawPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  isScanned: vi.fn(async () => !!state.scanned),
  pageWithout: vi.fn(),
  jpegCodec: {},
  pageAsJpeg: vi.fn(),
  saveFile: vi.fn(),
  shownAngle: (p, r) => (p.rotate + r) % 360,
  pageFields: vi.fn(async () => []),
  pageTextLines: vi.fn(async (_doc, index) => ({
    lines: state.lines[index] ? [{ id: `l${index}`, text: state.lines[index], x: 10, y: 700, w: 300, size: 10 }] : [],
    view: [0, 0, 612, 792],
  })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#1d1d1f', bg: '#ffffff' }))),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
}));

const { OverlayProvider } = await import('../src/index.js');
const { PdfWorkbench } = await import('../src/pdf/index.js');
const { resetSmartConsent, SmartTools } = await import('../src/pdf/SmartTools.jsx');

afterEach(() => { cleanup(); resetSmartConsent(); state.scanned = false; state.lines = ['Bill of sale 2009 BMW', 'VIN WBAPH5C55BA123456 Odometer 139,698', 'Owner signature']; });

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
  render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" store={false} {...props} /></OverlayProvider>);
  const file = new File([await makePdf(3)], 'Deal.pdf', { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
  await screen.findByText(/^3 pages/);
}
const tabs = () => within(screen.getByRole('tablist', { name: 'Ribbon' })).getAllByRole('tab').map((t) => t.textContent);
const smartTab = () => fireEvent.click(screen.getByRole('tab', { name: 'Smart Tools' }));
const ribbonTool = (name) => within(screen.getByRole('toolbar', { name: 'Smart Tools tools' })).getByRole('button', { name });
const drawer = () => screen.getByRole('dialog', { name: 'Smart Tools' });

function fakeAi(over = {}) {
  return {
    label: 'Claude', target: 'AutoDealer',
    summarise: vi.fn(async () => 'A bill of sale for a 2009 BMW.'),
    ask: vi.fn(async (_t, q) => `Answer to ${q}`),
    extract: vi.fn(async () => ({ vin: 'WBAPH5C55BA123456', year: 2009, make: 'BMW', model: '328i', mileage: 139698, owners: 2 })),
    match: vi.fn(async () => ({ car: { id: 41, title: '2009 BMW 328i', url: 'https://example.com/admin/41', values: { vin: 'WBAPH5C55BA123456', year: 2009, make: 'BMW', model: '328i', mileage: 120000 } }, writable: ['mileage'] })),
    send: vi.fn(async ({ fields }) => ({ changed: Object.entries(fields).map(([key, to]) => ({ key, label: 'Mileage', from: 120000, to })) })),
    ...over,
  };
}
const confirmSendTo = async () => {
  const dlg = await screen.findByRole('dialog', { name: /Send this document's text/ });
  await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: 'Send' })); });
};
const confirmSend = async () => {
  const dlg = await screen.findByRole('dialog', { name: /Send this document's text to Claude/ });
  expect(dlg.textContent).toMatch(/Sends the text of 3 pages \(\d+ characters\) to Claude/);
  expect(dlg.textContent).toMatch(/never sent/);
  await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: 'Send' })); });
};

describe('Smart Tools (PH-234)', () => {
  it('the tab shows only when the app passes ai', async () => {
    await open();
    expect(tabs()).toEqual(['Home', 'Edit', 'Pages', 'Sign', 'Convert']);
    cleanup();
    await open({ ai: fakeAi() });
    expect(tabs()).toEqual(['Home', 'Edit', 'Pages', 'Sign', 'Convert', 'Smart Tools']);
    smartTab();
    for (const n of ['Summarise', 'Ask the document', 'Pull vehicle fields']) expect(ribbonTool(n)).toBeTruthy();
  });

  it('nothing is sent until clicked; the button says what is sent; the first send confirms once per session', async () => {
    const ai = fakeAi();
    await open({ ai });
    smartTab();
    fireEvent.click(ribbonTool('Summarise'));
    await within(drawer()).findByText(/Sends the text of 3 pages \(\d+ characters\) to Claude/);
    expect(ai.summarise).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Summarise' })); });
    await confirmSend();
    await within(drawer()).findByText('A bill of sale for a 2009 BMW.');
    const [text, meta] = ai.summarise.mock.calls[0];
    expect(typeof text).toBe('string');
    expect(text).toContain('--- Page 2 ---\nVIN WBAPH5C55BA123456 Odometer 139,698');
    expect(meta).toEqual({ pages: 3, textPages: 3, chars: text.length, file: 'Deal.pdf' });
    // Asking next: no second confirm in this session; the history goes along.
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Ask the document' }));
    fireEvent.change(within(drawer()).getByRole('textbox', { name: 'Your question' }), { target: { value: 'Who signed?' } });
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Ask' })); });
    await within(drawer()).findByText('Answer to Who signed?');
    expect(screen.queryByRole('dialog', { name: /Send this document's text/ })).toBeNull();
    fireEvent.change(within(drawer()).getByRole('textbox', { name: 'Your question' }), { target: { value: 'Price?' } });
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Ask' })); });
    await within(drawer()).findByText('Answer to Price?');
    expect(ai.ask.mock.calls[1][2]).toEqual([{ role: 'user', text: 'Who signed?' }, { role: 'assistant', text: 'Answer to Who signed?' }]);
  });

  it('a new document starts a new drawer: no chat or matched car from the last one', async () => {
    const ai = fakeAi();
    await open({ ai });
    smartTab();
    fireEvent.click(ribbonTool('Ask the document'));
    await within(drawer()).findByText(/Sends the text/);
    fireEvent.change(within(drawer()).getByRole('textbox', { name: 'Your question' }), { target: { value: 'Who signed?' } });
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Ask' })); });
    await confirmSend();
    await within(drawer()).findByText('Answer to Who signed?');
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Close' }));
    const file = new File([await makePdf(2)], 'Other.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
    await screen.findByText('Other.pdf');
    fireEvent.click(ribbonTool('Ask the document'));
    await within(drawer()).findByText(/Sends the text of 2 pages/);
    expect(within(drawer()).queryByText('Answer to Who signed?')).toBeNull();
  });

  it('a deletion or redaction added later clears the chat, so earlier answers are not sent again', async () => {
    const ai = fakeAi();
    const collect = async () => ({ text: 'Buyer SSN 123-45-6789', chars: 21, pages: 1, textPages: 1, unread: 0 });
    const tools = (removalKey) => <OverlayProvider><SmartTools open mode="ask" onMode={() => {}} onClose={() => {}} ai={ai} collect={collect} file="a.pdf" removalKey={removalKey} /></OverlayProvider>;
    const r = render(tools(''));
    await within(drawer()).findByText(/Sends the text/);
    fireEvent.change(within(drawer()).getByRole('textbox', { name: 'Your question' }), { target: { value: 'SSN?' } });
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Ask' })); });
    await confirmSendTo(1);
    await within(drawer()).findByText('Answer to SSN?');
    r.rerender(tools('m1'));
    await waitFor(() => expect(within(drawer()).queryByText('Answer to SSN?')).toBeNull());
  });

  it('cancelling the confirm sends nothing', async () => {
    const ai = fakeAi();
    await open({ ai });
    smartTab();
    fireEvent.click(ribbonTool('Summarise'));
    await within(drawer()).findByText(/Sends the text of 3 pages/);
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Summarise' })); });
    const dlg = await screen.findByRole('dialog', { name: /Send this document's text/ });
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' })); });
    expect(ai.summarise).not.toHaveBeenCalled();
  });

  it('a document without text says so and sends nothing', async () => {
    state.lines = [];
    const ai = fakeAi();
    await open({ ai });
    smartTab();
    fireEvent.click(ribbonTool('Summarise'));
    await within(drawer()).findByText('This document has no text to send.');
    expect(within(drawer()).queryByRole('button', { name: 'Summarise' })).toBeNull();
    expect(ai.summarise).not.toHaveBeenCalled();
  });

  it('scanned pages without text: offers Read scans first', async () => {
    state.lines = [];
    state.scanned = true;
    await open({ ai: fakeAi(), ocr: { workerPath: '/w', corePath: '/c', langPath: '/l' } });
    smartTab();
    fireEvent.click(ribbonTool('Summarise'));
    await within(drawer()).findByText('Its pages look scanned. Read them first, then try again.');
    expect(within(drawer()).getByRole('button', { name: 'Read scans first' })).toBeTruthy();
  });

  it('shows the AI error plainly', async () => {
    const ai = fakeAi({ summarise: vi.fn(async () => { throw new Error('PDF Smart Tools cap of $10 reached this month.'); }) });
    await open({ ai });
    smartTab();
    fireEvent.click(ribbonTool('Summarise'));
    await within(drawer()).findByText(/Sends the text/);
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Summarise' })); });
    await confirmSend();
    expect((await within(drawer()).findByRole('alert')).textContent).toContain('cap of $10 reached');
  });

  it('pulls vehicle fields into an editable form, matches by VIN and writes only ticked fields on Send', async () => {
    const ai = fakeAi();
    await open({ ai });
    smartTab();
    fireEvent.click(ribbonTool('Pull vehicle fields'));
    await within(drawer()).findByText(/Sends the text/);
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Pull vehicle fields' })); });
    await confirmSend();
    const d = drawer();
    expect((await within(d).findByLabelText('Mileage')).value).toBe('139698');
    expect(within(d).getByLabelText('Make').value).toBe('BMW');
    await within(d).findByText(/Matched by VIN/);
    expect(ai.match).toHaveBeenCalledWith(expect.objectContaining({ vin: 'WBAPH5C55BA123456', mileage: 139698 }));
    // Only mileage is writable; make is copy only. Nothing is written before Send.
    expect(within(d).queryByRole('checkbox', { name: 'Update Make in AutoDealer' })).toBeNull();
    const send = within(d).getByRole('button', { name: 'Send to AutoDealer' });
    expect(send.disabled).toBe(true);
    fireEvent.change(within(d).getByLabelText('Mileage'), { target: { value: '140,001' } });
    fireEvent.click(within(d).getByRole('checkbox', { name: 'Update Mileage in AutoDealer' }));
    expect(ai.send).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Send 1 field to AutoDealer' })); });
    expect(ai.send).toHaveBeenCalledTimes(1);
    expect(ai.send).toHaveBeenCalledWith({ id: 41, vin: 'WBAPH5C55BA123456', fields: { mileage: 140001 } });
    await waitFor(() => expect(within(d).getByText(/Updated in AutoDealer: Mileage 120,000 → 140,001/)).toBeTruthy());
  });

  it('no match by VIN: says so, no Send', async () => {
    const ai = fakeAi({ match: vi.fn(async () => { throw new Error("Can't reach AutoDealer at https://example.com."); }) });
    await open({ ai });
    smartTab();
    fireEvent.click(ribbonTool('Pull vehicle fields'));
    await within(drawer()).findByText(/Sends the text/);
    await act(async () => { fireEvent.click(within(drawer()).getByRole('button', { name: 'Pull vehicle fields' })); });
    await confirmSend();
    expect((await within(drawer()).findByRole('alert')).textContent).toContain("Can't reach AutoDealer");
    expect(within(drawer()).queryByRole('button', { name: /Send .*to AutoDealer/ })).toBeNull();
    expect(ai.send).not.toHaveBeenCalled();
  });
});
