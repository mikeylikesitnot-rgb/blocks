import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cx } from './cx.js';
import { useTheme } from './theme.js';
import { MenuIcon, XIcon, SunIcon, MoonIcon, PanelLeftIcon } from './icons.jsx';

import { SHELL_OPEN_EVENT as SHELL_OPEN } from './NavMenu.jsx';
import { NavCount } from './NavCount.jsx';
import { ShellContext } from './shellContext.js';
import { BottomTabBar, useNavTabs } from './TabBar.jsx';
import { usePageSource } from './paletteSources.js';
import { useTabPins } from './tabPins.js';

/**
 * App frame with a sidebar on the left (desktop) that becomes a slide-out
 * menu behind a top bar on phones. Picking a nav item closes the menu.
 *   <SidebarLayout brand="Project Hub" sidebar={<NavList … />} footer={<ThemeSwitch />}>
 *     …page…
 *   </SidebarLayout>
 * Height defaults to the viewport; set --mk-shell-h to embed it in a box.
 *
 * `collapsible` adds a Hide menu button on desktop: the sidebar then works
 * like the phone menu (☰ opens it over the page, picking a page closes it),
 * and Keep menu open pins it again. Pass `pinned` + `onPinnedChange` to save
 * the choice; otherwise it starts at `defaultPinned`. Like the phone menu, the
 * slide-out covers the window, so it suits a layout that fills the window.
 *
 * `resizable` adds a handle on the desktop sidebar's right edge: drag it (or
 * focus it and press ← / →) to set the width between `minWidth` and
 * `maxWidth`; double-click or Enter goes back to the default. Pass
 * `sidebarWidth` + `onSidebarWidthChange` to save it (null = the default
 * --mk-sidebar-w); it is reported once per drag, when the drag ends.
 *
 * `rail` (with `collapsible`): on desktop the collapse button shrinks the
 * sidebar to an icons-only strip instead of hiding it (pinned=false is the
 * rail). Page names show as tooltips, counts as small badges, brand and footer
 * are hidden; NavMenu's search icon (or ⌘K) slides the full menu out over the
 * page. Phones keep the normal slide-out menu. Items need icons to read well.
 *
 * A "Skip to content" link comes first in the tab order and jumps past the
 * menu to the page. `skipLabel` renames it; `skipLabel={null}` removes it.
 *
 * `tabs` (an array of NavMenu values) adds a labelled tab bar along the bottom on
 * phones (under 640px): each tab takes its label, icon, count and current state from
 * the NavMenu in the sidebar and opens its page through NavMenu's onChange. The last
 * tab is Menu, which slides the full menu out (the top bar's ☰ then goes away);
 * `menuTab={false}` drops it and keeps ☰. At most 5 tabs in all (4 pages and Menu).
 * `menuDot` puts a small grey dot on the phone menu button (☰, or the Menu tab) when something
 * inside the closed menu is new; a string says what ("3 new changes") to screen readers.
 * `openMenuLabel` names ☰ in another language.
 * Tabs show even for pages someone hid in their NavMenu; the newest NavMenu on the page feeds them.
 *
 * `pinTabs` (instead of `tabs`) lets people choose: `{ defaults, fallback, count = 3, storageKey }`
 * shows `count` pinned pages, then the page they open most that isn't pinned, then Menu. Any NavMenu
 * page can be a tab; pins and visit counts stay in this browser (see useTabPins). Put a
 * TabPinSettings with the same options on your settings page. `tabsWide` keeps the bar on
 * desktop too (BottomTabBar's `wide`); without it the bar is for phones only.
 */
