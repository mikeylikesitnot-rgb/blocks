/*
 * Calendar days as 'YYYY-MM-DD' strings: no time and no time zone, so a day never
 * moves when it crosses the URL, the server or a Postgres date column. "Today" is
 * the device's own calendar day. Used by DatePicker, DateRangePicker and
 * DateRangeFilter, and by apps to filter rows.
 */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n) => String(n).padStart(2, '0');

/** The calendar day of a Date on this device: toDay(new Date()) → '2026-12-20'. */
export function toDay(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A 'YYYY-MM-DD' that names a real day (no 2026-02-30). */
export function isDay(s) {
  const m = typeof s === 'string' && DAY_RE.exec(s);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

/** The Date at local midnight of a day, or null for something that isn't one. */
export function fromDay(day) {
  if (!isDay(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const mk = (y, m, d) => toDay(new Date(y, m, d));
const parts = (day) => day.split('-').map(Number);

export function addDays(day, n) {
  const [y, m, d] = parts(day);
  return mk(y, m - 1, d + n);
}

/** Whole months later (or earlier), kept inside the month: Jan 31 + 1 month → Feb 28. */
export function addMonths(day, n) {
  const [y, m, d] = parts(day);
  const last = new Date(y, m - 1 + n + 1, 0).getDate();
  return mk(y, m - 1 + n, Math.min(d, last));
}

export const startOfMonth = (day) => `${day.slice(0, 7)}-01`;
export function endOfMonth(day) {
  const [y, m] = parts(day);
  return mk(y, m, 0);
}
export const sameMonth = (a, b) => !!a && !!b && a.slice(0, 7) === b.slice(0, 7);

/** The first day of the week holding `day`; weekStart 0 = Sunday, 1 = Monday. */
export function startOfWeek(day, weekStart = 0) {
  const dow = fromDay(day).getDay();
  return addDays(day, -((dow - weekStart + 7) % 7));
}

/** Days in order: a before b. Plain string order, as the format allows. */
export const minDay = (a, b) => (a <= b ? a : b);
export const maxDay = (a, b) => (a >= b ? a : b);

/** Six weeks of days covering `month` (any day in it), each week starting on weekStart. */
export function monthGrid(month, weekStart = 0) {
  const first = startOfWeek(startOfMonth(month), weekStart);
  const weeks = [];
  for (let w = 0; w < 6; w++) {
    const week = [];
    for (let i = 0; i < 7; i++) week.push(addDays(first, w * 7 + i));
    weeks.push(week);
  }
  return weeks;
}

/**
 * Typed text to a day: 2026-03-14, 3/14/2026, 3/14/26, 3-14-2026, 3.14.2026, or 3/14
 * (this year), month first; also "today", "yesterday" and "tomorrow". null when unreadable.
 */
export function parseDay(text, { today = toDay() } = {}) {
  const t = String(text ?? '').trim().toLowerCase();
  if (!t) return null;
  if (t === 'today') return today;
  if (t === 'yesterday') return addDays(today, -1);
  if (t === 'tomorrow') return addDays(today, 1);
  if (isDay(t)) return t;
  // One separator throughout: 3/14/2026 or 3-14-2026, not 3/14-2026.
  const m = /^(\d{1,2})([/.-])(\d{1,2})(?:\2(\d{2}|\d{4}))?$/.exec(t);
  if (!m) return null;
  const thisYear = Number(today.slice(0, 4));
  let y = m[4] == null ? thisYear : Number(m[4]);
  // Two digits: this century unless that is more than 30 years ahead (3/14/99 → 1999).
  if (m[4] != null && m[4].length === 2) y += y + 2000 > thisYear + 30 ? 1900 : 2000;
  const mo = m[1]; const da = m[3];
  const day = `${y}-${pad(mo)}-${pad(da)}`;
  return isDay(day) ? day : null;
}

/** A day for a text box: '3/14/2026'. */
export function fmtInput(day) {
  if (!isDay(day)) return '';
  const [y, m, d] = parts(day);
  return `${m}/${d}/${y}`;
}

/** A day for reading: 'Mar 14', with the year when it isn't this year (or year: true / false). */
export function fmtDay(day, { today = toDay(), year, locale = 'en-US', weekday = false } = {}) {
  const d = fromDay(day);
  if (!d) return '';
  const withYear = year ?? day.slice(0, 4) !== today.slice(0, 4);
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), ...(weekday ? { weekday: 'short' } : {}) });
}

/** The full name a screen reader hears for a day: 'Saturday, March 14, 2026'. */
export function fullDay(day, locale = 'en-US') {
  const d = fromDay(day);
  return d ? d.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '';
}

/** 'March 2026' */
export function fmtMonth(day, locale = 'en-US') {
  const d = fromDay(startOfMonth(day));
  return d ? d.toLocaleDateString(locale, { month: 'long', year: 'numeric' }) : '';
}

/** Short weekday names in order from weekStart: ['Su', 'Mo', …]. Full names in `long`. */
export function weekdayNames(weekStart = 0, locale = 'en-US') {
  // 2023-01-01 was a Sunday.
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(2023, 0, 1 + ((i + weekStart) % 7));
    const short = d.toLocaleDateString(locale, { weekday: 'short' });
    // English reads well as two letters (Su Mo Tu); other languages keep their own short name.
    return { short: /^en\b/.test(locale) ? short.slice(0, 2) : short, long: d.toLocaleDateString(locale, { weekday: 'long' }) };
  });
}

