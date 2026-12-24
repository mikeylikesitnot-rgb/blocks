import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from './Button.jsx';
import { PanelLeftIcon } from './icons.jsx';
import { readPref, writePref } from './prefs.js';
import { cx } from './cx.js';

const SplitContext = createContext(null);
const PartContext = createContext('main');

/** The nearest SplitPane: { hidden, setHidden(bool), width }, or null outside one. */
export function useSplitPane() {
  return useContext(SplitContext);
}

/**
 * Two panels side by side with a divider to drag: a list on the left (`side`), the content on the right.
 *   <SplitPane side={<List />} sideLabel="Chats" persistKey="app.chats.split">content</SplitPane>
 * Give it a height (or a flex parent); each panel lays out and scrolls its own content.
 * - The divider: drag, ← / → (Shift: bigger steps), Home / End, double-click or Enter for the default width.
 *   It keeps working over an <iframe>. The content keeps `minMain` px whenever there is room for it.
 * - Hiding: put a <SplitPaneToggle /> in the side (hides it) and one in the content (shows it again). The side
 *   stays mounted while hidden, and the content never remounts. Or control it: `hidden` + `onHiddenChange`.
 * - `persistKey` remembers the width and whether the side is hidden, in this browser.
 * For wide screens: on a phone, show one panel at a time instead.
 */
export function SplitPane({
  side, children, sideLabel, defaultWidth = 320, minWidth = 240, maxWidth = 600, minMain = 480,
  hidden: hiddenProp, defaultHidden = false, onHiddenChange, onWidthChange, persistKey, resizeLabel = 'Resize panel',
  className = '', sideClassName = '', mainClassName = '',
}) {
  const sideId = useId();
  const rootRef = useRef(null);
  const [room, setRoom] = useState(Infinity);
  useLayoutEffect(() => {
    const el = rootRef.current;
    // 0 = not laid out (a hidden tab, tests): no limit from the window then.
    const measure = () => setRoom(el.clientWidth || Infinity);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const maxW = Math.max(minWidth, Math.min(maxWidth, room - minMain));
  const clampW = (w) => Math.round(Math.min(maxW, Math.max(minWidth, w)));

  const read = () => {
    const v = persistKey ? readPref(persistKey) : null;
    return {
      width: Number.isFinite(v?.width) ? v.width : null,
      hidden: typeof v?.hidden === 'boolean' ? v.hidden : defaultHidden,
    };
  };
  const [saved, setSaved] = useState(read);
  const [dragWidth, setDragWidth] = useState(null);
  const hidden = hiddenProp ?? saved.hidden;
  // A saved width too wide for this window is only shown narrower: it comes back when there is room.
  const width = dragWidth ?? clampW(saved.width ?? defaultWidth);

  const save = (change) => {
    setSaved((s) => ({ ...s, ...change }));
    if (!persistKey) return;
    // Only what changed: another tab may have saved the other half since this one opened.
    const next = { ...read(), ...change };
    writePref(persistKey, next.width == null && next.hidden === defaultHidden ? null : next);
  };
  const commitWidth = (w) => {
    const next = w == null ? null : clampW(w);
    // Already at the limit: keep a wider saved width for when the window has room again.
    if (next === width && dragWidth == null) return;
    save({ width: next });
    onWidthChange?.(next);
  };
  const refocus = useRef(0);
  const setHidden = (h) => {
    if (h === hidden) return;
    refocus.current = Date.now();
    save({ hidden: h });
    onHiddenChange?.(h);
  };
  // The button just pressed is gone: the focus goes to the one that undoes it.
  useLayoutEffect(() => {
    // A press the parent turned down (controlled) mustn't move the focus at some later change.
    const pressed = Date.now() - refocus.current < 1000;
    refocus.current = 0;
    if (!pressed) return;
    rootRef.current?.querySelector(`[data-mk-split-toggle="${hidden ? 'show' : 'hide'}"]`)?.focus({ preventScroll: true });
  }, [hidden]);

  const latest = useRef({});
  latest.current = { clampW, commitWidth, setHidden };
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
    let last = startW;
    handle.setPointerCapture?.(e.pointerId);
    document.documentElement.classList.add('mk-split-resizing');
    let moved = false;
    const move = (ev) => {
      // A click that slips a pixel isn't a drag, so a double-click still resets.
      if (!moved && Math.abs(ev.clientX - startX) < 3) return;
      moved = true;
      last = latest.current.clampW(startW + ev.clientX - startX);
      setDragWidth(last);
    };
    const end = (cancelled) => {
      endDrag.current = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      handle.removeEventListener('lostpointercapture', onEnd);
      document.documentElement.classList.remove('mk-split-resizing');
      if (cancelled === true) return;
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
    const to = { ArrowLeft: width - step, ArrowRight: width + step, Home: minWidth, End: maxW, Enter: null }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    commitWidth(to);
  };
  // Two quick drags aren't a double-click.
  const onDoubleClick = () => { if (Date.now() - movedAt.current > 600) commitWidth(null); };

  const ctx = useMemo(() => ({ hidden, width, sideId, setHidden: (h) => latest.current.setHidden(h) }), [hidden, width, sideId]);
  return (
    <SplitContext.Provider value={ctx}>
      <div ref={rootRef} className={cx('mk-split', className)}>
        <aside id={sideId} aria-label={sideLabel} hidden={hidden} className={cx('mk-split-side', sideClassName)} style={{ width }}>
          <PartContext.Provider value="side">{side}</PartContext.Provider>
        </aside>
        {!hidden && (
          <div
            className="mk-split-handle"
            role="separator"
            aria-orientation="vertical"
            aria-label={resizeLabel}
            aria-controls={sideId}
            title="Drag to resize · double-click to reset"
            aria-valuemin={minWidth}
            aria-valuemax={maxW}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={startResize}
            onDoubleClick={onDoubleClick}
            onKeyDown={onResizeKey}
          />
        )}
        <div className={cx('mk-split-main', mainClassName)}>
          <PartContext.Provider value="main">{children}</PartContext.Provider>
        </div>
      </div>
    </SplitContext.Provider>
  );
}

/** Icon button for a SplitPane: in the side it hides the side; in the content it shows only while the side is hidden. */
export function SplitPaneToggle({ hideLabel = 'Hide panel', showLabel = 'Show panel', size = 'sm', className = '' }) {
  const split = useContext(SplitContext);
  const inSide = useContext(PartContext) === 'side';
  if (!split || (!inSide && !split.hidden)) return null;
  const label = inSide ? hideLabel : showLabel;
  return (
    <Button
      variant="ghost" size={size} icon={PanelLeftIcon} label={label} title={label} className={className}
      aria-expanded={!split.hidden} aria-controls={split.sideId} data-mk-split-toggle={inSide ? 'hide' : 'show'}
      onClick={() => split.setHidden(inSide)}
    />
  );
}