export function SidebarLayout({
  brand, sidebar, footer, children, label = 'Main', className = '', style,
  collapsible = false, pinned: pinnedProp, defaultPinned = true, onPinnedChange,
  resizable = false, sidebarWidth: widthProp, defaultSidebarWidth = null, onSidebarWidthChange,
  minWidth = 200, maxWidth = 400, skipLabel = 'Skip to content', rail = false,
  tabs, pinTabs, tabsWide = false, menuTab = true, menuTabLabel = 'Menu', menuDot = false, openMenuLabel = 'Open menu',
}) {
  // pinTabs: the NavMenu's pages (not section headings) are the choices; its current value is counted.
  const source = usePageSource();
  const menuPages = (source?.items || []).filter((it) => it && it.section == null && it.value != null).map((it) => String(it.value));
  const pinState = useTabPins({ ...(pinTabs || {}), pages: menuPages, current: source?.value, enabled: !!pinTabs });
  const tabValues = pinTabs ? pinState.tabs : tabs;
  const navTabs = useNavTabs(tabValues);
  // pinTabs: a bar once there is something to show (the menu loaded, or the Menu tab).
  const hasTabs = pinTabs ? (menuTab || pinState.tabs.length > 0) : Array.isArray(tabs) && tabs.length > 0;
  const mainId = useId();
  const [widthState, setWidthState] = useState(defaultSidebarWidth);
  const [dragWidth, setDragWidth] = useState(null); // live width while dragging
  const savedWidth = widthProp === undefined ? widthState : widthProp;
  const clampW = (w) => Math.round(Math.min(maxWidth, Math.max(minWidth, w)));
  const width = resizable ? (dragWidth ?? (Number.isFinite(savedWidth) ? clampW(savedWidth) : null)) : null;
  const commitWidth = (w) => {
    const next = w == null ? null : clampW(w);
    if (widthProp === undefined) setWidthState(next);
    onSidebarWidthChange?.(next);
  };
  const [open, setOpen] = useState(false);
  const [pinnedState, setPinnedState] = useState(defaultPinned);
  const pinned = !collapsible || (pinnedProp ?? pinnedState);
  const railMode = collapsible && rail && !pinned;
  const desktop = useDesktop();
  const railed = railMode && desktop && !open;
  const setPinned = (next) => {
    if (pinnedProp === undefined) setPinnedState(next);
    onPinnedChange?.(next);
    setOpen(false);
    // Hiding takes the sidebar away: hand focus to ☰. Pinning (or the rail,
    // which keeps this button on screen) leaves focus where it is.
    if (!next && !rail) setTimeout(() => menuBtn.current?.focus(), 0);
  };
  // `pinned` turned true from outside while the slide-out was open (a saved
  // choice arriving late): close it, or inert would stay on the page.
  const [prevPinned, setPrevPinned] = useState(pinned);
  if (prevPinned !== pinned) {
    setPrevPinned(pinned);
    if (pinned && open && !window.matchMedia?.('(max-width: 859px)').matches) setOpen(false);
  }
  const isDrawer = () => !pinned || window.matchMedia?.('(max-width: 859px)').matches;
  const sideRef = useRef(null);
  const menuBtn = useRef(null);
  const pinBtn = useRef(null);
  const railRef = useRef(false);
  railRef.current = railMode && desktop;

  const barRef = useRef(null);
  const mainRef = useRef(null);
  const tabsRef = useRef(null);
  const menuTabRef = useRef(null);
  const sideId = useId();

  useEffect(() => {
    if (!open) return undefined;
    // While the phone menu is open, the page behind it can't be tabbed into.
    // Set as a DOM attribute: React 18 and 19 disagree on the `inert` prop.
    const behind = [barRef.current, mainRef.current, tabsRef.current].filter(Boolean);
    behind.forEach((el) => el.setAttribute('inert', ''));
    // Focus the drawer (NavMenu's shortcut moves focus on to its search a moment later).
    if (!sideRef.current?.contains(document.activeElement)) sideRef.current?.focus();
    // Esc the search box already used (to clear it) doesn't also close the menu.
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      behind.forEach((el) => el.removeAttribute('inert'));
      // Focus was in the drawer, which is now hidden: hand it back to the menu button.
      // On the icon rail ☰ is hidden: the rail's own button takes focus instead.
      const a = document.activeElement;
      if (!a || a === document.body || sideRef.current?.contains(a)) {
        // With the tab bar on screen (phones), its Menu tab opened the menu and gets focus back.
        // Whatever button is meant to take it may be hidden (the keyboard hid the bar): then the page does.
        const tab = menuTabRef.current;
        const target = tab && tab.offsetParent !== null ? tab : railRef.current ? pinBtn.current : menuBtn.current;
        target?.focus();
        // A hidden button can't take focus: then the page does.
        if (!target || document.activeElement !== target) mainRef.current?.focus();
      }
    };
  }, [open]);

  // Widening a phone-size window past 860px with the menu open would leave a
  // pinned sidebar next to an inert page: close the slide-out instead.
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 859px)');
    if (!mq || !pinned) return undefined;
    const onChange = (e) => { if (!e.matches) setOpen(false); };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [pinned]);

  // NavMenu's ⌘K / "/" shortcut asks for the phone menu so its search can take focus.
  useEffect(() => {
    const onOpen = () => { if (isDrawer()) setOpen(true); };
    window.addEventListener(SHELL_OPEN, onOpen);
    return () => window.removeEventListener(SHELL_OPEN, onOpen);
  }, [pinned]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentWidth = () => width ?? sideRef.current?.getBoundingClientRect().width ?? minWidth;
  // The drag reads the latest props (a parent re-rendering mid-drag with a new
  // callback or bounds must not get the stale one at drag end).
  const latest = useRef({});
  latest.current = { clampW, commitWidth };
  const endDrag = useRef(null); // set while a drag is in progress
  const movedAt = useRef(0);    // when the last drag that moved the edge ended
  useEffect(() => () => endDrag.current?.(true), []); // unmounted mid-drag: undo the page-wide cursor
  const startResize = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    endDrag.current?.(true);
    const handle = e.currentTarget;
    const startX = e.clientX;
    const startW = currentWidth();
    let last = startW;
    handle.setPointerCapture?.(e.pointerId);
    document.documentElement.classList.add('mk-shell-resizing');
    const move = (ev) => { last = latest.current.clampW(startW + ev.clientX - startX); setDragWidth(last); };
    const end = (unmounting) => {
      endDrag.current = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      handle.removeEventListener('lostpointercapture', onEnd);
      document.documentElement.classList.remove('mk-shell-resizing');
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
  // A quick second drag fires dblclick too: only reset when the edge didn't just move.
  const onResizeDoubleClick = () => { if (Date.now() - movedAt.current > 600) commitWidth(null); };
  const onResizeKey = (e) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      commitWidth(currentWidth() + (e.key === 'ArrowRight' ? step : -step));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      commitWidth(e.key === 'Home' ? minWidth : maxWidth);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commitWidth(null);
    }
  };
  // With no width set, the separator still reports the width shown (the CSS default).
  const [shownWidth, setShownWidth] = useState(null);
  useEffect(() => {
    if (!resizable || width != null) return;
    const w = sideRef.current?.getBoundingClientRect().width;
    if (w) setShownWidth(Math.round(w));
  }, [resizable, width, pinned]);
  const shellStyle = width != null ? { ...style, '--mk-sidebar-w': `${width}px` } : style;

  const pinLabel = rail ? (pinned ? 'Shrink menu to icons' : 'Show full menu') : (pinned ? 'Hide menu' : 'Keep menu open');
  // Any nav item click closes the slide-out menu; a pinned desktop sidebar ignores `open`.
  const onSideClick = (e) => { if (open && e.target.closest?.('.mk-nav-item')) setOpen(false); };

  return (
    <ShellContext.Provider value={railed ? RAILED : NOT_RAILED}>
    <div className={cx('mk-shell', hasTabs && 'mk-shell-has-tabs', hasTabs && tabsWide && 'mk-shell-tabs-wide', hasTabs && menuTab && 'mk-shell-menu-tab', open && 'mk-shell-open', !pinned && (railMode ? 'mk-shell-rail' : 'mk-shell-unpinned'), railed && 'mk-shell-railed', resizable && 'mk-shell-resizable', className)} style={shellStyle}>
      {skipLabel && (
        <a
          href={`#${mainId}`}
          className="mk-skip-link"
          onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}
        >
          {skipLabel}
        </a>
      )}
      <div ref={barRef} className="mk-shell-bar">
        <button ref={menuBtn} type="button" className="mk-shell-menu" aria-label={typeof menuDot === 'string' && menuDot ? `${openMenuLabel}, ${menuDot}` : openMenuLabel} aria-expanded={open} onClick={() => setOpen(true)}>
          <MenuIcon />
          {menuDot && <span className="mk-shell-menu-dot" aria-hidden />}
        </button>
        {brand && <div className="mk-shell-brand">{brand}</div>}
      </div>
      <div className="mk-shell-backdrop" onClick={() => setOpen(false)} aria-hidden />
      <aside ref={sideRef} id={sideId} tabIndex={-1} className="mk-shell-side" aria-label={label} onClick={onSideClick}>
        <div className="mk-shell-side-head">
          {brand && <div className="mk-shell-brand">{brand}</div>}
          {collapsible && (
            <button
              ref={pinBtn}
              type="button"
              className="mk-shell-pin"
              aria-label={pinLabel}
              title={pinLabel}
              onClick={() => setPinned(!pinned)}
            >
              <PanelLeftIcon />
            </button>
          )}
          <button type="button" className="mk-shell-close" aria-label="Close menu" onClick={() => setOpen(false)}>
            <XIcon />
          </button>
        </div>
        <div className="mk-shell-nav">{sidebar}</div>
        {footer && <div className="mk-shell-foot">{footer}</div>}
      </aside>
      {resizable && pinned && (
        <div
          className="mk-shell-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize menu"
          title="Drag to resize · double-click to reset"
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          aria-valuenow={Math.round(width ?? shownWidth ?? minWidth)}
          tabIndex={0}
          onPointerDown={startResize}
          onDoubleClick={onResizeDoubleClick}
          onKeyDown={onResizeKey}
        />
      )}
      <main ref={mainRef} id={mainId} tabIndex={-1} className="mk-shell-main">{children}</main>
      {hasTabs && (
        <div ref={tabsRef} className="mk-shell-tabs">
          <BottomTabBar
            items={navTabs.items}
            value={navTabs.value}
            onChange={(v) => navTabs.pick(v)}
            onMenu={menuTab ? () => setOpen(true) : undefined}
            menuOpen={open}
            menuRef={menuTabRef}
            menuControls={sideId}
            menuLabel={menuTabLabel}
            menuDot={menuDot}
            wide={tabsWide}
          />
        </div>
      )}
    </div>
    </ShellContext.Provider>
  );
}

