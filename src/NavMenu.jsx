import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cx } from './cx.js';
import { Button } from './Button.jsx';
import { SearchInput } from './Inputs.jsx';
import { matchesQuery } from './search.js';
import { highlight } from './highlight.jsx';
import { NavCount } from './NavCount.jsx';
import { useSavedPref } from './savedPref.js';
import { orderColumns } from './ColumnOrder.jsx';
import { ArrowUpIcon, ArrowDownIcon, GripIcon, StarIcon, EyeIcon, EyeOffIcon, ChevronDownIcon, SearchIcon } from './icons.jsx';
import { useShell } from './shellContext.js';
import { hotkeyBound } from './hotkeys.js';
import { useProvidePages } from './paletteSources.js';

/** Tells SidebarLayout to open its phone menu (NavMenu sends it for its search shortcut). */
export const SHELL_OPEN_EVENT = 'mk:shell-open';

// The Favorites group's key. Saved section orders are keyed by section name;
// favorites live in prefs.fav, so this never reaches saved data. The NUL keeps
// it from ever equalling a real section name.
const FAV = '\u0000fav';
const strings = (a) => (Array.isArray(a) ? [...new Set(a.filter((k) => typeof k === 'string'))] : []);
const cleanOrder = (o) => {
  const out = {};
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    for (const [g, list] of Object.entries(o)) { const s = strings(list); if (s.length) out[g] = s; }
  }
  return out;
};
// `folded` (foldable menus) and `opened` (sections folded by default that the
// person opened) are left out while empty, so older saved choices keep their shape.
const cleanNavPrefs = (v) => {
  const p = { fav: strings(v?.fav), order: cleanOrder(v?.order), hidden: strings(v?.hidden) };
  const folded = strings(v?.folded);
  const opened = strings(v?.opened);
  return { ...p, ...(folded.length ? { folded } : {}), ...(opened.length ? { opened } : {}) };
};
const EMPTY = { fav: [], order: {}, hidden: [] };
const isEmpty = (p) => !p.fav.length && !p.hidden.length && !p.folded?.length && !p.opened?.length && !Object.keys(p.order).length;

/** `keys` in the saved order; unknown keys dropped, new ones slotted after the key they follow by default. */
export function orderKeys(keys, saved) {
  return orderColumns(keys.map((key) => ({ key })), saved).map((c) => c.key);
}

/** The words a page is searched and announced by: `text`, else a string label. */
const textOf = (it) => (it.text != null ? String(it.text) : typeof it.label === 'string' ? it.label : '');
const keywordsOf = (it) => (Array.isArray(it.keywords) ? it.keywords.join(' ') : it.keywords || '');
/** A page's key: its value. An action item with no value (Sign out) gets one from its text; it is shown but never starred, moved or hidden. */
const foldKey = (group) => String(group); // Favorites folds under FAV, which no real section name can equal
const keyOf = (it) => (it.value != null ? String(it.value) : `\u0000${textOf(it)}`);
const isPage = (it) => it.value != null;

/**
 * NavList-style items (`{ section }` headings followed by `{ value, label, … }`)
 * split into groups: [{ key, section, count, items }]. Items before the first
 * heading form a group with section null and key ''. A repeated section name
 * gets "#2", "#3"…; a repeated value within a group is shown once.
 */
export function navGroups(items) {
  const groups = [];
  const seen = new Map();
  let cur = null;
  for (const it of items) {
    if (it.section != null) {
      const base = typeof it.section === 'string' ? it.section : String(it.text ?? 'Section');
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      cur = { key: n > 1 ? `${base}#${n}` : base, section: it.section, count: it.count, icon: it.icon, items: [] };
      groups.push(cur);
      continue;
    }
    if (!cur) { cur = { key: '', section: null, count: undefined, items: [] }; groups.push(cur); }
    if (!cur.items.some((x) => keyOf(x) === keyOf(it))) cur.items.push(it);
  }
  return groups;
}

