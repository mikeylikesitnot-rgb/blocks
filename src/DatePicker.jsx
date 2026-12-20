import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cx } from './cx.js';
import { Popover } from './Popover.jsx';
import { Calendar } from './Calendar.jsx';
import { CalendarIcon, ChevronDownIcon } from './icons.jsx';
import { useMatchMedia } from './media.js';
import {
  DATE_PRESETS, dateRangeSummary, dayAllowed, fmtInput, maxDay, minDay, parseDay, resolveRange, toDay,
} from './dates.js';

/** Two months fit side by side (with the preset column) from this width. */
const TWO_MONTHS = '(min-width: 800px)';

/**
 * A text box that reads a typed day and reports on Enter or leaving it. Text it
 * can't read (or a day that can't be picked) stays, marked invalid, until fixed or Esc.
 */
function useDayText(value, onCommit, { today, rules, allowEmpty = true }) {
  const [text, setText] = useState(fmtInput(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    // Follow the value unless the box already names that day ("3/14" typed stays as typed).
    setText((cur) => {
      const d = parseDay(cur, { today });
      return d && d === value ? cur : fmtInput(value);
    });
    setBad(false);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    const t = text.trim();
    if (!t) {
      if (!allowEmpty) { setText(fmtInput(value)); setBad(false); return; }
      setBad(false);
      if (value) onCommit(null);
      return;
    }
    const d = parseDay(t, { today });
    if (!d || !dayAllowed(d, rules)) { setBad(true); return; }
    setBad(false);
    setText(fmtInput(d));
    if (d !== value) onCommit(d);
  };
  const revert = () => { setText(fmtInput(value)); setBad(false); };
  return { text, setText: (t) => { setText(t); if (bad) setBad(false); }, bad, commit, revert };
}

/**
 * Pick one day: type it (3/14, 3/14/26, 2026-03-14, "today") or choose it in a
 * calendar that opens from the button (or ↓ in the box).
 *   <Field label="Delivery date"><DatePicker value={day} onChange={setDay} min={toDay()} /></Field>
 * `value` and onChange use 'YYYY-MM-DD' (null when empty). `min`, `max` and
 * `isDisabled(day)` limit what can be picked. `name` adds a hidden input with
 * the day for a plain form. Works inside Field.
 */
export function DatePicker({
  value = null, onChange, min, max, isDisabled, weekStart = 0, locale = 'en-US', today: todayProp,
  placeholder = 'M/D/YYYY', disabled = false, clearable = true, name, id, className, onBlur,
  'aria-describedby': describedBy, 'aria-invalid': invalid, 'aria-label': ariaLabel, 'aria-labelledby': labelledBy,
  calendarLabel = 'Choose date',
}) {
  const today = todayProp || toDay();
  const rules = { min, max, isDisabled };
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const input = useRef(null);
  const dialogId = useId();
  const box = useDayText(value, (d) => onChange?.(d), { today, rules, allowEmpty: clearable });

  const close = (refocus) => { setOpen(false); if (refocus) input.current?.focus(); };
  const pick = (d) => { onChange?.(d); close(true); };

  return (
    <div ref={wrap} className={cx('mk-date', disabled && 'mk-date-disabled', className)}>
      <input
        ref={input}
        id={id}
        className="mk-input mk-date-input"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        value={box.text}
        disabled={disabled}
        aria-invalid={box.bad || invalid || undefined}
        aria-describedby={describedBy}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        onChange={(e) => box.setText(e.target.value)}
        onBlur={(e) => { box.commit(); onBlur?.(e); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); box.commit(); }
          else if (e.key === 'ArrowDown' && !open) { e.preventDefault(); box.commit(); setOpen(true); }
          else if (e.key === 'Escape' && box.bad) { e.preventDefault(); box.revert(); }
        }}
      />
      <button
        type="button"
        className="mk-date-btn"
        aria-label={value ? `${calendarLabel}, ${fmtInput(value)}` : calendarLabel}
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <CalendarIcon />
      </button>
      {name && <input type="hidden" name={name} value={value || ''} />}
      {open && (
        <Popover
          anchorRef={wrap} open={open} placement="bottom-start" id={dialogId} role="dialog" aria-label={calendarLabel}
          className="mk-date-pop"
          onClose={(why) => { if (why === 'escape' && box.bad) box.revert(); close(why === 'escape'); return false; }}
        >
          <Calendar value={value} onPick={pick} min={min} max={max} isDisabled={isDisabled} weekStart={weekStart} locale={locale} today={today} autoFocus />
          <div className="mk-date-foot">
            {dayAllowed(today, rules) && <button type="button" className="mk-link-btn" onClick={() => pick(today)}>Today</button>}
            {clearable && value && <button type="button" className="mk-link-btn" onClick={() => pick(null)}>Clear</button>}
          </div>
        </Popover>
      )}
    </div>
  );
}
DatePicker.mkField = true;

