import { useRef, useState } from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { FindBar, findRanges, useFindText } from '../src/index.js';
import { MarkdownEditor } from '../src/editor/markdown.js';

afterEach(cleanup);
Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 });

const box = (html) => { const d = document.createElement('div'); d.innerHTML = html; document.body.append(d); return d; };
const words = (html, q) => findRanges(box(html), q).map(String);

describe('findRanges', () => {
  it('ignores capitals and runs over bold, not over paragraphs or line breaks', () => {
    expect(words('<p>The Ser<b>ver</b> and the server</p>', 'server')).toEqual(['Server', 'server']);
    expect(words('<p>ser</p><p>ver</p><p>ser<br>ver</p>', 'server')).toEqual([]);
    expect(words('<p>one <b>two</b> three</p>', 'one two three')).toEqual(['one two three']);
  });
  it('leaves out controls and data-no-find, and finds nothing for a blank query', () => {
    expect(words('<button>cat</button><p data-no-find>cat</p><p>cat</p>', 'cat')).toEqual(['cat']);
    expect(words('<p>a b</p>', '  ')).toEqual([]);
  });
  it('keeps its place after letters that grow in small print, and matches hard spaces', () => {
    expect(words('<p>İİ cat</p>', 'cat')).toEqual(['cat']);
    expect(words('<p>a\u00a0b</p>', 'a b')).toEqual(['a\u00a0b']);
  });
});

function Page({ onClose, onChange, value = 'cat dog cat\n\nCat\n' }) {
  const ref = useRef(null);
  const [q, setQ] = useState('cat');
  const [md, setMd] = useState(value);
  return (
    <>
      <FindBar value={q} onChange={setQ} onClose={onClose} {...useFindText(ref, q)} />
      <div ref={ref}><MarkdownEditor value={md} onChange={(v) => { setMd(v); onChange?.(v); }} ariaLabel="Doc" look="page" /></div>
    </>
  );
}

describe('FindBar over an open editor', () => {
  it('counts, goes round with Enter and Shift+Enter, and never changes the note', async () => {
    const onChange = vi.fn(), onClose = vi.fn();
    render(<Page onChange={onChange} onClose={onClose} />);
    await screen.findByText('1 of 3');
    const input = screen.getByRole('textbox', { name: 'Find in this page' });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('2 of 3');
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    await screen.findByText('3 of 3');
    fireEvent.click(screen.getByRole('button', { name: 'Next match' }));
    await screen.findByText('1 of 3');
    fireEvent.change(input, { target: { value: 'bird' } });
    await screen.findByText('No match');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
  it('follows the text as it changes', async () => {
    render(<Page />);
    await screen.findByText('1 of 3');
    act(() => { screen.getByRole('textbox', { name: 'Doc' }).append(Object.assign(document.createElement('p'), { textContent: 'cat' })); });
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/of [34]/));
  });
});

describe('RichTextEditor look and toolbarSlot', () => {
  it('draws the toolbar in the slot, and nothing while the slot is not there', async () => {
    const slot = box('');
    const { rerender, container } = render(<MarkdownEditor value="x" ariaLabel="Doc" look="page" toolbarSlot={null} />);
    await screen.findByRole('textbox', { name: 'Doc' });
    expect(screen.queryByRole('toolbar')).toBeNull();
    rerender(<MarkdownEditor value="x" ariaLabel="Doc" look="page" toolbarSlot={slot} />);
    expect(slot.querySelector('[role="toolbar"]')).toBeTruthy();
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    expect(container.querySelector('.mk-rte-page')).toBeTruthy();
  });
  it('is a bordered field with its own toolbar by default', async () => {
    const { container } = render(<MarkdownEditor value="x" ariaLabel="Doc" />);
    await screen.findByRole('textbox', { name: 'Doc' });
    expect(container.querySelector('.mk-rte [role="toolbar"]')).toBeTruthy();
    expect(container.querySelector('.mk-rte-page')).toBeNull();
  });
});
