import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { OverlayProvider, ToastDock, useToast, useToastDrag, useToastPlace, nearestPlace, stepPlace } from '../src/index.js';
import { parsePlace } from '../src/toast-place.js';

const VIEW = { height: 800, width: 1200 };

// jsdom has no PointerEvent, so fireEvent.pointer* would drop clientX and pointerType (as in motion.test.jsx).
if (typeof window.PointerEvent !== 'function') {
  window.PointerEvent = class extends MouseEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? 'mouse';
    }
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

describe('toast places (BLK-159)', () => {
  it('snaps to the nearest of six places; phones only top or bottom center', () => {
    expect(nearestPlace(50, 50, VIEW)).toBe('top-left');
    expect(nearestPlace(600, 100, VIEW)).toBe('top-center');
    expect(nearestPlace(1150, 790, VIEW)).toBe('bottom-right');
    expect(nearestPlace(10, 700, VIEW)).toBe('bottom-left');
    expect(nearestPlace(10, 100, VIEW, true)).toBe('top-center');
  });

  it('arrow keys step between places and stop at the edges', () => {
    expect(stepPlace(null, 'ArrowUp')).toBe('top-right');
    expect(stepPlace('bottom-right', 'ArrowLeft')).toBe('bottom-center');
    expect(stepPlace('bottom-left', 'ArrowLeft')).toBe('bottom-left');
    expect(stepPlace('top-center', 'ArrowDown')).toBe('bottom-center');
    expect(stepPlace('top-center', 'ArrowLeft', true)).toBeNull();
    expect(stepPlace('top-center', 'Enter')).toBeNull();
  });

  it('a saved value that is not a place counts as none; phones fold to center', () => {
    expect(parsePlace('middle')).toBeNull();
    expect(parsePlace(null)).toBeNull();
    expect(parsePlace('top-left', true)).toBe('top-center');
  });
});

function Fire() {
  const toast = useToast();
  return <button type="button" onClick={() => toast('Saved', 0)}>go</button>;
}

function Docked() {
  const move = useToastDrag();
  const { place } = useToastPlace();
  return (
    <ToastDock>
      <aside aria-label="Docked card" {...move.handlers}>
        <span>Approve this</span>
        <button type="button" aria-label="Move" {...move.grip}>grip</button>
        <output>{place ?? 'usual'}</output>
      </aside>
    </ToastDock>
  );
}

const stack = () => document.querySelector('.mk-toasts');

