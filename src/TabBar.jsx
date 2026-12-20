import { useEffect, useState } from 'react';
import { cx } from './cx.js';
import { MenuIcon } from './icons.jsx';
import { currentPageSource, usePageSource } from './paletteSources.js';

const MAX = 5;

/**
 * A labelled tab bar for phones: up to five icons with names along the bottom.
 *   <BottomTabBar value={tab} onChange={setTab} items={[
 *     { value: 'leads', label: 'Leads', icon: <UsersIcon />, count: 5 },
 *     { value: 'cars', label: 'Inventory', icon: <CarIcon /> },
 *   ]} onMenu={() => setMenuOpen(true)} />
 * SidebarLayout draws one for you from its `tabs` prop (values from the NavMenu on the page);
 * use this directly only outside the Shell. Items take href or onClick like NavList items.
 * `onMenu` adds a last Menu tab (`menuLabel`). Shown under 640px only; hidden while the
 * on-screen keyboard is up.
 */
export function BottomTabBar({ items, value, onChange, onMenu, menuLabel = 'Menu', menuOpen = false, label = 'Main pages', className = '' }) {
  const keyboard = useKeyboardUp();
  const all = (items || []).filter(Boolean);
  const room = onMenu ? MAX - 1 : MAX;
  const list = all.slice(0, room);
  if (all.length > room && isDev() && !warned.has('\u0000cap')) {
    warned.add('\u0000cap');
    console.warn(`BottomTabBar: ${all.length} tabs given, only ${room} fit${onMenu ? ' beside Menu' : ''}; the rest are left out.`);
  }
  if (!list.length && !onMenu) return null;
  return (
    <nav className={cx('mk-tabbar', keyboard && 'mk-tabbar-hidden', className)} aria-label={label}>
      <ul className="mk-tabbar-list">
        {list.map((it) => {
          const current = it.value != null && String(it.value) === String(value);
          const Tag = it.href ? 'a' : 'button';
          return (
            <li key={String(it.value ?? it.href)}>
              <Tag
                type={it.href ? undefined : 'button'}
                href={it.href}
                className={cx('mk-tabbar-tab', current && 'mk-tabbar-current')}
                aria-current={current ? 'page' : undefined}
                onClick={(e) => { it.onClick?.(e); if (!it.onClick) onChange?.(it.value, e); }}
              >
                <span className="mk-tabbar-icon" aria-hidden>
                  {it.icon || <span className="mk-tabbar-dot" />}
                  {it.count != null && it.count !== '' && it.count !== 0 && (
                    <span className={cx('mk-tabbar-badge', it.hot && 'mk-tabbar-badge-hot')}>{shortCount(it.count)}</span>
                  )}
                </span>
                <span className="mk-tabbar-label">{it.tabLabel ?? it.label}</span>
                {it.count != null && it.count !== '' && it.count !== 0 && <span className="mk-sr-only">, {it.note || it.count}</span>}
              </Tag>
            </li>
          );
        })}
        {onMenu && (
          <li>
            <button type="button" className="mk-tabbar-tab" aria-expanded={menuOpen} aria-haspopup="dialog" onClick={onMenu}>
              <span className="mk-tabbar-icon" aria-hidden><MenuIcon /></span>
              <span className="mk-tabbar-label">{menuLabel}</span>
            </button>
          </li>
        )}
      </ul>
    </nav>
  );
}

/** 1234 → "999+"; text counts ("2 building") show their number only. */
function shortCount(c) {
  const n = typeof c === 'number' ? c : parseInt(String(c).replace(/[^\d]/g, ''), 10);
  if (!Number.isFinite(n)) return '';
  return n > 999 ? '999+' : String(n);
}

/** The on-screen keyboard is up: the visual viewport is much shorter than the window. */
function useKeyboardUp() {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return undefined;
    const check = () => {
      const a = document.activeElement;
      const typing = !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
      setUp(typing && vv.height < window.innerHeight * 0.75);
    };
    vv.addEventListener('resize', check);
    window.addEventListener('focusin', check);
    window.addEventListener('focusout', check);
    return () => {
      vv.removeEventListener('resize', check);
      window.removeEventListener('focusin', check);
      window.removeEventListener('focusout', check);
    };
  }, []);
  return up;
}

const textOf = (it) => (it.text != null ? String(it.text) : typeof it.label === 'string' ? it.label : '');
let warned = new Set();

/**
 * The NavMenu's items for these values, in this order (unknown values skipped, a warning while
 * developing), plus its current value and a pick that goes through its onChange.
 */
export function useNavTabs(values) {
  const source = usePageSource();
  const want = Array.isArray(values) ? values : [];
  const items = [];
  const byValue = new Map();
  for (const it of source?.items || []) if (it && it.section == null && it.value != null) byValue.set(String(it.value), it);
  for (const v of want) {
    const it = byValue.get(String(v));
    if (it) items.push(it);
    else if (source && isDev() && !warned.has(String(v))) {
      warned.add(String(v));
      console.warn(`SidebarLayout tabs: no NavMenu page has value "${v}"; that tab is left out.`);
    }
  }
  const pick = (v) => currentPageSource()?.onChange?.(v);
  return { items: items.map((it) => ({ ...it, tabLabel: it.tabLabel ?? (textOf(it) || it.label) })), value: source?.value, pick, ready: !!source };
}

function isDev() {
  try { return !!import.meta.env?.DEV; } catch { return false; }
}

/** Tests: forget which unknown tab values were already warned about. */
export function resetTabWarnings() { warned = new Set(); }
