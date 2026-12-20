import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../cx.js';
import { Popover } from '../Popover.jsx';
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, MenuIcon, XIcon } from '../icons.jsx';
import { useMatchMedia } from '../media.js';
import { SiteLink } from './Section.jsx';

const OPEN_MS = 120;
const CLOSE_MS = 250;
const DESKTOP = '(min-width: 900px)';

/** A nav entry's groups: `groups` as given, or its flat `items` as one untitled group. */
const groupsOf = (it) => (it.groups?.length ? it.groups : it.items?.length ? [{ items: it.items }] : []);
const hasPanel = (it) => groupsOf(it).length > 0;
const holds = (it, current) => !!current && groupsOf(it).some((g) => (g.items || []).some((l) => l.href === current));
const focusables = (root) => [...(root?.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') || [])];

/**
 * The top bar of a public page: brand, links, mega-menu panels and buttons. It stays at the top
 * as the page scrolls and gets a border once it has.
 *   <SiteHeader brand={<Logo />} current="/pricing" actions={<Button href="/signup">Start free</Button>} nav={[
 *     { label: 'Product', groups: [
 *       { title: 'Run the lot', items: [{ label: 'Inventory', href: '/inventory', description: 'Every car, its photos and price', icon: <CarIcon /> }] },
 *     ], footer: <a href="/features">See every feature →</a> },
 *     { label: 'Pricing', href: '/pricing' },
 *   ]} />
 * An entry with `groups` (or a flat `items` list) opens a panel: on click, on ↓, or after a short
 * hover with a mouse; Esc or a press outside closes it, arrow keys move between its links.
 * Under 900px the links move into a full-screen menu (☰) where a group opens as its own page
 * with a Back row; `actions` show there too on phones. `current` (an href) marks the page you
 * are on. `onNavigate(event, href)` sees every link click first (call preventDefault to route).
 * Links are plain <a href>, so the page is plain HTML until script runs.
 */
export function SiteHeader({ brand, brandHref = '/', brandLabel, nav = [], actions, current, onNavigate, label = 'Main', menuLabel = 'Menu', className }) {
  const [open, setOpen] = useState(null); // index of the open panel
  const how = useRef(null); // 'hover' | 'click'
  const timer = useRef(0);
  const touched = useRef(0);
  // One stable ref object per entry, for Popover's anchorRef and boxRef.
  const refs = useRef([]);
  const refOf = (i) => (refs.current[i] ||= { trigger: { current: null }, panel: { current: null } });
  const [drawer, setDrawer] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuBtn = useRef(null);
  const base = useId();
  const desktop = useMatchMedia(DESKTOP);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const focusTimer = useRef(0);
  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(focusTimer.current); }, []);
  const bar = useRef(null);
  // Wide again: the phone menu has no place there. Focus inside it goes to the brand link.
  useEffect(() => {
    if (!desktop) { setOpen(null); return; }
    if (document.activeElement?.closest?.('.mk-site-drawer')) {
      focusTimer.current = setTimeout(() => bar.current?.querySelector('.mk-site-brand')?.focus(), 0);
    }
    setDrawer(false);
  }, [desktop]);

  const show = (i, via) => { clearTimeout(timer.current); how.current = via; setOpen(i); };
  const hide = () => { clearTimeout(timer.current); how.current = null; setOpen(null); };
  const later = (fn, ms) => { clearTimeout(timer.current); timer.current = setTimeout(fn, ms); };
  const hoverIn = (i) => {
    if (Date.now() - touched.current < 800) return; // the mouse events a tap makes
    if (open !== null && open !== i) { show(i, 'hover'); return; }
    if (open === i) { clearTimeout(timer.current); return; }
    later(() => show(i, 'hover'), OPEN_MS);
  };
  const hoverOut = () => {
    if (how.current === 'click') return;
    later(hide, open === null ? 0 : CLOSE_MS);
  };
  const linksIn = (i) => focusables(refOf(i).panel.current).filter((el) => el.tagName === 'A');
  const panelKey = (i) => (e) => {
    const links = linksIn(i);
    const at = links.indexOf(document.activeElement);
    let to = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') to = links[(at + 1) % links.length];
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') to = links[(at - 1 + links.length) % links.length];
    else if (e.key === 'Home') to = links[0];
    else if (e.key === 'End') to = links[links.length - 1];
    if (to) { e.preventDefault(); to.focus(); }
  };
  const go = (e, href) => { hide(); setDrawer(false); onNavigate?.(e, href); };

  return (
    <header className={cx('mk-site-header', scrolled && 'mk-site-header-scrolled', className)} onTouchStart={() => { touched.current = Date.now(); }}>
      <div ref={bar} className="mk-site-wrap mk-site-header-bar">
        <SiteLink href={brandHref} onNavigate={onNavigate} className="mk-site-brand" aria-label={brandLabel}>{brand}</SiteLink>
        {nav.length > 0 && (
          <nav className="mk-site-nav" aria-label={label}>
            <ul className="mk-site-nav-list">
              {nav.map((it, i) => {
                const isOpen = open === i;
                const here = it.href ? it.href === current : holds(it, current);
                if (!hasPanel(it)) {
                  return (
                    <li key={i}>
                      <SiteLink href={it.href} onNavigate={go} className={cx('mk-site-nav-link', here && 'mk-site-nav-current')} aria-current={here ? 'page' : undefined}>
                        {it.label}
                      </SiteLink>
                    </li>
                  );
                }
                const panelId = `${base}-p${i}`;
                return (
                  <li key={i}
                    onMouseEnter={() => hoverIn(i)} onMouseLeave={hoverOut}
                    onBlur={(e) => {
                      // Focus going nowhere (a press on the panel's padding) is not leaving; Popover handles presses outside.
                      if (!isOpen || !e.relatedTarget) return;
                      if (!e.currentTarget.contains(e.relatedTarget) && !refOf(i).panel.current?.contains(e.relatedTarget)) hide();
                    }}>
                    <button
                      ref={refOf(i).trigger}
                      type="button"
                      className={cx('mk-site-nav-link', 'mk-site-nav-trigger', here && 'mk-site-nav-current')}
                      aria-expanded={isOpen}
                      aria-controls={isOpen ? panelId : undefined}
                      onClick={() => (isOpen && how.current === 'click' ? hide() : show(i, 'click'))}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          show(i, 'click');
                          clearTimeout(focusTimer.current);
                          focusTimer.current = setTimeout(() => linksIn(i)[0]?.focus(), 0);
                        }
                      }}
                    >
                      {it.label}{here && <span className="mk-sr-only"> (current section)</span>}<ChevronDownIcon className="mk-site-nav-chevron" aria-hidden />
                    </button>
                    {isOpen && (
                      <Popover
                        anchorRef={refOf(i).trigger} open placement="bottom-start" offset={8}
                        id={panelId} className={cx('mk-site-panel', groupsOf(it).length > 1 && 'mk-site-panel-wide')}
                        boxRef={refOf(i).panel}
                        onClose={() => hide()}
                        onKeyDown={panelKey(i)}
                        onMouseEnter={() => clearTimeout(timer.current)}
                        onMouseLeave={hoverOut}
                      >
                        <PanelBody item={it} current={current} go={go} />
                      </Popover>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
        {actions && <div className="mk-site-header-actions">{actions}</div>}
        {nav.length > 0 && (
          <button ref={menuBtn} type="button" className="mk-site-menu-btn" aria-label={menuLabel} aria-expanded={drawer}
            aria-controls={drawer ? `${base}-drawer` : undefined} onClick={() => setDrawer(true)}>
            <MenuIcon />
          </button>
        )}
      </div>
      {drawer && typeof document !== 'undefined' && createPortal(
        <Drawer id={`${base}-drawer`} brand={brand} nav={nav} actions={actions} current={current} label={menuLabel} navLabel={label}
          go={go} onClose={(refocus = true) => { setDrawer(false); if (refocus) menuBtn.current?.focus(); }} />,
        document.body,
      )}
    </header>
  );
}

function PanelBody({ item, current, go }) {
  const groups = groupsOf(item);
  return (
    <>
      <div className="mk-site-panel-groups">
        {groups.map((g, gi) => (
          <div key={g.title ?? gi} className="mk-site-panel-group">
            {g.title && <p className="mk-site-panel-title">{g.title}</p>}
            <ul>
              {(g.items || []).map((l, li) => (
                <li key={li}>
                  <SiteLink href={l.href} onNavigate={go} className="mk-site-panel-link" aria-current={l.href === current ? 'page' : undefined}>
                    {l.icon && <span className="mk-site-panel-icon" aria-hidden>{l.icon}</span>}
                    <span>
                      <span className="mk-site-panel-label">{l.label}</span>
                      {l.description && <span className="mk-site-panel-desc">{l.description}</span>}
                    </span>
                  </SiteLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {item.footer && <div className="mk-site-panel-foot">{item.footer}</div>}
    </>
  );
}

/** The phone menu: full screen, one level at a time, focus kept inside, Esc goes back then closes. */
function Drawer({ id, brand, nav, actions, current, label, navLabel, go, onClose }) {
  const [level, setLevel] = useState(null);
  const box = useRef(null);
  const from = useRef(null);

  useEffect(() => {
    const html = document.documentElement;
    const was = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => { html.style.overflow = was; };
  }, []);
  useEffect(() => {
    // Into a group: its Back row; back out: the row that opened it; first open: the first link.
    const el = level !== null ? box.current?.querySelector('.mk-site-drawer-back')
      : from.current != null ? box.current?.querySelector(`[data-level="${from.current}"]`)
        : box.current?.querySelector('.mk-site-drawer-list a, .mk-site-drawer-list button');
    el?.focus();
  }, [level]);

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (level !== null) setLevel(null); else onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const all = focusables(box.current);
    if (!all.length) return;
    const first = all[0]; const last = all[all.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const group = level !== null ? nav[level] : null;
  return (
    <div ref={box} id={id} className="mk-site-drawer" role="dialog" aria-modal="true" aria-label={label} onKeyDown={onKey}>
      <div className="mk-site-drawer-bar">
        <span className="mk-site-brand">{brand}</span>
        <button type="button" className="mk-site-menu-btn mk-site-drawer-close" aria-label="Close menu" onClick={onClose}><XIcon /></button>
      </div>
      <div className="mk-site-drawer-body">
        {group ? (
          <>
            <button type="button" className="mk-site-drawer-back" onClick={() => setLevel(null)}>
              <ChevronLeftIcon aria-hidden />Back<span className="mk-sr-only"> to {label}</span>
            </button>
            <p className="mk-site-drawer-heading">{group.label}</p>
            {groupsOf(group).map((g, gi) => (
              <div key={g.title ?? gi} className="mk-site-drawer-group">
                {g.title && <p className="mk-site-panel-title">{g.title}</p>}
                <ul className="mk-site-drawer-list">
                  {(g.items || []).map((l, li) => (
                    <li key={li}>
                      <SiteLink href={l.href} onNavigate={go} className="mk-site-drawer-link" aria-current={l.href === current ? 'page' : undefined}>
                        <span className="mk-site-panel-label">{l.label}</span>
                        {l.description && <span className="mk-site-panel-desc">{l.description}</span>}
                      </SiteLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {group.footer && <div className="mk-site-panel-foot">{group.footer}</div>}
          </>
        ) : (
          <nav aria-label={navLabel}>
          <ul className="mk-site-drawer-list">
            {nav.map((it, i) => (
              <li key={i}>
                {hasPanel(it) ? (
                  <button type="button" data-level={i} className={cx('mk-site-drawer-link', holds(it, current) && 'mk-site-nav-current')}
                    onClick={() => { from.current = i; setLevel(i); }}>
                    <span className="mk-site-panel-label">{it.label}</span><ChevronRightIcon aria-hidden />
                  </button>
                ) : (
                  <SiteLink href={it.href} onNavigate={go} className={cx('mk-site-drawer-link', it.href === current && 'mk-site-nav-current')}
                    aria-current={it.href === current ? 'page' : undefined}>
                    <span className="mk-site-panel-label">{it.label}</span>
                  </SiteLink>
                )}
              </li>
            ))}
          </ul>
          </nav>
        )}
      </div>
      {/* A button here may open a Modal or a toast: the menu gets out of its way. */}
      {actions && <div className="mk-site-drawer-actions" onClick={(e) => { if (e.target.closest('a, button')) onClose(false); }}>{actions}</div>}
    </div>
  );
}