function DayBox({ label, value, onCommit, today, rules, placeholder, boxRef }) {
  const box = useDayText(value, onCommit, { today, rules });
  useLayoutEffect(() => { if (boxRef) boxRef.current = box; });
  return (
    <label className="mk-daterange-field">
      <span>{label}</span>
      <input
        className="mk-input"
        type="text" inputMode="numeric" autoComplete="off" placeholder={placeholder}
        value={box.text} aria-invalid={box.bad || undefined}
        onChange={(e) => box.setText(e.target.value)}
        onBlur={box.commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); box.commit(); }
          else if (e.key === 'Escape' && box.bad) { e.preventDefault(); e.stopPropagation(); box.revert(); }
        }}
      />
    </label>
  );
}

/**
 * Pick a span of days: a preset (Today, Last 7 days, This month, …), two clicks in the
 * calendar (first day, then last; the span shows as you move), or From and To typed.
 * Two months side by side, one on phones.
 *   <DateRangePicker value={when} onChange={(v) => setWhen(v)} />
 * `value` is { preset: '7d' }, { from, to } (either may be null) or null for any date.
 * onChange(value, { done }) — done is true for a preset or a finished pair of clicks,
 * false for a typed end. `presets` replaces the list (DATE_PRESETS is the default;
 * false hides the column).
 */
