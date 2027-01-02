// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { ContextMenu, Menu, MenuButton, Modal, OverlayProvider, placePopover } from '../src/index.js';
import { inTriangle } from '../src/Menu.jsx';

afterEach(() => { cleanup(); vi.useRealTimers(); });

// jsdom has no PointerEvent: without one, pointerType and clientX never reach the handlers.
if (!window.PointerEvent) {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init = {}) { super(type, init); this.pointerType = init.pointerType || 'mouse'; }
  };
}

const rect = (left, top, width = 160, height = 32) => ({ left, top, width, height, right: left + width, bottom: top + height });
const view = { width: 1000, height: 800 };

describe('placePopover sides', () => {
  it('right-start sits beside the item with tops level, and flips left when there is no room', () => {
    expect(placePopover(rect(100, 200), { width: 180, height: 120 }, view, 'right-start', 2)).toEqual({ top: 200, left: 262, side: 'right' });
    expect(placePopover(rect(780, 200), { width: 180, height: 120 }, view, 'right-start', 2)).toEqual({ top: 200, left: 598, side: 'left' });
  });
  it('keeps a tall submenu inside the window', () => {
    expect(placePopover(rect(100, 700), { width: 180, height: 300 }, view, 'right-start', 2).top).toBe(492);
  });
});

describe('inTriangle', () => {
  it('tells points inside the triangle from points outside', () => {
    const a = { x: 0, y: 50 }; const b = { x: 100, y: 0 }; const c = { x: 100, y: 100 };
    expect(inTriangle({ x: 50, y: 50 }, a, b, c)).toBe(true);
    expect(inTriangle({ x: 50, y: 5 }, a, b, c)).toBe(false);
  });
});

const ITEMS = (spy = {}) => [
  { heading: 'Mail' },
  { label: 'Archive', shortcut: 'E', onClick: spy.archive },
  { label: 'Duplicate', onClick: spy.duplicate },
  { label: 'Delete', danger: true, onClick: spy.del },
  'sep',
  { label: 'Move to…', items: [{ label: 'Inbox', onClick: spy.inbox }, { label: 'Receipts', onClick: spy.receipts }] },
  { label: 'Label as…', items: [{ label: 'Work', checked: true, keepOpen: true, onClick: spy.work }, { label: 'Home', checked: false }] },
  'sep',
  { heading: 'Sort by' },
  { label: 'Date', radio: true, checked: true, onClick: spy.date },
  { label: 'Sender', radio: true, checked: false },
];

const open = (props = {}) => {
  render(<MenuButton label="Actions" items={ITEMS(props.spy)} pages={props.pages} />);
  const btn = screen.getByRole('button', { name: /Actions/ });
  fireEvent.click(btn);
  return btn;
};
const focused = () => document.activeElement;
const key = (k, extra) => fireEvent.keyDown(focused(), { key: k, ...extra });

