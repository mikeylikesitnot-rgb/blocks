import { describe, it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SidePane, SidePaneLayout } from '../src/index.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); try { localStorage.clear(); } catch { /* */ } });

function Harness(props) {
  const [open, setOpen] = useState(false);
  return (
    <SidePaneLayout pane={<SidePane open={open} onClose={() => setOpen(false)} title="Chat" footer={<input aria-label="Message" />} {...props}><p>Body</p></SidePane>}>
      <button type="button" onClick={() => setOpen(true)}>Open chat</button>
      <input aria-label="Page field" />
    </SidePaneLayout>
  );
}

const narrow = () => vi.stubGlobal('matchMedia', (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));

describe('SidePane', () => {
  it('renders nothing when closed', () => {
    render(<Harness />);
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('docks beside the page, labelled by its title, with body and footer; the page stays usable', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open chat'));
    const pane = screen.getByRole('complementary', { name: 'Chat' });
    expect(pane.className).toContain('mk-sidepane-docked');
    expect(screen.getByText('Body')).toBeTruthy();
    expect(screen.getByLabelText('Message')).toBeTruthy();
    expect(document.querySelector('.mk-overlay, .mk-modal-backdrop')).toBeNull();
    const field = screen.getByLabelText('Page field');
    field.focus();
    expect(document.activeElement).toBe(field);
  });

  it('moves focus in on open and back to the opener on close (✕ and Esc)', () => {
    render(<Harness />);
    const opener = screen.getByText('Open chat');
    opener.focus();
    fireEvent.click(opener);
    const pane = screen.getByRole('complementary');
    expect(pane.contains(document.activeElement)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(opener);

    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('leaves Esc alone when a child already handled it', () => {
    render(<Harness>{null}</Harness>);
    fireEvent.click(screen.getByText('Open chat'));
    const input = screen.getByLabelText('Message');
    input.addEventListener('keydown', (e) => e.preventDefault());
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByRole('complementary')).toBeTruthy();
  });

  it('covers the screen with a Back button below the breakpoint', () => {
    narrow();
    render(<Harness />);
    fireEvent.click(screen.getByText('Open chat'));
    const pane = screen.getByRole('complementary');
    expect(pane.className).toContain('mk-sidepane-full');
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('resizes with the keyboard, clamps, resets and remembers the width', () => {
    const onWidthChange = vi.fn();
    render(<Harness resizable persistKey="t.pane" defaultWidth={400} minWidth={320} maxWidth={600} onWidthChange={onWidthChange} />);
    fireEvent.click(screen.getByText('Open chat'));
    const handle = screen.getByRole('separator', { name: 'Resize pane' });
    const pane = screen.getByRole('complementary');
    expect(pane.style.getPropertyValue('--mk-sidepane-w')).toBe('400px');
    fireEvent.keyDown(handle, { key: 'ArrowLeft' }); // right pane: left grows it
    expect(pane.style.getPropertyValue('--mk-sidepane-w')).toBe('416px');
    expect(JSON.parse(localStorage.getItem('t.pane'))).toEqual({ width: 416 });
    fireEvent.keyDown(handle, { key: 'End' });
    expect(handle.getAttribute('aria-valuenow')).toBe('600');
    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(pane.style.getPropertyValue('--mk-sidepane-w')).toBe('400px');
    expect(localStorage.getItem('t.pane')).toBeNull();
    expect(onWidthChange).toHaveBeenLastCalledWith(null);
  });

  it('starts from a remembered width', () => {
    localStorage.setItem('t.pane2', JSON.stringify({ width: 500 }));
    render(<Harness resizable persistKey="t.pane2" />);
    fireEvent.click(screen.getByText('Open chat'));
    expect(screen.getByRole('complementary').style.getPropertyValue('--mk-sidepane-w')).toBe('500px');
  });
});
