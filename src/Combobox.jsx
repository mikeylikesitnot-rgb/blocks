import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cx } from './cx.js';
import { Popover } from './Popover.jsx';
import { ChevronDownIcon, PlusIcon, SpinnerIcon, XIcon } from './icons.jsx';
import { fuzzyItem } from './fuzzy.js';
import { markRanges } from './highlight.jsx';

/*
 * Shared by Combobox and ChipInput: options filtered on the device or fetched
 * from the server, and the list they open in.
 * An option: { value, label, detail?, icon?, keywords?, disabled? }.
 */

export const labelOf = (o) => (o == null ? '' : o.label != null ? String(o.label) : String(o.value ?? ''));
export const same = (a, b) => a != null && b != null && String(a) === String(b);

/**
 * Options for `query`: `options` filtered fuzzily (the first `limit` when the
 * query is empty), or `search(q, { signal })` after a `delay` ms pause once the
 * query has `min` characters. An older answer never replaces a newer one.
 * → { items: [{ ...option, ranges }], loading, error, q }
 */
export function useOptionSearch({ options, search, query, active = true, min = 1, delay = 200, limit = 50, exclude }) {
  const q = String(query || '').trim();
  const [remote, setRemote] = useState({ q: null, items: [], error: false });
  const want = active && !!search && q.length >= min;
  // The latest search function, so an inline arrow doesn't refetch on every render.
  const searchRef = useRef(search);
  searchRef.current = search;
  useEffect(() => {
    if (!want) return undefined;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = setTimeout(() => {
      Promise.resolve()
        .then(() => searchRef.current(q, { signal: ctl?.signal }))
        .then((res) => { if (!ctl?.signal.aborted) setRemote({ q, items: Array.isArray(res) ? res.filter(Boolean) : [], error: false }); })
        .catch(() => { if (!ctl?.signal.aborted) setRemote({ q, items: [], error: true }); });
    }, delay);
    return () => { clearTimeout(t); ctl?.abort(); };
  }, [want, q, delay]);

  return useMemo(() => {
    const skip = exclude ? (o) => exclude.some((v) => same(v, o.value)) : () => false;
    if (search) {
      if (!want) return { items: [], loading: false, error: false, q };
      if (remote.q !== q) return { items: [], loading: true, error: false, q };
      // The server already chose; marks still show what matched.
      const items = remote.items.filter((o) => !skip(o)).slice(0, limit).map((o) => ({ ...o, ranges: fuzzyItem(q, labelOf(o), o.keywords)?.ranges || [] }));
      return { items, loading: false, error: remote.error, q };
    }
    const list = (options || []).filter((o) => o && !skip(o));
    if (!q) return { items: list.slice(0, limit), loading: false, error: false, q };
    const scored = [];
    list.forEach((o, i) => {
      const m = fuzzyItem(q, labelOf(o), [o.keywords, o.detail].filter(Boolean).join(' '));
      if (m) scored.push({ ...o, ranges: m.ranges, score: m.score, i });
    });
    scored.sort((a, b) => b.score - a.score || a.i - b.i);
    return { items: scored.slice(0, limit), loading: false, error: false, q };
  }, [options, search, want, remote, q, limit, exclude]);
}

const marked = markRanges;

/** Rows for the list: the found options, then an Add "X" row when `create` says so. */
export function optionRows(found, { createText, createLabel }) {
  const rows = found.items.map((o, i) => ({ kind: 'option', key: `o${i}:${o.value}`, option: o }));
  if (createText) rows.push({ kind: 'create', key: 'create', text: createText, label: createLabel(createText) });
  return rows;
}

