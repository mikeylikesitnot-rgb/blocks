import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Modal, OverlayProvider, SidePane, SidePaneLayout } from '../src/index.js';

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

  it('stacks a page header beside a docked pane, whatever the window width', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/kit.css'), 'utf8');
    expect(css).toMatch(/\.mk-sidepane-layout:has\(> \.mk-sidepane-docked\) > \.mk-sidepane-main \.mk-page-header-row \{ flex-direction: column;/);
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
    const pane = screen.getByRole('dialog', { name: 'Chat' });
    expect(pane.className).toContain('mk-sidepane-full');
    expect(pane.getAttribute('aria-modal')).toBe('true');
    expect(document.querySelector('.mk-sidepane-main').hasAttribute('inert')).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('.mk-sidepane-main').hasAttribute('inert')).toBe(false);
    expect(document.body.style.overflow).toBe('');
  });

  it('keeps open when Esc closes a Modal opened inside it', () => {
    function WithModal() {
      const [open, setOpen] = useState(true);
      const [modal, setModal] = useState(false);
      return (
        <OverlayProvider>
          <SidePaneLayout pane={(
            <SidePane open={open} onClose={() => setOpen(false)} title="Chat">
              <button type="button" onClick={() => setModal(true)}>Delete chat</button>
              <Modal open={modal} onClose={() => setModal(false)} title="Delete this chat?"><input aria-label="In modal" /></Modal>
            </SidePane>
          )}><p>Page</p></SidePaneLayout>
        </OverlayProvider>
      );
    }
    render(<WithModal />);
    fireEvent.click(screen.getByText('Delete chat'));
    fireEvent.keyDown(screen.getByLabelText('In modal'), { key: 'Escape' });
    expect(screen.getByRole('complementary', { name: 'Chat' })).toBeTruthy();
  });

  it('does not take the focus when it is open from the start', () => {
    function Open() { return <SidePaneLayout pane={<SidePane open onClose={() => {}} title="Chat"><p>x</p></SidePane>}><p>Page</p></SidePaneLayout>; }
    render(<Open />);
    expect(screen.getByRole('complementary').contains(document.activeElement)).toBe(false);
  });

  it('never claims more than 60% of the window', () => {
    vi.stubGlobal('innerWidth', 1000);
    render(<Harness resizable maxWidth={720} />);
    fireEvent.click(screen.getByText('Open chat'));
    const handle = screen.getByRole('separator');
    expect(handle.getAttribute('aria-valuemax')).toBe('600');
    fireEvent.keyDown(handle, { key: 'End' });
    expect(screen.getByRole('complementary').style.getPropertyValue('--mk-sidepane-w')).toBe('600px');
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
