import { useEffect, useId, useRef, useState } from 'react';
import { cx } from './cx.js';
import { XIcon } from './icons.jsx';
import { OptionList, optionRows, useOptionSearch } from './Combobox.jsx';

const labelOf = (o) => (o == null ? '' : o.label != null ? String(o.label) : String(o.value ?? ''));
const same = (a, b) => a != null && b != null && String(a) === String(b);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Several values as removable chips in one box: labels, recipients, tags.
 *   <Field label="To"><ChipInput value={to} onChange={setTo} search={findPeople}
 *     validate={(t) => (/^[^\s@]+@[^\s@]+$/.test(t) ? null : 'Not an email address')} /></Field>
 *   <ChipInput options={LABELS} value={labels} onChange={setLabels} onCreate={(t) => api.addLabel(t)} />
 * - Chips come from picked options, or from typed text when `allowText` (on by default when there
 *   are no options and no search, or when `validate` is given). validate(text) returns an error
 *   message, or nothing when the text is fine; `toValue(text)` turns good text into the value (trimmed).
 * - Comma, semicolon (`separators`), Enter, Tab with text in the box and a pasted list make chips;
 *   text that fails stays in the box with its error. Duplicates are skipped; `max` caps the count.
 * - Backspace in the empty box marks the last chip, a second removes it; ← → move between chips.
 * - onChange(values, options): options are the known options for each value (null for free text).
 * - `options`, `search`, `onCreate` and the list work as in Combobox; picked values leave the list.
 */