/** The listbox in its Popover. */
export function OptionList({ anchorRef, open, onClose, listId, rows, active, setActive, onPick, found, creating, createError, emptyText, optId, selected }) {
  const box = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => { if (open && anchorRef.current) setWidth(anchorRef.current.getBoundingClientRect().width); }, [open, anchorRef]);
  useEffect(() => {
    if (!open || active < 0) return;
    box.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active]);
  const status = found.loading ? 'Searching…' : found.error ? 'Couldn’t load options' : !rows.length ? emptyText : '';
  return (
    <Popover anchorRef={anchorRef} open={open} onClose={(why) => { onClose(why); return false; }} placement="bottom-start" boxRef={box}
      className="mk-combobox-pop" style={width ? { minWidth: width } : undefined} onMouseDown={(e) => e.preventDefault()}>
      <div id={listId} role="listbox" className="mk-combobox-list" aria-label="Options">
        {rows.map((r, i) => (
          <div
            key={r.key}
            id={optId(i)}
            data-i={i}
            role="option"
            aria-selected={i === active}
            aria-disabled={(r.kind === 'option' && r.option.disabled) || (r.kind === 'create' && creating) || undefined}
            className={cx('mk-combobox-option', i === active && 'mk-combobox-option-active', r.kind === 'create' && 'mk-combobox-create',
              r.kind === 'option' && r.option.disabled && 'mk-combobox-option-disabled', r.kind === 'option' && selected?.(r.option) && 'mk-combobox-option-selected')}
            onMouseMove={() => { if (i !== active) setActive(i); }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(r)}
          >
            {r.kind === 'create' ? (
              <>
                <span className="mk-combobox-icon" aria-hidden>{creating ? <SpinnerIcon /> : <PlusIcon />}</span>
                <span className="mk-combobox-label">{r.label}</span>
              </>
            ) : (
              <>
                {r.option.icon && <span className="mk-combobox-icon" aria-hidden>{r.option.icon}</span>}
                <span className="mk-combobox-label">{marked(labelOf(r.option), r.option.ranges)}</span>
                {r.option.detail && <span className="mk-combobox-detail">{r.option.detail}</span>}
              </>
            )}
          </div>
        ))}
      </div>
      <div className={cx('mk-combobox-status', !(status || createError) && 'mk-sr-only')} role="status">
        {found.loading && <SpinnerIcon />}{createError || status}
      </div>
    </Popover>
  );
}

/** Keeps the latest value without re-running effects. */
function useLatest(v) { const r = useRef(v); r.current = v; return r; }

/**
 * A text box that filters a list as you type and picks one option.
 *   <Field label="Customer"><Combobox value={id} onChange={(v, opt) => setId(v)} search={findCustomers}
 *     onCreate={async (name) => api.createCustomer({ name })} /></Field>
 *   <Combobox options={[{ value: 'red', label: 'Red' }]} value={c} onChange={setC} />
 * - `options` are filtered on the device (fuzzy, matches marked; the first `limit`, 50, before you type);
 *   `search(q, { signal })` asks the server after `searchDelay` ms (200) once there are `searchMin` (1) characters.
 * - The value is the picked option's value; onChange(value, option), (null, null) when cleared. Leaving
 *   without picking puts the picked label back; clearing the text and leaving clears the value.
 * - With `search`, pass `selected` (the option for the current value) so its label shows before a search.
 * - `onCreate(text)` adds an Add "X" row when nothing matches exactly; it may be async and returns the
 *   new option, which is then picked. A thrown error shows under the list (while you are in the box) and the text stays.
 * - `name` submits the value (a hidden input), not the label.
 * Keys: ↓ / Alt+↓ open, ↑ ↓ move, Enter picks, Esc closes (again: clears the text), Tab leaves.
 * Works inside Field (label, hint and error wire to the text box).
 */
