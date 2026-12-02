import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within, act } from '@testing-library/react';
import { OverlayProvider } from '../src/index.js';
import { Drive, docNameFromText, docTitleOf, docUnsupported } from '../src/drive/index.js';
import { MarkdownEditor } from '../src/editor/markdown.js';
import { fakeDriveClient, seedDoc, seedDrive } from '../demo/driveFake.js';

afterEach(cleanup);
beforeEach(() => { window.history.replaceState(null, '', '/files'); });

function mount(props = {}) {
  const client = fakeDriveClient();
  const ids = seedDrive(client);
  ids.notes = seedDoc(client);
  render(<OverlayProvider><Drive client={client} appName="Project Hub" docEditor={MarkdownEditor} {...props} /></OverlayProvider>);
  return { client, ids };
}
const editorBox = () => document.querySelector('.mk-rte-input');

// jsdom has no layout (see editor.test.jsx): give ranges and text empty rects so Tiptap's focus() scroll can't throw.
if (typeof Range !== 'undefined') {
  Range.prototype.getClientRects ??= () => [];
  Range.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON() { return this; } });
}

function pasteText(target, text) {
  const data = { items: [], files: [], getData: (t) => (t === 'text/plain' ? text : '') };
  fireEvent.paste(target, { clipboardData: data });
}

