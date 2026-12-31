import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx.js';
import { Button } from './Button.jsx';
import { XIcon, CheckCircleIcon, AlertIcon, InfoIcon } from './icons.jsx';
import { motionOk, isPhone, dragHandlers } from './motion.js';
import { loadPlace, nearestPlace, parsePlace, savePlace, stepPlace } from './toast-place.js';

const NO_DRAG = 'button, a, input, select, textarea, [contenteditable], [data-no-drag]';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Open modals, oldest first. Only the last one answers Esc and traps Tab, so a
// modal opened over another (e.g. "Edit options…" over an edit form) closes alone.
const openModals = [];

// Page scroll is locked while any modal is open. A count, not a saved value per modal,
// so stacked modals closed in any order never leave the page stuck.
let scrollLocks = 0;
let savedOverflow = '';
function lockScroll() {
  if (scrollLocks++ === 0) { savedOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; }
}
function unlockScroll() {
  if (scrollLocks > 0 && --scrollLocks === 0) document.body.style.overflow = savedOverflow;
}

/**
 * Centered dialog on desktop, bottom sheet on phones. Esc and backdrop
 * close it; focus is trapped inside and returned to the trigger. With modals
 * stacked, Esc closes only the top one. On phones the sheet has a grab
 * handle: drag it (or the title row) down past ~30% of its height, or flick
 * it down, to close; a shorter drag springs back.
 *   <Modal open={open} onClose={close} title="Edit task" footer={<>…buttons…</>}>…</Modal>
 * side="right" makes it a drawer: full height on the right on desktop (size sets the width;
 * full is 80% of the window), full screen on phones. Default side="center".
 * closeLabel names the × button (for another language).
 */