/** The menu as shown: Favorites first, then each section in the saved order, hidden pages left out unless `editing`. */
export function arrangeNav(items, prefs, { editing = false } = {}) {
  const p = cleanNavPrefs(prefs);
  const pages = new Map();
  items.forEach((it) => { if (it.section == null && isPage(it) && !pages.has(keyOf(it))) pages.set(keyOf(it), it); });
  const keep = (k) => editing || !p.hidden.includes(k);
  const out = [];
  const favs = p.fav.filter((k) => pages.has(k) && keep(k));
  if (favs.length) out.push({ key: FAV, section: null, favorites: true, items: favs.map((k) => pages.get(k)) });
  for (const g of navGroups(items)) {
    const byKey = new Map(g.items.map((it) => [keyOf(it), it]));
    const ordered = orderKeys([...byKey.keys()], p.order[g.key]).filter(keep).map((k) => byKey.get(k));
    if (ordered.length) out.push({ ...g, items: ordered });
  }
  return out;
}

/**
 * What a folded section shows in place of its pages: the sum of their numeric
 * counts, and whether any counted page is hot. { total: 0 } when nothing counts.
 * A page with foldCount: false is left out (a count in other units, e.g. data
 * fixes beside cars in stock). { hot: true }: when any counted page is hot,
 * total is the sum of the hot counts only, so a red number is all urgent
 * (Tasks 4 overdue beside Today 177 open folds to a red 4, not 181); `all`
 * is then the plain sum. With nothing hot it is the plain sum either way.
 */
export function foldTotal(items, { hot: hotOnly = false } = {}) {
  let total = 0; let hotTotal = 0; let hot = false;
  for (const it of items) {
    if (it.foldCount === false) continue;
    const n = typeof it.count === 'number' ? it.count : /^\d+$/.test(String(it.count ?? '').trim()) ? Number(it.count) : NaN;
    if (Number.isFinite(n) && n > 0) { total += n; if (it.hot) { hot = true; hotTotal += n; } }
  }
  return hotOnly && hot ? { total: hotTotal, hot, all: total } : { total, hot };
}

/** On the icon rail a count is a badge: numbers over 99 read 99+, words ("2 building") become a dot; the full text stays for screen readers. */
const railCount = (it) => {
  if (it.count == null || it.count === '') return it;
  const n = Number(it.count);
  const short = Number.isFinite(n) && /^\d+$/.test(String(it.count).trim()) ? (n > 99 ? '99+' : String(n)) : '•';
  return short === String(it.count) ? it : { ...it, count: short, note: it.note || String(it.count) };
};

/** Pages matching `query` (by text or keywords), hidden ones included so nothing is ever lost. Text matches first. */
export function searchNav(items, query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const seen = new Set();
  return items
    .filter((it) => {
      if (it.section != null || seen.has(keyOf(it))) return false;
      seen.add(keyOf(it));
      return matchesQuery(q, [textOf(it), keywordsOf(it)]);
    })
    .sort((a, b) => Number(!matchesQuery(q, [textOf(a)])) - Number(!matchesQuery(q, [textOf(b)])));
}

/**
 * A person's menu choices (favorites, order within each section, hidden pages),
 * saved under `prefKey` in this browser, and on the account when you pass
 * async load/save (as with useColumnOrder / useSavedFilters).
 *   const nav = useNavMenu('admin.menu', { load: getUiPref, save: saveUiPref });
 */
