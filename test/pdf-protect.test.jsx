import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';

// PH-233: Protect in the workbench. pdf.js is stubbed (pages counted with pdf-lib, which can only read plain bytes,
// so a page count proves the workbench decrypted the file first); crypt.js is real.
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
  pageGeometry: vi.fn(async () => ({ view: [0, 0, 612, 792], rotate: 0 })),
  pageTextLines: vi.fn(async () => ({ lines: [], view: [0, 0, 612, 792] })),
  samplePage: vi.fn(async (_d, _i, boxes) => boxes.map(() => ({ color: '#1d1d1f', bg: '#ffffff' }))),
  pageViewport: vi.fn(async (_doc, _i, rotate, width) => {
    const s = width / 612;
    return { angle: rotate, width, height: 792 * s, scale: s, toView: ([x, y]) => [x * s, (792 - y) * s], toPdf: ([x, y]) => [x / s, 792 - y / s] };
  }),
}));

const { OverlayProvider } = await import('../src/index.js');
const { PdfWorkbench, memoryPdfStore } = await import('../src/pdf/index.js');
const { encryptPdf, newProtection, readProtection, decryptPdf } = await import('../src/pdf/crypt.js');
const { passwordStrength } = await import('../src/pdf/ProtectDialog.jsx');
const { docState, keptProtection } = await import('../src/pdf/keep.js');

afterEach(() => { cleanup(); saved.length = 0; });
if (!File.prototype.arrayBuffer) {
  File.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsArrayBuffer(this); });
  };
}

async function makePdf(n) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < n; i += 1) doc.addPage([300, 500]);
  return doc.save();
}
const mount = (store = false) => render(<OverlayProvider><PdfWorkbench workerSrc="/w.js" store={store} /></OverlayProvider>);
async function pick(bytes, name = 'Deal.pdf') {
  const file = new File([bytes], name, { type: 'application/pdf' });
  await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } }); });
}
const ribbonTab = (name) => fireEvent.click(screen.getByRole('tab', { name }));
const tool = (name) => within(screen.getByRole('toolbar', { name: /tools$/ })).getByRole('button', { name });
const dialog = () => screen.getByRole('dialog');
const lastSaved = () => saved[saved.length - 1].bytes;

describe('helpers', () => {
  it('rates passwords', () => {
    expect(passwordStrength('').level).toBe(0);
    expect(passwordStrength('abc').level).toBe(1);
    expect(passwordStrength('password123').level).toBe(1);
    expect(passwordStrength('blue-house9').level).toBe(2);
    expect(passwordStrength('Correct horse battery').level).toBe(3);
  });
  it('kept state never holds a password', () => {
    const st = docState({ files: [], pages: [], formValues: {}, lockForms: false, ocr: new Map(), protect: { kind: 'new', open: true, restrictions: { print: true }, userPassword: 'x', key: [1] } });
    expect(st.protect).toEqual({ kind: 'new', open: true, restrictions: { print: true, copy: false, edit: false } });
    expect(JSON.stringify(st)).not.toContain('"x"');
    expect(keptProtection(null)).toBeNull();
  });
});

