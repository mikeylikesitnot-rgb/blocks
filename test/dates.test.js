import { describe, expect, it } from 'vitest';
import {
  addDays, addMonths, dateRangeSummary, dayAllowed, dayOf, endOfMonth, fmtDay, fmtInput, inDateRange, isDay,
  monthGrid, parseDay, resolveRange, startOfWeek, toDay, DATE_PRESETS,
} from '../src/dates.js';
import { dateRangeParam, dateRangeValue } from '../src/filters.js';

const T = '2026-12-20'; // a Sunday

describe('days', () => {
  it('reads and checks days without a time zone', () => {
    expect(toDay(new Date(2026, 2, 14, 23, 59))).toBe('2026-03-14');
    expect(isDay('2026-02-28')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-3-14')).toBe(false);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09'); // US clocks change that night
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-15', -3)).toBe('2025-12-15');
    expect(endOfMonth('2024-02-10')).toBe('2024-02-29');
    expect(startOfWeek(T, 0)).toBe(T);
    expect(startOfWeek(T, 1)).toBe('2026-12-14');
  });

  it('a month grid is six weeks from the week start', () => {
    const g = monthGrid('2026-03-01', 0);
    expect(g).toHaveLength(6);
    expect(g[0][0]).toBe('2026-03-01');
    expect(g[5][6]).toBe('2026-04-11');
    expect(monthGrid('2026-03-01', 1)[0][0]).toBe('2026-02-23');
  });

  it('parses typed dates, month first', () => {
    expect(parseDay('2026-03-14')).toBe('2026-03-14');
    expect(parseDay('3/14/2026')).toBe('2026-03-14');
    expect(parseDay('3/14/26')).toBe('2026-03-14');
    expect(parseDay('3-14-2026')).toBe('2026-03-14');
    expect(parseDay('03.14.2026')).toBe('2026-03-14');
    expect(parseDay('3/14', { today: T })).toBe('2026-03-14');
    expect(parseDay(' Today ', { today: T })).toBe(T);
    expect(parseDay('yesterday', { today: T })).toBe('2026-12-19');
    expect(parseDay('3/14/99', { today: T })).toBe('1999-03-14');
    expect(parseDay('3/14/45', { today: T })).toBe('2045-03-14');
    expect(parseDay('3/14-2026')).toBeNull();
    expect(parseDay('2/30/2026')).toBeNull();
    expect(parseDay('14/3/2026')).toBeNull();
    expect(parseDay('soon')).toBeNull();
    expect(parseDay('')).toBeNull();
  });

  it('formats for boxes and for reading', () => {
    expect(fmtInput('2026-03-04')).toBe('3/4/2026');
    expect(fmtInput(null)).toBe('');
    expect(fmtDay('2026-03-04', { today: T })).toBe('Mar 4');
    expect(fmtDay('2025-03-04', { today: T })).toBe('Mar 4, 2025');
  });

  it('min, max and isDisabled', () => {
    const rules = { min: '2026-03-01', max: '2026-03-31', isDisabled: (d) => d === '2026-03-15' };
    expect(dayAllowed('2026-03-14', rules)).toBe(true);
    expect(dayAllowed('2026-03-15', rules)).toBe(false);
    expect(dayAllowed('2026-02-28', rules)).toBe(false);
    expect(dayAllowed('2026-04-01', rules)).toBe(false);
    expect(dayAllowed('2026-03-14', { min: '2026-03-14T00:00:00Z' })).toBe(true);
    expect(dayAllowed('2026-03-14', { min: new Date(2026, 2, 14, 15) })).toBe(true);
  });
});