export function useNavMenu(prefKey, { load, save, defaultFolded } = {}) {
  // Browser copy + account copy, shared with every other saved choice (useSavedPref).
  // An empty choice counts as none, so it is never sent up over another browser's.
  const [prefs, setSaved] = useSavedPref(prefKey, {
    load, save, fallback: EMPTY,
    clean: (v) => { const p = cleanNavPrefs(v); return isEmpty(p) ? null : p; },
  });
  const commit = (next) => setSaved(isEmpty(next) ? null : next);
  const flip = (list, k) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const byDefault = (group) => (defaultFolded || []).map(foldKey).includes(foldKey(group));
  const isFolded = (group) => (prefs.folded || []).includes(foldKey(group))
    || (byDefault(group) && !(prefs.opened || []).includes(foldKey(group)));
  const withList = (p, name, list) => { const { [name]: _old, ...rest } = p; return list.length ? { ...rest, [name]: list } : rest; };

  return {
    prefs,
    isFavorite: (v) => prefs.fav.includes(String(v)),
    isHidden: (v) => prefs.hidden.includes(String(v)),
    toggleFavorite: (v) => commit({ ...prefs, fav: flip(prefs.fav, String(v)) }),
    toggleHidden: (v) => commit({ ...prefs, hidden: flip(prefs.hidden, String(v)) }),
    /** Folded sections (foldable menus), by group key (the section name). */
    /** defaultFolded sections start folded until the person opens one (saved in `opened`). */
    isFolded,
    toggleFolded: (group) => {
      const k = foldKey(group);
      const folded = prefs.folded || [];
      const opened = prefs.opened || [];
      // Saved as folded before it was folded by default: opening it must clear both.
      if (folded.includes(k)) commit(withList(withList(prefs, 'folded', folded.filter((x) => x !== k)), 'opened', byDefault(group) ? [...opened.filter((x) => x !== k), k] : opened));
      else if (isFolded(group)) commit(withList(prefs, 'opened', [...opened, k]));
      else if (byDefault(group)) commit(withList(prefs, 'opened', opened.filter((x) => x !== k)));
      else commit(withList(prefs, 'folded', [...folded, k]));
    },
    /** Put `value` at index `to` of `keys` (the group's current order) and save. */
    moveTo: (group, keys, value, to) => {
      const k = String(value);
      const next = keys.map(String).filter((x) => x !== k);
      next.splice(Math.max(0, Math.min(to, next.length)), 0, k);
      // Favorites not on screen right now (a page this login can't open, say)
      // keep their place at the end rather than being dropped.
      if (group === FAV) commit({ ...prefs, fav: [...next, ...prefs.fav.filter((x) => !next.includes(x))] });
      else commit({ ...prefs, order: { ...prefs.order, [group]: next } });
    },
    reset: () => commit(EMPTY),
  };
}

/** Runs searchExtra for the query after `delay` ms, dropping stale answers. */
export function useExtraSearch(fn, query, min, delay) {
  const [state, setState] = useState({ q: '', sections: [], loading: false, error: false });
  const q = String(query || '').trim();
  useEffect(() => {
    if (!fn || q.length < min) { setState({ q: '', sections: [], loading: false, error: false }); return undefined; }
    setState((s) => ({ ...s, loading: true, error: false }));
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = setTimeout(() => {
      Promise.resolve()
        .then(() => fn(q, { signal: ctl?.signal }))
        .then((res) => {
          if (ctl?.signal.aborted) return;
          const sections = (Array.isArray(res) ? res : [])
            .filter((s) => s && Array.isArray(s.items) && s.items.length);
          setState({ q, sections, loading: false, error: false });
        })
        .catch(() => { if (!ctl?.signal.aborted) setState({ q, sections: [], loading: false, error: true }); });
    }, delay);
    return () => { clearTimeout(t); ctl?.abort(); };
  }, [fn, q, min, delay]);
  // Results for an older query are never shown (nor opened by Enter) while the new one runs.
  return state.q === q ? state : { q, sections: [], loading: !!fn && q.length >= min, error: false };
}

const typing = (el) => el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);

