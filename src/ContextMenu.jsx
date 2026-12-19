import { useEffect, useRef, useState } from 'react';
import { cx } from './cx.js';
import { Menu } from './Menu.jsx';

const LONG_PRESS = 500;
// Events from the open menu bubble through the wrapper in React's tree: leave them alone.
const fromMenu = (e) => e.target instanceof Element && Boolean(e.target.closest('.mk-context-menu'));
const SLOP = 10; // px a finger may drift before a long press is off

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
 * element on Shift+F10 or the Menu key. Esc puts focus back where it was.
 *   <ContextMenu items={[{ label: 'Archive', onClick }, { label: 'Move to…', items: folders }]}>
 *     <Row … />
 *   </ContextMenu>
 * `items` is the same list Menu takes, or a function of the event's target element that returns
 * it, so one wrapper can serve many rows. No items (empty, or the function returns null) leaves
 * the browser's own menu alone; so does `disabled`. The click that ends a long press is swallowed,
 * so a row doesn't also open. `as` sets the wrapper element (default 'div'); `label` names the menu.
 */
export function ContextMenu({ items, children, disabled = false, label = 'Actions', as: Tag = 'div', className, pages, onOpenChange }) {
  const [at, setAt] = useState(null); // { anchor, items }
  const press = useRef(null);
  const swallowClick = useRef(false);
  const change = useRef(onOpenChange);
  change.current = onOpenChange;

  const close = () => setAt(null);
  useEffect(() => {
    if (!at) return undefined;
    change.current?.(true);
    return () => { change.current?.(false); if (closeOpen === close) closeOpen = null; };
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps

  const listFor = (target) => {
    const list = typeof items === 'function' ? items(target) : items;
    return Array.isArray(list) && list.length ? list : null;
  };
  const openAt = (x, y, target) => {
    if (disabled) return false;
    const list = listFor(target);
    if (!list) return false;
    if (closeOpen && closeOpen !== close) closeOpen();
    closeOpen = close;
    const back = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setAt({ anchor: { current: pointAnchor(x, y, back) }, items: list });
    return true;
  };

  const clearPress = () => { clearTimeout(press.current?.timer); press.current = null; };
  useEffect(() => clearPress, []);

  return (
    <Tag
      className={cx('mk-context-area', className)}
      onContextMenu={(e) => {
        if (fromMenu(e)) { e.preventDefault(); return; }
        // Android fires this itself on a long press: it opens the menu, so the timer stands down.
        const pressing = Boolean(press.current);
        clearPress();
        if (swallowClick.current) { e.preventDefault(); return; } // the long press already opened it
        if (openAt(e.clientX, e.clientY, e.target)) { e.preventDefault(); if (pressing) swallowClick.current = true; }
      }}
      onPointerDown={(e) => {
        if (fromMenu(e)) return;
        swallowClick.current = false; // a new press: an old long press no longer owns the next click
        if (e.pointerType !== 'touch' || disabled) return;
        const { clientX: x, clientY: y, target } = e;
        clearPress();
        press.current = { x, y, timer: setTimeout(() => { if (openAt(x, y, target)) swallowClick.current = true; press.current = null; }, LONG_PRESS) };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) clearPress();
      }}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onClickCapture={(e) => {
        if (!swallowClick.current || fromMenu(e)) return;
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
      <Menu anchorRef={at?.anchor} open={Boolean(at)} items={at?.items || []} label={label} pages={pages} offset={0}
        className="mk-context-menu"
        onClose={(why) => {
          if (why === 'pick') at?.anchor.current.focus(); // keyboard users land back on the row
          close();
        }} />
    </Tag>
  );
}
