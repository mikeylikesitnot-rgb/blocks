import { useEffect, useId, useRef, useState } from 'react';
import { cx } from './cx.js';
import { ChevronLeftIcon, ChevronRightIcon } from './icons.jsx';
import {
  addDays, addMonths, dayAllowed, dayOf, endOfMonth, fmtMonth, fullDay, isDay, maxDay, minDay, monthGrid,
  sameMonth, startOfMonth, startOfWeek, toDay, weekdayNames,
} from './dates.js';

/**
 * A month grid to pick a day from, one month or two side by side. DatePicker and
 * DateRangePicker open it; use it alone for an always-open calendar.
 *   <Calendar value={day} onPick={setDay} />
 *   <Calendar range={[from, to]} months={2} onPick={…} onHoverDay={…} />
 * Days are 'YYYY-MM-DD'. Keys (the date-grid pattern): arrows move a day or a week,
 * Home/End go to the week's ends, PageUp/PageDown a month (with Shift a year),
 * Enter or Space picks. Days before `min`, after `max` or where `isDisabled(day)` is
 * true can be reached but not picked. `month` / `onMonthChange` control which month
 * shows first; otherwise it follows the value.
 */
export function Calendar({
  value, range, onPick, onHoverDay, months = 1, month, onMonthChange, min, max, isDisabled,
  weekStart = 0, today: todayProp, locale = 'en-US', autoFocus = false, label, className,
}) {
  const today = todayProp || toDay();
  min = dayOf(min); max = dayOf(max);
  const [rLo, rHi] = range ? [isDay(range[0]) ? range[0] : null, isDay(range[1]) ? range[1] : null] : [null, null];
  // Where to open: the value, else the span's start; a span too long to show that holds
  // today (This year) opens on today instead, as the last month shown.
  const tooLong = rLo && rHi && addMonths(startOfMonth(minDay(rLo, rHi)), months) <= startOfMonth(maxDay(rLo, rHi));
  const holdsToday = rLo && rHi && today >= minDay(rLo, rHi) && today <= maxDay(rLo, rHi);
  const anchor = (isDay(value) && value) || (tooLong && holdsToday ? today : (rLo && rHi ? minDay(rLo, rHi) : rLo || rHi)) || today;
  const openOn = (d) => (d === today && tooLong && holdsToday ? addMonths(startOfMonth(today), -(months - 1)) : startOfMonth(d));
  const [ownMonth, setOwnMonth] = useState(() => (month ? startOfMonth(month) : openOn(anchor)));
  // `month` without onMonthChange only sets the first month shown.
  const controlled = !!month && !!onMonthChange;
  const shown = controlled ? startOfMonth(month) : ownMonth;
  const setShown = (m) => {
    const next = startOfMonth(m);
    if (!controlled) setOwnMonth(next);
    onMonthChange?.(next);
  };
  const last = endOfMonth(addMonths(shown, months - 1));
  const visible = (d) => d >= shown && d <= last;

  const [focus, setFocus] = useState(anchor);
  const root = useRef(null);
  // Follow a value set from outside (typed in the box) when it is off screen.
  const seen = useRef(anchor);
  useEffect(() => {
    if (seen.current === anchor) return;
    seen.current = anchor;
    // A span previewed while someone moves around the grid must not pull the focus back.
    if (root.current?.contains(document.activeElement)) return;
    if (!visible(anchor)) setShown(openOn(anchor));
    setFocus(anchor);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const tabDay = visible(focus) ? focus : shown;
  const wantFocus = useRef(autoFocus);
  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    root.current?.querySelector(`[data-day="${tabDay}"]`)?.focus({ preventScroll: true });
  });

  const moveTo = (d) => {
    if (d < shown) setShown(d);
    else if (d > last) setShown(addMonths(startOfMonth(d), -(months - 1)));
    setFocus(d);
    wantFocus.current = true;
    onHoverDay?.(d);
  };

  const onKey = (e) => {
    // From the day that has focus, even one outside the month shown (one-month view).
    const from = e.target?.dataset?.day || tabDay;
    let to = null;
    switch (e.key) {
      case 'ArrowLeft': to = addDays(from, -1); break;
      case 'ArrowRight': to = addDays(from, 1); break;
      case 'ArrowUp': to = addDays(from, -7); break;
      case 'ArrowDown': to = addDays(from, 7); break;
      case 'Home': to = startOfWeek(from, weekStart); break;
      case 'End': to = addDays(startOfWeek(from, weekStart), 6); break;
      case 'PageUp': to = addMonths(from, e.shiftKey ? -12 : -1); break;
      case 'PageDown': to = addMonths(from, e.shiftKey ? 12 : 1); break;
      default: return;
    }
    e.preventDefault();
    moveTo(to);
  };

  const pick = (d) => {
    if (!dayAllowed(d, { min, max, isDisabled })) return;
    if (!visible(d)) moveTo(d);
    else setFocus(d);
    onPick?.(d);
  };

  const [rFrom, rTo] = range ? [range[0] || null, range[1] || null] : [null, null];
  const lo = rFrom && rTo ? minDay(rFrom, rTo) : rFrom || rTo;
  const hi = rFrom && rTo ? maxDay(rFrom, rTo) : rFrom || rTo;
  const names = weekdayNames(weekStart, locale);
  const baseId = useId();
  const prevOk = !min || addDays(shown, -1) >= min;
  const nextOk = !max || addDays(last, 1) <= max;

  return (
    <div ref={root} className={cx('mk-cal', months > 1 && 'mk-cal-multi', className)} aria-label={label} role={label ? 'group' : undefined}>
      {Array.from({ length: months }, (_, mi) => {
        const m = addMonths(shown, mi);
        const titleId = `${baseId}-t${mi}`;
        return (
          <div key={m} className="mk-cal-month">
            <div className="mk-cal-head">
              {mi === 0 ? (
                <button type="button" className="mk-cal-nav" aria-label="Previous month" disabled={!prevOk} onClick={() => setShown(addMonths(shown, -1))}>
                  <ChevronLeftIcon />
                </button>
              ) : <span className="mk-cal-nav-gap" />}
              <div id={titleId} className="mk-cal-title" aria-live={mi === 0 ? 'polite' : undefined}>{fmtMonth(m, locale)}</div>
              {mi === months - 1 ? (
                <button type="button" className="mk-cal-nav" aria-label="Next month" disabled={!nextOk} onClick={() => setShown(addMonths(shown, 1))}>
                  <ChevronRightIcon />
                </button>
              ) : <span className="mk-cal-nav-gap" />}
            </div>
            <table role="grid" className="mk-cal-grid" aria-labelledby={titleId} onKeyDown={onKey} onMouseLeave={() => onHoverDay?.(null)}>
              <thead>
                <tr>{names.map((n) => <th key={n.long} scope="col" abbr={n.long}><span aria-hidden>{n.short}</span><span className="mk-sr-only">{n.long}</span></th>)}</tr>
              </thead>
              <tbody>
                {monthGrid(m, weekStart).map((week) => (
                  <tr key={week[0]}>
                    {week.map((d) => {
                      const outside = !sameMonth(d, m);
                      if (outside && months > 1) return <td key={d} className="mk-cal-blank" />;
                      const ok = dayAllowed(d, { min, max, isDisabled });
                      const selected = d === value;
                      const edge = lo && (d === lo || d === hi);
                      const inside = lo && hi && d > lo && d < hi;
                      return (
                        <td
                          key={d}
                          className={cx('mk-cal-cell', inside && 'mk-cal-in', d === lo && 'mk-cal-start', d === hi && 'mk-cal-end')}
                          aria-selected={selected || edge || inside ? true : undefined}
                        >
                          <button
                            type="button"
                            data-day={d}
                            tabIndex={d === tabDay ? 0 : -1}
                            className={cx('mk-cal-day', outside && 'mk-cal-outside', (selected || edge) && 'mk-cal-selected', d === today && 'mk-cal-today')}
                            aria-label={fullDay(d, locale)}
                            aria-current={d === today ? 'date' : undefined}
                            aria-disabled={ok ? undefined : true}
                            onClick={() => pick(d)}
                            onFocus={() => setFocus(d)}
                            onMouseEnter={() => onHoverDay?.(d)}
                          >
                            {Number(d.slice(8))}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
