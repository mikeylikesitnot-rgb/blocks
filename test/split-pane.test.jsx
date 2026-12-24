import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SplitPane, SplitPaneToggle } from '../src/index.js';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

const show = (props) => render(
  <SplitPane sideLabel="Chats" defaultWidth={352} minWidth={260} maxWidth={600} persistKey="t.split" side={<><SplitPaneToggle hideLabel="Hide chats" /><input aria-label="Find" /></>} {...props}>
    <SplitPaneToggle showLabel="Show chats" /><iframe title="Chat" />
  </SplitPane>,
);
const handle = () => screen.getByRole('separator', { name: 'Resize panel' });
const side = () => document.querySelector('.mk-split-side');
const saved = () => JSON.parse(localStorage.getItem('t.split'));
const roomOf = (px) => vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(px);
// jsdom has no PointerEvent: a MouseEvent of the same name carries clientX.
const pointer = (type, clientX) => fireEvent(handle(), new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }));

describe('SplitPane', () => {
  it('drags between its limits, saves on release, and blocks iframes only while dragging', () => {
    show();
    expect(side().style.width).toBe('352px');
    pointer('pointerdown', 352);
    expect(document.documentElement.classList.contains('mk-split-resizing')).toBe(true);
    pointer('pointermove', 452);
    expect(side().style.width).toBe('452px');
    expect(saved()).toBeNull();
    pointer('pointermove', 2000);
    expect(side().style.width).toBe('600px');
    pointer('pointermove', 10);
    expect(side().style.width).toBe('260px');
    pointer('pointermove', 400);
    pointer('pointerup', 400);
    expect(document.documentElement.classList.contains('mk-split-resizing')).toBe(false);
    expect(saved().width).toBe(400);
  });

  it('keyboard: arrows, Shift, Home, End, Enter; double-click resets', () => {
    show();
    const key = (k, o) => fireEvent.keyDown(handle(), { key: k, ...o });
    key('ArrowRight'); expect(handle().getAttribute('aria-valuenow')).toBe('368');
    key('ArrowLeft', { shiftKey: true }); expect(side().style.width).toBe('320px');
    key('Home'); expect(side().style.width).toBe('260px');
    key('End'); expect(side().style.width).toBe('600px');
    key('Enter'); expect(side().style.width).toBe('352px');
    key('End');
    fireEvent.doubleClick(handle());
    expect(side().style.width).toBe('352px');
    expect(saved()).toBeNull();
  });

  it('keeps room for the content, without losing the saved width', () => {
    localStorage.setItem('t.split', '{"width":580}');
    roomOf(1000);
    show();
    expect(side().style.width).toBe('520px');
    expect(handle().getAttribute('aria-valuemax')).toBe('520');
    expect(saved().width).toBe(580);
  });

  it('hides and shows at the same width, moving focus, without remounting either panel', () => {
    show();
    fireEvent.keyDown(handle(), { key: 'End' });
    const frame = screen.getByTitle('Chat');
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'abc' } });
    expect(screen.queryByRole('button', { name: 'Show chats' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide chats' }));
    expect(side().hidden).toBe(true);
    expect(screen.queryByRole('separator')).toBeNull();
    const back = screen.getByRole('button', { name: 'Show chats' });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(side().hidden).toBe(false);
    expect(side().style.width).toBe('600px');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Hide chats' }));
    expect(screen.getByLabelText('Find').value).toBe('abc');
    expect(screen.getByTitle('Chat')).toBe(frame);
  });

  it('remembers hidden and width for the next visit; bad storage falls back', () => {
    show();
    fireEvent.keyDown(handle(), { key: 'Home' });
    fireEvent.click(screen.getByRole('button', { name: 'Hide chats' }));
    cleanup();
    show();
    expect(side().hidden).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show chats' }));
    expect(side().style.width).toBe('260px');
    cleanup();
    localStorage.setItem('t.split', '{"width":"x","hidden":3}');
    show();
    expect(side().hidden).toBe(false);
    expect(side().style.width).toBe('352px');
  });

  it('a click that slips a pixel is not a drag: the double-click still resets', () => {
    show();
    fireEvent.keyDown(handle(), { key: 'End' });
    pointer('pointerdown', 600); pointer('pointermove', 598); pointer('pointerup', 598);
    expect(side().style.width).toBe('600px');
    fireEvent.doubleClick(handle());
    expect(side().style.width).toBe('352px');
  });

  it('a key at the limit keeps the wider saved width, and hiding keeps a width another tab saved', () => {
    localStorage.setItem('t.split', '{"width":580}');
    roomOf(1000);
    show();
    fireEvent.keyDown(handle(), { key: 'End' });
    expect(saved().width).toBe(580);
    localStorage.setItem('t.split', '{"width":300,"hidden":false}');
    fireEvent.click(screen.getByRole('button', { name: 'Hide chats' }));
    expect(saved()).toEqual({ width: 300, hidden: true });
  });

  it('can be controlled', () => {
    const onHiddenChange = vi.fn();
    show({ hidden: false, onHiddenChange });
    fireEvent.click(screen.getByRole('button', { name: 'Hide chats' }));
    expect(onHiddenChange).toHaveBeenCalledWith(true);
    expect(side().hidden).toBe(false);
  });
});