export function Combobox({
  value, onChange, options, search, selected: selectedProp, onCreate, createLabel = (t) => `Add “${t}”`,
  searchDelay = 200, searchMin = 1, limit = 50, placeholder, disabled = false, clearable = true,
  emptyText = 'No matches', id, name, className = '', inputRef, autoFocus,
  'aria-describedby': describedBy, 'aria-invalid': invalid, 'aria-label': ariaLabel, 'aria-labelledby': labelledBy,
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const optId = (i) => `${uid}-o${i}`;
  const wrap = useRef(null);
  const ownInput = useRef(null);
  const input = inputRef || ownInput;
  const [picked, setPicked] = useState(null);
  const selected = (options || []).find((o) => o && same(o.value, value))
    ?? (selectedProp && same(selectedProp.value, value) ? selectedProp : null)
    ?? (picked && same(picked.value, value) ? picked : null);
  const shownLabel = value == null || value === '' ? '' : selected ? labelOf(selected) : String(value);

  const [text, setText] = useState(shownLabel);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  useEffect(() => { if (!editing) setText(shownLabel); }, [shownLabel, editing]);
  // A value set from outside ends any edit in progress.
  const lastValue = useRef(value);
  useEffect(() => { if (!same(lastValue.current, value) && lastValue.current !== value) setEditing(false); lastValue.current = value; }, [value]);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []); // StrictMode mounts twice
  const seq = useRef(0);

  const query = editing ? text : '';
  const found = useOptionSearch({ options, search, query, active: open, min: searchMin, delay: searchDelay, limit });
  const q = query.trim();
  const exact = found.items.some((o) => labelOf(o).trim().toLowerCase() === q.toLowerCase());
  const createText = onCreate && q && !exact && !found.loading ? q : '';
  const rows = optionRows(found, { createText, createLabel });
  const at = rows.length ? Math.min(Math.max(active, 0), rows.length - 1) : -1;
  // The active row follows the list: the selected option when it opens, else the first.
  useEffect(() => {
    if (!open) return;
    const i = editing ? 0 : rows.findIndex((r) => r.kind === 'option' && same(r.option.value, value));
    setActive(i >= 0 ? i : 0);
  }, [open, q, found.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const onChangeRef = useLatest(onChange);
  const pickOption = (o) => {
    if (!o || o.disabled) return;
    seq.current += 1;
    setPicked(o);
    setEditing(false);
    setText(labelOf(o));
    setOpen(false);
    setCreateError('');
    onChangeRef.current?.(o.value, o);
  };
  const create = async (t) => {
    if (creating) return;
    setCreating(true);
    setCreateError('');
    const mine = ++seq.current;
    try {
      const o = await onCreate(t);
      // Unmounted, or the person picked or cleared something meanwhile: don't overwrite that.
      if (live.current && mine === seq.current && o && o.value != null) pickOption(o);
    } catch (err) {
      if (live.current && mine === seq.current) setCreateError(err?.message ? `Couldn’t add: ${err.message}` : 'Couldn’t add it');
    } finally {
      if (live.current) setCreating(false);
    }
  };
  const pick = (r) => {
    if (!r) return;
    if (r.kind === 'create') create(r.text);
    else pickOption(r.option);
  };
  const clear = () => {
    seq.current += 1;
    setEditing(false);
    setText('');
    setPicked(null);
    setOpen(false);
    onChangeRef.current?.(null, null);
  };
  const leave = () => {
    setOpen(false);
    setCreateError('');
    if (!editing) return;
    if (!text.trim() && value != null && value !== '') clear();
    else { setEditing(false); setText(shownLabel); }
  };

  const onKeyDown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const n = rows.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (n && !e.altKey) setActive((at + 1) % n);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (n) setActive((at - 1 + n) % n);
    } else if (e.key === 'Enter') {
      // While a search runs, Enter waits rather than submitting the form with the old value.
      if (open && at >= 0) { e.preventDefault(); pick(rows[at]); }
      else if (open && found.loading) e.preventDefault();
    } else if (e.key === 'Escape') {
      // An open list is closed by its Popover (capture phase) before this runs.
      if (open) return;
      if (editing && text !== shownLabel) { e.preventDefault(); setEditing(false); setText(shownLabel); }
      else if (text) { e.preventDefault(); setEditing(true); setText(''); }
    } else if (e.key === 'Tab') {
      if (open) setOpen(false);
    }
  };

  return (
    <div
      ref={wrap}
      className={cx('mk-combobox', disabled && 'mk-combobox-disabled', className)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && !e.relatedTarget?.closest?.('.mk-combobox-pop')) leave(); }}
    >
      <input
        ref={input}
        id={id}
        type="text"
        className="mk-input mk-combobox-input"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && at >= 0 ? optId(at) : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        value={text}
        onChange={(e) => { setText(e.target.value); setEditing(true); setOpen(true); setCreateError(''); }}
        onKeyDown={onKeyDown}
        onClick={() => { if (!open && !disabled) setOpen(true); }}
      />
      {clearable && shownLabel && !disabled ? (
        <button type="button" tabIndex={-1} className="mk-combobox-clear" aria-label={`Clear ${shownLabel}`} onMouseDown={(e) => e.preventDefault()} onClick={() => { clear(); input.current?.focus(); }}>
          <XIcon />
        </button>
      ) : (
        <ChevronDownIcon className="mk-combobox-chevron" aria-hidden />
      )}
      {name && <input type="hidden" name={name} value={value == null ? '' : String(value)} />}
      <OptionList
        anchorRef={wrap} open={open && !disabled} onClose={() => setOpen(false)} listId={listId} rows={rows} active={at} setActive={setActive}
        onPick={pick} found={found} creating={creating} createError={createError} emptyText={search && !q ? 'Type to search' : emptyText} optId={optId}
        selected={(o) => same(o.value, value)}
      />
    </div>
  );
}
Combobox.mkField = true;