/**
 * Sidebar menu people can search, star favorites in, and rearrange. Takes the
 * same items as NavList (plus `keywords` for other names a page goes by, and
 * `text` when the label isn't a plain string) and remembers each person's
 * choices under `prefKey`. One per page: it owns the search shortcut.
 *   <SidebarLayout sidebar={
 *     <NavMenu prefKey="admin.menu" load={getUiPref} save={saveUiPref} value={tab} onChange={setTab} items={[
 *       { section: 'Sales', count: 6 },
 *       { value: 'leads', label: 'Leads', icon: <UsersIcon />, count: 5, keywords: 'prospects inquiries' },
 *     ]} />
 *   } />
 * ⌘K / Ctrl+K or "/" focuses the search (and opens the phone menu); Enter opens the first match.
 * With a CommandPalette on the page, ⌘K opens the palette instead (it lists these pages) and "/" stays here.
 * shortcut="/" makes it ⌘/ / Ctrl+/ only (any key works); shortcut={false} turns it off.
 * editing + onEditingChange drive edit mode from outside; editButton={false} drops the
 * built-in "Edit menu" button (Done / Reset menu still show while editing); hint={false}
 * drops the "Tip: star a page" line.
 * foldable folds a section under its heading; a folded one shows its pages' total
 * (foldTotal). foldSum="hot" makes that total count only the hot pages when any is
 * hot, so red always means urgent (the plain sum moves to the tooltip); an item
 * with foldCount: false stays out of it.
 * searchExtra(query, { signal }) → Promise<[{ section, items: [{ key, label, detail, href, onClick, icon }], more? }]>
 * adds record results (cars, trips…) under the page matches, fetched searchDelay ms (200)
 * after typing stops once the query has searchMin (2) characters; `more` is a
 * { label, href, onClick } "See all" link. ↑ / ↓ move through results, Esc clears.
 */
