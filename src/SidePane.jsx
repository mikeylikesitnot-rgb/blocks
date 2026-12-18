import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from './Button.jsx';
import { ChevronLeftIcon, XIcon } from './icons.jsx';
import { readPref, writePref } from './prefs.js';
import { cx } from './cx.js';

/** True while the window is at least `px` wide (no matchMedia, e.g. tests: true). */
function useWide(px) {
  const query = `(min-width: ${px}px)`;
  const get = () => (typeof window === 'undefined' || !window.matchMedia ? true : window.matchMedia(query).matches);
  const [wide, setWide] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return undefined;
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, [query]);
  return wide;
}

/**
 * Page and side pane next to each other. Give it a height (the parent's, or 100dvh): the page and the
 * pane then scroll on their own.
 *   <SidePaneLayout pane={<SidePane open={open} onClose={close} title="Chat">…</SidePane>}>page</SidePaneLayout>
 */
export function SidePaneLayout({ children, pane, className = '', mainClassName = '' }) {
  return (
    <div className={cx('mk-sidepane-layout', className)}>
      <div className={cx('mk-sidepane-main', mainClassName)}>{children}</div>
      {pane}
    </div>
  );
}

/**
 * A side pane that leaves the page usable: no backdrop, no focus trap. From `breakpoint` up it docks on
 * the right (or left) inside SidePaneLayout; narrower, it covers the screen with a Back button.
 * - Opening moves focus into the pane; closing puts it back where it was. Esc inside the pane closes it.
 * - `footer` stays at the bottom (a composer), above the phone keyboard and the safe area.
 * - On phones it's a dialog over the page: the page behind is inert and doesn't scroll.
 * - `resizable` adds a handle on the inner edge: drag, ← / → (Shift: bigger steps), Home / End, and
 *   double-click or Enter for the default. `persistKey` remembers the width in this browser; or control it
 *   with `width` + `onWidthChange` (null = the default).
 */