const RAILED = { rail: true };
const NOT_RAILED = { rail: false };

/** True at the desktop layout (860px and wider), following window resizes. */
function useDesktop() {
  const query = '(min-width: 860px)';
  const [on, setOn] = useState(() => typeof window === 'undefined' || !window.matchMedia || window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return undefined;
    const onChange = () => setOn(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return on;
}

/**
 * Sidebar list. Items are buttons (or links with href); `section` entries are
 * headings. The selected item gets aria-current.
 *   <NavList value={slug} onChange={setSlug} items={[
 *     { value: '', label: 'All projects', icon: <InitialIcon tone="ink">✱</InitialIcon>, count: 42 },
 *     { section: 'Projects', count: 9 },
 *     { value: 'kit', label: 'Blocks', icon: <InitialIcon name="Blocks" color={2} />, count: '2 building', hot: true, note: '2 features being built' },
 *   ]} />
 */
export function NavList({ items, value, onChange, label, className = '' }) {
  return (
    <nav className={cx('mk-nav', className)} aria-label={label}>
      {items.map((it, i) => {
        if (it.section != null) {
          return (
            <div key={`s-${i}`} className="mk-nav-section">
              <span>{it.section}</span>
              {it.count != null && <span className="mk-tabular">{it.count}</span>}
            </div>
          );
        }
        const current = it.value === value;
        const Tag = it.href ? 'a' : 'button';
        return (
          <Tag
            key={it.value ?? i}
            type={it.href ? undefined : 'button'}
            href={it.href}
            className="mk-nav-item"
            aria-current={current ? 'page' : undefined}
            onClick={(e) => { it.onClick?.(e); if (!it.onClick && onChange) onChange(it.value); }}
          >
            {it.icon}
            <span className="mk-nav-label">{it.label}</span>
            <NavCount it={it} />
          </Tag>
        );
      })}
    </nav>
  );
}

/** Two capitals of a name ("Project Hub" → "PH"), else its first two letters. */
export function initials(name = '') {
  const caps = String(name).match(/[A-Z]/g);
  if (caps && caps.length) return caps.slice(0, 2).join('');
  return String(name).replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase();
}

/**
 * Small coloured square with initials, for projects, teams or workspaces.
 * `color` picks one of 8 category colours (any integer; it wraps).
 *   <InitialIcon name="Project Hub" color={3} />      <InitialIcon tone="ink">✱</InitialIcon>
 */
export function InitialIcon({ name, color = 0, tone, size = 'sm', children, className = '' }) {
  const n = ((Math.trunc(Number(color) || 0) % 8) + 8) % 8 + 1;
  return (
    <span
      aria-hidden
      className={cx('mk-initial', size === 'md' && 'mk-initial-md', tone && `mk-initial-${tone}`, className)}
      style={tone ? undefined : { background: `var(--mk-cat-${n})` }}
    >
      {children ?? initials(name)}
    </span>
  );
}

/** Drag further than this (px) and a press becomes a thumb drag instead of a click. */
const THEME_DRAG_THRESHOLD = 4;

/**
 * Auto / Light / Dark switch. Full width by default, for a sidebar footer or settings page;
 * `compact` makes it only as wide as its buttons, for a header or toolbar.
 * A thumb sits behind the selected button. Drag it (mouse, pen or touch) and it follows the pointer, then snaps to the
 * button whose centre is nearest on release (BLK-157). Clicks, Tab, Enter and Space work as before.
 */
export function ThemeSwitch({ className = '', icons = false, compact = false }) {
  const [theme, setTheme] = useTheme();
  const items = [
    { value: 'system', label: 'Auto' },
    { value: 'light', label: 'Light', icon: icons ? SunIcon : undefined },
    { value: 'dark', label: 'Dark', icon: icons ? MoonIcon : undefined },
  ];
  const trackRef = useRef(null);
  const [geo, setGeo] = useState(null);     // measured { left, width } per button; null until measured
  const [dragCx, setDragCx] = useState(null); // thumb centre (px) while dragging, else null
  const gesture = useRef(null);              // { id, startX, startCx, moved } for the active pointer
  const swallowClick = useRef(false);

  const measure = () => {
    const btns = trackRef.current?.querySelectorAll('.mk-seg-btn');
    if (!btns || !btns.length) return null;
    const m = [...btns].map((b) => ({ left: b.offsetLeft, width: b.offsetWidth }));
    return m.every((b) => b.width > 0) ? m : null;
  };
  const remeasure = () => {
    const m = measure();
    if (!m) { gesture.current = null; setDragCx(null); } // hidden mid-drag: nothing to measure against, drop the gesture
    setGeo((old) => (JSON.stringify(old) === JSON.stringify(m) ? old : m));
  };
  useLayoutEffect(() => {
    remeasure();
    const el = trackRef.current;
    const ro = typeof ResizeObserver === 'function' && el ? new ResizeObserver(remeasure) : null;
    ro?.observe(el);
    let live = true;
    document.fonts?.ready?.then(() => { if (live) remeasure(); });
    return () => { live = false; ro?.disconnect(); };
  }, [compact, icons]);
  useLayoutEffect(remeasure, [theme]);

  const dragging = dragCx !== null;
  useEffect(() => {
    if (!dragging) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      const g = gesture.current;
      if (g?.moved) { swallowClick.current = true; setTimeout(() => { swallowClick.current = false; }, 0); }
      gesture.current = null;
      setDragCx(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dragging]);

  const centres = geo?.map((b) => b.left + b.width / 2);
  const nearest = (cx) => centres.reduce((best, c, i) => (Math.abs(c - cx) < Math.abs(centres[best] - cx) ? i : best), 0);
  const selected = Math.max(0, items.findIndex((it) => it.value === theme));
  const shown = dragging && centres ? nearest(dragCx) : selected;
  const pointerX = (e) => {
    const el = trackRef.current;
    return e.clientX - el.getBoundingClientRect().left - el.clientLeft;
  };

  const onPointerDown = (e) => {
    if (!geo || !e.isPrimary || (e.button !== undefined && e.button > 0) || gesture.current?.moved) return;
    swallowClick.current = false;
    const x = pointerX(e);
    const sel = geo[selected];
    // Pressed on the thumb: keep the grab offset. Pressed elsewhere: the thumb centres on the pointer.
    const offset = x >= sel.left && x <= sel.left + sel.width ? centres[selected] - x : 0;
    gesture.current = { id: e.pointerId, startX: x, offset, moved: false, cx: null };
  };
  const onPointerMove = (e) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) { // released outside the track: this is a hover, not a drag
      gesture.current = null;
      if (g.moved) setDragCx(null);
      return;
    }
    const x = pointerX(e);
    if (!g.moved) {
      if (Math.abs(x - g.startX) < THEME_DRAG_THRESHOLD) return;
      g.moved = true;
      try { trackRef.current.setPointerCapture?.(e.pointerId); } catch { /* pointer already gone */ }
    }
    g.cx = Math.min(Math.max(...centres), Math.max(Math.min(...centres), x + g.offset));
    setDragCx(g.cx);
  };
  const finish = (e, commit) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    gesture.current = null;
    if (!g.moved) return;
    swallowClick.current = true; // a drag must not also click the button under the pointer
    setTimeout(() => { swallowClick.current = false; }, 0);
    setDragCx(null);
    try { trackRef.current?.releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
    const fresh = measure();
    if (commit && fresh && g.cx !== null) {
      const cs = fresh.map((b) => b.left + b.width / 2);
      const i = cs.reduce((best, c, k) => (Math.abs(c - g.cx) < Math.abs(cs[best] - g.cx) ? k : best), 0);
      setTheme(items[i].value);
    }
  };
  const onClickCapture = (e) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  const thumb = geo ? geo[shown] : null;
  const style = geo ? {
    '--mk-thumb-x': `${dragging ? dragCx - thumb.width / 2 : thumb.left}px`,
    '--mk-thumb-w': `${thumb.width}px`,
  } : undefined;

  return (
    <div
      ref={trackRef}
      className={cx('mk-segmented mk-theme-switch', compact && 'mk-theme-switch-compact', dragging && 'mk-theme-switch-dragging', className)}
      role="group"
      aria-label="Appearance"
      data-thumb={geo ? '' : undefined}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, true)}
      onPointerCancel={(e) => finish(e, false)}
      // Touch starts out captured by the pressed button; moving capture to the track makes the button lose it, and that
      // event bubbles up here. Only the track losing it ends the drag.
      onLostPointerCapture={(e) => { if (e.target === e.currentTarget) finish(e, false); }}
      onClickCapture={onClickCapture}
    >
      <span className="mk-theme-thumb" aria-hidden />
      {items.map((it) => (
        <button key={it.value} type="button" className="mk-seg-btn" aria-pressed={it.value === theme}
          onClick={() => setTheme(it.value)}>
          {it.icon && <it.icon className="mk-icon" aria-hidden />}
          {it.label}
        </button>
      ))}
    </div>
  );
}
