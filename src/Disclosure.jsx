import { useId, useLayoutEffect, useRef, useState } from 'react';
import { cx } from './cx.js';
import { ChevronRightIcon } from './icons.jsx';
import { useSavedPref } from './savedPref.js';

const LOOKS = ['inline', 'card', 'plain'];

/**
 * One section that folds: a native <details> with its <summary> as the control, so it works
 * without script, Enter and Space toggle it, and the browser's find-in-page opens it on a match.
 *   <Disclosure summary="Server settings">…fields…</Disclosure>
 * look: 'inline' (a quiet "▸ Server settings" toggle, the default), 'card' or 'plain' (a full-width
 * row, as in Accordion). Uncontrolled with `defaultOpen`, or controlled with `open` + `onToggle(open)`:
 * a controlled Disclosure stays as `open` says even if the person clicks (put that back in onToggle).
 * Don't switch between the two: going from `open` to no `open` closes it (React drops the attribute).
 * `level` (2–4) makes the summary text a heading, for FAQs. `meta` sits at the row's far end.
 * `name` groups Disclosures so only one is open (the browser's own rule). `disabled` can't open.
 */
export function Disclosure({
  summary, children, open, defaultOpen = false, onToggle, look = 'inline', level, meta, name, disabled = false, id, className,
}) {
  const el = useRef(null);
  const controlled = open !== undefined;
  const want = useRef(controlled ? open : defaultOpen);
  if (controlled) want.current = open;
  const toggled = useRef(onToggle);
  toggled.current = onToggle;

  // Keep the element on what React says; React only writes `open` when the prop changes.
  useLayoutEffect(() => {
    const d = el.current;
    if (controlled && d && d.open !== open) d.open = open;
  });
  useLayoutEffect(() => {
    const d = el.current;
    if (!d) return undefined;
    const onEvent = () => {
      if (disabled && d.open) { d.open = false; return; }
      if (controlled && d.open === want.current) return; // our own sync, not the person
      toggled.current?.(d.open);
      // A parent that keeps `open` as it was (or ignores onToggle) gets the element put back.
      if (controlled) requestAnimationFrame(() => { if (d.open !== want.current) d.open = want.current; });
    };
    d.addEventListener('toggle', onEvent);
    return () => d.removeEventListener('toggle', onEvent);
  }, [controlled, disabled]);

  const Title = level >= 2 && level <= 4 ? `h${level}` : 'span';
  const lk = LOOKS.includes(look) ? look : 'inline';
  return (
    <details
      ref={el}
      id={id}
      name={name}
      className={cx('mk-disclosure', `mk-disclosure-${lk}`, disabled && 'mk-disclosure-disabled', className)}
      // eslint-disable-next-line react/no-unknown-property
      open={controlled ? open : undefined}
      {...(!controlled && defaultOpen ? { open: true } : {})}
    >
      <summary className="mk-disclosure-summary" aria-disabled={disabled || undefined} tabIndex={disabled ? -1 : undefined}
        onClick={disabled ? (e) => e.preventDefault() : undefined}>
        <ChevronRightIcon className="mk-icon mk-disclosure-chevron" aria-hidden />
        <Title className="mk-disclosure-title">{summary}</Title>
        {meta != null && <span className="mk-disclosure-meta">{meta}</span>}
      </summary>
      <div className="mk-disclosure-body">{children}</div>
    </details>
  );
}

/**
 * A group of folding sections, as a bordered card or plain rows.
 *   <Accordion look="card" single level={3} items={[{ id: 'returns', title: 'Can I return it?', content: '…' }]} />
 * items: [{ id, title, content, meta?, disabled? }]. Several can be open at once; `single` opens one
 * at a time (the browser's <details name> rule, with a fallback). `defaultOpen` (ids) or a controlled
 * `value` (ids) + `onChange(ids)`. `saveKey` remembers the open ids in this browser (useSavedPref);
 * ids that no longer exist are ignored.
 */
export function Accordion({
  items = [], look = 'card', single = false, defaultOpen = [], value, onChange, saveKey, level, className,
}) {
  const group = useId();
  const controlled = value !== undefined;
  const [own, setOwn] = useState(defaultOpen);
  const [saved, setSaved] = useSavedPref(saveKey || `mk.accordion.unsaved.${group}`, { fallback: null });
  const ids = items.map((it) => it.id);
  const known = (list) => (Array.isArray(list) ? list.filter((x) => ids.includes(x)) : null);
  const shut = new Set(items.filter((it) => it.disabled).map((it) => it.id)); // a disabled row is never open
  const openIds = (controlled ? known(value) : (saveKey && known(saved?.open)) || known(own)).filter((x) => !shut.has(x));
  const shown = single ? openIds.slice(-1) : openIds;
  // With `single` the browser fires two toggles at once (one opens, one closes): each must see
  // the other's result, not this render's list.
  const latest = useRef(shown);
  latest.current = shown;

  const set = (next) => {
    latest.current = next;
    if (controlled) { onChange?.(next); return; }
    setOwn(next);
    if (saveKey) setSaved({ open: next });
    onChange?.(next);
  };
  const toggle = (itemId, isOpen) => {
    const now = latest.current;
    if (isOpen === now.includes(itemId)) return;
    if (isOpen) set(single ? [itemId] : [...now, itemId]);
    else set(now.filter((x) => x !== itemId));
  };

  return (
    <div className={cx('mk-accordion', `mk-accordion-${look === 'plain' ? 'plain' : 'card'}`, className)}>
      {items.map((it) => (
        <Disclosure key={it.id} id={it.id == null ? undefined : `${group}-${it.id}`} look={look === 'plain' ? 'plain' : 'card'}
          summary={it.title} meta={it.meta} level={level} disabled={it.disabled}
          name={single ? group : undefined} open={shown.includes(it.id)} onToggle={(o) => toggle(it.id, o)}>
          {it.content}
        </Disclosure>
      ))}
    </div>
  );
}
