import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  downloadCsv, Field, fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtTime, groupDigits, NumberInput, parseCsv, parseMoney, stripGrouping, toCsv,
} from '../src/index.js';

afterEach(cleanup);

describe('money and numbers', () => {
  it('fmtMoney', () => {
    expect(fmtMoney(1234.5)).toBe('$1,234.50');
    expect(fmtMoney('1234.50')).toBe('$1,234.50');
    expect(fmtMoney(-12)).toBe('-$12.00');
    expect(fmtMoney(-0.001)).toBe('$0.00');
    expect(fmtMoney(0)).toBe('$0.00');
    expect(fmtMoney(1234.56, { cents: false })).toBe('$1,235');
    expect(fmtMoney(1234, { cents: 'auto' })).toBe('$1,234');
    expect(fmtMoney(1234.5, { cents: 'auto' })).toBe('$1,234.50');
    for (const v of [null, undefined, '', 'abc', NaN, Infinity, true]) expect(fmtMoney(v)).toBe('—');
    expect(fmtMoney(null, { blank: '' })).toBe('');
  });
  it('parseMoney reads what people and exports write', () => {
    expect(parseMoney('$1,234.50')).toBe(1234.5);
    expect(parseMoney('($12.34)')).toBe(-12.34);
    expect(parseMoney('- $5')).toBe(-5);
    expect(parseMoney('-$5')).toBe(-5);
    expect(parseMoney('.5')).toBe(0.5);
    for (const v of ['', 'abc', '1.2.3', '12 cars', null, '-']) expect(parseMoney(v)).toBe(null);
  });
  it('fmtNumber', () => {
    expect(fmtNumber(45210.4, { unit: ' mi' })).toBe('45,210 mi');
    expect(fmtNumber(1.256, { decimals: 1 })).toBe('1.3');
    expect(fmtNumber('')).toBe('—');
  });
});

describe('dates and times', () => {
  it('a value with no zone reads as written', () => {
    expect(fmtDate('2026-03-14')).toBe('Mar 14, 2026');
    expect(fmtDate('2026-03-14 23:30:00')).toBe('Mar 14, 2026');
    expect(fmtTime('2026-03-14 22:05:00')).toBe('10:05 PM');
    expect(fmtDate('2026-03-14 23:30:00', { timeZone: 'Asia/Tokyo' })).toBe('Mar 14, 2026');
    expect(fmtDate('2026-03-14', { weekday: true })).toBe('Sat, Mar 14, 2026');
    expect(fmtDate('2026-03-14', { year: false })).toBe('Mar 14');
    expect(fmtDateTime('2020-03-14 09:00')).toBe('Mar 14, 2020, 9:00 AM');
  });
  it('a real moment follows the time zone', () => {
    const at = '2026-03-15T03:30:00Z';
    expect(fmtDate(at, { timeZone: 'America/Chicago' })).toBe('Mar 14, 2026');
    expect(fmtTime(at, { timeZone: 'America/Chicago' })).toBe('10:30 PM');
    expect(fmtDateTime(at, { timeZone: 'America/Chicago', year: true })).toBe('Mar 14, 2026, 10:30 PM');
    expect(fmtTime(Date.parse(at), { timeZone: 'UTC' })).toBe('3:30 AM');
  });
  it('a Postgres date sent as midnight UTC stays that day', () => { expect(fmtDate('2026-03-14T00:00:00.000Z')).toBe('Mar 14, 2026'); });
  it('nothing or nonsense is a dash', () => {
    for (const v of [null, '', 'soon', NaN]) for (const f of [fmtDate, fmtTime, fmtDateTime]) expect(f(v)).toBe('—');
  });
});

