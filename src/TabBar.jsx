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
 * `onMenu` adds a last Menu tab (`menuLabel`; `menuRef` gets its button; `menuDot` marks it with a dot, a string is read out). Shown under 640px only,
 * unless `wide`: then it shows at every width, and from 640px each tab is one row (icon beside its name) in a centred strip.
 * Hidden while the on-screen keyboard is up. Counts show as in the icon rail: numbers (99+ at
 * most), a dot for words; the full count or `note` is read out.
 */
export function BottomTabBar({
  items, value, onChange, onMenu, menuLabel = 'Menu', menuOpen = false, menuRef, menuControls, menuDot = false,
  label = 'Main pages', wide = false, className = '',
}) {
  const keyboard = useKeyboardUp();
  const all = (items || []).filter(Boolean);
  const room = onMenu ? MAX - 1 : MAX;
  const list = all.slice(0, room);
  if (all.length > room) warnOnce('\u0000cap', `BottomTabBar: ${all.length} tabs given, only ${room} fit${onMenu ? ' beside Menu' : ''}; the rest are left out.`);
  if (!list.length && !onMenu) return null;
  return (
    <nav className={cx('mk-tabbar', wide && 'mk-tabbar-wide', keyboard && 'mk-tabbar-hidden', className)} aria-label={label}>
      <ul className="mk-tabbar-list">
        {list.map((it, i) => {
          const current = it.value != null && String(it.value) === String(value);
          const Tag = it.href ? 'a' : 'button';
          const badge = badgeOf(it.count);
          return (
            <li key={`${String(it.value ?? it.href)}-${i}`}>
              <Tag
                type={it.href ? undefined : 'button'}
                href={it.href}
                className={cx('mk-tabbar-tab', current && 'mk-tabbar-current')}
                aria-current={current ? 'page' : undefined}
                onClick={(e) => { it.onClick?.(e); if (!it.onClick) onChange?.(it.value, e); }}
              >
                <span className="mk-tabbar-icon" aria-hidden>
                  {it.icon || <span className="mk-tabbar-dot" />}
                  {badge && <span className={cx('mk-tabbar-badge', badge === '•' && 'mk-tabbar-badge-dot', it.hot && 'mk-tabbar-badge-hot')}>{badge === '•' ? '' : badge}</span>}
                </span>
                <span className="mk-tabbar-label">{it.tabLabel ?? it.label}</span>
                {badge && <span className="mk-sr-only">, {it.note || String(it.count)}</span>}
              </Tag>
            </li>
          );
        })}
        {onMenu && (
          <li>
            <button ref={menuRef} type="button" className="mk-tabbar-tab" aria-expanded={menuOpen} aria-controls={menuControls} onClick={onMenu}>
              <span className="mk-tabbar-icon" aria-hidden><MenuIcon />{menuDot && <span className="mk-tabbar-badge mk-tabbar-badge-dot mk-tabbar-menu-dot" />}</span>
              <span className="mk-tabbar-label">{menuLabel}</span>
              {typeof menuDot === 'string' && menuDot && <span className="mk-sr-only">, {menuDot}</span>}
            </button>
          </li>
        )}
      </ul>
    </nav>
  );
}

/** The badge for a count, as the icon rail shows it: a number (99+ at most), "•" for words, nothing for 0 or empty. */
export function badgeOf(count) {
  if (count == null || count === '' || count === false) return '';
  if (typeof count !== 'number' && typeof count !== 'string') return '•';
  const s = String(count).trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n === 0 ? '' : n > 99 ? '99+' : String(n);
  }
  return s ? '•' : '';
}

/** The on-screen keyboard is up: a field has focus and the visual viewport is much shorter than the window. */
function useKeyboardUp() {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return undefined;
    const check = () => {
      const a = document.activeElement;
      const typing = !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
      // A pinch-zoom shrinks the visual viewport too; that isn't the keyboard.
      setUp(typing && (vv.scale || 1) <= 1.01 && vv.height < window.innerHeight * 0.75);
    };
    check();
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
function warnOnce(key, msg) {
  if (!isDev() || warned.has(key)) return;
  warned.add(key);
  console.warn(msg);
}

/**
 * The NavMenu's items for these values, in this order (unknown values skipped, a warning while
 * developing; repeats dropped), plus its current value and a pick that goes through its onChange.
 */
export function useNavTabs(values) {
  const source = usePageSource();
  const want = [...new Set((Array.isArray(values) ? values : []).map(String))];
  const byValue = new Map();
  for (const it of source?.items || []) if (it && it.section == null && it.value != null) byValue.set(String(it.value), it);
  const items = [];
  for (const v of want) {
    const it = byValue.get(v);
    if (it) items.push(it);
    // Items may still be loading: only a non-empty menu without the value is a mistake.
    else if (byValue.size) warnOnce(v, `SidebarLayout tabs: no NavMenu page has value "${v}"; that tab is left out.`);
  }
  // Tabs but no NavMenu at all (a NavList sidebar): say so once, after the first paint.
  const none = want.length > 0 && !source;
  useEffect(() => {
    if (!none) return undefined;
    const t = setTimeout(() => { if (!currentPageSource()) warnOnce('\u0000none', 'SidebarLayout tabs needs a NavMenu in the sidebar (it reads the pages from it); use BottomTabBar with items to build one yourself.'); }, 0);
    return () => clearTimeout(t);
  }, [none]);
  const pick = (v) => currentPageSource()?.onChange?.(v);
  return { items: items.map((it) => ({ ...it, tabLabel: it.tabLabel ?? (textOf(it) || it.label) })), value: source?.value, pick, ready: !!source };
}

function isDev() {
  try {
    const env = import.meta.env;
    if (env && typeof env.DEV === 'boolean') return env.DEV;
  } catch { /* not Vite */ }
  try { return typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production'; } catch { return false; }
}

/** Tests: forget which warnings were already given. */
export function resetTabWarnings() { warned = new Set(); }