describe('movable toast stack', () => {
  it('off by default: no place class, a mouse drag does nothing', () => {
    render(<OverlayProvider><Fire /></OverlayProvider>);
    fireEvent.click(screen.getByText('go'));
    const toast = screen.getByText('Saved').closest('.mk-toast');
    fireEvent.pointerDown(toast, { button: 0, clientX: 1100, clientY: 700, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerMove(toast, { clientX: 100, clientY: 100, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerUp(toast, { clientX: 100, clientY: 100, pointerId: 1, pointerType: 'mouse' });
    expect(stack().className).not.toMatch(/mk-toasts-(top|left|movable)/);
  });

  it('dragging a toast moves the stack to the nearest place and remembers it', () => {
    window.innerWidth = 1200; window.innerHeight = 800;
    const { unmount } = render(<OverlayProvider movableToasts><Fire /></OverlayProvider>);
    fireEvent.click(screen.getByText('go'));
    const toast = screen.getByText('Saved').closest('.mk-toast');
    fireEvent.pointerDown(toast, { button: 0, clientX: 1100, clientY: 700, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerMove(toast, { clientX: 600, clientY: 300, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerMove(toast, { clientX: 100, clientY: 100, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerUp(toast, { clientX: 100, clientY: 100, pointerId: 1, pointerType: 'mouse' });
    expect(stack().className).toContain('mk-toasts-top');
    expect(stack().className).toContain('mk-toasts-left');
    expect(stack().style.top).not.toBe('');
    expect(localStorage.getItem('mk.toastPlace.desktop')).toBe('top-left');
    unmount();
    render(<OverlayProvider movableToasts><Fire /></OverlayProvider>);
    expect(stack().className).toContain('mk-toasts-left');
  });

  it('a sideways touch swipe still dismisses instead of moving', () => {
    render(<OverlayProvider movableToasts><Fire /></OverlayProvider>);
    fireEvent.click(screen.getByText('go'));
    const toast = screen.getByText('Saved').closest('.mk-toast');
    fireEvent.pointerDown(toast, { button: 0, clientX: 300, clientY: 700, pointerId: 2, pointerType: 'touch' });
    fireEvent.pointerMove(toast, { clientX: 340, clientY: 702, pointerId: 2, pointerType: 'touch' });
    fireEvent.pointerMove(toast, { clientX: 450, clientY: 703, pointerId: 2, pointerType: 'touch' });
    fireEvent.pointerUp(toast, { clientX: 450, clientY: 703, pointerId: 2, pointerType: 'touch' });
    // jsdom has no motion, so the swiped toast goes at once.
    expect(screen.queryByText('Saved')).toBeNull();
    expect(localStorage.getItem('mk.toastPlace.desktop')).toBeNull();
  });

  it('a docked card sits in the stack, its grip moves it with arrows, and Home puts it back', () => {
    render(<OverlayProvider movableToasts><Docked /></OverlayProvider>);
    const card = screen.getByLabelText('Docked card');
    expect(card.parentElement.className).toBe('mk-toasts-dock');
    const grip = screen.getByRole('button', { name: 'Move' });
    act(() => { fireEvent.keyDown(grip, { key: 'ArrowUp' }); });
    expect(screen.getByText('top-right')).toBeTruthy();
    act(() => { fireEvent.keyDown(grip, { key: 'ArrowLeft' }); });
    expect(screen.getByText('top-center')).toBeTruthy();
    act(() => { fireEvent.keyDown(grip, { key: 'Home' }); });
    expect(screen.getByText('usual')).toBeTruthy();
    expect(localStorage.getItem('mk.toastPlace.desktop')).toBeNull();
  });

  it('Alt+arrow with focus in a toast moves the stack; plain arrows do not', () => {
    render(<OverlayProvider movableToasts><Fire /></OverlayProvider>);
    fireEvent.click(screen.getByText('go'));
    const close = screen.getByRole('button', { name: 'Dismiss' });
    fireEvent.keyDown(close, { key: 'ArrowUp' });
    expect(stack().className).not.toContain('mk-toasts-top');
    fireEvent.keyDown(close, { key: 'ArrowUp', altKey: true });
    expect(stack().className).toContain('mk-toasts-top');
  });

  it('defaultToastPlace is where it starts, and Home goes back to it', () => {
    render(<OverlayProvider movableToasts defaultToastPlace={{ desktop: 'top-center' }}><Docked /></OverlayProvider>);
    expect(screen.getByText('top-center')).toBeTruthy();
    const grip = screen.getByRole('button', { name: 'Move' });
    act(() => { fireEvent.keyDown(grip, { key: 'ArrowDown' }); });
    expect(screen.getByText('bottom-center')).toBeTruthy();
    act(() => { fireEvent.keyDown(grip, { key: 'Home' }); });
    expect(screen.getByText('top-center')).toBeTruthy();
  });

  it('Alt+arrow on a docked card is left alone (it may hold a field)', () => {
    render(<OverlayProvider movableToasts><Docked /></OverlayProvider>);
    const card = screen.getByLabelText('Docked card');
    fireEvent.keyDown(card, { key: 'ArrowUp', altKey: true });
    expect(screen.getByText('usual')).toBeTruthy();
  });

  it('a press on a control never starts a move, and a double-click still reaches the card', () => {
    const dbl = vi.fn();
    function Card() {
      const move = useToastDrag();
      return <ToastDock><aside aria-label="Docked card" {...move.handlers}><div onDoubleClick={dbl}>Top row</div><button type="button">Approve</button></aside></ToastDock>;
    }
    render(<OverlayProvider movableToasts><Card /></OverlayProvider>);
    const approve = screen.getByRole('button', { name: 'Approve' });
    fireEvent.pointerDown(approve, { button: 0, clientX: 1100, clientY: 700, pointerId: 3, pointerType: 'mouse' });
    fireEvent.pointerMove(approve, { clientX: 100, clientY: 100, pointerId: 3, pointerType: 'mouse' });
    fireEvent.pointerUp(approve, { clientX: 100, clientY: 100, pointerId: 3, pointerType: 'mouse' });
    expect(localStorage.getItem('mk.toastPlace.desktop')).toBeNull();
    fireEvent.doubleClick(screen.getByText('Top row'));
    expect(dbl).toHaveBeenCalledTimes(1);
  });

  it('an up-and-down touch drag moves the stack', () => {
    window.innerWidth = 1200; window.innerHeight = 800;
    render(<OverlayProvider movableToasts><Fire /></OverlayProvider>);
    fireEvent.click(screen.getByText('go'));
    const toast = screen.getByText('Saved').closest('.mk-toast');
    fireEvent.pointerDown(toast, { button: 0, clientX: 1100, clientY: 700, pointerId: 5, pointerType: 'touch' });
    fireEvent.pointerMove(toast, { clientX: 1098, clientY: 500, pointerId: 5, pointerType: 'touch' });
    fireEvent.pointerUp(toast, { clientX: 1098, clientY: 100, pointerId: 5, pointerType: 'touch' });
    expect(localStorage.getItem('mk.toastPlace.desktop')).toBe('top-right');
    expect(screen.getByText('Saved')).toBeTruthy();
  });
});

