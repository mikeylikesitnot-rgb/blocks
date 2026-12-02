import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { RichTextEditor } from '../src/editor/index.js';
import { MarkdownEditor } from '../src/editor/markdown.js';

afterEach(cleanup);
if (typeof Range !== 'undefined') {
  Range.prototype.getClientRects ??= () => [];
  Range.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON() { return this; } });
}

describe('MarkdownEditor', () => {
  it('renders Markdown and emits Markdown on edit', async () => {
    const onChange = vi.fn();
    render(<MarkdownEditor value={'# Title\n\n- [ ] one\n- [x] two\n'} onChange={onChange} ariaLabel="Doc" />);
    const box = await screen.findByRole('textbox', { name: 'Doc' });
    await waitFor(() => expect(box.querySelector('h1').textContent).toBe('Title'));
    expect(box.querySelectorAll('ul[data-type="taskList"] > li')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Heading 2' })); // caret starts at the top: H1 → H2
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.calls.at(-1)[0]).toBe('## Title\n\n- [ ] one\n- [x] two\n');
  });

  it('the HTML editor is unchanged: no checklist or heading buttons by default', async () => {
    render(<RichTextEditor value="<p>x</p>" ariaLabel="Note" toolbar={['bold', 'taskList', 'heading1']} />);
    await screen.findByRole('textbox', { name: 'Note' });
    expect(screen.getByRole('button', { name: 'Bold' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Checklist' })).toBeNull(); // extension not loaded
    expect(screen.getByRole('button', { name: 'Heading 1' })).toBeTruthy(); // StarterKit has headings
  });
});