export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md', side = 'center', closeLabel = 'Close', className = '' }) {
  const panel = useRef(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Drag-to-close on phones. Styles are set on the panel directly so a drag
  // doesn't re-render the modal's contents on every pointer move. The close after
  // the slide-out runs once, even if Esc or the backdrop closes it meanwhile.
  const closeTimer = useRef(0);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useEffect(() => { if (!open) { clearTimeout(closeTimer.current); closeTimer.current = 0; } }, [open]);
  const drag = useMemo(() => dragHandlers({
    accept: (e) => !!onCloseRef.current && isPhone() && !e.target.closest(NO_DRAG),
    onStart: () => { if (panel.current) panel.current.style.transition = 'none'; },
    onMove: (dx, dy) => { if (panel.current) panel.current.style.transform = `translateY(${Math.max(0, dy)}px)`; },
    onEnd: ({ dy, vy }) => {
      const p = panel.current;
      if (!p) return;
      p.style.transition = '';
      const h = p.offsetHeight || 1;
      if (dy > h * 0.3 || (vy > 0.5 && dy > 24)) {
        if (!motionOk()) { p.style.transform = ''; onCloseRef.current?.(); return; }
        if (closeTimer.current) return;
        p.style.transform = 'translateY(100%)';
        closeTimer.current = setTimeout(() => {
          closeTimer.current = 0;
          if (panel.current) panel.current.style.transform = '';
          onCloseRef.current?.();
        }, 200);
      } else {
        p.style.transform = '';
      }
    },
  }), []);

  useEffect(() => {
    if (!open) return undefined;
    const lastFocus = document.activeElement;
    lockScroll();
    const t = setTimeout(() => {
      const el = panel.current?.querySelector('[autofocus], [data-autofocus], input:not([type=hidden]), textarea, select, button:not([data-close])');
      const to = el || panel.current;
      // A text area that only holds the focus (tabIndex -1) mustn't scroll: the sheet opens at its top.
      to?.focus(to.tabIndex < 0 ? { preventScroll: true } : undefined);
    }, 0);
    const me = {};
    openModals.push(me);
    const onKey = (e) => {
      if (openModals[openModals.length - 1] !== me) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return; // already handled (another modal, a menu)
        e.preventDefault();
        e.stopPropagation();
        if (!closeTimer.current) onCloseRef.current?.(); // a drag-close is already on its way
      }
      if (e.key === 'Tab' && panel.current) {
        const f = panel.current.querySelectorAll(FOCUSABLE);
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      const i = openModals.indexOf(me);
      if (i >= 0) openModals.splice(i, 1);
      document.removeEventListener('keydown', onKey);
      unlockScroll();
      lastFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className={cx('mk-modal-root', side === 'right' && 'mk-modal-root-right')}>
      <div className="mk-modal-backdrop" onClick={() => { if (!closeTimer.current) onClose?.(); }} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={cx('mk-modal', `mk-modal-${size}`, side === 'right' && 'mk-modal-right', className)}
      >
        {onClose && <div className="mk-modal-grab" aria-hidden {...drag}><span /></div>}
        {(title || onClose) && (
          <div className="mk-modal-head" {...(onClose ? drag : {})}>
            <div style={{ minWidth: 0 }}>
              {title && <h2 id={titleId} className="mk-modal-title">{title}</h2>}
              {subtitle && <p className="mk-modal-subtitle">{subtitle}</p>}
            </div>
            {onClose && <Button data-close variant="ghost" size="sm" icon={XIcon} label={closeLabel} onClick={onClose} className="mk-modal-close" />}
          </div>
        )}
        <div className="mk-modal-body">{children}</div>
        {footer && <div className="mk-modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ───────── Confirm, alert and toast ─────────
   Replaces window.confirm / window.alert. Wrap the app once:
     <OverlayProvider><App /></OverlayProvider>
   then:
     const confirm = useConfirm();
     if (!(await confirm({ title: 'Delete task?', body: '…', confirmLabel: 'Delete', danger: true }))) return;
     const toast = useToast();  toast('Saved');  toast.error('Couldn’t save');
     The second argument is how long it stays, in ms; 0 keeps it until dismissed:
     toast.error('SMTP said: 550 …', 0).
     Or an options object, for a button on the toast (clicking it runs onClick and
     closes the toast; a toast with an action stays at least 6s):
     toast('Task created', { action: { label: 'Edit', onClick: openTask } })
     toast.info('Archived', { ms: 0, action: { label: 'Undo', onClick: undo } })   */
const Ctx = createContext(null);
// BLK-159: where the toast stack sits and how to move it. Its own context, so a move doesn't
// re-render every component that only calls useToast.
const PlaceCtx = createContext(null);
const ARROWS = ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp'];
// Presses that click, type or select text instead of moving the stack; a [data-grip] button does move it.
const MOVE_NO_DRAG = 'a, button:not([data-grip]), input, select, textarea, pre, [contenteditable], [data-no-drag]';
const TOAST_ICON = { success: CheckCircleIcon, error: AlertIcon, info: InfoIcon };
const ACTION_MS = 6000;

/* movableToasts (BLK-159): drag a toast (or anything in a ToastDock) and the whole stack snaps to the
   nearest of six places: top or bottom, left, center or right (phones: top or bottom). Alt+arrow keys
   with focus in a toast do the same. Saved per device under toastPlaceKey ('mk.toastPlace').
   defaultToastPlace: where it starts before anyone moves it, a place or { phone, desktop }. Off by
   default: the stack stays in its usual spot and nothing drags but the sideways swipe on touch. */
export function OverlayProvider({ children, movableToasts = false, toastPlaceKey, defaultToastPlace }) {
  const [dialog, setDialog] = useState(null);
  const [toasts, setToasts] = useState([]);
  const place = useToastPlaceState(movableToasts, toastPlaceKey, defaultToastPlace);

  const confirm = useCallback((opts) => new Promise((resolve) => {
    setDialog({ ...(typeof opts === 'string' ? { title: opts } : opts), resolve });
  }), []);

  const [expanded, setExpanded] = useState(false);
  // Leaving toasts play their exit animation first (skipped under reduce motion).
  // A toast already leaving ignores a second dismiss (its timer, a swipe, its ×).
  const leaving = useRef(new Map()); // id -> removal timer
  useEffect(() => () => { leaving.current.forEach(clearTimeout); leaving.current.clear(); }, []);
  const dismiss = useCallback((id, dir) => {
    if (leaving.current.has(id)) return;
    if (!motionOk()) { setToasts((t) => t.filter((x) => x.id !== id)); return; }
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: dir || 'down' } : x)));
    leaving.current.set(id, setTimeout(() => {
      leaving.current.delete(id);
      setToasts((t) => t.filter((x) => x.id !== id));
    }, 200));
  }, []);
  // opts: ms (number), or { ms, action: { label, onClick } }. Unset ms takes the tone's
  // default; a toast with an action stays at least ACTION_MS so there's time to reach it.
  const push = useCallback((message, tone, opts, defaultMs) => {
    const o = opts !== null && typeof opts === 'object' ? opts : { ms: opts };
    const action = o.action?.label ? o.action : undefined;
    const ms = o.ms === undefined ? (action ? Math.max(defaultMs, ACTION_MS) : defaultMs) : o.ms;
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, tone, ms, action }]);
  }, []);

  const value = useMemo(() => ({
    confirm,
    toast: Object.assign((m, o) => push(m, 'success', o, 3500), {
      success: (m, o) => push(m, 'success', o, 3500),
      error: (m, o) => push(m, 'error', o, 6000),
      info: (m, o) => push(m, 'info', o, 3500),
    }),
  }), [confirm, push]);

  const close = (v) => { dialog?.resolve(v); setDialog(null); };

  return (
    <Ctx.Provider value={value}>
      <PlaceCtx.Provider value={place}>{children}</PlaceCtx.Provider>
      <Modal
        open={!!dialog}
        onClose={() => close(false)}
        title={dialog?.title}
        size="sm"
        footer={dialog && (
          <>
            {!dialog.alert && <Button variant="secondary" onClick={() => close(false)}>{dialog.cancelLabel || 'Cancel'}</Button>}
            <Button variant={dialog.danger ? 'danger' : 'primary'} onClick={() => close(true)} data-autofocus>
              {dialog.confirmLabel || (dialog.alert ? 'OK' : 'Confirm')}
            </Button>
          </>
        )}
      >
        {dialog?.body && <div className="mk-confirm-body">{dialog.body}</div>}
      </Modal>
      <PlaceCtx.Provider value={place}>
        {createPortal(
          // One always-mounted live region; the toasts inside carry no role of their own,
          // so each is announced once.
          <ToastStack toasts={toasts} dismiss={dismiss} expanded={expanded} setExpanded={setExpanded} place={place} />,
          document.body,
        )}
      </PlaceCtx.Provider>
    </Ctx.Provider>
  );
}