export function DateRangePicker({
  value = null, onChange, presets = DATE_PRESETS, months, min, max, isDisabled, weekStart = 0,
  locale = 'en-US', today: todayProp, className, autoFocus = false, controlRef,
}) {
  const today = todayProp || toDay();
  const two = useMatchMedia(TWO_MONTHS);
  const list = presets || [];
  const rules = { min, max, isDisabled };
  const [from, to] = resolveRange(value, { today, presets: list.length ? list : DATE_PRESETS });
  const [pending, setPending] = useState(null);
  const [hover, setHover] = useState(null);
  const shown = pending ? [minDay(pending, hover || pending), maxDay(pending, hover || pending)] : [from, to];
  const root = useRef(null);
  const statusId = useId();
  const fromBox = useRef(null);
  const toBox = useRef(null);
  // A Popover around it handles Esc and outside presses first, so it asks here:
  // escape() undoes one thing (bad typed text, then a half-picked span) and says whether it did;
  // commit() reports text still being typed in From or To before the box goes away.
  useLayoutEffect(() => {
    if (!controlRef) return undefined;
    controlRef.current = {
      escape() {
        const bad = [fromBox.current, toBox.current].find((b) => b?.bad);
        if (bad) { bad.revert(); return true; }
        if (pending) { setPending(null); return true; }
        return false;
      },
      commit() { fromBox.current?.commit(); toBox.current?.commit(); },
    };
    return () => { controlRef.current = null; };
  });

  useEffect(() => {
    if (!autoFocus) return;
    const el = root.current?.querySelector('.mk-daterange-preset[aria-pressed="true"]')
      || root.current?.querySelector('.mk-daterange-preset')
      || root.current?.querySelector('.mk-cal-day[tabindex="0"]');
    el?.focus({ preventScroll: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (v, done) => onChange?.(v, { done });
  const typed = (f, t) => {
    setPending(null);
    send(f || t ? { from: f && t ? minDay(f, t) : f, to: f && t ? maxDay(f, t) : t } : null, false);
  };
  const pick = (d) => {
    if (!pending) { setPending(d); setHover(d); return; }
    setPending(null);
    send({ from: minDay(pending, d), to: maxDay(pending, d) }, true);
  };

  return (
    <div ref={root} className={cx('mk-daterange', list.length > 0 && 'mk-daterange-has-presets', className)}
      onKeyDown={(e) => { if (e.key === 'Escape' && pending) { e.preventDefault(); e.stopPropagation(); setPending(null); } }}>
      {list.length > 0 && (
        <div className="mk-daterange-presets" role="group" aria-label="Presets">
          {list.map((p) => (
            <button key={p.key} type="button" className="mk-daterange-preset" aria-pressed={value?.preset === p.key}
              onClick={() => { setPending(null); send({ preset: p.key }, true); }}>
              {p.label}
            </button>
          ))}
        </div>
      )}
      <div className="mk-daterange-main">
        <div className="mk-daterange-fields">
          <DayBox boxRef={fromBox} label="From" value={pending || from} today={today} rules={rules} placeholder="Any" onCommit={(d) => typed(d, to)} />
          <DayBox boxRef={toBox} label="To" value={pending ? null : to} today={today} rules={rules} placeholder="Any" onCommit={(d) => typed(from, d)} />
        </div>
        <Calendar
          range={shown} months={months || (two ? 2 : 1)} onPick={pick} onHoverDay={(d) => pending && setHover(d)}
          min={min} max={max} isDisabled={isDisabled} weekStart={weekStart} locale={locale} today={today}
        />
        <p id={statusId} className={cx('mk-daterange-status', !pending && 'mk-sr-only')} role="status">
          {pending ? 'Now pick the last day (Esc to start again)' : ''}
        </p>
      </div>
    </div>
  );
}

/**
 * A filter-bar button for a date range, dressed like RangeFilter: "Any date",
 * "Last 7 days", "Mar 3 – Mar 14", "Since Mar 3". It opens a DateRangePicker and
 * closes on a preset or a finished pair of clicks. Keep it in the URL with
 * dateRangeParam / dateRangeValue (a preset stays rolling: ?when=7d).
 *   const when = dateRangeParam(filters, 'from', 'to', 'when');
 *   <DateRangeFilter label="Created" value={when} onChange={(v) => setFilters(dateRangeValue(v, 'from', 'to', 'when'))} />
 *   rows.filter((r) => inDateRange(r.createdAt, when))
 */
export function DateRangeFilter({
  label = 'Date', allLabel = 'Any date', value = null, onChange, presets = DATE_PRESETS, align = 'start',
  className, today: todayProp, locale = 'en-US', ...picker
}) {
  const today = todayProp || toDay();
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const panelId = useId();
  const summary = dateRangeSummary(value, { allLabel, presets: presets || DATE_PRESETS, today, locale });
  const active = summary !== allLabel;
  const close = (refocus) => { setOpen(false); if (refocus) btn.current?.focus(); };
  const control = useRef(null);

  return (
    <div className={cx('mk-filter', 'mk-daterange-filter', className)}>
      <button
        ref={btn}
        type="button"
        className={cx('mk-filter-btn', active && 'mk-filter-btn-active')}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-haspopup="dialog"
        aria-label={active ? `${label}: ${summary}` : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <span className="mk-filter-text">{summary}</span>
        <ChevronDownIcon className="mk-filter-chevron" />
      </button>
      {open && (
        <Popover
          anchorRef={btn} open={open} placement={align === 'end' ? 'bottom-end' : 'bottom-start'} stretchBelow={640}
          id={panelId} role="dialog" aria-label={label} className="mk-filter-menu mk-daterange-menu"
          onClose={(why) => {
            if (why === 'escape' && control.current?.escape()) return false;
            // A day typed in From or To and not yet entered still counts.
            if (why !== 'escape') control.current?.commit();
            close(why === 'escape');
            return false;
          }}
        >
          <DateRangePicker
            {...picker} value={value} presets={presets} today={today} locale={locale} autoFocus controlRef={control}
            onChange={(v, { done }) => { onChange?.(v); if (done) close(true); }}
          />
          {active && (
            <div className="mk-filter-foot">
              <button type="button" className="mk-link-btn" onClick={() => { onChange?.(null); close(true); }}>Clear</button>
            </div>
          )}
        </Popover>
      )}
    </div>
  );
}