export function NavMenu({
  items, value, onChange, prefKey, load, save, label = 'Menu',
  placeholder = 'Search menu', favoritesLabel = 'Favorites', shortcut = true, className = '',
  editing: editingProp, onEditingChange, editButton = true, hint = true,
  searchExtra, searchMin = 2, searchDelay = 200,
  foldable = false, foldSum = 'all', currentLabel = 'current page', defaultFolded,
  look = 'list', favoritesIcon,
}) {
  const nav = useNavMenu(prefKey, { load, save, defaultFolded });
  // A CommandPalette on the page lists these pages and opens them through onChange.
  useProvidePages({ items, value, onChange, searchExtra, searchMin, searchDelay, label });
  const { rail } = useShell();
  // look="tree": big headings with their own icon that fold, plain indented
  // pages under them (no page icons), the current page in --mk-nav-accent.
  // The icon rail and search results look as before.
  const tree = look === 'tree' && !rail;
  const uid = useId();
  const [query, setQuery] = useState('');
  // Edit mode can be driven from outside (editing + onEditingChange), e.g. an
  // "Edit menu" link in the app's account footer with editButton={false}.
  const [editingOwn, setEditingOwn] = useState(false);
  const editing = editingProp ?? editingOwn;
  const setEditing = (on) => { if (editingProp === undefined) setEditingOwn(on); onEditingChange?.(on); };
  const [drag, setDrag] = useState(null); // { group, key, index }
  const [over, setOver] = useState(null); // { group, key, after }
  const inputRef = useRef(null);
  const navRef = useRef(null);

  // Asks SidebarLayout to slide its menu out (phone, hidden or icon rail), then
  // focuses the search box once it is visible (and focusable) on the next frame.
  const openSearch = () => {
    window.dispatchEvent(new Event(SHELL_OPEN_EVENT));
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select(); }, 30);
  };

  useEffect(() => {
    if (!shortcut) return undefined;
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing) return;
      const key = String(e.key || '').toLowerCase();
      const mod = (e.metaKey || e.ctrlKey) && !e.altKey;
      // true: ⌘K / Ctrl+K and a bare "/". A string: ⌘ or Ctrl plus that key only
      // (shortcut="/" → ⌘/), for an app whose own search already owns ⌘K and "/".
      let combo = typeof shortcut === 'string' ? mod && key === shortcut.toLowerCase() : mod && key === 'k';
      // A CommandPalette (or any useHotkeys table) bound to the same key takes it; "/" stays here.
      if (combo && hotkeyBound(`mod+${typeof shortcut === 'string' ? shortcut : 'k'}`, e.target)) combo = false;
      const slash = shortcut === true && key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(document.activeElement);
      if (!combo && !slash) return;
      e.preventDefault();
      openSearch();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut]);

  // Tree look: pages before the first section (Operations) stay at the top, above Favorites.
  const groups = useMemo(() => {
    const gs = arrangeNav(items, nav.prefs, { editing });
    return tree ? [...gs.filter((g) => g.key === ''), ...gs.filter((g) => g.key !== '')] : gs;
  }, [items, nav.prefs, editing, tree]);
  const hits = useMemo(() => searchNav(items, query), [items, query]);
  const searching = query.trim() !== '';
  const extra = useExtraSearch(searchExtra, query, searchMin, searchDelay);
  const extraCount = extra.sections.reduce((n, s) => n + s.items.length, 0);

  useEffect(() => { if (editing) setQuery(''); }, [editing]);

  const pick = (it, e) => {
    it.onClick?.(e);
    if (!it.onClick && onChange) onChange(it.value);
    if (searching) setQuery('');
  };

  const resultLinks = () => [...(navRef.current?.querySelectorAll('.mk-nav-item, .mk-nav-more') || [])];
  const onNavKey = (e) => {
    if (!searching) return;
    if (e.key === 'Escape') { e.preventDefault(); setQuery(''); inputRef.current?.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const links = resultLinks();
    const i = links.indexOf(document.activeElement);
    e.preventDefault();
    if (e.key === 'ArrowUp' && i <= 0) { inputRef.current?.focus(); return; }
    links[Math.min(links.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))]?.focus();
  };

  const extraRow = (sec, it, i) => {
    const Tag = it.href ? 'a' : 'button';
    return (
      <div key={`x:${sec}:${it.key ?? i}`} className="mk-nav-row">
        <Tag
          type={Tag === 'button' ? 'button' : undefined}
          href={it.href}
          className="mk-nav-item mk-nav-result"
          onClick={(e) => { it.onClick?.(e); setQuery(''); }}
        >
          {it.icon}
          <span className="mk-nav-label">
            {typeof it.label === 'string' ? highlight(it.label, query) : it.label}
            {it.detail && <span className="mk-nav-detail">{typeof it.detail === 'string' ? highlight(it.detail, query) : it.detail}</span>}
          </span>
        </Tag>
      </div>
    );
  };

  // After ↑ / ↓ the row re-renders elsewhere: keep focus on its arrow, or on
  // the other one when it just reached the end and its own is now disabled.
  const move = (group, keys, k, i, dir) => {
    nav.moveTo(group, keys, k, i + dir);
    requestAnimationFrame(() => {
      const root = navRef.current;
      if (!root) return;
      const grp = [...root.querySelectorAll('[data-nav-group]')].find((el) => el.dataset.navGroup === group);
      const sel = (d) => [...(grp?.querySelectorAll('[data-nav-move]') || [])].find((b) => b.dataset.navMove === `${k}|${d}`);
      const btn = sel(dir);
      (btn && !btn.disabled ? btn : sel(-dir))?.focus();
    });
  };

  const row = (it, group, i, keys) => {
    const k = keyOf(it);
    const page = isPage(it);
    const fav = page && nav.isFavorite(k);
    const hidden = page && nav.isHidden(k);
    const canEdit = editing && group != null && page;
    const text = textOf(it) || k;
    const via = searching && !matchesQuery(query, [textOf(it)]) && keywordsOf(it)
      ? keywordsOf(it).split(/\s+/).find((w) => matchesQuery(query, [w])) : null;
    // In edit mode the page is a plain label, so the whole row drags (Firefox
    // won't start a drag on a button, and a link would drag its URL).
    const Tag = canEdit ? 'span' : it.href ? 'a' : 'button';
    const isOver = over && over.group === group && over.key === k;
    const bare = tree && group != null && group !== '';
    const content = (
      <>
        {bare ? null : it.icon ?? (rail ? <span className="mk-nav-initials" aria-hidden>{text.slice(0, 2)}</span> : null)}
        <span className="mk-nav-label">
          {searching && typeof it.label === 'string' ? highlight(it.label, query) : it.label}
          {via && <span className="mk-nav-via"> · {highlight(via, query)}</span>}
        </span>
        <NavCount it={rail ? railCount(it) : it} />
      </>
    );
    return (
      <div
        key={k}
        className={cx(
          'mk-nav-row', hidden && 'mk-nav-row-hidden', canEdit && 'mk-nav-row-editable',
          drag && drag.group === group && drag.key === k && 'mk-nav-row-dragging',
          isOver && (over.after ? 'mk-nav-row-over-after' : 'mk-nav-row-over'),
        )}
        draggable={canEdit || undefined}
        onDragStart={canEdit ? (e) => {
          setDrag({ group, key: k, index: i });
          try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', text); } catch { /* no dataTransfer */ }
        } : undefined}
        onDragOver={canEdit && drag?.group === group ? (e) => {
          e.preventDefault();
          if (drag.key !== k) setOver({ group, key: k, after: i > drag.index });
        } : undefined}
        onDragLeave={canEdit ? (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); } : undefined}
        onDrop={canEdit && drag?.group === group ? (e) => {
          e.preventDefault();
          if (drag.key !== k) nav.moveTo(group, keys, drag.key, i);
          setDrag(null); setOver(null);
        } : undefined}
        onDragEnd={canEdit ? () => { setDrag(null); setOver(null); } : undefined}
      >
        {canEdit && <GripIcon className="mk-nav-grip" />}
        <Tag
          type={Tag === 'button' ? 'button' : undefined}
          href={Tag === 'a' ? it.href : undefined}
          className="mk-nav-item"
          title={rail ? text : undefined}
          aria-current={!canEdit && group !== FAV && it.value === value ? 'page' : undefined}
          onClick={canEdit ? undefined : (e) => pick(it, e)}
        >
          {content}
        </Tag>
        {canEdit && (
          <span className="mk-nav-tools">
            <Button variant="ghost" size="sm" className="mk-nav-tool" icon={ArrowUpIcon} label={`Move ${text} up`} data-nav-move={`${k}|-1`} disabled={i === 0} onClick={() => move(group, keys, k, i, -1)} />
            <Button variant="ghost" size="sm" className="mk-nav-tool" icon={ArrowDownIcon} label={`Move ${text} down`} data-nav-move={`${k}|1`} disabled={i === keys.length - 1} onClick={() => move(group, keys, k, i, 1)} />
            {group !== FAV && (
              <Button variant="ghost" size="sm" className="mk-nav-tool" icon={hidden ? EyeOffIcon : EyeIcon} aria-pressed={hidden} label={`Hide ${text}`} onClick={() => nav.toggleHidden(k)} />
            )}
          </span>
        )}
        {page && !editing && (
          <Button variant="ghost" size="sm" className="mk-nav-star" icon={StarIcon} aria-pressed={fav} label={`Favorite ${text}`} onClick={() => nav.toggleFavorite(k)} />
        )}
      </div>
    );
  };

  return (
    <div className={cx('mk-navmenu', editing && 'mk-navmenu-editing', rail && 'mk-navmenu-rail', tree && !searching && 'mk-navmenu-tree', className)}>
      {rail && <Button variant="ghost" size="sm" className="mk-navmenu-railsearch" icon={SearchIcon} label={placeholder} onClick={openSearch} />}
      <SearchInput
        ref={inputRef}
        className="mk-navmenu-search"
        value={query}
        onChange={setQuery}
        placeholder={placeholder}
        aria-label={placeholder}
        onKeyDown={(e) => {
          // A real click on the first result: follows a link, runs onClick or
          // onChange, and lets SidebarLayout close the phone menu.
          if (e.key === 'Enter' && (hits[0] || extraCount)) { e.preventDefault(); navRef.current?.querySelector('.mk-nav-item')?.click(); }
          else if (e.key === 'ArrowDown' && searching) { e.preventDefault(); resultLinks()[0]?.focus(); }
          else if (e.key === 'Escape' && searching) { e.preventDefault(); setQuery(''); }
        }}
      />
      <p className="mk-sr-only" role="status">
        {searching ? [hits.length === 1 ? '1 page' : `${hits.length} pages`, extraCount ? `${extraCount} more results` : ''].filter(Boolean).join(', ') : ''}
      </p>
      <nav ref={navRef} className="mk-nav" aria-label={label} onKeyDown={onNavKey}>
        {searching ? (
          <>
            {hits.length ? hits.map((it) => row(it, null, 0, []))
              : !extraCount && !extra.loading ? <p className="mk-nav-empty">{searchExtra ? 'Nothing matches' : 'No page matches'} “{query.trim()}”.</p> : null}
            {extra.sections.map((sec, si) => (
              <div key={`xs:${si}`} className="mk-nav-group" role="group" aria-label={typeof sec.section === 'string' ? sec.section : undefined}>
                <div className="mk-nav-section"><span>{sec.section}</span></div>
                {sec.items.map((it, i) => extraRow(si, it, i))}
                {sec.more && (sec.more.href
                  ? <a className="mk-nav-more" href={sec.more.href} onClick={(e) => { sec.more.onClick?.(e); setQuery(''); }}>{sec.more.label || 'See all'}</a>
                  : <button type="button" className="mk-nav-more" onClick={(e) => { sec.more.onClick?.(e); setQuery(''); }}>{sec.more.label || 'See all'}</button>)}
              </div>
            ))}
            {extra.loading && <p className="mk-nav-empty">Searching…</p>}
            {extra.error && <p className="mk-nav-empty">Couldn't search records. Try again.</p>}
          </>
        ) : groups.map((g, gi) => {
          const keys = g.items.filter(isPage).map(keyOf);
          const name = g.favorites ? favoritesLabel : g.section;
          const headed = g.favorites || g.section != null;
          // Foldable: the heading is a button. The section with the current page
          // stays open even when folded; the icon rail and Edit menu show everything.
          const canFold = foldable && headed && !editing && !rail;
          const folded = canFold && nav.isFolded(g.key);
          const holdsCurrent = !g.favorites && value != null && g.items.some((it) => it.value === value);
          const open = !folded || holdsCurrent;
          const sum = folded && !holdsCurrent && (g.count == null || g.count === '') ? foldTotal(g.items, { hot: foldSum === 'hot' }) : null;
          const listId = `${uid}-grp${gi}`;
          const headIcon = tree ? (g.favorites ? (favoritesIcon ?? <StarIcon />) : g.icon) : null;
          const headCls = cx('mk-nav-section', tree && holdsCurrent && 'mk-nav-section-current');
          return (
            <div key={`g:${g.key}`} data-nav-group={g.key} className={cx('mk-nav-group', folded && !open && 'mk-nav-group-folded', !headed && 'mk-nav-group-top')} role="group" aria-label={typeof name === 'string' ? name : undefined}>
              {headed && (canFold ? (
                <button type="button" className={cx(headCls, 'mk-nav-fold')} aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => nav.toggleFolded(g.key)}>
                  <ChevronDownIcon className="mk-nav-fold-icon" />
                  {headIcon}
                  <span>{name}</span>
                  {folded && holdsCurrent && <span className="mk-nav-fold-note">{currentLabel}</span>}
                  {g.count != null && g.count !== '' ? <span className="mk-tabular">{g.count}</span>
                    : sum && sum.total > 0 ? <span className={cx('mk-nav-fold-total mk-tabular', sum.hot && 'mk-nav-fold-total-hot')} title={sum.all != null && sum.all !== sum.total ? `${sum.total} urgent, ${sum.all} in all` : undefined}>{sum.total}</span> : null}
                </button>
              ) : (
                <div className={headCls}>
                  {headIcon}
                  <span>{name}</span>
                  {g.count != null && g.count !== '' && <span className="mk-tabular">{g.count}</span>}
                </div>
              ))}
              {open && <div id={canFold ? listId : undefined} className="mk-nav-group-items">{g.items.map((it) => row(it, g.key, keys.indexOf(keyOf(it)), keys))}</div>}
            </div>
          );
        })}
        {hint && !searching && !editing && !nav.prefs.fav.length && (
          <p className="mk-nav-hint">Tip: star a page to pin it to the top.</p>
        )}
      </nav>
      {(editing || editButton) && <div className="mk-navmenu-edit">
        {editing ? (
          <>
            <Button size="sm" onClick={() => setEditing(false)}>Done</Button>
            <Button variant="ghost" size="sm" onClick={nav.reset}>Reset menu</Button>
            <p className="mk-nav-hint">Drag, or use the arrows, to move a page within its group. The eye hides a page; search still finds it.</p>
          </>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>Edit menu</Button>
        )}
      </div>}
    </div>
  );
}