/** Promise-based confirm. Falls back to window.confirm outside the provider. */
export function useConfirm() {
  const c = useContext(Ctx);
  return c ? c.confirm : async (o) => window.confirm(typeof o === 'string' ? o : `${o.title}${o.body ? `\n\n${o.body}` : ''}`);
}

/** Alert replacement: await alert({ title, body }). */
export function useAlert() {
  const c = useContext(Ctx);
  return c
    ? (o) => c.confirm({ ...(typeof o === 'string' ? { title: o } : o), alert: true })
    : async (o) => window.alert(typeof o === 'string' ? o : o.title);
}

/** toast('Saved'), toast.error('…'), toast.info('…'); second arg ms or { ms, action: { label, onClick } }. */
export function useToast() {
  const c = useContext(Ctx);
  return c ? c.toast : Object.assign((m) => console.info(m), { success: console.info, error: console.error, info: console.info });
}

/* The stack's place, and the drag that moves it. The stack element registers itself (stackRef) so a
   drag can slide it under the pointer; on release it snaps to the place nearest the pointer.
   defaults: the place before anyone drags it, a place or { phone, desktop } (null = the usual spot). */
function useToastPlaceState(movable, storeKey, defaults) {
  const [phone, setPhone] = useState(() => isPhone());
  const [saved, setSaved] = useState(() => (movable ? loadPlace(isPhone(), storeKey) : null));
  const [dockEl, setDockEl] = useState(null);
  const stackRef = useRef(null);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(max-width: 639.98px)');
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  // Phone and desktop keep their own place: crossing the width loads the other one.
  useEffect(() => { setSaved(movable ? loadPlace(phone, storeKey) : null); }, [movable, phone, storeKey]);
  const fallback = movable ? parsePlace(typeof defaults === 'string' ? defaults : defaults?.[phone ? 'phone' : 'desktop'], phone) : null;
  const place = saved ?? fallback;
  const setPlace = useCallback((next) => {
    if (!movable) return;
    setSaved(next);
    savePlace(phone, next, storeKey);
  }, [movable, phone, storeKey]);
  const drag = useMemo(() => ({
    begin() { if (stackRef.current) stackRef.current.style.transition = 'none'; },
    move(dx, dy) { if (stackRef.current) stackRef.current.style.transform = `translate(${dx}px, ${dy}px)`; },
    end(x, y, cancelled) {
      if (stackRef.current) { stackRef.current.style.transform = ''; stackRef.current.style.transition = ''; }
      if (!cancelled) setPlace(nearestPlace(x, y, { height: window.innerHeight, width: window.innerWidth }, phone));
    },
  }), [phone, setPlace]);
  // plain: a docked card's grip (arrows, Home). Otherwise Alt+arrows on a toast; never in a field, never on a docked card.
  const onKey = useCallback((e, plain) => {
    if (!movable) return;
    if (!plain && (!e.altKey || !e.target.closest('.mk-toasts-list') || e.target.closest('input, textarea, select, [contenteditable]'))) return;
    if (plain && e.key === 'Home') { e.preventDefault(); setPlace(null); return; }
    if (!ARROWS.includes(e.key)) return;
    e.preventDefault();
    // No place yet: start from where the stack really is (centered below 1024px).
    const from = place ?? (phone || window.innerWidth < 1024 ? 'bottom-center' : 'bottom-right');
    const next = stepPlace(from, e.key, phone);
    if (next) setPlace(next);
  }, [movable, place, phone, setPlace]);
  return useMemo(() => ({ dockEl, drag, movable, onKey, phone, place, setDockEl, setPlace, stackRef }),
    [dockEl, drag, movable, onKey, phone, place, setPlace]);
}

