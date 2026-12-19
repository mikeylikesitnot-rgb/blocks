import { useEffect, useLayoutEffect, useRef } from 'react';
import { cx } from './cx.js';

const MARGIN = 8;

/**
 * Where a popover goes: next to its anchor on the asked side, flipped to the opposite side when
 * there is no room, and kept MARGIN px inside the window. Pure, so it is easy to test.
 *   a: the anchor's rect, p: the popover's { width, height }, view: { width, height }
 *   placement: '<side>' or '<side>-<align>'; side 'bottom' | 'top' | 'right' | 'left',
 *   align 'start' | 'end' (default centred). 'right-start' is a submenu: beside its item, tops level.
 * Returns { top, left, side } in window pixels; side is where it ended up.
 */
export function placePopover(a, p, view, placement = 'bottom-start', offset = 4) {
  const [want, align = 'center'] = String(placement).split('-');
  const clamp = (v, size, max) => Math.max(MARGIN, Math.min(v, max - size - MARGIN));
  const across = want === 'left' || want === 'right';
  // Main axis: before/after the anchor on that axis.
  const [lo, hi, size, room] = across ? [a.left, a.right, p.width, view.width] : [a.top, a.bottom, p.height, view.height];
  const after = hi + offset;
  const before = lo - size - offset;
  const fitsAfter = after + size <= room - MARGIN;
  const fitsBefore = before >= MARGIN;
  let first = want === 'top' || want === 'left' ? 'before' : 'after';
  if (first === 'after' && !fitsAfter && fitsBefore) first = 'before';
  else if (first === 'before' && !fitsBefore && fitsAfter) first = 'after';
  const raw = first === 'before' ? before : after;
  const main = (first === 'before' ? fitsBefore : fitsAfter) ? raw : clamp(raw, size, room);
  // Cross axis: lined up with the anchor's start, end or centre.
  const [cLo, cHi, cSize, cRoom] = across ? [a.top, a.bottom, p.height, view.height] : [a.left, a.right, p.width, view.width];
  const cRaw = align === 'start' ? cLo : align === 'end' ? cHi - cSize : cLo + (cHi - cLo - cSize) / 2;
  const cross = clamp(cRaw, cSize, cRoom);
  const side = across ? (first === 'before' ? 'left' : 'right') : (first === 'before' ? 'top' : 'bottom');
  return across
    ? { top: Math.round(cross), left: Math.round(main), side }
    : { top: Math.round(main), left: Math.round(cross), side };
}

// Open popovers, newest last. Esc closes only the top one: the newest that holds no other
// open popover (a child's effect runs before its parent's, so order alone puts it under).
const stack = [];
const topOfStack = () => stack.filter((s) => !stack.some((o) => o !== s && s.box.current?.contains(o.box.current))).pop();

// clientWidth leaves out a classic scrollbar; jsdom reports 0 there, so fall back to inner*.
const viewport = () => ({
  width: document.documentElement.clientWidth || window.innerWidth,
  height: document.documentElement.clientHeight || window.innerHeight,
});

/** False once the anchor has scrolled out of the window or out of any scrolling box around it. */
export function anchorShown(anchor, view = viewport()) {
  const a = anchor.getBoundingClientRect();
  if (a.bottom < 0 || a.top > view.height || a.right < 0 || a.left > view.width) return false;
  for (let el = anchor.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed') break;
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const c = el.getBoundingClientRect();
    if (!c.width && !c.height) continue;
    if (a.bottom <= c.top || a.top >= c.bottom || a.right <= c.left || a.left >= c.right) return false;
  }
  return true;
}

/**
 * A box anchored to another element (a button, a field), drawn above everything else.
 * Where the browser has the popover API it sits in the top layer, so no scrolling or
 * overflow:hidden parent clips it and no Modal covers it; elsewhere it is position:fixed.
 * It stays where it is in the React tree and the DOM, so clicks and focus inside it count as
 * inside its parent.
 *   const btn = useRef(null);
 *   <button ref={btn} onClick={() => setOpen(true)}>Pick</button>
 *   <Popover anchorRef={btn} open={open} onClose={() => setOpen(false)}>…</Popover>
 * The anchor may also be a point (a right-click): { getBoundingClientRect, contains: () => false, focus }.
 * Closes (calls onClose with 'outside' | 'escape' | 'scroll'; returning false from an 'escape' keeps focus put) on a press outside it and its
 * anchor, on Esc (focus goes back to the anchor, and a Modal around it stays open), and when the
 * anchor scrolls out of view (of the window or of a scrolling box around it). It follows the anchor as the page scrolls; `closeOnScroll` closes
 * it on any scroll instead. `stretchBelow={640}` makes it as wide as the window (16px gutters) on
 * screens narrower than that. `boxRef` gets the box element. Any other prop (role, id, aria-*, onKeyDown) goes on the box.
 */
export function Popover({
  anchorRef, open, onClose, placement = 'bottom-start', offset = 4, className, style, children,
  closeOnScroll = false, stretchBelow = 0, boxRef, ...rest
}) {
  const box = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const el = box.current;
    if (!open || !el) return undefined;
    try { if (el.showPopover && !el.matches(':popover-open')) el.showPopover(); } catch { /* not in the DOM yet, or no top layer: fixed is enough */ }
    const place = () => {
      const anchor = anchorRef?.current;
      if (!anchor || !box.current) return;
      const view = viewport();
      if (!anchorShown(anchor, view)) { close.current?.('scroll'); return; }
      const a = anchor.getBoundingClientRect();
      const wide = stretchBelow && view.width < stretchBelow;
      el.style.width = wide ? `${view.width - 32}px` : '';
      const r = el.getBoundingClientRect();
      const at = placePopover(a, { width: wide ? view.width - 32 : r.width, height: r.height }, view, placement, offset);
      el.style.top = `${at.top}px`;
      el.style.left = `${wide ? 16 : at.left}px`;
      el.dataset.side = at.side;
    };
    place();
    let frame = 0;
    const onMove = (e) => {
      if (e?.type === 'scroll' && e.target instanceof Node && el.contains(e.target)) return;
      if (closeOnScroll) { close.current?.('scroll'); return; }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      try { if (el.hidePopover && el.matches(':popover-open')) el.hidePopover(); } catch { /* already hidden */ }
    };
  }, [open, placement, offset, closeOnScroll, stretchBelow, anchorRef]);

  useEffect(() => {
    if (!open) return undefined;
    const me = { box };
    stack.push(me);
    const inside = (t) => t instanceof Node && (box.current?.contains(t) || anchorRef?.current?.contains(t));
    const onDown = (e) => { if (!inside(e.target)) close.current?.('outside'); };
    // Capture phase, and marked handled: a Modal around it listens on document too.
    const onKey = (e) => {
      if (e.key !== 'Escape' || topOfStack() !== me) return;
      e.preventDefault(); e.stopPropagation();
      // onClose may return false to keep focus where it is (a menu stepping back one page).
      if (close.current?.('escape') !== false) anchorRef?.current?.focus?.();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchorRef]);

  if (!open) return null;
  return (
    <div {...rest} ref={(el) => { box.current = el; if (boxRef) boxRef.current = el; }} popover="manual" className={cx('mk-popover', className)} style={style}>
      {children}
    </div>
  );
}
