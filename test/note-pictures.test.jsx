import { describe, it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { act, render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { Extension } from '@tiptap/core';
import { RichTextEditor } from '../src/editor/index.js';
import { MARKDOWN_EXTENSIONS, MARKDOWN_TOOLBAR, notePictures, pictureMarkdown } from '../src/editor/markdown.js';

afterEach(cleanup);
if (typeof Range !== 'undefined') {
  Range.prototype.getClientRects ??= () => [];
  Range.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON() { return this; } });
}
document.elementFromPoint ??= () => null;

const png = (name = 'cat.png') => new File(['x'], name, { type: 'image/png' });
async function open(value = '', host = {}) {
  let ed, n = 0;
  const onChange = vi.fn();
  const h = { add: vi.fn((f) => ({ id: `p${++n}`, name: f.name })), load: vi.fn(async (id) => `blob:${id}`), ...host };
  function Note() {
    const [ext] = useState(() => [...MARKDOWN_EXTENSIONS, notePictures(h), Extension.create({ name: 'peek', onCreate({ editor }) { ed = editor; } })]);
    return <RichTextEditor value={value} onChange={onChange} ariaLabel="Note" format="markdown" toolbar={[...MARKDOWN_TOOLBAR, '|', 'picture']} disable={['underline']} extensions={ext} />;
  }
  render(<Note />);
  const box = await screen.findByRole('textbox', { name: 'Note' });
  await waitFor(() => expect(ed).toBeTruthy());
  const md = () => ed.getMarkdown().trim();
  const paste = (files, text = '') => fireEvent.paste(box, { clipboardData: { items: files.map((f) => ({ kind: 'file', getAsFile: () => f })), files, getData: (t) => (t === 'text/plain' ? text : ''), types: ['Files'] } });
  return { box, ed: () => ed, h, md, onChange, paste };
}

