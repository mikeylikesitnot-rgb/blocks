import { useCallback, useEffect, useRef, useState } from 'react';
import { cx } from './cx.js';
import { Menu } from './Menu.jsx';

const LONG_PRESS = 500;
const SLOP = 10; // px a finger may drift before a long press is off
const SETTLE = 400; // ms after a long press opens the menu in which a tap on it doesn't count
// Events from the open menu bubble through the wrapper in React's tree: leave them alone.
const fromMenu = (e) => e.target instanceof Element && Boolean(e.target.closest('.mk-context-menu'));
// A ContextMenu inside another one: the inner one claims the press, the outer one leaves it.
const CLAIM = Symbol('mk-context');

// Only one context menu is open at a time: opening one closes the last.
let closeOpen = null;

/** A zero-size anchor at a point, for a Popover. focus() goes back to `back`. */
export function pointAnchor(x, y, back) {
  return {
    getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0, x, y }),
    contains: () => false,
    focus: () => back?.focus?.({ preventScroll: true }),
  };
}

/**
 * Right-click menu for an area (a row, a card, a file). Opens at the pointer on right-click,
 * after a 500ms press on touch screens (a drift of more than 10px cancels it), and at the focused
 * element on Shift+F10 or the Menu key. Esc and picks put focus back where it was; scrolling closes it.
 *   <ContextMenu items={[{ label: 'Archive', onClick }, { label: 'Move to…', items: folders }]}>
 *     <Row … />
 *   </ContextMenu>
 * `items` is the same list Menu takes, or a function of the event's target element that returns
 * it, so one wrapper can serve many rows; it is read again on every render while the menu is
 * open, so check marks follow your state. No items (empty, or the function returns null) leaves
 * the browser's own menu alone; so does `disabled`. Inside another ContextMenu, the inner one
 * wins. The click that ends a long press is swallowed, so a row doesn't also open.
 * `as` sets the wrapper element (default 'div'); `label` names the menu.
 */
export function ContextMenu({ items, children, disabled = false, label = 'Actions', as: Tag = 'div', className, pages, onOpenChange }) {
  const [at, setAt] = useState(null); // { anchor, target }
  const press = useRef(null);
  const swallowClick = useRef(false);
  const openedAt = useRef(0); // when a long press opened it
  const change = useRef(onOpenChange);
  change.current = onOpenChange;

  const close = useCallback(() => setAt(null), []);
  useEffect(() => {
    if (!at) return undefined;
    change.current?.(true);
    return () => { change.current?.(false); if (closeOpen === close) closeOpen = null; };
  }, [at, close]);

  const listFor = (target) => {
    const list = typeof items === 'function' ? items(target) : items;
    return Array.isArray(list) && list.length ? list : null;
  };
  const openAt = (x, y, target) => {
    if (disabled || !listFor(target)) return false;
    if (closeOpen && closeOpen !== close) closeOpen();
    closeOpen = close;
    const back = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setAt({ anchor: { current: pointAnchor(x, y, back) }, target });
    return true;
  };

  const clearPress = () => { clearTimeout(press.current?.timer); press.current = null; };
  useEffect(() => clearPress, []);
  const shown = at ? listFor(at.target) : null;

  return (
    <Tag
      className={cx('mk-context-area', className)}
      onContextMenu={(e) => {
        if (fromMenu(e)) { e.preventDefault(); return; }
        // Android fires this itself on a long press: it opens the menu, so the timer stands down.
        const pressing = Boolean(press.current);
        clearPress();
        if (e.defaultPrevented) return; // an inner ContextMenu took it
        if (swallowClick.current) { e.preventDefault(); return; } // the long press already opened it
        if (openAt(e.clientX, e.clientY, e.target)) {
          e.preventDefault();
          if (pressing) { swallowClick.current = true; openedAt.current = Date.now(); }
        }
      }}
      onPointerDown={(e) => {
        if (fromMenu(e)) return;
        swallowClick.current = false; // a new press: an old long press no longer owns the next click
        if (e.pointerType !== 'touch' || disabled || e.nativeEvent[CLAIM]) return;
        if (!listFor(e.target)) return;
        e.nativeEvent[CLAIM] = true;
        const { clientX: x, clientY: y, target } = e;
        clearPress();
        press.current = {
          x, y,
          timer: setTimeout(() => {
            press.current = null;
            if (openAt(x, y, target)) { swallowClick.current = true; openedAt.current = Date.now(); }
          }, LONG_PRESS),
        };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) clearPress();
      }}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onClickCapture={(e) => {
        if (!swallowClick.current) return;
        // The click ending a long press can land on the menu that just opened under the finger.
        if (fromMenu(e) && Date.now() - openedAt.current > SETTLE) return;
        swallowClick.current = false;
        e.preventDefault(); e.stopPropagation();
      }}
      onKeyDown={(e) => {
        if (fromMenu(e) || !((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu')) return;
        const r = (e.target instanceof Element ? e.target : e.currentTarget).getBoundingClientRect();
        if (openAt(r.left, r.bottom, e.target)) { e.preventDefault(); e.stopPropagation(); }
      }}
    >
      {children}
      <Menu anchorRef={at?.anchor} open={Boolean(at && shown)} items={shown || []} label={label} pages={pages} offset={0}
        className="mk-context-menu" closeOnScroll
        onClose={(why) => {
          if (why === 'pick') at?.anchor.current.focus(); // keyboard users land back on the row
          close();
        }} />
    </Tag>
  );
}
