import { isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cx } from './cx.js';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from './icons.jsx';
import { Popover } from './Popover.jsx';

/** Items left after hidden ones drop out, with no divider at either end or two in a row. */
export function visibleMenuItems(items) {
  const out = [];
  for (const it of items || []) {
    if (!it || (it !== 'sep' && it.hidden)) continue;
    if (it === 'sep' && (!out.length || out[out.length - 1] === 'sep')) continue;
    out.push(it);
  }
  while (out[out.length - 1] === 'sep') out.pop();
  return out;
}

const OPEN_DELAY = 120; // hover on an item with a submenu
const SWITCH_DELAY = 300; // pointer heading for an open submenu across another item
const TYPE_RESET = 600;

const textOf = (label) => (typeof label === 'string' || typeof label === 'number' ? String(label) : undefined);
const isAction = (it) => it && it !== 'sep' && !it.heading;
const hasSub = (it) => isAction(it) && Array.isArray(it.items);
const itemsOf = (el) => (el ? [...el.querySelectorAll(':scope > .mk-menu-item:not(:disabled)')] : []);
const pagesWanted = () => {
  try {
    return window.matchMedia('(pointer: coarse)').matches || (document.documentElement.clientWidth || window.innerWidth) < 640;
  } catch { return false; }
};

/** True when q sits inside the triangle a-b-c. */
export function inTriangle(q, a, b, c) {
  const s = (p1, p2, p3) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const d1 = s(q, a, b); const d2 = s(q, b, c); const d3 = s(q, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/**
 * One menu box: its own Popover with role="menu". Submenus fly out as a child MenuLevel (inside
 * this box in the DOM, so Esc closes only the newest), or, in page mode, replace this box's list
 * with a Back row on top. `onCloseAll(reason)` closes the whole menu; `onBack` steps out one level.
 */
function MenuLevel({
  items, onCloseAll, onBack, pages, autoFocus, anchorRef, placement, offset, closeOnScroll,
  id, className, label, labelledBy, onPopoverClose, boxRef, onEnter,
}) {
  const own = useRef(null);
  const box = boxRef || own;
  const [sub, setSub] = useState(null); // { index, focus } of the open fly-out
  const [path, setPath] = useState([]); // page mode: indices into each level's shown items
  const subAnchor = useRef(null);
  const subBox = useRef(null);
  const timer = useRef(0);
  const last = useRef(null);
  const refocus = useRef(null); // after Back: the index whose page was left
  const typed = useRef({ text: '', at: 0 });
  const subId = useId();

  // The list showing now: the top, or the page at the end of path.
  let shown = visibleMenuItems(items);
  const owners = [];
  for (const i of path) { owners.push(shown[i]); shown = visibleMenuItems(shown[i]?.items); }
  const owner = owners[owners.length - 1];
  const marks = shown.some((it) => isAction(it) && it.checked !== undefined);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (refocus.current != null) {
      el.querySelector(`:scope > [data-index="${refocus.current}"]`)?.focus({ preventScroll: true });
      refocus.current = null;
    } else if (autoFocus || path.length) itemsOf(el)[0]?.focus({ preventScroll: true });
  }, [autoFocus, path]);

  const back = () => {
    if (path.length) { refocus.current = path[path.length - 1]; setPath(path.slice(0, -1)); return true; }
    if (onBack) { onBack(); return true; }
    return false;
  };
  const openSub = (i, focus) => {
    clearTimeout(timer.current);
    if (pages) { setPath([...path, i]); return; }
    setSub({ index: i, focus });
  };
  const closeSub = () => { clearTimeout(timer.current); setSub(null); };
  const pick = (it, i) => {
    if (hasSub(it)) { openSub(i, true); return; }
    if (!it.keepOpen) onCloseAll('pick');
    it.onClick?.();
  };

  const onKeyDown = (e) => {
    const all = itemsOf(box.current);
    const i = all.indexOf(document.activeElement);
    const go = (n) => { e.preventDefault(); e.stopPropagation(); all[n]?.focus(); };
    // A fly-out sits inside its parent in React's tree: keys it handles must not reach the parent.
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) && !all.length) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'ArrowDown') { go((i + 1) % all.length); return; }
    if (e.key === 'ArrowUp') { go((i - 1 + all.length) % all.length); return; }
    if (e.key === 'Home') { go(0); return; }
    if (e.key === 'End') { go(all.length - 1); return; }
    if (e.key === 'Tab') { e.stopPropagation(); onCloseAll('tab'); return; }
    if (e.key === 'ArrowLeft') { if (back()) { e.preventDefault(); e.stopPropagation(); } return; }
    if (e.key === 'ArrowRight' && i >= 0) {
      const at = Number(all[i].dataset.index);
      if (hasSub(shown[at])) { e.preventDefault(); e.stopPropagation(); openSub(at, true); }
      return;
    }
    // Typeahead: letters jump to the next item starting with what was typed.
    if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      const t = typed.current;
      const fresh = now - t.at > TYPE_RESET;
      t.text = fresh ? e.key.toLowerCase() : t.text + e.key.toLowerCase();
      t.at = now;
      // A one-key shortcut hint runs its item, unless the key carries on a word being typed ("de" for Delete).
      const hinted = fresh && shown.find((it) => isAction(it) && !it.disabled && it.shortcut?.length === 1 && it.shortcut.toLowerCase() === t.text);
      if (hinted) { e.preventDefault(); e.stopPropagation(); t.at = 0; pick(hinted, shown.indexOf(hinted)); return; }
      const name = (el) => (el.querySelector('.mk-menu-label')?.textContent || '').trim().toLowerCase();
      // "ddd" cycles through the D items; "de" narrows to the item starting "de".
      const q = /^(.)\1+$/.test(t.text) ? t.text[0] : t.text;
      const from = q.length > 1 ? Math.max(i, 0) : i + 1;
      for (let k = 0; k < all.length; k += 1) {
        const el = all[(from + k) % all.length];
        if (name(el).startsWith(q)) { go(all.indexOf(el)); return; }
      }
      e.stopPropagation();
    }
  };

  // Pointer: hovering focuses an item; an item with a submenu opens it after a beat. While a
  // fly-out is open, moving across other items towards it (inside the triangle from the last
  // pointer spot to the fly-out's near edge) waits instead of switching.
  const onItemMove = (e, it, i) => {
    if (e.pointerType === 'touch') return;
    const pt = { x: e.clientX, y: e.clientY };
    const prev = last.current;
    last.current = pt;
    // Hover moves focus only when focus is already in the menu (a menu opened without taking focus,
    // e.g. from a text field, keeps the caret where it is).
    const root = e.currentTarget.closest('.mk-menu-root');
    if (document.activeElement !== e.currentTarget && root?.contains(document.activeElement)) e.currentTarget.focus({ preventScroll: true });
    if (pages) return;
    if (sub && sub.index === i) { clearTimeout(timer.current); return; }
    const r = subBox.current?.getBoundingClientRect();
    if (sub && r && prev) {
      const edge = r.left >= prev.x ? r.left : r.right;
      if (inTriangle(pt, prev, { x: edge, y: r.top - 4 }, { x: edge, y: r.bottom + 4 })) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => (hasSub(it) ? openSub(i, false) : closeSub()), SWITCH_DELAY);
        return;
      }
    }
    clearTimeout(timer.current);
    if (hasSub(it)) timer.current = setTimeout(() => openSub(i, false), sub ? 0 : OPEN_DELAY);
    else if (sub) closeSub();
  };

  const openItem = sub && shown[sub.index];
  return (
    <Popover anchorRef={anchorRef} open placement={placement} offset={offset} closeOnScroll={closeOnScroll}
      boxRef={box} id={id} role="menu" aria-label={owner ? textOf(owner.label) : label} aria-labelledby={owner ? undefined : labelledBy}
      tabIndex={-1} className={className} onKeyDown={onKeyDown}
      onPointerEnter={onEnter}
      onClose={(why) => {
        // Esc on a page steps back one page and keeps focus in the menu.
        if (why === 'escape' && path.length) { back(); return false; }
        return onPopoverClose(why);
      }}>
      {owner && (
        <button type="button" role="menuitem" className="mk-menu-item mk-menu-back" data-index={-1} onClick={back}>
          <ChevronLeftIcon className="mk-icon" aria-hidden />
          <span className="mk-menu-label">{String(owner.label).replace(/…$/, '')}</span>
        </button>
      )}
      {shown.map((it, i) => {
        if (it === 'sep') return <div key={`sep-${i}`} className="mk-menu-sep" role="separator" />;
        if (it.heading) return <div key={`h-${i}`} className="mk-menu-heading" role="presentation">{it.heading}</div>;
        const kind = it.checked === undefined ? 'menuitem' : it.radio ? 'menuitemradio' : 'menuitemcheckbox';
        const isOpen = openItem === it;
        return (
          <button
            key={`${path.join('.')}:${i}`}
            ref={isOpen ? subAnchor : undefined}
            type="button"
            role={kind}
            data-index={i}
            aria-checked={kind === 'menuitem' ? undefined : Boolean(it.checked)}
            aria-haspopup={hasSub(it) ? 'menu' : undefined}
            aria-expanded={hasSub(it) && !pages ? isOpen : undefined}
            aria-controls={isOpen ? subId : undefined}
            className={cx('mk-menu-item', it.danger && 'mk-menu-item-danger', isOpen && 'mk-menu-item-open')}
            disabled={it.disabled}
            onPointerMove={(e) => onItemMove(e, it, i)}
            onClick={() => pick(it, i)}
          >
            {marks && (
              <span className={cx('mk-menu-mark', it.radio && 'mk-menu-mark-radio')} aria-hidden>
                {it.checked ? (it.radio ? <span className="mk-menu-dot" /> : <CheckIcon className="mk-icon" />) : null}
              </span>
            )}
            {it.icon && (isValidElement(it.icon) ? it.icon : <it.icon className="mk-icon" aria-hidden />)}
            <span className="mk-menu-label">{it.label}</span>
            {it.shortcut && <kbd className="mk-menu-shortcut" aria-hidden>{it.shortcut}</kbd>}
            {hasSub(it) && <ChevronRightIcon className="mk-icon mk-menu-more" aria-hidden />}
          </button>
        );
      })}
      {owner && !shown.length && <p className="mk-menu-empty">Nothing to choose</p>}
      {openItem && (
        <MenuLevel key={sub.index} items={openItem.items} onCloseAll={onCloseAll} autoFocus={sub.focus} anchorRef={subAnchor} boxRef={subBox}
          placement="right-start" offset={2} id={subId} className="mk-menu mk-menu-sub" label={textOf(openItem.label)}
          onEnter={() => clearTimeout(timer.current)} onPopoverClose={() => { closeSub(); return undefined; }}
          onBack={() => { const el = subAnchor.current; closeSub(); el?.focus(); }} />
      )}
    </Popover>
  );
}