describe('pictures in a note', () => {
  it.each([
    'one\n\n![cat](#pic-a1)\n\ntwo',
    '![cat|480](#pic-a1)\n\n![dog|full](#pic-b-2)\n\nend',
    '- item\n  \n  ![cat](#pic-a1)\n- next',
    '1. one\n   \n   ![cat](#pic-a1)\n2. two',
    '> said\n>\n> ![cat|240](#pic-a1)',
  ])('reads and writes the same Markdown: %s', async (text) => {
    const n = await open(text);
    expect(n.md()).toBe(text);
  });

  it('a picture inside a line gets a line of its own, and nothing is lost', async () => {
    const n = await open('before ![cat](#pic-a1) after\nnext\n![dog](#pic-b)');
    expect(n.md().replace(/ *\n+ */g, '|')).toBe('before|![cat](#pic-a1)|after|next|![dog](#pic-b)');
  });

  it('a picture from anywhere else is still left out', async () => {
    const n = await open('hello\n\n![x](https://example.com/a.png)\n\n![y](#pic-bad!id)');
    expect(n.box.querySelector('img')).toBeNull();
    expect(n.h.load).not.toHaveBeenCalled();
  });

  it('pastes at the caret, and the next words go under it', async () => {
    const n = await open('hello world');
    act(() => { n.ed().commands.setTextSelection(6); });
    n.paste([png()]);
    act(() => { n.ed().commands.insertContent('X'); });
    expect(n.md()).toBe('hello\n\n![cat.png](#pic-p1)\n\nX world');
    await waitFor(() => expect(screen.getByRole('img', { name: 'cat.png' }).getAttribute('src')).toBe('blob:p1'));
    expect(n.onChange.mock.calls.at(-1)[0]).toContain('#pic-p1');
  });

  it('in an empty note, two at once', async () => {
    const n = await open('');
    n.paste([png('a.png'), png('b.png')]);
    act(() => { n.ed().commands.insertContent('after'); });
    expect(n.md()).toBe('![a.png](#pic-p1)\n\n![b.png](#pic-p2)\n\nafter');
  });

  it('in a list, a checklist and a code block', async () => {
    for (const [text, at] of [['- one', 6], ['- [ ] one', 6], ['```\nab\n```', 2]]) {
      const n = await open(text);
      act(() => { n.ed().commands.setTextSelection(at); });
      n.paste([png()]);
      const once = n.md();
      expect(once).toContain('![cat.png](#pic-p1)');
      act(() => { n.ed().commands.setContent(once, { contentType: 'markdown' }); });
      expect(n.md()).toBe(once);
      cleanup();
    }
  });

  const LISTS = { bullets: '- one two\n- next', numbers: '1. one two\n2. next', checks: '- [ ] one two\n- [x] next', nested: '- top\n  1. one two\n  2. next\n- last', deep: '1. top\n   - one two\n   - next\n2. last' };
  it.each(Object.entries(LISTS).flatMap(([k, text]) => ['start', 'middle', 'end', 'empty'].map((where) => [k, where, text])))('in %s, at the %s: the note reads back as it was', async (_k, where, text) => {
    const n = await open(where === 'empty' ? text.replace('one two', 'zz') : text), ed = n.ed();
    let at; ed.state.doc.descendants((x, pos) => { if (x.isText && /one two|zz/.test(x.text)) at = pos; });
    act(() => { if (where === 'empty') ed.chain().setTextSelection({ from: at, to: at + 2 }).deleteSelection().run(); else ed.commands.setTextSelection(at + { start: 0, middle: 3, end: 7 }[where]); });
    n.paste([png()]);
    act(() => { ed.commands.insertContent('after'); });
    ed.state.doc.check();
    const json = JSON.stringify(ed.getJSON()), once = n.md();
    act(() => { ed.commands.setContent(once, { contentType: 'markdown' }); });
    ed.state.doc.check();
    expect(n.md()).toBe(once);
    expect(JSON.stringify(ed.getJSON()), once).toBe(json);
  });

  it.each(['- a\n  - b\n- c', '1. a\n   1. b\n2. c', '1. a\n   - b\n2. c', '- a\n  1. b\n- c', '- [ ] a\n  - [ ] b\n- [ ] c'])('two at once above a nested list, saved and read three times: %s', async (text) => {
    const n = await open(text), ed = n.ed();
    let at; ed.state.doc.descendants((x, pos) => { if (x.text === 'a') at = pos + 1; });
    act(() => { ed.commands.setTextSelection(at); });
    n.paste([png('x.png'), png('y.png')]);
    const shape = () => { const all = []; ed.state.doc.descendants((x, pos) => { if (x.type.name === 'picture' || x.isText) all.push(`${x.text || x.attrs.id}@${ed.state.doc.resolve(pos).depth}`); }); return all.join(' '); };
    const was = shape();
    for (let i = 0; i < 3; i++) {
      const once = n.md();
      act(() => { ed.commands.setContent(once, { contentType: 'markdown' }); });
      ed.state.doc.check();
      expect(shape().replaceAll('\u00a0', ''), once).toBe(was);
    }
  });

  it('text wins over the picture Word and Excel put beside it', async () => {
    const n = await open('');
    n.paste([png()], 'cells');
    expect(n.h.add).not.toHaveBeenCalled();
  });

  it('drops pictures in, and hands other files on', async () => {
    const other = vi.fn(), n = await open('hi', { other });
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    fireEvent.drop(n.box, { dataTransfer: { files: [png(), pdf], getData: () => '', types: ['Files'] } });
    expect(n.md()).toContain('#pic-p1');
    expect(other).toHaveBeenCalledWith([pdf]);
  });

  it('the toolbar button picks one from the device', async () => {
    const n = await open('');
    fireEvent.click(screen.getByRole('button', { name: 'Add a picture' }));
    const input = document.querySelector('input[type=file]');
    expect(input.accept).toBe('image/*');
    Object.defineProperty(input, 'files', { value: [png()] });
    act(() => { input.onchange(); });
    expect(n.md()).toContain('#pic-p1');
    expect(document.querySelector('input[type=file]')).toBeNull();
  });

  it('the menu sets the size, which is kept, and removes it', async () => {
    const n = await open('![cat](#pic-a1)\n\nx');
    const pick = async (name) => { fireEvent.click(await screen.findByRole('button', { name: 'Picture options' })); fireEvent.click(await screen.findByText(name)); };
    await pick('Small');
    expect(n.md()).toBe('![cat|240](#pic-a1)\n\nx');
    await pick('Full width');
    expect(n.md()).toBe('![cat|full](#pic-a1)\n\nx');
    expect(document.querySelector('.mk-rte-pic-box').style.maxWidth).toBe('100%');
    await pick('Remove');
    expect(n.md()).toBe('x');
  });

  it('dragging the corner resizes it', async () => {
    const n = await open('![cat](#pic-a1)');
    await screen.findByRole('img');
    const box = document.querySelector('.mk-rte-pic-box'), grip = document.querySelector('.mk-rte-pic-grip');
    box.getBoundingClientRect = () => ({ width: 300 });
    box.parentElement.getBoundingClientRect = () => ({ width: 800 });
    const go = (to) => { fireEvent(grip, new MouseEvent('pointerdown', { bubbles: true, clientX: 300 })); fireEvent(grip, new MouseEvent('pointermove', { clientX: to })); fireEvent(grip, new MouseEvent('pointerup', { clientX: to })); };
    go(400);
    expect(n.md()).toMatch(/^!\[cat\|400\]\(#pic-a1\)/);
    go(5000);
    expect(n.md()).toContain('|full]');
  });

  it('says why a picture is missing and tries again', async () => {
    let ok = false;
    await open('![cat](#pic-a1)', { load: async () => { if (!ok) throw new Error('Not here yet'); return 'blob:x'; } });
    expect((await screen.findByRole('alert')).textContent).toContain('Not here yet');
    ok = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('img')).toBeTruthy();
  });

  it('one that could not be stored is taken out again', async () => {
    const n = await open('a\n\n![cat](#pic-a1)\n\nb');
    act(() => { n.ed().commands.removePicture('a1'); });
    expect(n.md()).toBe('a\n\nb');
  });

  it('a name can’t break out of its reference', () => {
    expect(pictureMarkdown({ id: 'a', name: 'x](http://e.com)|9[\n' })).toBe('![x (http://e.com) 9](#pic-a)');
  });
});
