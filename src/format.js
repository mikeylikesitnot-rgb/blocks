import { dayOf, fmtDay } from './dates.js';

/*
 * Money, numbers, dates and times for tables and pages, so apps stop keeping their own fmt helpers (BLK-103).
 * Every one takes what a database sends (null, '', "1234.50" from a Postgres numeric) and gives `blank` ('—')
 * for nothing or nonsense, never "$NaN" or "Invalid Date".
 */
const DASH = '—';
const toNumber = (v) => {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * "$1,234.50". cents: true (default), false (whole dollars) or 'auto' (cents only when there are some).
 * Negative is "-$12.00". For the whole-dollar and "$12.5k" figures on filters, see money and shortMoney.
 * @param {any} v
 * @param {{cents?: boolean | 'auto', blank?: string}} [options]
 */
export function fmtMoney(v, { cents = true, blank = DASH } = {}) {
  const n = toNumber(v);
  if (n == null) return blank;
  const digits = cents === true || (cents === 'auto' && Math.round(Math.abs(n) * 100) % 100 !== 0) ? 2 : 0;
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  // -0.001 is $0.00, not -$0.00.
  return `${n < 0 && /[1-9]/.test(s) ? '-' : ''}$${s}`;
}

/** "$1,234.50", "1234.5" or "($12.34)" to a number; null when it isn't one. */
export function parseMoney(text) {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  let s = String(text ?? '').trim();
  const owed = /^\((.*)\)$/.exec(s);
  if (owed) s = `-${owed[1]}`;
  s = s.replace(/[$,\s]/g, '').replace(/^\$?-\$?/, '-');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
}

/** "45,210". decimals: most digits after the point (0). `unit` goes after: fmtNumber(45210, { unit: ' mi' }). */
export function fmtNumber(v, { decimals = 0, unit = '', blank = DASH } = {}) {
  const n = toNumber(v);
  return n == null ? blank : `${n.toLocaleString('en-US', { maximumFractionDigits: decimals })}${unit}`;
}

const WALL = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;

/**
 * A value to a Date, or null. '2026-03-14' and '2026-03-14 22:00:00' (no zone) are taken as they read, on this
 * device's clock; with a zone, or as a number, it is that moment.
 */
export function toDate(v) {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  if (typeof v === 'string') {
    const wall = WALL.exec(v.trim());
    if (wall) v = `${wall[1]}T${wall[2]}`;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) v = `${v.trim()}T00:00`;
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
// A zone only moves a real moment; a date or time with no zone already reads as it should.
const zoneFor = (v, timeZone) => (timeZone && !(typeof v === 'string' && (WALL.test(v.trim()) || /^\d{4}-\d{2}-\d{2}$/.test(v.trim()))) ? { timeZone } : {});

/**
 * "Mar 14, 2026". year: false leaves it out; 'auto' leaves out this year's. weekday: true gives "Sat, Mar 14, 2026".
 * @param {any} v
 * @param {{year?: boolean | 'auto', weekday?: boolean, timeZone?: string, blank?: string}} [options]
 */
export function fmtDate(v, { year = true, weekday = false, timeZone, blank = DASH } = {}) {
  const d = toDate(v);
  if (!d) return blank;
  const zone = zoneFor(v, timeZone);
  // en-CA writes 2026-03-14.
  const day = zone.timeZone ? d.toLocaleDateString('en-CA', zone) : dayOf(typeof v === 'string' && !/Z|[+-]\d\d:?\d\d$/.test(v) ? d : v);
  return fmtDay(day, { weekday, ...(year === 'auto' ? {} : { year }) }) || blank;
}

/** "3:05 PM" */
export function fmtTime(v, { timeZone, blank = DASH } = {}) {
  const d = toDate(v);
  return d ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...zoneFor(v, timeZone) }).replace(/\u202f/g, ' ') : blank;
}

/** "Mar 14, 3:05 PM"; the year shows when it isn't this one. Takes fmtDate's options. */
export function fmtDateTime(v, { year = 'auto', blank = DASH, ...o } = {}) {
  const d = toDate(v);
  if (!d) return blank;
  // A moment at midnight UTC is still a moment here, so the day comes from the clock too.
  const moment = typeof v === 'string' && zoneFor(v, 'UTC').timeZone ? d : v;
  return `${fmtDate(moment, { ...o, year })}, ${fmtTime(v, o)}`;
}

// ---- typing grouped numbers (NumberInput) ------------------------------------------------------------------

/** What a money or mileage field stores: digits, one point, an optional leading minus. Anything else typed or pasted is dropped. */
export function stripGrouping(value) {
  const raw = String(value ?? '');
  const [whole, ...rest] = raw.replace(/[^\d.]/g, '').split('.');
  return (raw.trim().startsWith('-') ? '-' : '') + whole + (rest.length ? `.${rest.join('')}` : '');
}

/** What it shows: "455,637.00". Only the whole part is grouped, so a half-typed "1234." survives. */
export function groupDigits(value) {
  const raw = stripGrouping(value);
  if (raw === '' || raw === '-') return raw;
  const [whole, decimals] = raw.replace('-', '').split('.');
  return (raw.startsWith('-') ? '-' : '') + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (decimals === undefined ? '' : `.${decimals}`);
}