/**
 * A menu box anchored to an element (or a point), with the whole menu model: actions,
 * submenus, check and radio items, headings, shortcut hints. MenuButton and ContextMenu use it;
 * use it directly for a menu opened some other way.
 *   items: [{ label, onClick, icon?, danger?, disabled?, hidden?, shortcut?, keepOpen?,
 *             checked? (a check item), radio? (with checked: a radio item),
 *             items? (a submenu: same shape) } | { heading } | 'sep']
 * Keys: ↑ ↓ Home End, a one-letter `shortcut` runs its item, other letters jump, → opens a submenu, ← or Esc closes one level, Tab closes all.
 * Submenus fly out to the side, or open as a page with a Back row on touch screens and under
 * 640px (`pages`: 'auto' | true | false). Picking an item closes the menu (onClose('pick')) then
 * runs its onClick; `keepOpen` items stay open (ticking several boxes).
 */
export function Menu({
  anchorRef, open, onClose, items, placement = 'bottom-start', offset = 4, pages = 'auto',
  className, label, labelledBy, id, closeOnScroll, autoFocus = true,
}) {
  const [paged, setPaged] = useState(null);
  useLayoutEffect(() => { setPaged(open ? (pages === 'auto' ? pagesWanted() : Boolean(pages)) : null); }, [open, pages]);
  if (!open || paged == null) return null;
  return (
    <MenuLevel items={items} pages={paged} autoFocus={autoFocus} anchorRef={anchorRef} placement={placement} offset={offset}
      closeOnScroll={closeOnScroll} id={id} className={cx('mk-menu mk-menu-root', className)} label={label} labelledBy={labelledBy}
      onCloseAll={(why) => onClose?.(why)} onPopoverClose={(why) => onClose?.(why)} />
  );
}
