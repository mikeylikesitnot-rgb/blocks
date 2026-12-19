// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { FilterMenu, MenuButton, Modal, OverlayProvider, Popover, Tooltip, placePopover } from '../src/index.js';

afterEach(() => { cleanup(); vi.useRealTimers(); });

// jsdom has no PointerEvent: without one, pointerType never reaches the handlers.
if (!window.PointerEvent) {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init = {}) { super(type, init); this.pointerType = init.pointerType || 'mouse'; }
  };
}

const view = { width: 400, height: 800 };
const rect = (left, top, width = 40, height = 32) => ({ left, top, width, height, right: left + width, bottom: top + height });

describe('placePopover', () => {
  it('puts it under the anchor, lined up with its start', () => {
    expect(placePopover(rect(20, 100), { width: 200, height: 150 }, view, 'bottom-start')).toEqual({ top: 136, left: 20, side: 'bottom' });
  });
  it('lines the end up with the anchor end, and centres when no side is given', () => {
    expect(placePopover(rect(300, 100), { width: 200, height: 150 }, view, 'bottom-end').left).toBe(140);
    expect(placePopover(rect(180, 100), { width: 100, height: 20 }, view, 'top').left).toBe(150);
  });
  it('flips above near the bottom of the window, and below when there is no room on top', () => {
    expect(placePopover(rect(20, 700), { width: 200, height: 150 }, view, 'bottom-start')).toMatchObject({ top: 546, side: 'top' });
    expect(placePopover(rect(20, 30), { width: 200, height: 150 }, view, 'top-start')).toMatchObject({ top: 66, side: 'bottom' });
  });
  it('stays 8px inside every edge', () => {
    expect(placePopover(rect(-30, 100), { width: 200, height: 50 }, view, 'bottom-start').left).toBe(8);
    expect(placePopover(rect(380, 100), { width: 200, height: 50 }, view, 'bottom-start').left).toBe(192);
    // Taller than the room on both sides: kept inside the window, on the asked side.
    expect(placePopover(rect(20, 400), { width: 200, height: 500 }, view, 'bottom-start')).toMatchObject({ top: 292, side: 'bottom' });
  });
});

function Harness({ onClose = () => {}, closeOnScroll, anchorRect = rect(50, 100), children = 'Body' }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(true);
  return (
    <div>
      <button ref={(el) => { ref.current = el; if (el) el.getBoundingClientRect = () => anchorRect; }} onClick={() => setOpen(true)}>Anchor</button>
      <span>outside</span>
      <Popover anchorRef={ref} open={open} closeOnScroll={closeOnScroll} role="dialog" aria-label="Pop"
        onClose={(why) => { onClose(why); setOpen(false); }}>{children}</Popover>
    </div>
  );
}

describe('Popover', () => {
  it('opens as a manual popover placed under its anchor', () => {
    render(<Harness />);
    const box = screen.getByRole('dialog', { name: 'Pop' });
    expect(box.getAttribute('popover')).toBe('manual');
    expect(box.className).toMatch(/mk-popover/);
    expect(box.style.top).toBe('136px');
    expect(box.style.left).toBe('50px');
    expect(box.dataset.side).toBe('bottom');
  });

  it('closes on a press outside, but not on its anchor or inside it', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.mouseDown(screen.getByRole('dialog'));
    fireEvent.mouseDown(screen.getByText('Anchor'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByText('outside'));
    expect(onClose).toHaveBeenCalledWith('outside');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Esc closes it, gives focus back to the anchor and is not seen by listeners outside', () => {
    const onClose = vi.fn();
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    render(<Harness onClose={onClose} />);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.removeEventListener('keydown', outer);
    expect(onClose).toHaveBeenCalledWith('escape');
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByText('Anchor'));
  });

  it('Esc closes only the newest of two open popovers', () => {
    const inner = vi.fn();
    const outerClose = vi.fn();
    function Inner() {
      const ref = useRef(null);
      const [open, setOpen] = useState(true);
      return <><i ref={ref}>in</i><Popover anchorRef={ref} open={open} role="note" onClose={() => { inner(); setOpen(false); }}>Inner</Popover></>;
    }
    render(<Harness onClose={outerClose}><Inner /></Harness>);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outerClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(outerClose).toHaveBeenCalledWith('escape');
  });

  it('follows the anchor on scroll, and closes once the anchor is out of view', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    let r = rect(50, 100);
    const onClose = vi.fn();
    function Moving() {
      const ref = useRef(null);
      return (<><button ref={(el) => { ref.current = el; if (el) el.getBoundingClientRect = () => r; }}>A</button>
        <Popover anchorRef={ref} open role="dialog" onClose={onClose}>x</Popover></>);
    }
    render(<Moving />);
    r = rect(50, 300);
    act(() => { fireEvent.scroll(window); vi.advanceTimersToNextFrame(); });
    expect(screen.getByRole('dialog').style.top).toBe('336px');
    expect(onClose).not.toHaveBeenCalled();
    r = rect(50, -100);
    act(() => { fireEvent.scroll(window); vi.advanceTimersToNextFrame(); });
    expect(onClose).toHaveBeenCalledWith('scroll');
  });

  it('closes when the anchor scrolls out of a scrolling box that is still on screen', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    let r = rect(50, 100);
    const onClose = vi.fn();
    function InBox() {
      const ref = useRef(null);
      return (
        <div ref={(el) => { if (el) el.getBoundingClientRect = () => rect(0, 80, 300, 200); }} style={{ overflow: 'auto' }}>
          <button ref={(el) => { ref.current = el; if (el) el.getBoundingClientRect = () => r; }}>A</button>
          <Popover anchorRef={ref} open role="dialog" onClose={onClose}>x</Popover>
        </div>
      );
    }
    render(<InBox />);
    r = rect(50, 200);
    act(() => { fireEvent.scroll(window); vi.advanceTimersToNextFrame(); });
    expect(onClose).not.toHaveBeenCalled();
    r = rect(50, 30); // above the box's top (80), still inside the window
    act(() => { fireEvent.scroll(window); vi.advanceTimersToNextFrame(); });
    expect(onClose).toHaveBeenCalledWith('scroll');
  });

  it('closeOnScroll closes on any scroll except inside the box', () => {
    const onClose = vi.fn();
    render(<Harness closeOnScroll onClose={onClose} />);
    fireEvent.scroll(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.scroll(window);
    expect(onClose).toHaveBeenCalledWith('scroll');
  });
});