/**
 * The built-in presets. Each `range(today)` gives [from, to], both days included.
 * An app passes its own list (same shape) to the pickers, or adds to this one.
 */
export const DATE_PRESETS = [
  { key: 'today', label: 'Today', range: (t) => [t, t] },
  { key: 'yesterday', label: 'Yesterday', range: (t) => [addDays(t, -1), addDays(t, -1)] },
  { key: '7d', label: 'Last 7 days', range: (t) => [addDays(t, -6), t] },
  { key: '30d', label: 'Last 30 days', range: (t) => [addDays(t, -29), t] },
  { key: 'month', label: 'This month', range: (t) => [startOfMonth(t), endOfMonth(t)] },
  { key: 'lastmonth', label: 'Last month', range: (t) => [startOfMonth(addMonths(startOfMonth(t), -1)), endOfMonth(addMonths(startOfMonth(t), -1))] },
  { key: 'year', label: 'This year', range: (t) => [`${t.slice(0, 4)}-01-01`, `${t.slice(0, 4)}-12-31`] },
];

const presetOf = (key, presets) => (key ? (presets || DATE_PRESETS).find((p) => p.key === key) : null);

/**
 * A range value to [from, to] (null for an open end). The value is { preset: '7d' },
 * { from, to } or null (any date); a preset is worked out from today, so a saved
 * "Last 7 days" keeps rolling. An unknown preset is no range at all.
 */
export function resolveRange(value, { today = toDay(), presets = DATE_PRESETS } = {}) {
  if (!value) return [null, null];
  if (Array.isArray(value)) return [isDay(value[0]) ? value[0] : null, isDay(value[1]) ? value[1] : null];
  if (value.preset != null) {
    const p = presetOf(value.preset, presets);
    return p ? p.range(today) : [null, null];
  }
  const from = isDay(value.from) ? value.from : null;
  const to = isDay(value.to) ? value.to : null;
  return from && to && from > to ? [to, from] : [from, to];
}

/** Whether a range value or [from, to] limits anything. */
export function rangeSet(value, opts) {
  const [a, b] = resolveRange(value, opts);
  return a != null || b != null;
}

const UTC_MIDNIGHT = /^(\d{4}-\d{2}-\d{2})T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)$/;

/**
 * A row's date as a day: a 'YYYY-MM-DD', an ISO timestamp or epoch ms (read on this
 * device's clock), or a Date. A timestamp at exactly midnight UTC is taken as that day,
 * since that is how a Postgres `date` arrives as JSON from a server on UTC.
 */
export function dayOf(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : toDay(v);
  if (typeof v === 'number') return Number.isFinite(v) ? toDay(new Date(v)) : null;
  const s = String(v);
  if (isDay(s)) return s;
  const mid = UTC_MIDNIGHT.exec(s);
  if (mid && isDay(mid[1])) return mid[1];
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : toDay(d);
}

/**
 * Whether a row's date falls in the range, both ends included. `range` is a range value
 * or [from, to]. A missing date is outside any set range and inside "any date".
 *   rows.filter((r) => inDateRange(r.createdAt, when))
 */
export function inDateRange(v, range, opts) {
  const [from, to] = resolveRange(range, opts);
  if (from == null && to == null) return true;
  const d = dayOf(v);
  if (!d) return false;
  return (from == null || d >= from) && (to == null || d <= to);
}

/**
 * What a closed DateRangeFilter says: 'Any date', 'Last 7 days', 'Mar 3 – Mar 14',
 * 'Since Mar 3', 'Until Mar 14', or one day 'Mar 3'.
 */
export function dateRangeSummary(value, { allLabel = 'Any date', presets = DATE_PRESETS, today = toDay(), locale } = {}) {
  if (!value) return allLabel;
  if (!Array.isArray(value) && value.preset != null) return presetOf(value.preset, presets)?.label ?? allLabel;
  const [from, to] = resolveRange(value, { today, presets });
  const f = (d, o) => fmtDay(d, { today, locale, ...o });
  if (from && to) {
    if (from === to) return f(from);
    // One year shown once, at the end, when both ends share a year that isn't this one.
    const sameYear = from.slice(0, 4) === to.slice(0, 4);
    return sameYear ? `${f(from, { year: false })} – ${f(to)}` : `${f(from, { year: true })} – ${f(to, { year: true })}`;
  }
  if (from) return `Since ${f(from)}`;
  if (to) return `Until ${f(to)}`;
  return allLabel;
}

/** Whether a day can be picked under min, max and isDisabled. */
export function dayAllowed(day, { min, max, isDisabled } = {}) {
  if (!isDay(day)) return false;
  // min and max may also be timestamps or Dates.
  min = dayOf(min); max = dayOf(max);
  if (min && day < min) return false;
  if (max && day > max) return false;
  return !isDisabled?.(day);
}