describe('PdfWorkbench Protect', () => {
  it('opening a protected PDF asks for its password; a wrong one says so; the right one opens it', async () => {
    const enc = await encryptPdf(await makePdf(2), await newProtection({ userPassword: 'letmein', ownerPassword: 'boss' }));
    mount();
    await pick(enc);
    await screen.findByText('Password needed');
    const box = screen.getByLabelText('Password');
    fireEvent.change(box, { target: { value: 'nope' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Open' })); });
    await screen.findByText('That password is not right. Try again.');
    fireEvent.change(box, { target: { value: 'letmein' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Open' })); });
    await screen.findByText(/^2 pages/);
    expect(screen.getByRole('button', { name: 'Protected' })).toBeTruthy();
    // Download keeps the file's protection: the same password opens the download.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
    await waitFor(() => expect(saved.length).toBe(1));
    expect(await readProtection(lastSaved())).toMatchObject({ R: 6 });
    expect((await decryptPdf(lastSaved(), 'letmein')).lock.as).toBe('user');
  });

  it('Cancel on the password prompt leaves the empty screen', async () => {
    const enc = await encryptPdf(await makePdf(1), await newProtection({ userPassword: 'pw', ownerPassword: 'o' }));
    mount();
    await pick(enc);
    await screen.findByText('Password needed');
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' })); });
    await waitFor(() => expect(screen.queryByText('Password needed')).toBeNull());
    expect(screen.getByText('Open PDF')).toBeTruthy();
  });

  it('Remove protection needs the file’s password, then downloads are plain', async () => {
    const enc = await encryptPdf(await makePdf(1), await newProtection({ userPassword: 'pw1', ownerPassword: 'own' }));
    mount();
    await pick(enc);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'pw1' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Open' })); });
    await screen.findByText(/^1 page/);
    ribbonTab('Convert');
    fireEvent.click(tool('Remove protection'));
    const pw = screen.getByLabelText('The file’s password');
    fireEvent.change(pw, { target: { value: 'bad' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove protection' })); });
    await screen.findByText('That password is not right.');
    fireEvent.change(pw, { target: { value: 'own' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove protection' })); });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Protected' })).toBeNull());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
    await waitFor(() => expect(saved.length).toBe(1));
    expect(await readProtection(lastSaved())).toBeNull();
  });

  it('Protect… sets a password and restrictions (owner password required); download is AES-256', async () => {
    mount();
    await pick(await makePdf(1));
    await screen.findByText(/^1 page/);
    ribbonTab('Convert');
    expect(tool('Remove protection').disabled).toBe(true);
    fireEvent.click(tool('Protect…'));
    fireEvent.change(screen.getByLabelText('Password to open (optional)'), { target: { value: 'Open-Sesame-42' } });
    expect(screen.getByText('Strong')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('No printing'));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Protect' }));
    expect(screen.getByRole('alert').textContent).toMatch(/owner password/i);
    fireEvent.change(screen.getByLabelText('Owner password'), { target: { value: 'Open-Sesame-42' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Protect' }));
    expect(screen.getByRole('alert').textContent).toMatch(/must differ/);
    fireEvent.change(screen.getByLabelText('Owner password'), { target: { value: 'the-boss-key' } });
    // Show/Hide turns the field into plain text.
    const show = screen.getByRole('button', { name: 'Show owner password' });
    fireEvent.click(show);
    expect(screen.getByLabelText('Owner password').getAttribute('type')).toBe('text');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Protect' }));
    await screen.findByRole('button', { name: 'Protected' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
    await waitFor(() => expect(saved.length).toBe(1));
    const out = lastSaved();
    await expect(decryptPdf(out, '')).rejects.toMatchObject({ code: 'PASSWORD' });
    const got = await decryptPdf(out, 'Open-Sesame-42');
    expect(got.lock).toMatchObject({ method: 'AES-256', restrictions: { print: true, copy: false, edit: false } });
    expect((await decryptPdf(out, 'the-boss-key')).lock.as).toBe('owner');
  });

  it('after a reload a protected file asks again; new protection asks for its passwords before download', async () => {
    const store = memoryPdfStore();
    const enc = await encryptPdf(await makePdf(2), await newProtection({ userPassword: 'k', ownerPassword: 'o' }));
    const first = mount(store);
    await pick(enc);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'k' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Open' })); });
    await screen.findByText(/^2 pages/);
    // The kept bytes are the encrypted original, and the kept state has no password.
    await waitFor(async () => expect((await store.list()).length).toBe(1));
    const [row] = await store.list();
    await waitFor(async () => expect((await store.load(row.id)).state.protect).toEqual({ kind: 'file', src: expect.any(String) }));
    const kept = await store.load(row.id);
    expect(await readProtection([...kept.bytes.values()][0])).not.toBeNull();
    expect(JSON.stringify(kept.state)).not.toContain('"k"');
    first.unmount();
    mount(store);
    await screen.findByText('Password needed');
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'k' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Open' })); });
    await screen.findByText(/^2 pages/);
    expect(screen.getByRole('button', { name: 'Protected' })).toBeTruthy();
  });

  it('new protection is kept as "protected" only: after a reload Download asks for the passwords again', async () => {
    const store = memoryPdfStore();
    const first = mount(store);
    await pick(await makePdf(1));
    await screen.findByText(/^1 page/);
    ribbonTab('Convert');
    fireEvent.click(tool('Protect…'));
    fireEvent.change(screen.getByLabelText('Password to open (optional)'), { target: { value: 'secret-one' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Protect' }));
    await screen.findByRole('button', { name: 'Protected' });
    await waitFor(async () => {
      const [row] = await store.list();
      expect((await store.load(row.id)).state.protect).toEqual({ kind: 'new', open: true, restrictions: { print: false, copy: false, edit: false } });
    });
    first.unmount();
    mount(store);
    await screen.findByRole('button', { name: 'Passwords needed' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); });
    expect(saved.length).toBe(0);
    await screen.findByText(/passwords aren’t kept after a reload/);
  });

  it('Cancel on the kept copy’s password prompt cancels the open (no second prompt)', async () => {
    const store = memoryPdfStore();
    const enc = await encryptPdf(await makePdf(2), await newProtection({ userPassword: 'k', ownerPassword: 'o' }));
    mount(store);
    await pick(enc);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'k' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Open' })); });
    await screen.findByText(/^2 pages/);
    await waitFor(async () => expect((await store.list()).length).toBe(1));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Close PDF/ })); });
    await screen.findByText('Open PDF');
    await pick(enc);
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Open kept copy' })); });
    await screen.findByText('Password needed');
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' })); });
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.queryByText('Password needed')).toBeNull();
    expect(screen.getByText('Open PDF')).toBeTruthy();
  });

  it('adding a protected file to a plain document says its download is not protected', async () => {
    mount();
    await pick(await makePdf(1));
    await screen.findByText(/^1 page/);
    const enc = await encryptPdf(await makePdf(1), await newProtection({ userPassword: 'k', ownerPassword: 'o' }));
    const file = new File([enc], 'Locked.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(document.querySelectorAll('input[type=file]')[1], { target: { files: [file] } }); });
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'k' } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole('button', { name: 'Open' })); });
    await screen.findByText(/^\+ 1 more · 2 pages/);
    await screen.findByText(/downloads without a password/);
    expect(screen.queryByRole('button', { name: 'Protected' })).toBeNull();
  });

  it('a file with only owner restrictions opens without asking', async () => {
    const enc = await encryptPdf(await makePdf(1), await newProtection({ ownerPassword: 'o', restrictions: { copy: true } }));
    mount();
    await pick(enc);
    await screen.findByText(/^1 page/);
    expect(screen.queryByText('Password needed')).toBeNull();
    expect(screen.getByRole('button', { name: 'Protected' })).toBeTruthy();
  });
});