/* Follows one pointer from its press on the window, not the pressed element: a quick drag that
   leaves a toast in its first move still counts, and nothing captures the pointer, so clicks and
   double-clicks still reach what's under it. Past SLOP px it starts: the text selection the press
   began is cleared and the page can't select (mk-toasts-drag-on). onMove(dx, dy); onEnd(x, y, cancelled). */
const MOVE_SLOP = 6;
function windowDrag(e, { onStart, onMove, onEnd }) {
  const id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
  let started = false;
  const root = document.documentElement;
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
  function move(ev) {
    if (ev.pointerId !== id) return;
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!started) {
      if (Math.hypot(dx, dy) < MOVE_SLOP) return;
      started = true;
      root.classList.add('mk-toasts-drag-on');
      window.getSelection?.()?.removeAllRanges();
      onStart?.(dx, dy, ev);
    }
    onMove(dx, dy);
  }
  function finish(ev, cancelled) {
    if (ev.pointerId !== id) return;
    stop();
    if (!started) return;
    root.classList.remove('mk-toasts-drag-on');
    onEnd(x0 + (ev.clientX - x0), y0 + (ev.clientY - y0), cancelled);
  }
  function up(ev) { finish(ev, false); }
  function cancel(ev) { finish(ev, true); }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

/** A press that may move the whole stack: not from a control, only the main button. */
const movePress = (ctx, e) => !!ctx?.movable && !(e.button > 0) && !e.target.closest(MOVE_NO_DRAG);

/** Pointer handlers that move the whole stack: shared by toasts and ToastDock items. */
function stackMove(ctx, hooks = {}) {
  return {
    onPointerDown(e) {
      if (!movePress(ctx, e)) return;
      windowDrag(e, {
        onStart: () => { hooks.onStart?.(); ctx.drag.begin(); },
        onMove: (dx, dy) => ctx.drag.move(dx, dy),
        onEnd: (x, y, cancelled) => { hooks.onEnd?.(); ctx.drag.end(x, y, cancelled); },
      });
    },
  };
}

