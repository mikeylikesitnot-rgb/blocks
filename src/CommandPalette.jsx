import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cx } from './cx.js';
import { Modal } from './Overlay.jsx';
import { SearchInput } from './Inputs.jsx';
import { ChevronLeftIcon, ChevronRightIcon, SpinnerIcon } from './icons.jsx';
import { fuzzyItem } from './fuzzy.js';
import { formatKeys, isMac, matchChord, parseKeys, useHotkeys, useHotkeyTable } from './hotkeys.js';
import { usePageSource, currentPageSource } from './paletteSources.js';
import { useExtraSearch } from './NavMenu.jsx';
import { readPref, writePref } from './prefs.js';

export const PALETTE_OPEN_EVENT = 'mk:palette-open';
/** Opens the CommandPalette on the page (from a button, a menu item…). */
export function openCommandPalette() { window.dispatchEvent(new Event(PALETTE_OPEN_EVENT)); }

const textOf = (it) => (it.text != null ? String(it.text) : typeof it.label === 'string' ? it.label : '');

/** Marks the matched pieces of `text`. */
function marked(text, ranges) {
  if (!ranges?.length) return text;
  const out = [];
  let at = 0;
  ranges.forEach(([a, b], i) => {
    if (a > at) out.push(text.slice(at, a));
    out.push(<mark key={i} className="mk-mark">{text.slice(a, b)}</mark>);
    at = b;
  });
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const run = (fn) => setTimeout(() => fn?.(), 0);
const go = (href) => { if (href) window.location.assign(href); };

/** NavMenu-style items → page rows (each section becomes the row's detail). */
function pageRows(items, pick) {
  const rows = [];
  let section = null;
  const seen = new Set();
  for (const it of items || []) {
    if (!it) continue;
    if (it.section != null) { section = it.section; continue; }
    const text = textOf(it);
    if (!text || it.disabled) continue;
    const id = `page:${it.value != null ? it.value : it.href || text}`;
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({ id, text, keywords: it.keywords, icon: it.icon, detail: section || undefined, group: 'Pages', run: () => pick(it) });
  }
  return rows;
}

/** commands → rows; children (an array, or a function returning one) open as a page. */
function commandRows(list, prefix = 'cmd:', parent, parentGroup) {
  return (list || []).filter((c) => c && !c.hidden).map((c) => {
    const text = textOf(c);
    const id = `${prefix}${c.id ?? (c.group ? `${c.group}\u0001${text}` : text)}`;
    return {
      id, text, keywords: c.keywords, icon: c.icon, group: c.group || parentGroup || 'Commands', disabled: !!c.disabled,
      detail: c.detail ?? parent, keys: c.keys ? formatKeys(c.keys) : c.shortcut, items: c.items, recent: c.recent,
      run: c.run || c.onClick || (c.href ? () => go(c.href) : undefined),
    };
  });
}
/** Commands at any depth (array children) that name keys, as useHotkeys entries. */
function keyedCommands(list, parentGroup, out = [], depth = 0) {
  for (const c of list || []) {
    if (!c || c.hidden || c.disabled) continue;
    const group = c.group || parentGroup || 'Commands';
    const runIt = c.run || c.onClick || (c.href ? () => go(c.href) : null);
    if (c.keys && runIt) out.push({ keys: c.keys, label: textOf(c), group, palette: false, run: runIt });
    if (Array.isArray(c.items) && depth < 4) keyedCommands(c.items, group, out, depth + 1);
  }
  return out;
}
const childrenOf = (row) => (typeof row.items === 'function' ? row.items() : row.items) || [];

/** Every row reachable without a function call: top level plus array children. */
function deepRows(rows, depth = 0) {
  const out = [];
  for (const r of rows) {
    out.push(r);
    if (Array.isArray(r.items) && depth < 4) out.push(...deepRows(commandRows(r.items, `${r.id}/`, r.text, r.group), depth + 1));
  }
  return out;
}

/**
 * ⌘K / Ctrl+K search over the app's pages, commands and records.
 *   <CommandPalette commands={[
 *     { label: 'New lead', group: 'Create', keys: 'n l', run: newLead },
 *     { label: 'Theme', items: [{ label: 'Light', run: () => setTheme('light') }, { label: 'Dark', run: () => setTheme('dark') }] },
 *   ]} />
 * - Pages come from the NavMenu on the page (picked through its onChange), or
 *   from `pages` (NavMenu-style items) with `onPage(value)`.
 * - A command's `keys` work from anywhere on the page (and show in ShortcutSheet).
 * - Every labelled useHotkeys entry shows as a command with its key; set
 *   `palette: false` on one to leave it out.
 * - Record results: `searchExtra` (same shape as NavMenu's), else the NavMenu's own.
 * - A command with `items` opens a page of its own; Backspace in the empty box
 *   or the back button goes up. Children in an array are also found from the top.
 * - With the box empty it shows the last `recentMax` (5) picks, saved under `recentKey`.
 * Matching is fuzzy: "inv rep" finds "Inventory report"; matched letters are marked.
 * Opens on `hotkey` ('mod+k'; false for none), on openCommandPalette(), or `open`
 * with `onOpenChange`. On phones it fills the screen.
 */
export function CommandPalette({
  open: openProp, onOpenChange, commands, pages, onPage, searchExtra, searchMin, searchDelay,
  hotkey = 'mod+k', recentKey = 'mk.palette.recent', recentMax = 5,
  placeholder = 'Search pages and commands', title = 'Search', emptyText = 'Nothing matches', className = '',
}) {
  const [openOwn, setOpenOwn] = useState(false);
  const open = openProp ?? openOwn;
  const openRef = useRef(open);
  openRef.current = open;
  const setOpen = (v) => { if (openProp === undefined) setOpenOwn(v); onOpenChange?.(v); };
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;

  // ⌘K, plus every top-level command that names keys (they run from anywhere and show in the ShortcutSheet).
  useHotkeys([
    ...(hotkey ? [{ keys: hotkey, label: 'Search pages and commands', group: 'General', palette: false, repeat: false, run: () => setOpenRef.current(!openRef.current) }] : []),
    ...keyedCommands(commands),
  ]);
  useEffect(() => {
    const on = () => setOpenRef.current(true);
    window.addEventListener(PALETTE_OPEN_EVENT, on);
    return () => window.removeEventListener(PALETTE_OPEN_EVENT, on);
  }, []);

  const [query, setQuery] = useState('');
  const [stack, setStack] = useState([]); // [{ title, rows }]
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState([]);
  useEffect(() => {
    if (!open) return;
    setQuery(''); setStack([]); setActive(0);
    const saved = readPref(recentKey);
    setRecent(Array.isArray(saved?.ids) ? saved.ids.filter((x) => typeof x === 'string') : []);
  }, [open, recentKey]);

  const source = usePageSource();
  const table = useHotkeyTable();
  const extraFn = searchExtra ?? (pages ? undefined : source?.searchExtra);
  const q = query.trim();
  const extra = useExtraSearch(open && !stack.length ? extraFn : undefined, query, searchMin ?? source?.searchMin ?? 2, searchDelay ?? source?.searchDelay ?? 200);

  const pickPage = (it) => {
    const src = pages ? { onChange: onPage } : currentPageSource();
    if (it.onClick) { it.onClick(); return; }
    if (it.value != null && src?.onChange) src.onChange(it.value);
    if (it.href && (!src?.onChange || it.value == null || String(it.href).startsWith('#'))) go(it.href);
  };

  // Top-level rows: the app's commands, its hotkey table, then its pages.
  const top = useMemo(() => {
    const cmds = commandRows(commands);
    const have = new Set(cmds.map((r) => `${r.group}\u0001${r.text}`));
    const keyed = table
      .filter((en) => en.label && en.run && en.palette !== false && !en.hidden && !en.disabled)
      .map((en) => ({
        id: `key:${en.id ?? en.label}`, text: String(en.label), keywords: en.keywords, icon: en.icon,
        group: en.group || 'Commands', keys: en.keys.length ? formatKeys(en.keys) : undefined, run: () => en.run(),
      }))
      .filter((r) => !have.has(`${r.group}\u0001${r.text}`));
    return [...cmds, ...keyed, ...pageRows(pages ?? source?.items, pickPage)];
    // pickPage reads its sources at pick time.
  }, [commands, table, pages, source]);

  const level = stack.length ? stack[stack.length - 1] : null;

  // [{ name, rows: [{ ...row, ranges }] }]
  const groups = useMemo(() => {
    const base = level ? level.rows : top;
    if (!q) {
      const out = [];
      if (!level && recent.length) {
        const all = new Map(deepRows(top).map((r) => [r.id, r]));
        const rows = recent.map((id) => all.get(id)).filter(Boolean).slice(0, recentMax);
        if (rows.length) out.push({ name: 'Recent', rows: rows.map((r) => ({ ...r, id: `recent:${r.id}`, recentOf: r.id })) });
      }
      const by = new Map();
      for (const r of base) { const g = level ? '' : r.group; if (!by.has(g)) by.set(g, []); by.get(g).push(r); }
      for (const [name, rows] of by) out.push({ name, rows });
      return out;
    }
    const scored = [];
    for (const r of level ? base : deepRows(base)) {
      const m = fuzzyItem(q, r.text, r.keywords);
      if (m) scored.push({ ...r, ranges: m.ranges, score: m.score });
    }
    scored.sort((a, b) => b.score - a.score);
    const by = new Map();
    for (const r of scored) { const g = level ? '' : r.group; if (!by.has(g)) by.set(g, []); by.get(g).push(r); }
    return [...by].map(([name, rows]) => ({ name, rows }));
  }, [top, level, q, recent, recentMax]);

  const extraGroups = useMemo(() => extra.sections.map((s, si) => ({
    name: s.section || 'Results',
    rows: [
      ...s.items.map((it, i) => ({
        id: `extra:${si}:${it.key ?? i}`, text: textOf(it) || String(it.label ?? ''), node: typeof it.label === 'string' ? null : it.label,
        detail: it.detail, icon: it.icon, recent: false, run: it.onClick || (() => go(it.href)),
      })),
      ...(s.more ? [{ id: `extra:${si}:more`, text: s.more.label || 'See all', recent: false, more: true, run: s.more.onClick || (() => go(s.more.href)) }] : []),
    ],
  })), [extra.sections]);

  const shown = [...groups, ...extraGroups];
  const flat = shown.flatMap((g) => g.rows);
  const at = flat.length ? Math.min(active, flat.length - 1) : -1;
  const uid = useId();
  const optId = (i) => `${uid}-o${i}`;
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const refocus = () => setTimeout(() => inputRef.current?.focus(), 0);
  useEffect(() => { setActive(0); }, [q, stack.length]);
  useEffect(() => {
    if (at < 0) return;
    const el = listRef.current?.querySelector(`[data-i="${at}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [at]);

  const close = () => setOpen(false);
  const remember = (id) => {
    const ids = [id, ...recent.filter((x) => x !== id)].slice(0, Math.max(recentMax, 1) * 2);
    setRecent(ids);
    writePref(recentKey, { ids });
  };
  const pick = (row) => {
    if (!row || row.disabled) return;
    if (row.items) {
      const parentId = row.recentOf || row.id;
      setStack((s) => [...s, { title: row.text, rows: commandRows(childrenOf(row), `${parentId}/`, undefined, row.group) }]);
      setQuery('');
      refocus();
      return;
    }
    if (row.recent !== false && recentMax > 0) remember(row.recentOf || row.id);
    close();
    run(row.run);
  };
  const back = () => { setStack((s) => s.slice(0, -1)); setQuery(''); refocus(); };

  // The palette's own key closes it again (window keys skip open dialogs).
  const closeChord = hotkey ? parseKeys(hotkey).find((q1) => q1.length === 1)?.[0] : null;
  const onKeyDown = (e) => {
    const n = flat.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (n) setActive((at + 1) % n); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) setActive((at - 1 + n) % n); }
    else if (e.key === 'PageDown') { e.preventDefault(); if (n) setActive(Math.min(n - 1, at + 8)); }
    else if (e.key === 'PageUp') { e.preventDefault(); if (n) setActive(Math.max(0, at - 8)); }
    else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); pick(flat[at]); }
    else if (e.key === 'Backspace' && !query && stack.length) { e.preventDefault(); back(); }
    else if (e.key === 'Escape' && !query && stack.length) { e.preventDefault(); e.stopPropagation(); back(); }
    else if (closeChord && matchChord(e, closeChord, isMac())) { e.preventDefault(); if (!e.repeat) close(); }
  };

  let i = -1;
  return (
    <Modal open={open} onClose={close} title={title} size="lg" className={cx('mk-palette', className)}>
      <div className="mk-palette-search">
        {level && (
          <button type="button" className="mk-palette-back" onClick={back} aria-label={`Back from ${level.title}`}>
            <ChevronLeftIcon /><span>{level.title}</span>
          </button>
        )}
        <SearchInput
          ref={inputRef}
          value={query}
          onChange={setQuery}
          onKeyDown={onKeyDown}
          placeholder={level ? `Search ${level.title}` : placeholder}
          role="combobox"
          aria-expanded="true"
          aria-controls={`${uid}-list`}
          aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? optId(at) : undefined}
          autoComplete="off"
          spellCheck={false}
          className="mk-palette-input"
        />
      </div>
      <div ref={listRef} id={`${uid}-list`} role="listbox" aria-label={level ? level.title : 'Results'} className="mk-palette-list">
        {shown.map((g, gi) => (
          <div key={`${g.name}-${gi}`} role="group" aria-labelledby={g.name ? `${uid}-g${gi}` : undefined} className="mk-palette-group">
            {g.name && <div id={`${uid}-g${gi}`} className="mk-palette-heading" role="presentation">{g.name}</div>}
            {g.rows.map((r) => {
              i += 1;
              const idx = i;
              return (
                <div
                  key={r.id}
                  id={optId(idx)}
                  data-i={idx}
                  role="option"
                  aria-selected={idx === at}
                  aria-disabled={r.disabled || undefined}
                  className={cx('mk-palette-item', idx === at && 'mk-palette-item-active', r.disabled && 'mk-palette-item-disabled', r.more && 'mk-palette-more')}
                  onMouseMove={() => { if (idx !== at) setActive(idx); }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(r)}
                >
                  {r.icon && <span className="mk-palette-icon" aria-hidden>{r.icon}</span>}
                  <span className="mk-palette-label">{r.node ?? marked(r.text, r.ranges)}</span>
                  {r.detail && <span className="mk-palette-detail">{r.detail}</span>}
                  {r.keys && <kbd className="mk-palette-keys">{r.keys}</kbd>}
                  {r.items && <ChevronRightIcon className="mk-palette-more-icon" aria-hidden />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="mk-palette-status-area" role="status">
        {extra.loading && <div className="mk-palette-status"><SpinnerIcon /> Searching…</div>}
        {extra.error && <div className="mk-palette-status">Couldn’t search records</div>}
        {!flat.length && !extra.loading && (
          <p className="mk-palette-empty">{q ? <>{emptyText} “{q}”</> : 'Nothing here yet'}</p>
        )}
      </div>
      <div className="mk-palette-foot" aria-hidden>
        <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
        <span><kbd>Enter</kbd> open</span>
        {level ? <span><kbd>Backspace</kbd> back</span> : null}
        <span><kbd>Esc</kbd> close</span>
      </div>
    </Modal>
  );
}
