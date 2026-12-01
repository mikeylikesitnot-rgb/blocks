import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { OverlayProvider } from '../src/index.js';
import { Drive, driveClient, driveShareUrl } from '../src/drive/index.js';
import { fakeDriveClient, seedDrive } from '../demo/driveFake.js';

afterEach(cleanup);
beforeEach(() => { window.history.replaceState(null, '', '/files'); });

function mount(props = {}, opts = {}) {
  const client = fakeDriveClient(opts);
  const ids = seedDrive(client);
  render(<OverlayProvider><Drive client={client} appName="Project Hub" {...props} /></OverlayProvider>);
  return { client, ids };
}
const row = (name) => screen.getByText(name).closest('tr');
const openMenu = (name) => fireEvent.click(within(row(name)).getByRole('button', { name: `Actions for ${name}` }));

describe('Drive', () => {
  it('lists folders first, then files, with usage', async () => {
    mount();
    await screen.findByText('Titles');
    const names = screen.getAllByRole('row').slice(1).map((r) => r.querySelector('.mk-drive-name-text').textContent);
    expect(names.slice(0, 2).sort()).toEqual(['Contracts', 'Titles']);
    expect(names.slice(2).sort()).toEqual(['Insurance card.jpg', 'November floor plan.xlsx']);
    expect(screen.getByText(/4 files · /)).toBeTruthy();
  });

  it('opens a folder into the URL and back via the breadcrumb', async () => {
    const { ids } = mount();
    fireEvent.click(await screen.findByText('Contracts'));
    await screen.findByText('2026');
    expect(window.location.search).toBe(`?folder=${ids.contracts}`);
    fireEvent.click(screen.getByRole('button', { name: 'My Drive' }));
    await screen.findByText('Titles');
    expect(window.location.search).toBe('');
  });

  it('searches every folder', async () => {
    mount();
    await screen.findByText('Titles');
    fireEvent.change(screen.getByLabelText('Search all files'), { target: { value: 'garcia' } });
    await screen.findByText('Garcia buyer order.pdf');
    expect(screen.getByText('My Drive / Contracts / 2026')).toBeTruthy();
    expect(screen.queryByText('Titles')).toBeNull();
  });

  it('creates a folder', async () => {
    mount();
    await screen.findByText('Titles');
    fireEvent.click(screen.getByRole('button', { name: 'Folder' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Receipts' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await screen.findByText('Receipts');
  });

  it('uploads dropped files into the current folder', async () => {
    const { client, ids } = mount();
    fireEvent.click(await screen.findByText('Titles'));
    await screen.findByText('2019 Tacoma title.pdf');
    const file = new File(['hello'], 'note.txt', { type: 'text/plain' });
    const drive = document.querySelector('.mk-drive');
    fireEvent.drop(drive, { dataTransfer: { files: [file], types: ['Files'] } });
    await screen.findByText('note.txt');
    expect(client.db.files.find((f) => f.name === 'note.txt').folderId).toBe(ids.titles);
  });

  it('trashes after confirming and restores from the trash', async () => {
    mount();
    await screen.findByText('Titles');
    openMenu('November floor plan.xlsx');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to trash' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(screen.queryByText('November floor plan.xlsx')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Trash (1)' }));
    await screen.findByText('November floor plan.xlsx');
    expect(window.location.search).toBe('?trash=1');
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await screen.findByText('The trash is empty');
  });

  it('makes, lists and removes a share link', async () => {
    const { client } = mount();
    await screen.findByText('Titles');
    openMenu('Titles');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Share link…' }));
    expect(await screen.findByText('Only people signed in to Project Hub can open these links.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Link expires'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and copy link' }));
    const link = await screen.findByLabelText('Share link');
    expect(link.value).toMatch(/\/files\?share=demo/);
    expect(screen.getByText(/^Expires /)).toBeTruthy();
    expect(client.db.shares).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await screen.findByText('No links yet.');
    expect(client.db.shares).toHaveLength(0);
  });

  it('opens a shared file link in its folder with a preview', async () => {
    const client = fakeDriveClient();
    const ids = seedDrive(client);
    const s = await client.share('file', ids.scan);
    window.history.replaceState(null, '', `/files?share=${s.token}`);
    render(<OverlayProvider><Drive client={client} /></OverlayProvider>);
    await screen.findByRole('dialog');
    expect(within(screen.getByRole('dialog')).getByText('2019 Tacoma title.pdf')).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe(`?folder=${ids.titles}`));
  });

  it('says why a bad or expired link does not open', async () => {
    let clock = new Date('2026-11-30T12:00:00Z');
    const client = fakeDriveClient({ now: () => clock });
    const ids = seedDrive(client);
    const s = await client.share('folder', ids.titles, 1);
    clock = new Date('2026-12-05T12:00:00Z');
    window.history.replaceState(null, '', `/files?share=${s.token}`);
    render(<OverlayProvider><Drive client={client} /></OverlayProvider>);
    expect(await screen.findByText(/This link expired on Dec 1, 2026/)).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('builds share URLs from the current page and a prefix', () => {
    expect(driveShareUrl('abc', { href: 'https://x.test/admin?tab=files&folder=3#top' })).toBe('https://x.test/admin?tab=files&share=abc');
    expect(driveShareUrl('abc', { prefix: 'd', href: 'https://x.test/?dfolder=3' })).toBe('https://x.test/?dshare=abc');
  });
});

describe('driveClient', () => {
  it('calls the router routes with JSON and reads errors', async () => {
    const fetch = vi.fn(async (url, init) => ({
      ok: !url.includes('bad'),
      status: url.includes('bad') ? 410 : 200,
      json: async () => (url.includes('bad') ? { error: 'gone' } : { url, init }),
    }));
    const c = driveClient('/api/drive/', { fetch });
    const out = await c.list({ folderId: 3, search: 'ti' });
    expect(out.url).toBe('/api/drive/?folderId=3&search=ti');
    await c.share('file', 4, 7);
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ type: 'file', id: 4, expiresInDays: 7 }) });
    await expect(c.openShare('bad')).rejects.toMatchObject({ status: 410, message: 'gone' });
    expect(c.downloadUrl(5)).toBe('/api/drive/files/5/download');
  });

  it('uploads the raw bytes with the real type in a header', async () => {
    const sent = {};
    class FakeXhr {
      constructor() { this.upload = {}; this.headers = {}; }
      open(m, u) { sent.method = m; sent.url = u; }
      setRequestHeader(k, v) { this.headers[k] = v; }
      send(body) {
        sent.body = body; sent.headers = this.headers;
        this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
        this.status = 201; this.responseText = '{"id":1}'; this.onload();
      }
    }
    const progress = [];
    const c = driveClient('/api/drive', { XMLHttpRequest: FakeXhr });
    const file = new File(['{}'], 'a b.json', { type: 'application/json' });
    expect(await c.upload(file, 2, { onProgress: (p) => progress.push(p) })).toEqual({ id: 1 });
    expect(sent.url).toBe('/api/drive/files?folderId=2&name=a+b.json');
    expect(sent.headers).toMatchObject({ 'Content-Type': 'application/octet-stream', 'X-File-Type': 'application/json' });
    expect(progress).toEqual([50]);
  });
});