/** The stack's place right now ('bottom-right'…, null = usual spot) and a setter; movable is the provider's option. */
export function useToastPlace() {
  const c = useContext(PlaceCtx);
  return c ? { movable: c.movable, place: c.place, setPlace: c.setPlace } : { movable: false, place: null, setPlace: () => {} };
}

/** Spread `handlers` on a docked card so dragging it moves the stack; spread `grip` on its grip
   button for the keyboard (arrow keys move it, Home puts it back). Both are empty when not movable. */
export function useToastDrag() {
  const c = useContext(PlaceCtx);
  const handlers = useMemo(() => (c?.movable ? stackMove(c) : {}), [c]);
  const grip = useMemo(() => (c?.movable ? { 'data-grip': true, onKeyDown: (e) => c.onKey(e, true) } : {}), [c]);
  return { grip, handlers, movable: !!c?.movable };
}

/** Puts its children in the toast stack, nearest the edge, so they sit and move with the toasts
   (an approval card that must never sit under a toast). Outside an OverlayProvider the children
   render where they are. */
export function ToastDock({ children }) {
  const c = useContext(PlaceCtx);
  if (!c) return children;
  return c.dockEl ? createPortal(children, c.dockEl) : null;
}

/* Toasts, newest at the bottom (nearest the edge). More than TOAST_MAX collapse to
   the newest TOAST_MAX plus a "+N more" chip; pointer over the stack, focus inside it,
   or the chip expands it. Older ones keep their own clocks while hidden.
   The chip stays mounted while there are too many ("Show less" when open), so
   focusing it never pulls it out from under the keyboard. */
const TOAST_MAX = 3;
function ToastStack({ toasts, dismiss, expanded, setExpanded, place: ctx }) {
  const live = toasts.filter((t) => !t.leaving);
  const many = live.length > TOAST_MAX;
  const hidden = expanded ? 0 : Math.max(0, live.length - TOAST_MAX);
  // Collapsed: hide everything older than the oldest shown live toast, including
  // ones leaving from back there, so the visible ones never jump.
  const firstShown = hidden ? toasts.indexOf(live[hidden]) : 0;
  useEffect(() => { if (!many && expanded) setExpanded(false); }, [many, expanded, setExpanded]);
  const [row, column] = ctx.place ? ctx.place.split('-') : [];
  return (
    <div
      ref={ctx.stackRef}
      className={cx('mk-toasts', expanded && 'mk-toasts-expanded', ctx.movable && 'mk-toasts-movable',
        row === 'top' && 'mk-toasts-top', column && `mk-toasts-${column}`)}
      // Top: inline, so it beats the tab-bar rules that lift a bottom stack.
      // --mk-toasts-top lets an app clear its own sticky header.
      style={row === 'top' ? { bottom: 'auto', top: 'calc(var(--mk-toasts-top, var(--mk-space-6)) + env(safe-area-inset-top, 0px))' } : undefined}
      onKeyDown={(e) => ctx.onKey(e, false)}
      onMouseEnter={() => many && setExpanded(true)}
      onMouseLeave={(e) => { if (!e.currentTarget.contains(document.activeElement)) setExpanded(false); }}
      onFocus={() => many && setExpanded(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setExpanded(false); }}
    >
      {many && (
        <button type="button" className="mk-toasts-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show less' : `+${hidden} more`}
        </button>
      )}
      {/* One always-mounted live region; the toasts inside carry no role of their own,
          so each is announced once. */}
      <div className="mk-toasts-list" role="status" aria-live="polite">
        {toasts.map((t, i) => <Toast key={t.id} toast={t} hidden={i < firstShown} onDismiss={dismiss} place={ctx} />)}
      </div>
      {/* ToastDock's children land here, nearest the edge (column-reverse puts it first at the top). */}
      <div ref={ctx.setDockEl} className="mk-toasts-dock" />
    </div>
  );
}

/* One toast. Leaves after `ms`, but the clock stops while the pointer is over it or
   focus is inside it (reading it, reaching for Undo), and its × closes it at once.
   On touch screens a sideways swipe past 80px (or a flick) dismisses it. */