describe('ranges', () => {
  it('presets roll from today, both ends included', () => {
    const r = (key) => resolveRange({ preset: key }, { today: T });
    expect(r('today')).toEqual([T, T]);
    expect(r('yesterday')).toEqual(['2026-12-19', '2026-12-19']);
    expect(r('7d')).toEqual(['2026-12-14', T]);
    expect(r('30d')).toEqual(['2026-11-21', T]);
    expect(r('month')).toEqual(['2026-12-01', '2026-12-31']);
    expect(r('lastmonth')).toEqual(['2026-11-01', '2026-11-30']);
    expect(resolveRange({ preset: 'lastmonth' }, { today: '2026-01-15' })).toEqual(['2025-12-01', '2025-12-31']);
    expect(r('year')).toEqual(['2026-01-01', '2026-12-31']);
    expect(r('nope')).toEqual([null, null]);
    expect(DATE_PRESETS.map((p) => p.key)).toEqual(['today', 'yesterday', '7d', '30d', 'month', 'lastmonth', 'year']);
  });

  it('custom ranges: open ends, swapped ends, bad days dropped', () => {
    expect(resolveRange({ from: '2026-03-03', to: null })).toEqual(['2026-03-03', null]);
    expect(resolveRange({ from: '2026-03-14', to: '2026-03-03' })).toEqual(['2026-03-03', '2026-03-14']);
    expect(resolveRange({ from: 'x', to: '2026-03-03' })).toEqual([null, '2026-03-03']);
    expect(resolveRange(null)).toEqual([null, null]);
  });

  it('inDateRange takes days, timestamps and Dates', () => {
    const when = { from: '2026-03-03', to: '2026-03-14' };
    expect(inDateRange('2026-03-03', when)).toBe(true);
    expect(inDateRange('2026-03-14', when)).toBe(true);
    expect(inDateRange('2026-03-15', when)).toBe(false);
    expect(inDateRange(new Date(2026, 2, 14, 23, 30), when)).toBe(true);
    const local = new Date(2026, 2, 14, 22, 0).toISOString();
    expect(inDateRange(local, when)).toBe(true);
    expect(inDateRange(null, when)).toBe(false);
    expect(inDateRange(null, null)).toBe(true);
    expect(inDateRange('2026-12-15', { preset: '7d' }, { today: T })).toBe(true);
    expect(inDateRange('2026-12-13', { preset: '7d' }, { today: T })).toBe(false);
    expect(dayOf('garbage')).toBeNull();
    // A Postgres date sent as JSON from a server on UTC is that day, wherever the device is.
    expect(dayOf('2026-03-14T00:00:00.000Z')).toBe('2026-03-14');
    expect(dayOf(new Date(2026, 2, 14, 9).getTime())).toBe('2026-03-14');
  });

  it('summaries', () => {
    const s = (v) => dateRangeSummary(v, { today: T });
    expect(s(null)).toBe('Any date');
    expect(s({ preset: '7d' })).toBe('Last 7 days');
    expect(s({ from: '2026-03-03', to: '2026-03-14' })).toBe('Mar 3 – Mar 14');
    expect(s({ from: '2025-03-03', to: '2025-03-14' })).toBe('Mar 3 – Mar 14, 2025');
    expect(s({ from: '2025-12-20', to: '2026-01-04' })).toBe('Dec 20, 2025 – Jan 4, 2026');
    expect(s({ from: '2026-03-03', to: null })).toBe('Since Mar 3');
    expect(s({ from: null, to: '2026-03-14' })).toBe('Until Mar 14');
    expect(s({ from: '2026-03-03', to: '2026-03-03' })).toBe('Mar 3');
  });
});

describe('URL params', () => {
  it('a preset stays a key; a span is two days', () => {
    expect(dateRangeParam('?when=7d&from=2026-01-01')).toEqual({ preset: '7d' });
    expect(dateRangeParam({ from: '2026-03-03', to: '2026-03-14' })).toEqual({ from: '2026-03-03', to: '2026-03-14' });
    expect(dateRangeParam({ from: '2026-03-03' })).toEqual({ from: '2026-03-03', to: null });
    expect(dateRangeParam({ from: '2026-02-30' })).toBeNull();
    expect(dateRangeParam(new URLSearchParams('since=2026-03-03'), 'since', 'until', 'd')).toEqual({ from: '2026-03-03', to: null });
  });

  it('writes nulls for the params not used', () => {
    expect(dateRangeValue({ preset: '7d' })).toEqual({ from: null, to: null, when: '7d' });
    expect(dateRangeValue({ from: '2026-03-03', to: null })).toEqual({ from: '2026-03-03', to: null, when: null });
    expect(dateRangeValue(null, 'since', 'until', 'd')).toEqual({ since: null, until: null, d: null });
  });
});
