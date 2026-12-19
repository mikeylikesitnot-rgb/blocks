import { useEffect, useLayoutEffect, useRef } from 'react';
import { cx } from './cx.js';

const MARGIN = 8;

/**
 * Where a popover goes: under (or over) its anchor, flipped when there is no room on the
 * asked side, and kept MARGIN px inside the window. Pure, so it is easy to test.
 *   a: the anchor's rect, p: the popover's { width, height }, view: { width, height }
 *   placement: 'bottom-start' | 'bottom-end' | 'bottom' | 'top-start' | 'top-end' | 'top'
 * Returns { top, left, side } in window pixels; side is where it ended up ('top' | 'bottom').
 */
export function placePopover(a, p, view, placement = 'bottom-start', offset = 4) {
  const [want, align = 'center'] = String(placement).split('-');
  const below = a.bottom + offset;
  const above = a.top - p.height - offset;
  const fitsBelow = below + p.height <= view.height - MARGIN;
  const fitsAbove = above >= MARGIN;
  let side = want === 'top' ? 'top' : 'bottom';
  if (side === 'bottom' && !fitsBelow && fitsAbove) side = 'top';
  else if (side === 'top' && !fitsAbove && fitsBelow) side = 'bottom';
  const clamp = (v, size, max) => Math.max(MARGIN, Math.min(v, max - size - MARGIN));
  const rawTop = side === 'top' ? above : below;
  const top = (side === 'top' ? fitsAbove : fitsBelow) ? rawTop : clamp(rawTop, p.height, view.height);
  const rawLeft = align === 'start' ? a.left : align === 'end' ? a.right - p.width : a.left + (a.width - p.width) / 2;
  const left = clamp(rawLeft, p.width, view.width);
  return { top: Math.round(top), left: Math.round(left), side };
}

// Open popovers, newest last. Esc closes only the top one: the newest that holds no other
// open popover (a child's effect runs before its parent's, so order alone puts it under).
const stack = [];
const topOfStack = () => stack.filter((s) => !stack.some((o) => o !== s && s.box.current?.contains(o.box.current))).pop();

const viewport = () => ({
  width: window.innerWidth || document.documentElement.clientWidth,
  height: window.innerHeight || document.documentElement.clientHeight,
});

/**
 * A box anchored to another element (a button, a field), drawn above everything else.
 * Where the browser has the popover API it sits in the top layer, so no scrolling or
 * overflow:hidden parent clips it and no Modal covers it; elsewhere it is position:fixed.
 * It stays where it is in the React tree and the DOM, so clicks and focus inside it count as
 * inside its parent.
 *   const btn = useRef(null);
 *   <button ref={btn} onClick={() => setOpen(true)}>Pick</button>
 *   <Popover anchorRef={btn} open={open} onClose={() => setOpen(false)}>…</Popover>
 * Closes (calls onClose with 'outside' | 'escape' | 'scroll') on a press outside it and its
 * anchor, on Esc (focus goes back to the anchor, and a Modal around it stays open), and when the
 * anchor scrolls out of view. It follows the anchor as the page scrolls; `closeOnScroll` closes
 * it on any scroll instead. `stretchBelow={640}` makes it as wide as the window (16px gutters) on
 * screens narrower than that. Any other prop (role, id, aria-*, onKeyDown) goes on the box.
 */
export function Popover({
  anchorRef, open, onClose, placement = 'bottom-start', offset = 4, className, style, children,
  closeOnScroll = false, stretchBelow = 0, ...rest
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
      const a = anchor.getBoundingClientRect();
      if (a.bottom < 0 || a.top > view.height) { close.current?.('scroll'); return; }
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
      close.current?.('escape');
      anchorRef?.current?.focus?.();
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
    <div {...rest} ref={box} popover="manual" className={cx('mk-popover', className)} style={style}>
      {children}
    </div>
  );
}