describe('Drive docs', () => {
  it('without docEditor there is no New doc and .md files download as before', async () => {
    const client = fakeDriveClient();
    seedDrive(client);
    seedDoc(client);
    render(<OverlayProvider><Drive client={client} /></OverlayProvider>);
    await screen.findByText('Vendor call notes.md');
    expect(screen.queryByRole('button', { name: 'New doc' })).toBeNull();
    expect(screen.getByText('Vendor call notes.md').closest('a')).toBeTruthy();
  });

  it('New doc makes "Untitled doc.md" in this folder and opens it in the editor', async () => {
    const { client, ids } = mount();
    fireEvent.click(await screen.findByText('Titles'));
    await screen.findByText('2019 Tacoma title.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'New doc' }));
    await waitFor(() => expect(editorBox()).toBeTruthy());
    const doc = client.db.files.find((f) => f.name === 'Untitled doc.md');
    expect(doc.folderId).toBe(ids.titles);
    expect(new URLSearchParams(window.location.search).get('doc')).toBe(String(doc.id));
    expect(screen.getByLabelText('Doc name').value).toBe('Untitled doc');
    expect(screen.getByRole('button', { name: 'Titles' })).toBeTruthy(); // back to its folder
  });

  it('opens a .md file with its Markdown rendered, toolbar with headings and checklist', async () => {
    const { ids } = mount();
    fireEvent.click(await screen.findByText('Vendor call notes.md'));
    await waitFor(() => expect(editorBox()?.querySelector('h1')?.textContent).toBe('Vendor call: Copart Dallas'));
    expect(editorBox().querySelectorAll('ul[data-type="taskList"] > li')).toHaveLength(3);
    expect(editorBox().querySelector('strong').textContent).toBe('$395');
    for (const name of ['Heading 1', 'Heading 2', 'Bold', 'Italic', 'Strikethrough', 'Link', 'Bulleted list', 'Numbered list', 'Checklist', 'Quote', 'Code block']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'Underline' })).toBeNull();
    expect(window.location.search).toBe(`?doc=${ids.notes}`);
  });

  it('autosaves edits as Markdown and Back returns to the folder', async () => {
    const { client, ids } = mount();
    fireEvent.click(await screen.findByText('Vendor call notes.md'));
    await waitFor(() => expect(editorBox()?.querySelector('h1')).toBeTruthy());
    // The caret opens at the end, in the last checklist item: Checklist turns that item back into a paragraph.
    fireEvent.click(screen.getByRole('button', { name: 'Checklist' }));
    await waitFor(() => expect(client.db.texts.get(ids.notes)).toMatch(/- \[ \] Set up second buyer login\n\nCompare fees with Manheim before Friday/), { timeout: 3000 });
    await screen.findByText(/Saved/);
    fireEvent.click(screen.getByRole('button', { name: 'My Drive' }));
    await screen.findByText('Titles');
    expect(window.location.search).toBe('');
  });

  it('renames the file from the name box, keeping .md', async () => {
    const { client, ids } = mount();
    fireEvent.click(await screen.findByText('Vendor call notes.md'));
    const box = await screen.findByLabelText('Doc name');
    await waitFor(() => expect(box.value).toBe('Vendor call notes'));
    fireEvent.change(box, { target: { value: 'Copart call' } });
    fireEvent.blur(box);
    await waitFor(() => expect(client.db.files.find((f) => f.id === ids.notes).name).toBe('Copart call.md'));
  });

  it('a stale save shows "changed somewhere else" and Reload brings the latest', async () => {
    const { client, ids } = mount();
    fireEvent.click(await screen.findByText('Vendor call notes.md'));
    await waitFor(() => expect(editorBox()?.querySelector('h1')).toBeTruthy());
    await client.saveText(ids.notes, '# Edited in another tab\n', '1'); // bumps the version
    fireEvent.click(screen.getByRole('button', { name: 'Checklist' }));
    await screen.findByText(/changed somewhere else/, {}, { timeout: 3000 });
    expect(client.db.texts.get(ids.notes)).toBe('# Edited in another tab\n');
    fireEvent.click(screen.getByRole('button', { name: 'Reload the latest' }));
    await waitFor(() => expect(editorBox()?.querySelector('h1')?.textContent).toBe('Edited in another tab'));
  });

  it('pasting text on the drive makes a doc named from its first line, with Undo', async () => {
    const { client } = mount();
    await screen.findByText('Titles');
    await act(async () => { pasteText(document.querySelector('.mk-drive'), '## 2014 Ford F-150 XLT: 128k miles\n\nAsking 14,900.'); });
    await waitFor(() => expect(editorBox()).toBeTruthy());
    const doc = client.db.files.find((f) => f.name === '2014 Ford F-150 XLT 128k miles.md');
    expect(doc).toBeTruthy();
    expect(client.db.texts.get(doc.id)).toContain('Asking 14,900.');
    expect(screen.getByText(/Made a doc from your pasted text/)).toBeTruthy();
    fireEvent.click(within(screen.getByText(/Made a doc from your pasted text/)).getByRole('button', { name: 'Undo' }));
    await screen.findByText('Titles');
    expect(doc.deletedAt).toBeTruthy();
  });

  it('a paste works with nothing focused (the page body)', async () => {
    const { client } = mount();
    await screen.findByText('Titles');
    await act(async () => { pasteText(document.body, 'Call Dana back'); });
    await waitFor(() => expect(client.db.files.some((f) => f.name === 'Call Dana back.md')).toBe(true));
  });

  it('a .md with a table opens read-only until "edit anyway"', async () => {
    const { client } = mount();
    const id = client.addFile({ name: 'Prices.md', mimeType: 'text/markdown', size: 40 }).id;
    client.db.texts.set(id, '# Prices\n\n| Car | Price |\n|---|---|\n| F-150 | 14900 |\n');
    fireEvent.click(await screen.findByText('Prices.md'));
    await screen.findByText(/has tables the editor can.t keep/);
    expect(editorBox().getAttribute('contenteditable')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'edit anyway' }));
    await waitFor(() => expect(editorBox().getAttribute('contenteditable')).toBe('true'));
    expect(client.db.texts.get(id)).toContain('| F-150 | 14900 |'); // nothing saved just by opening
  });

  it('Undo after typing in a pasted doc asks first', async () => {
    const { client } = mount();
    await screen.findByText('Titles');
    await act(async () => { pasteText(document.body, 'Pasted note'); });
    await waitFor(() => expect(editorBox()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Checklist' })); // an edit
    await waitFor(() => expect(client.db.texts.get(client.db.files.find((f) => f.name === 'Pasted note.md').id)).toMatch(/- \[ \]/), { timeout: 3000 });
    fireEvent.click(within(screen.getByText(/Made a doc from your pasted text/)).getByRole('button', { name: 'Undo' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Remove this doc?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
    await screen.findByText('Titles');
  });

  it('pasting into the search box stays text', async () => {
    const { client } = mount();
    await screen.findByText('Titles');
    const before = client.db.files.length;
    pasteText(screen.getByLabelText('Search all files'), 'garcia');
    await new Promise((r) => setTimeout(r, 20));
    expect(client.db.files.length).toBe(before);
  });

  it('a share link to a doc opens it in the editor', async () => {
    const client = fakeDriveClient();
    seedDrive(client);
    const id = seedDoc(client);
    const s = await client.share('file', id);
    window.history.replaceState(null, '', `/files?share=${s.token}`);
    render(<OverlayProvider><Drive client={client} docEditor={MarkdownEditor} /></OverlayProvider>);
    await waitFor(() => expect(editorBox()?.querySelector('h1')?.textContent).toBe('Vendor call: Copart Dallas'));
    expect(window.location.search).toBe(`?doc=${id}`);
  });

  it('Move to trash from the doc menu goes back to the folder', async () => {
    const { client, ids } = mount();
    fireEvent.click(await screen.findByText('Vendor call notes.md'));
    await waitFor(() => expect(editorBox()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'More actions for this doc' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to trash' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
    await screen.findByText('Titles');
    expect(client.db.files.find((f) => f.id === ids.notes).deletedAt).toBeTruthy();
  });
});

describe('doc names', () => {
  it('docNameFromText takes the first line, strips Markdown and refused characters', () => {
    expect(docNameFromText('\n\n# Hello *world*: a/b?\nmore')).toBe('Hello world a b');
    expect(docNameFromText('- [ ] buy milk')).toBe('buy milk');
    expect(docNameFromText('   ')).toBe('Pasted text');
    expect(docNameFromText('x'.repeat(100)).length).toBeLessThanOrEqual(60);
    expect(docNameFromText('...hidden')).toBe('hidden');
  });
  it('docUnsupported finds what the editor would drop, ignoring code', () => {
    expect(docUnsupported('# Hi\n\n- [ ] x\n**b** [l](https://x.com)')).toEqual([]);
    expect(docUnsupported('|a|b|\n|---|---|\n|1|2|')).toEqual(['tables']);
    expect(docUnsupported('![car](a.png)')).toEqual(['images']);
    expect(docUnsupported('a <u>b</u>')).toEqual(['HTML']);
    expect(docUnsupported('note[^1]')).toEqual(['footnotes']);
    expect(docUnsupported('```\n<div>|a|\n|---|\n```\nand `<b>`')).toEqual([]);
    expect(docUnsupported('2 < 3 and 5 > 4')).toEqual([]);
  });
  it('docTitleOf drops .md', () => {
    expect(docTitleOf('Notes.md')).toBe('Notes');
    expect(docTitleOf('Notes.MARKDOWN')).toBe('Notes');
    expect(docTitleOf('a.txt')).toBe('a.txt');
  });
});