describe('menus on Popover', () => {
  it('a MenuButton inside a Modal: Esc closes the menu and leaves the Modal open', () => {
    const onClose = vi.fn();
    render(<OverlayProvider><Modal open onClose={onClose} title="Edit">
      <MenuButton label="More" items={[{ label: 'Duplicate', onClick() {} }]} />
    </Modal></OverlayProvider>);
    fireEvent.click(screen.getByRole('button', { name: /More/ }));
    expect(screen.getByRole('menu').className).toMatch(/mk-popover/);
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('a MenuButton near the right edge lines its menu up with the button end and stays on screen', () => {
    render(<MenuButton label="More" items={[{ label: 'Duplicate', onClick() {} }]} />);
    const btn = screen.getByRole('button', { name: /More/ });
    btn.getBoundingClientRect = () => rect(window.innerWidth - 40, 100);
    fireEvent.click(btn);
    const left = parseInt(screen.getByRole('menu').style.left, 10);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left).toBeLessThanOrEqual(window.innerWidth - 8);
  });

  it('FilterMenu spans the window on phones', () => {
    const w = window.innerWidth;
    window.innerWidth = 390;
    try {
      render(<FilterMenu label="Make" value={[]} onChange={() => {}} options={[{ value: 'h', label: 'Honda' }]} />);
      fireEvent.click(screen.getByRole('button', { name: /Make/ }));
      const menu = screen.getByRole('group', { name: 'Make' });
      expect(menu.className).toMatch(/mk-popover/);
      expect(menu.style.width).toBe('358px');
      expect(menu.style.left).toBe('16px');
    } finally { window.innerWidth = w; }
  });
});

describe('Tooltip', () => {
  const tip = () => screen.queryByRole('tooltip');

  it('shows after the hover delay and describes the control', () => {
    vi.useFakeTimers();
    render(<Tooltip label="Archive (E)"><button>Archive</button></Tooltip>);
    const btn = screen.getByRole('button');
    fireEvent.pointerEnter(btn.parentElement, { pointerType: 'mouse' });
    expect(tip()).toBeNull();
    act(() => { vi.advanceTimersByTime(500); });
    expect(tip().textContent).toBe('Archive (E)');
    expect(btn.getAttribute('aria-describedby')).toBe(tip().id);
    fireEvent.pointerLeave(btn.parentElement);
    expect(tip()).toBeNull();
    expect(btn.hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows at once on keyboard focus and hides on Esc and blur', () => {
    render(<Tooltip label="Archive"><button>A</button></Tooltip>);
    const btn = screen.getByRole('button');
    fireEvent.focus(btn);
    expect(tip()).toBeTruthy();
    fireEvent.keyDown(btn, { key: 'Escape' });
    expect(tip()).toBeNull();
    fireEvent.blur(btn);
    fireEvent.focus(btn);
    expect(tip()).toBeTruthy();
    fireEvent.blur(btn);
    expect(tip()).toBeNull();
  });

  it('shows nothing on touch: not on a touch hover, not on the focus a tap gives', () => {
    vi.useFakeTimers();
    render(<Tooltip label="Archive"><button>A</button></Tooltip>);
    const btn = screen.getByRole('button');
    fireEvent.pointerEnter(btn.parentElement, { pointerType: 'touch' });
    fireEvent.pointerDown(btn, { pointerType: 'touch' });
    fireEvent.focus(btn);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(tip()).toBeNull();
  });

  it('adds its id to an aria-describedby the child already has', () => {
    render(<Tooltip label="Archive"><button aria-describedby="err">A</button></Tooltip>);
    const btn = screen.getByRole('button');
    fireEvent.focus(btn);
    expect(btn.getAttribute('aria-describedby')).toBe(`err ${tip().id}`);
    fireEvent.blur(btn);
    expect(btn.getAttribute('aria-describedby')).toBe('err');
  });

  it('shows nothing for focus inside a menu or coming back from one, so one Esc closes the menu', () => {
    render(<Tooltip label="More actions"><MenuButton label="More" items={[{ label: 'Duplicate', onClick() {} }]} /></Tooltip>);
    fireEvent.click(screen.getByRole('button', { name: /More/ }));
    expect(document.activeElement).toBe(screen.getByRole('menuitem'));
    expect(tip()).toBeNull();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(tip()).toBeNull();
  });

  it('a click only quiets the focus that follows it: later keyboard focus still shows the tip', () => {
    vi.useFakeTimers();
    render(<Tooltip label="Archive"><button>A</button></Tooltip>);
    const btn = screen.getByRole('button');
    fireEvent.pointerDown(btn);
    fireEvent.focus(btn);
    expect(tip()).toBeNull();
    act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.focus(btn); // no blur in between, as after a click in Safari
    expect(tip()).toBeTruthy();
  });

  it('renders just the child when there is no label', () => {
    render(<Tooltip label=""><button>A</button></Tooltip>);
    expect(document.querySelector('.mk-tooltip-wrap')).toBeNull();
  });
});