describe('MenuButton items', () => {
  it('renders headings, shortcut hints, and check and radio items with their roles', () => {
    open();
    expect(screen.getByText('Mail').getAttribute('role')).toBe('presentation');
    expect(screen.getByRole('menuitem', { name: 'Archive' }).querySelector('kbd').textContent).toBe('E');
    expect(screen.getByRole('menuitemradio', { name: 'Date' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitemradio', { name: 'Sender' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('menuitem', { name: 'Move to…' }).getAttribute('aria-haspopup')).toBe('menu');
  });

  it('focuses the first item, and ↑ ↓ Home End move', () => {
    open();
    expect(focused().textContent).toMatch(/Archive/);
    key('ArrowDown'); expect(focused().textContent).toBe('Duplicate');
    key('End'); expect(focused().textContent).toBe('Sender');
    key('ArrowDown'); expect(focused().textContent).toMatch(/Archive/);
    key('ArrowUp'); expect(focused().textContent).toBe('Sender');
    key('Home'); expect(focused().textContent).toMatch(/Archive/);
  });

  it('typing jumps to the next item starting with the letters', () => {
    open();
    key('d'); expect(focused().textContent).toBe('Duplicate');
    key('e'); expect(focused().textContent).toBe('Delete'); // "de"
    key('s'); // "des": no match, stays
    expect(focused().textContent).toBe('Delete');
  });

  it('→ opens a submenu on its first item; ← and Esc close only that level', () => {
    const btn = open();
    key('m'); expect(focused().textContent).toMatch(/Move to/);
    key('ArrowRight');
    expect(screen.getAllByRole('menu')).toHaveLength(2);
    expect(focused().textContent).toBe('Inbox');
    key('ArrowLeft');
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(focused().textContent).toMatch(/Move to/);
    key('ArrowRight');
    key('Escape');
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(focused().textContent).toMatch(/Move to/);
    key('Escape');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(focused()).toBe(btn);
  });

  it('picking in a submenu closes everything, runs the item and focuses the button', () => {
    const spy = { receipts: vi.fn() };
    const btn = open({ spy });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Receipts' }));
    expect(spy.receipts).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(focused()).toBe(btn);
  });

  it('a keepOpen item runs and leaves the menu open', () => {
    const spy = { work: vi.fn() };
    open({ spy });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Label as…' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Work' }));
    expect(spy.work).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('menu')).toHaveLength(2);
  });

  it("an item's one-letter shortcut runs it and closes the menu; a letter continuing a typed word still jumps", () => {
    const spy = { archive: vi.fn() };
    const btn = open({ spy });
    key('E');
    expect(spy.archive).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(focused()).toBe(btn);
    fireEvent.click(btn);
    key('d'); key('e');
    expect(focused().textContent).toBe('Delete');
    expect(spy.archive).toHaveBeenCalledTimes(1);
  });

  it('a shortcut on a disabled item or in a folded submenu does nothing', () => {
    const spy = { a: vi.fn(), b: vi.fn() };
    render(<MenuButton label="Actions" items={[{ label: 'Pin', shortcut: 'P', disabled: true, onClick: spy.a }, { label: 'More', items: [{ label: 'Rename', shortcut: 'R', onClick: spy.b }] }]} />);
    fireEvent.click(screen.getByRole('button', { name: /Actions/ }));
    key('p'); key('r');
    expect(spy.a).not.toHaveBeenCalled();
    expect(spy.b).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('pressing the same letter again cycles through the items starting with it', () => {
    open();
    key('d'); expect(focused().textContent).toBe('Duplicate');
    key('d'); expect(focused().textContent).toBe('Delete');
    key('d'); expect(focused().textContent).toBe('Date');
    key('d'); expect(focused().textContent).toBe('Duplicate');
  });

  it('switching submenus places the new one by its own item and starts it fresh', () => {
    open();
    key('m'); key('ArrowRight');
    const label = screen.getByRole('menuitem', { name: 'Label as…' });
    label.getBoundingClientRect = () => rect(10, 400, 160, 32);
    label.focus();
    key('ArrowRight');
    const menus = screen.getAllByRole('menu');
    expect(menus).toHaveLength(2);
    expect(menus[1].getAttribute('aria-label')).toBe('Label as…');
    expect(menus[1].style.top).toBe('400px');
    expect(focused().textContent).toBe('Work');
  });

  it('keys a submenu handles never reach its parent', () => {
    const onClose = vi.fn();
    const anchor = { current: document.body };
    render(<Menu anchorRef={anchor} open onClose={onClose} items={[
      { label: 'Top' }, { label: 'More…', items: [{ label: 'Off', disabled: true }] },
    ]} />);
    key('m'); key('ArrowRight');
    expect(focused().textContent).toMatch(/More/); // nothing to focus in the submenu
    fireEvent.keyDown(screen.getAllByRole('menu')[1], { key: 'ArrowDown' });
    expect(focused().textContent).toMatch(/More/); // the parent didn't move
    fireEvent.keyDown(screen.getAllByRole('menu')[1], { key: 'Tab' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a Menu opened without taking focus leaves it put while the pointer crosses it', () => {
    render(<><input aria-label="Search" /></>);
    const input = screen.getByLabelText('Search');
    input.focus();
    render(<Menu anchorRef={{ current: input }} open autoFocus={false} onClose={() => {}} items={[{ label: 'Honda' }, { label: 'Toyota' }]} />);
    fireEvent.pointerMove(screen.getByRole('menuitem', { name: 'Toyota' }), { pointerType: 'mouse', clientX: 5, clientY: 5 });
    expect(focused()).toBe(input);
  });

  it('Tab closes the whole menu', () => {
    open();
    key('Tab');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('inside a Modal, Esc steps out one level at a time and the Modal stays', () => {
    const onClose = vi.fn();
    render(<OverlayProvider><Modal open onClose={onClose} title="Edit"><MenuButton label="Actions" items={ITEMS()} /></Modal></OverlayProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Actions/ }));
    key('m'); key('ArrowRight'); key('Escape'); key('Escape');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('pointer', () => {
  const move = (el, x = 10, y = 10) => fireEvent.pointerMove(el, { pointerType: 'mouse', clientX: x, clientY: y });

  it('hovering an item with a submenu opens it after a beat', () => {
    vi.useFakeTimers();
    open();
    move(screen.getByRole('menuitem', { name: 'Move to…' }));
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(150); });
    expect(screen.getAllByRole('menu')).toHaveLength(2);
    expect(focused().textContent).toMatch(/Move to/); // hover leaves focus on the item
  });

  it('crossing another item towards the open submenu keeps it; moving away switches', () => {
    vi.useFakeTimers();
    open();
    const moveTo = screen.getByRole('menuitem', { name: 'Move to…' });
    move(moveTo, 100, 200);
    act(() => { vi.advanceTimersByTime(150); });
    const sub = screen.getAllByRole('menu')[1];
    sub.getBoundingClientRect = () => rect(170, 190, 180, 80);
    // Down and to the right, towards the submenu: inside the triangle.
    move(screen.getByRole('menuitem', { name: 'Label as…' }), 120, 215);
    expect(screen.getByRole('menuitem', { name: 'Inbox' })).toBeTruthy();
    // Then straight down and away from it: the hovered item's submenu takes over.
    move(screen.getByRole('menuitem', { name: 'Label as…' }), 110, 300);
    act(() => { vi.advanceTimersByTime(10); });
    expect(screen.queryByRole('menuitem', { name: 'Inbox' })).toBeNull();
    expect(screen.getByRole('menuitemcheckbox', { name: 'Work' })).toBeTruthy();
  });
});

describe('pages (touch screens and phones)', () => {
  it('a submenu replaces the list with a Back row; Esc and ← step back to the item', () => {
    open({ pages: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }));
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('Move to…');
    expect(focused().textContent).toBe('Move to'); // the Back row
    expect(screen.getByRole('menuitem', { name: 'Inbox' })).toBeTruthy();
    key('Escape');
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(focused().textContent).toMatch(/Move to/);
    expect(screen.getByRole('menuitem', { name: 'Archive' })).toBeTruthy();
    key('ArrowRight');
    key('ArrowLeft');
    expect(focused().textContent).toMatch(/Move to/);
  });
});

describe('ContextMenu', () => {
  const area = (props = {}) => render(
    <ContextMenu items={[{ label: 'Archive', onClick: props.archive }, { label: 'Delete' }]} {...props}>
      <button type="button" onClick={props.rowClick}>Row</button>
    </ContextMenu>,
  );

  it('opens at the pointer on right-click and keeps the browser menu away', () => {
    area();
    const allowed = fireEvent.contextMenu(screen.getByText('Row'), { clientX: 120, clientY: 300 });
    expect(allowed).toBe(false);
    const menu = screen.getByRole('menu', { name: 'Actions' });
    expect(menu.style.left).toBe('120px');
    expect(menu.style.top).toBe('300px');
  });

  it('items can be worked out from the target; no items leaves the browser menu alone', () => {
    const items = vi.fn((t) => (t.textContent === 'Row' ? [{ label: 'Open row' }] : null));
    render(<ContextMenu items={items}><button type="button">Row</button><span>Gap</span></ContextMenu>);
    expect(fireEvent.contextMenu(screen.getByText('Gap'))).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(screen.getByText('Row'));
    expect(screen.getByRole('menuitem', { name: 'Open row' })).toBeTruthy();
  });

  it('disabled does nothing', () => {
    area({ disabled: true });
    expect(fireEvent.contextMenu(screen.getByText('Row'))).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a long press opens it and the click that ends it is swallowed; drifting cancels', () => {
    vi.useFakeTimers();
    const rowClick = vi.fn();
    area({ rowClick });
    const row = screen.getByText('Row');
    fireEvent.pointerDown(row, { pointerType: 'touch', clientX: 50, clientY: 60 });
    fireEvent.pointerMove(row, { pointerType: 'touch', clientX: 80, clientY: 60 });
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.pointerDown(row, { pointerType: 'touch', clientX: 50, clientY: 60 });
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.pointerUp(row, { pointerType: 'touch' });
    fireEvent.click(row);
    expect(rowClick).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('the click ending a long press never picks the item under the finger; a later tap does', () => {
    vi.useFakeTimers();
    const archive = vi.fn();
    area({ archive });
    fireEvent.pointerDown(screen.getByText('Row'), { pointerType: 'touch', clientX: 50, clientY: 60 });
    act(() => { vi.advanceTimersByTime(500); });
    const item = screen.getByRole('menuitem', { name: 'Archive' });
    fireEvent.click(item); // the lift, landing on the menu that just opened
    expect(archive).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(500); });
    fireEvent.pointerDown(item, { pointerType: 'touch' });
    fireEvent.click(item);
    expect(archive).toHaveBeenCalledTimes(1);
  });

  it('check marks follow the app state while the menu is open', () => {
    function Live() {
      const [on, setOn] = useState(false);
      return <ContextMenu items={[{ label: 'Pinned', checked: on, keepOpen: true, onClick: () => setOn((v) => !v) }]}><span>Row</span></ContextMenu>;
    }
    render(<Live />);
    fireEvent.contextMenu(screen.getByText('Row'));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Pinned' }));
    expect(screen.getByRole('menuitemcheckbox', { name: 'Pinned' }).getAttribute('aria-checked')).toBe('true');
  });

  it('inside another ContextMenu, the inner one wins (right-click and long press)', () => {
    vi.useFakeTimers();
    render(<ContextMenu items={[{ label: 'List action' }]}>
      <ContextMenu items={[{ label: 'Row action' }]}><span>Row</span></ContextMenu>
      <span>Background</span>
    </ContextMenu>);
    fireEvent.contextMenu(screen.getByText('Row'));
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(screen.getByRole('menuitem', { name: 'Row action' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    fireEvent.pointerDown(screen.getByText('Row'), { pointerType: 'touch', clientX: 5, clientY: 5 });
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(screen.getByRole('menuitem', { name: 'Row action' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    fireEvent.contextMenu(screen.getByText('Background'));
    expect(screen.getByRole('menuitem', { name: 'List action' })).toBeTruthy();
  });

  it('closes when the page scrolls', () => {
    area();
    fireEvent.contextMenu(screen.getByText('Row'), { clientX: 10, clientY: 10 });
    fireEvent.scroll(window);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Shift+F10 opens it at the focused element and Esc gives focus back', () => {
    area();
    const row = screen.getByText('Row');
    row.getBoundingClientRect = () => rect(40, 100, 200, 30);
    row.focus();
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu');
    expect(menu.style.top).toBe('130px');
    expect(focused().textContent).toBe('Archive');
    fireEvent.keyDown(focused(), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(focused()).toBe(row);
  });

  it('only one is open at a time', () => {
    render(<>
      <ContextMenu items={[{ label: 'One' }]}><span>A</span></ContextMenu>
      <ContextMenu items={[{ label: 'Two' }]}><span>B</span></ContextMenu>
    </>);
    fireEvent.contextMenu(screen.getByText('A'));
    fireEvent.contextMenu(screen.getByText('B'));
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(screen.getByRole('menuitem', { name: 'Two' })).toBeTruthy();
  });
});

describe('MenuButton trigger classes', () => {
  it('className adds to the button classes', () => {
    render(<MenuButton label="Mac" variant="ghost" size="xs" className="text-red-600" items={ITEMS()} />);
    const b = screen.getByRole('button', { name: /Mac/ });
    expect(b.className.split(' ')).toEqual(expect.arrayContaining(['mk-btn', 'mk-btn-ghost', 'mk-btn-xs', 'text-red-600']));
  });
  it('unstyled leaves only className', () => {
    render(<MenuButton label="More" unstyled className="btn btn-sm" items={ITEMS()} />);
    expect(screen.getByRole('button', { name: /More/ }).className).toBe('btn btn-sm');
  });
});