export function SidePane({
  open, onClose, title, subtitle, actions, footer, children, label, side = 'right', breakpoint = 1024,
  resizable = false, width: widthProp, defaultWidth = 420, minWidth = 320, maxWidth = 720, onWidthChange, persistKey,
  closeLabel = 'Close', backLabel = 'Back', className = '', bodyClassName = '',
}) {
  const wide = useWide(breakpoint);
  const titleId = useId();
  const paneRef = useRef(null);
  // The pane never takes more than 60% of the window: the separator reports and clamps to what really shows.
  const [winW, setWinW] = useState(() => (typeof window === 'undefined' ? Infinity : window.innerWidth));
  useEffect(() => {
    const on = () => setWinW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const maxW = Math.max(minWidth, Math.min(maxWidth, Math.floor(winW * 0.6)));
  const clampW = (w) => Math.round(Math.min(maxW, Math.max(minWidth, w)));
  const [stored, setStored] = useState(() => {
    const v = persistKey ? readPref(persistKey) : null;
    return Number.isFinite(v?.width) ? v.width : null;
  });
  const [dragWidth, setDragWidth] = useState(null);
  const saved = widthProp === undefined ? stored : widthProp;
  const width = dragWidth ?? (resizable && Number.isFinite(saved) ? clampW(saved) : clampW(defaultWidth));
  const commitWidth = (w) => {
    const next = w == null ? null : clampW(w);
    if (widthProp === undefined) setStored(next);
    if (persistKey) writePref(persistKey, next == null ? null : { width: next });
    onWidthChange?.(next);
  };
  const latest = useRef({});
  latest.current = { clampW, commitWidth, onClose };

  // Focus goes into the pane on open and back to where it was on close (unless the person moved it).
  const opener = useRef(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const first = !mounted.current;
    mounted.current = true;
    if (!open) return undefined;
    opener.current = document.activeElement;
    const pane = paneRef.current;
    // Open from the start (a page that shows it by default): the page keeps the focus.
    if (!first && pane && !pane.contains(document.activeElement)) pane.focus({ preventScroll: true });
    return () => {
      const back = opener.current;
      const inside = !document.activeElement || document.activeElement === document.body || pane?.contains(document.activeElement);
      if (inside && back && back.isConnected && typeof back.focus === 'function') back.focus({ preventScroll: true });
    };
  }, [open]);

  const endDrag = useRef(null);
  const movedAt = useRef(0);
  useEffect(() => () => endDrag.current?.(true), []);
  const startResize = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    endDrag.current?.(true);
    const handle = e.currentTarget;
    const startX = e.clientX;
    const startW = width;
    const dir = side === 'left' ? 1 : -1;
    let last = startW;
    handle.setPointerCapture?.(e.pointerId);
    document.documentElement.classList.add('mk-sidepane-resizing');
    const move = (ev) => { last = latest.current.clampW(startW + dir * (ev.clientX - startX)); setDragWidth(last); };
    const end = (unmounting) => {
      endDrag.current = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      handle.removeEventListener('lostpointercapture', onEnd);
      document.documentElement.classList.remove('mk-sidepane-resizing');
      if (unmounting === true) return;
      setDragWidth(null);
      if (last !== startW) { movedAt.current = Date.now(); latest.current.commitWidth(last); }
    };
    const onEnd = () => end(false);
    endDrag.current = end;
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
    handle.addEventListener('lostpointercapture', onEnd);
  };
  const onResizeKey = (e) => {
    const step = e.shiftKey ? 48 : 16;
    const grow = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      commitWidth(width + (e.key === grow ? step : -step));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      commitWidth(e.key === 'Home' ? minWidth : maxW);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commitWidth(null);
    }
  };
  const onResizeDoubleClick = () => { if (Date.now() - movedAt.current > 600) commitWidth(null); };

  const onKeyDown = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent?.isComposing) return;
    // React bubbles events from portals (a Modal opened inside the pane): those aren't the pane's Esc.
    if (!paneRef.current?.contains(e.target)) return;
    e.preventDefault();
    latest.current.onClose?.();
  };

  const docked = wide;
  const full = open && !docked;
  const [vv, setVv] = useState(null);
  useEffect(() => {
    if (!full) return undefined;
    const pane = paneRef.current;
    const main = pane?.parentElement?.querySelector(':scope > .mk-sidepane-main');
    main?.setAttribute('inert', '');
    const body = document.body;
    const overflow = body.style.overflow;
    body.style.overflow = 'hidden';
    const view = window.visualViewport;
    const follow = () => setVv(view ? { h: Math.round(view.height), top: Math.round(view.offsetTop) } : null);
    follow();
    view?.addEventListener('resize', follow);
    view?.addEventListener('scroll', follow);
    return () => {
      main?.removeAttribute('inert');
      body.style.overflow = overflow;
      view?.removeEventListener('resize', follow);
      view?.removeEventListener('scroll', follow);
      setVv(null);
    };
  }, [full]);

  if (!open) return null;
  return (
    <aside
      ref={paneRef}
      tabIndex={-1}
      aria-labelledby={title ? titleId : undefined}
      aria-label={title ? undefined : label}
      className={cx('mk-sidepane', docked ? 'mk-sidepane-docked' : 'mk-sidepane-full', side === 'left' && 'mk-sidepane-left', className)}
      style={docked ? { '--mk-sidepane-w': `${width}px` } : vv ? { height: `${vv.h}px`, top: `${vv.top}px`, bottom: 'auto' } : undefined}
      role={docked ? 'complementary' : 'dialog'}
      aria-modal={docked ? undefined : true}
      onKeyDown={onKeyDown}
    >
      {docked && resizable && (
        <div
          className="mk-sidepane-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize pane"
          title="Drag to resize · double-click to reset"
          aria-valuemin={minWidth}
          aria-valuemax={maxW}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={startResize}
          onDoubleClick={onResizeDoubleClick}
          onKeyDown={onResizeKey}
        />
      )}
      <div className="mk-sidepane-head">
        {!docked && <Button variant="ghost" size="sm" icon={ChevronLeftIcon} label={backLabel} onClick={onClose} />}
        <div className="mk-sidepane-titles">
          {title && <h2 id={titleId} className="mk-sidepane-title">{title}</h2>}
          {subtitle && <div className="mk-sidepane-subtitle">{subtitle}</div>}
        </div>
        {actions && <div className="mk-sidepane-actions">{actions}</div>}
        {docked && <Button variant="ghost" size="sm" icon={XIcon} label={closeLabel} onClick={onClose} />}
      </div>
      <div className={cx('mk-sidepane-body', bodyClassName)}>{children}</div>
      {footer && <div className="mk-sidepane-foot">{footer}</div>}
    </aside>
  );
}