export function ChipInput({
  value = [], onChange, options, search, onCreate, createLabel = (t) => `Add “${t}”`, selected: selectedProp,
  validate, toValue = (t) => t.trim(), allowText, separators = [',', ';'], max = Infinity,
  searchDelay = 200, searchMin = 1, limit = 50, placeholder, disabled = false, emptyText = 'No matches',
  id, className = '', inputRef,
  'aria-describedby': describedBy, 'aria-invalid': invalid, 'aria-label': ariaLabel, 'aria-labelledby': labelledBy,
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const errId = `${uid}-err`;
  const optId = (i) => `${uid}-o${i}`;
  const wrap = useRef(null);
  const ownInput = useRef(null);
  const input = inputRef || ownInput;
  const known = useRef(new Map()); // value → option, for picked options a search returned
  for (const o of selectedProp || []) if (o) known.current.set(String(o.value), o);
  const optionFor = (v) => (options || []).find((o) => o && same(o.value, v)) || known.current.get(String(v)) || null;
  const textOk = allowText ?? (!!validate || (!options && !search));

  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [armed, setArmed] = useState(-1); // index of the chip Backspace will remove
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const values = Array.isArray(value) ? value : [];
  const full = values.length >= max;

  const found = useOptionSearch({ options, search, query: text, active: open && !full, min: searchMin, delay: searchDelay, limit, exclude: values });
  const q = text.trim();
  const exact = found.items.some((o) => labelOf(o).trim().toLowerCase() === q.toLowerCase());
  const createText = onCreate && q && !exact && !found.loading ? q : '';
  const rows = full ? [] : optionRows(found, { createText, createLabel });
  const at = rows.length ? Math.min(active, rows.length - 1) : -1;
  useEffect(() => { setActive(0); }, [q, found.loading]);
  useEffect(() => { if (armed >= values.length) setArmed(-1); }, [armed, values.length]);

  const emit = (next) => onChange?.(next, next.map(optionFor));
  const add = (list) => {
    const next = [...values];
    for (const { v, o } of list) {
      if (next.length >= max) break;
      if (o) known.current.set(String(v), o);
      if (!next.some((x) => same(x, v))) next.push(v);
    }
    if (next.length !== values.length) {
      emit(next);
      setSaid(`Added ${list.map(({ v, o }) => (o ? labelOf(o) : String(v))).join(', ')}`);
    }
  };
  const remove = (i) => {
    const v = values[i];
    if (v === undefined) return;
    const next = values.filter((_, j) => j !== i);
    emit(next);
    setSaid(`Removed ${labelOf(optionFor(v)) || String(v)}`);
  };

  /** Turns typed pieces into chips; returns the pieces that failed (kept in the box). */
  const commitText = (raw) => {
    const parts = splitText(raw, separators);
    const good = [];
    const bad = [];
    let firstError = '';
    for (const part of parts) {
      // Typed text that names an option exactly picks it.
      const match = [...(options || []), ...found.items].find((o) => o && !o.disabled && labelOf(o).trim().toLowerCase() === part.toLowerCase());
      if (match) { good.push({ v: match.value, o: match }); continue; }
      if (!textOk) { bad.push(part); firstError ||= 'Pick one from the list'; continue; }
      const msg = validate?.(part);
      if (msg) { bad.push(part); firstError ||= String(msg); continue; }
      good.push({ v: toValue(part), o: null });
    }
    if (good.length) add(good);
    setError(bad.length ? firstError : '');
    return bad;
  };

  const pickOption = (o) => {
    if (!o || o.disabled) return;
    add([{ v: o.value, o }]);
    setText('');
    setError('');
    setCreateError('');
    setOpen(!!options && values.length + 1 < max);
  };
  const create = async (t) => {
    if (creating) return;
    setCreating(true);
    setCreateError('');
    try {
      const o = await onCreate(t);
      if (o && o.value != null) pickOption(o);
    } catch (err) {
      setCreateError(err?.message ? `Couldn’t add: ${err.message}` : 'Couldn’t add it');
    } finally {
      setCreating(false);
    }
  };
  const pick = (r) => { if (r?.kind === 'create') create(r.text); else if (r) pickOption(r.option); };

  const onInput = (e) => {
    const v = e.target.value;
    setArmed(-1);
    setCreateError('');
    if (separators.some((s) => v.includes(s))) {
      // Everything before the last separator becomes chips; the rest is still being typed.
      const cut = Math.max(...separators.map((s) => v.lastIndexOf(s)));
      const bad = commitText(v.slice(0, cut));
      setText([...bad, v.slice(cut + 1).trimStart()].filter(Boolean).join(', '));
    } else {
      setText(v);
      if (error) setError('');
    }
    setOpen(true);
  };

  const onKeyDown = (e) => {
    if (e.isComposing) return;
    const n = rows.length;
    const empty = text === '';
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true); else if (n) setActive((at + 1) % n);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (open && n) setActive((at - 1 + n) % n);
    } else if (e.key === 'Enter') {
      // A highlighted row wins; otherwise the typed text becomes chips.
      if (open && at >= 0) { e.preventDefault(); pick(rows[at]); return; }
      if (q) { e.preventDefault(); setText(commitText(text).join(', ')); }
    } else if (e.key === 'Tab') {
      if (q && textOk) {
        const bad = commitText(text);
        setText(bad.join(', '));
        if (bad.length) e.preventDefault();
      }
      setOpen(false);
    } else if (e.key === 'Backspace' && empty && values.length) {
      e.preventDefault();
      if (armed >= 0) { remove(armed); setArmed(armed > 0 ? armed - 1 : -1); } else setArmed(values.length - 1);
    } else if (e.key === 'Delete' && empty && armed >= 0) {
      e.preventDefault();
      remove(armed);
      setArmed(armed < values.length - 1 ? armed : -1);
    } else if (e.key === 'ArrowLeft' && empty && values.length) {
      e.preventDefault();
      setArmed(armed < 0 ? values.length - 1 : Math.max(0, armed - 1));
    } else if (e.key === 'ArrowRight' && empty && armed >= 0) {
      e.preventDefault();
      setArmed(armed + 1 < values.length ? armed + 1 : -1);
    } else if (e.key === 'Escape') {
      if (armed >= 0) { e.preventDefault(); setArmed(-1); }
      else if (!open && text) { e.preventDefault(); setText(''); setError(''); }
    }
  };

  const onPaste = (e) => {
    const t = e.clipboardData?.getData('text') || '';
    if (!/[\n\r\t]/.test(t) && !separators.some((s) => t.includes(s))) return;
    e.preventDefault();
    const bad = commitText(`${text}${t}`);
    setText(bad.join(', '));
  };

  const leave = () => {
    setOpen(false);
    setArmed(-1);
    setCreateError('');
    if (q && textOk) setText(commitText(text).join(', '));
  };

  const shownError = error || '';
  return (
    <div className={cx('mk-chips-field', className)}>
      <div
        ref={wrap}
        className={cx('mk-chips', disabled && 'mk-chips-disabled', (invalid || shownError) && 'mk-chips-invalid')}
        onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && !e.relatedTarget?.closest?.('.mk-combobox-pop')) leave(); }}
      >
        <ul className="mk-chips-list" aria-label="Chosen">
          {values.map((v, i) => {
            const o = optionFor(v);
            const label = o ? labelOf(o) : String(v);
            return (
              <li key={`${String(v)}-${i}`} className={cx('mk-chip', i === armed && 'mk-chip-armed')}>
                {o?.icon && <span className="mk-chip-icon" aria-hidden>{o.icon}</span>}
                <span className="mk-chip-label">{label}</span>
                {!disabled && (
                  <button type="button" className="mk-chip-remove" aria-label={`Remove ${label}`} tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()} onClick={() => { remove(i); input.current?.focus(); }}>
                    <XIcon />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <input
          ref={input}
          id={id}
          type="text"
          className="mk-chips-input"
          role="combobox"
          aria-expanded={open && rows.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && at >= 0 ? optId(at) : undefined}
          aria-describedby={[describedBy, shownError ? errId : null].filter(Boolean).join(' ') || undefined}
          aria-invalid={invalid || !!shownError || undefined}
          aria-label={ariaLabel}
          aria-labelledby={labelledBy}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          placeholder={values.length ? '' : placeholder}
          value={text}
          onChange={onInput}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => { if (options && !full) setOpen(true); }}
          onClick={() => { if (!full) setOpen(true); }}
        />
      </div>
      {shownError && <p id={errId} className="mk-chips-error" role="alert">{shownError}</p>}
      <span className="mk-sr-only" aria-live="polite">{said}{armed >= 0 && values[armed] !== undefined ? `${labelOf(optionFor(values[armed])) || String(values[armed])} selected, Backspace removes it` : ''}</span>
      {(textOk || options || search) && (
        <OptionList
          anchorRef={wrap} open={open && !disabled && !full && (rows.length > 0 || found.loading || (!!q && !textOk))} onClose={() => setOpen(false)}
          listId={listId} rows={rows} active={at} setActive={setActive} onPick={pick} found={found}
          creating={creating} createError={createError} emptyText={emptyText} optId={optId}
        />
      )}
    </div>
  );
}
ChipInput.mkField = true;

/** "a, b; c\nd" → ["a", "b", "c", "d"] */
export function splitText(raw, separators = [',', ';']) {
  const re = new RegExp(`[${separators.map(escapeRe).join('')}\\n\\r\\t]+`);
  return String(raw || '').split(re).map((s) => s.trim()).filter(Boolean);
}