describe('CSV', () => {
  const cols = [{ key: 'name', label: 'Name' }, { key: 'vin', label: 'VIN', text: true }, { label: 'Net', value: (r) => r.net }];
  it('writes quotes, commas, kept text and negative numbers', () => {
    expect(toCsv([{ name: 'Lopez, "Ana"', vin: '0042', net: -12.5 }, { name: null, vin: '', net: '-7' }], cols))
      .toBe('Name,VIN,Net\r\n"Lopez, ""Ana""","=""0042""",-12.5\r\n,,-7\r\n');
  });
  it('text that would run as a formula is made harmless', () => {
    const out = toCsv([{ name: '=HYPERLINK("http://x")', net: '+1+1' }, { name: '@SUM(A1)', net: '-1+cmd' }, { name: '\tx', net: 1 }], [cols[0], cols[2]]);
    for (const cell of ['"\'=HYPERLINK(', "'+1+1", "'@SUM(A1)", "'-1+cmd", "'\tx"]) expect(out).toContain(cell);
    expect(toCsv([{ vin: '1"&cmd&"\n2' }], [cols[1]])).toBe('VIN\r\n"=""1""""&cmd&"""" 2"""\r\n');
  });
  it('parseCsv reads it back, and what Excel saves', () => {
    expect(parseCsv('\uFEFFName,Note\r\n"Lopez, Ana","two\nlines ""q"""\r\n\r\nBen,\r\n')).toEqual([{ Name: 'Lopez, Ana', Note: 'two\nlines "q"' }, { Name: 'Ben', Note: '' }]);
    expect(parseCsv('a,b\n1,2', { header: false })).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a;b\r1;2', { separator: ';' })).toEqual([{ a: '1', b: '2' }]);
    expect(parseCsv('a,b\n,\n""\n')).toEqual([{ a: '', b: '' }, { a: '', b: '' }]);
    expect(parseCsv('')).toEqual([]);
    const rows = [{ name: 'A "b", c\nd', net: 5 }];
    expect(parseCsv(toCsv(rows, [cols[0], cols[2]]))).toEqual([{ Name: 'A "b", c\nd', Net: '5' }]);
  });
  it('downloadCsv saves a named file', async () => {
    let blob; let name;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b) => { blob = b; return 'blob:x'; }, revokeObjectURL() {} }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function save() { name = this.download; });
    downloadCsv('leads', [{ name: 'Ana' }], [cols[0]]);
    expect(name).toBe('leads.csv');
    expect(blob.type).toMatch(/text\/csv/);
    click.mockRestore(); vi.unstubAllGlobals();
  });
});

describe('NumberInput', () => {
  function Price(props) {
    const [v, setV] = useState(props.start ?? '455637.00');
    return <><Field label="Price" hint="Before tax"><NumberInput name="price" value={v} onChange={(e) => { props.seen?.(e); setV(e.target.value); }} {...props.input} /></Field><output>{v}</output></>;
  }
  it('groups when you leave it, plain digits while typing and in the value', () => {
    const seen = vi.fn();
    render(<Price seen={seen} input={{ prefix: '$' }} />);
    const el = screen.getByLabelText('Price');
    expect(el.value).toBe('455,637.00');
    expect(el.getAttribute('aria-describedby')).toBe(screen.getByText('Before tax').id);
    fireEvent.focus(el);
    expect(el.value).toBe('455637.00');
    fireEvent.change(el, { target: { value: '$1,250,000.5x' } });
    expect(seen.mock.calls[0][0].target).toEqual({ name: 'price', value: '1250000.5', type: 'text' });
    fireEvent.blur(el);
    expect(el.value).toBe('1,250,000.5');
  });
  it('decimals and min limit what can be typed', () => {
    render(<Price start="" input={{ decimals: 0, min: 0 }} />);
    const el = screen.getByLabelText('Price');
    fireEvent.focus(el);
    fireEvent.change(el, { target: { value: '-45,210.9' } });
    expect(screen.getByRole('status').textContent).toBe('45210');
  });
  it('half-typed figures survive', () => {
    expect(groupDigits('1234.')).toBe('1,234.');
    expect(groupDigits('-')).toBe('-');
    expect(groupDigits(null)).toBe('');
    expect(stripGrouping('1.2.3')).toBe('1.23');
  });
});