function Toast({ toast, hidden, onDismiss, place }) {
  const { id, message, tone, ms, action, leaving } = toast;
  const el = useRef(null);
  // Movable stacks: a mouse drag, or a mostly up-and-down drag on touch, moves the stack; a
  // sideways touch drag still swipes the toast away. The first move past the slop decides.
  const move = useMemo(() => stackMove(place, { onStart: () => setPaused(true), onEnd: () => setPaused(false) }), [place]);
  const swipeOnly = useMemo(() => dragHandlers({
    accept: (e) => e.pointerType !== 'mouse' && !e.target.closest(NO_DRAG),
    onStart: () => { setPaused(true); if (el.current) el.current.style.transition = 'none'; },
    onMove: (dx) => {
      if (!el.current) return;
      el.current.style.transform = `translateX(${dx}px)`;
      el.current.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 240));
    },
    onEnd: ({ dx, vx }) => {
      setPaused(false);
      if (!el.current) return;
      el.current.style.transition = '';
      if (Math.abs(dx) > 80 || (Math.abs(vx) > 0.5 && Math.abs(dx) > 16)) {
        const dir = dx < 0 ? 'left' : 'right';
        el.current.style.transform = '';
        el.current.style.opacity = '';
        onDismiss(id, dir);
      } else {
        el.current.style.transform = '';
        el.current.style.opacity = '';
      }
    },
  }), [id, onDismiss]);
  const swipe = useMemo(() => {
    if (!place?.movable) return swipeOnly;
    const style = (dx) => {
      if (!el.current) return;
      el.current.style.transform = dx ? `translateX(${dx}px)` : '';
      el.current.style.opacity = dx ? String(Math.max(0.2, 1 - Math.abs(dx) / 240)) : '';
    };
    return {
      onPointerDown(e) {
        if (!movePress(place, e)) return;
        if (e.pointerType === 'mouse') { move.onPointerDown(e); return; }
        let mode = null, lastDx = 0;
        windowDrag(e, {
          onStart: (dx, dy) => {
            mode = Math.abs(dy) > Math.abs(dx) ? 'move' : 'swipe';
            setPaused(true);
            if (mode === 'move') place.drag.begin();
            else if (el.current) el.current.style.transition = 'none';
          },
          onMove: (dx, dy) => {
            lastDx = dx;
            if (mode === 'move') place.drag.move(dx, dy); else style(dx);
          },
          onEnd: (x, y, cancelled) => {
            setPaused(false);
            if (mode === 'move') { place.drag.end(x, y, cancelled); return; }
            if (el.current) el.current.style.transition = '';
            style(0);
            if (!cancelled && Math.abs(lastDx) > 80) onDismiss(id, lastDx < 0 ? 'left' : 'right');
          },
        });
      },
    };
  }, [place, move, swipeOnly, id, onDismiss]);
  const [paused, setPaused] = useState(false);
  const left = useRef(ms);
  useEffect(() => {
    // ms 0 (or Infinity): stays until its × is pressed, e.g. an error someone may need to copy.
    if (leaving || paused || !ms || !Number.isFinite(ms)) return undefined;
    const started = Date.now();
    const t = setTimeout(() => onDismiss(id), left.current);
    return () => { clearTimeout(t); left.current = Math.max(left.current - (Date.now() - started), 1000); };
  }, [leaving, paused, id, onDismiss, ms]);
  const Icon = TOAST_ICON[tone];
  return (
    <div
      ref={el}
      className={cx('mk-toast', `mk-toast-${tone}`, hidden && 'mk-toast-hidden', leaving && `mk-toast-leave mk-toast-leave-${leaving}`)}
      aria-hidden={hidden || leaving ? true : undefined}
      {...swipe}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false); }}
    >
      <Icon />
      <span style={{ minWidth: 0, flex: 1 }}>{message}</span>
      {action && (
        <button type="button" className="mk-toast-action" onClick={() => { onDismiss(id); action.onClick?.(); }}>
          {action.label}
        </button>
      )}
      <button type="button" className="mk-toast-close" aria-label="Dismiss" onClick={() => onDismiss(id)}><XIcon /></button>
    </div>
  );
}
