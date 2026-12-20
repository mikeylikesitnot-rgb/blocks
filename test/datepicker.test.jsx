// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { Calendar, DatePicker, DateRangePicker, DateRangeFilter, Field, Modal, dateRangeParam, dateRangeValue } from '../src/index.js';

afterEach(() => cleanup());

const T = '2026-12-20';
const day = (label) => screen.getByRole('button', { name: label });
const focused = () => document.activeElement;

function One(props) {
  const [v, setV] = useState(props.initial ?? null);
  return <><DatePicker today={T} value={v} onChange={(d) => { setV(d); props.spy?.(d); }} aria-label="Due" {...props} /><p>Value: {String(v)}</p></>;
}

describe('Calendar', () => {
  it('shows the month of the value with today marked, and picks a day', () => {
    const pick = vi.fn();
    render(<Calendar today={T} value="2026-03-14" onPick={pick} />);
    expect(screen.getByText('March 2026')).toBeTruthy();
    const d = day('Saturday, March 14, 2026');
    expect(d.getAttribute('tabindex')).toBe('0');
    expect(d.closest('td').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(day('Friday, March 20, 2026'));
    expect(pick).toHaveBeenCalledWith('2026-03-20');
  });

  it('keys: arrows, Home/End, PageUp/PageDown and Shift for a year', () => {
    render(<Calendar today={T} value="2026-03-14" autoFocus />);
    expect(focused().dataset.day).toBe('2026-03-14');
    const k = (key, o = {}) => fireEvent.keyDown(focused(), { key, ...o });
    k('ArrowRight'); expect(focused().dataset.day).toBe('2026-03-15');
    k('ArrowDown'); expect(focused().dataset.day).toBe('2026-03-22');
    k('Home'); expect(focused().dataset.day).toBe('2026-03-22');
    k('End'); expect(focused().dataset.day).toBe('2026-03-28');
    k('PageDown'); expect(focused().dataset.day).toBe('2026-04-28');
    expect(screen.getByText('April 2026')).toBeTruthy();
    k('PageUp', { shiftKey: true }); expect(focused().dataset.day).toBe('2025-04-28');
    k('ArrowUp'); k('ArrowUp'); k('ArrowUp'); k('ArrowUp');
    expect(focused().dataset.day).toBe('2025-03-31');
    expect(screen.getByText('March 2025')).toBeTruthy();
  });

  it('days outside min/max or disabled can be reached but not picked', () => {
    const pick = vi.fn();
    render(<Calendar today={T} value="2026-03-14" min="2026-03-10" isDisabled={(d) => d === '2026-03-16'} onPick={pick} />);
    fireEvent.click(day('Monday, March 9, 2026'));
    fireEvent.click(day('Monday, March 16, 2026'));
    expect(pick).not.toHaveBeenCalled();
    expect(day('Monday, March 9, 2026').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: 'Previous month' }).disabled).toBe(true);
  });

  it('a long span holding today opens on today; month without onMonthChange is only the start', () => {
    const { unmount } = render(<Calendar today={T} months={2} range={['2026-01-01', '2026-12-31']} />);
    expect(screen.getByText('November 2026')).toBeTruthy();
    expect(screen.getByText('December 2026')).toBeTruthy();
    unmount();
    render(<Calendar today={T} month="2026-03-01" value="2026-03-31" autoFocus />);
    fireEvent.keyDown(focused(), { key: 'ArrowRight' });
    expect(focused().dataset.day).toBe('2026-04-01');
    expect(screen.getByText('April 2026')).toBeTruthy();
  });

  it('weekStart 1 starts on Monday', () => {
    render(<Calendar today={T} value="2026-03-14" weekStart={1} />);
    expect(screen.getAllByRole('columnheader')[0].getAttribute('abbr')).toBe('Monday');
  });
});

describe('DatePicker', () => {
  it('Clear after bad text empties the box too', () => {
    render(<One initial="2026-03-14" />);
    const box = screen.getByRole('textbox', { name: 'Due' });
    fireEvent.change(box, { target: { value: 'xyz' } });
    fireEvent.blur(box);
    fireEvent.click(screen.getByRole('button', { name: /^Choose date/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(box.value).toBe('');
    expect(screen.getByText('Value: null')).toBeTruthy();
  });

  it('reads typed dates on Enter and on leaving the box', () => {
    const spy = vi.fn();
    render(<One spy={spy} />);
    const box = screen.getByRole('textbox', { name: 'Due' });
    fireEvent.change(box, { target: { value: '3/14/26' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(spy).toHaveBeenLastCalledWith('2026-03-14');
    expect(box.value).toBe('3/14/2026');
    fireEvent.change(box, { target: { value: 'today' } });
    fireEvent.blur(box);
    expect(spy).toHaveBeenLastCalledWith(T);
  });

  it('keeps unreadable text marked invalid without changing the value; Esc puts it back', () => {
    const spy = vi.fn();
    render(<One initial="2026-03-14" spy={spy} />);
    const box = screen.getByRole('textbox', { name: 'Due' });
    fireEvent.change(box, { target: { value: '2/30' } });
    fireEvent.blur(box);
    expect(spy).not.toHaveBeenCalled();
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.value).toBe('2/30');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box.value).toBe('3/14/2026');
    expect(box.hasAttribute('aria-invalid')).toBe(false);
  });

  it('a day past max typed in is refused; emptying the box clears', () => {
    const spy = vi.fn();
    render(<One initial="2026-03-14" max="2026-12-31" spy={spy} />);
    const box = screen.getByRole('textbox', { name: 'Due' });
    fireEvent.change(box, { target: { value: '1/2/2027' } });
    fireEvent.blur(box);
    expect(spy).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(spy).toHaveBeenLastCalledWith(null);
  });

  it('opens the calendar from the button, focus on the day, picks and goes back to the box', () => {
    const spy = vi.fn();
    render(<One initial="2026-03-14" spy={spy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose date, 3/14/2026' }));
    const dialog = screen.getByRole('dialog', { name: 'Choose date' });
    expect(focused().dataset.day).toBe('2026-03-14');
    fireEvent.keyDown(focused(), { key: 'ArrowRight' });
    fireEvent.click(focused());
    expect(spy).toHaveBeenLastCalledWith('2026-03-15');
    expect(dialog.isConnected).toBe(false);
    expect(focused()).toBe(screen.getByRole('textbox', { name: 'Due' }));
  });

  it('↓ in the box opens it; Esc closes it and keeps the value; Today and Clear', () => {
    const spy = vi.fn();
    render(<One initial="2026-03-14" spy={spy} />);
    const box = screen.getByRole('textbox', { name: 'Due' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(focused(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(focused()).toBe(box);
    expect(spy).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(spy).toHaveBeenLastCalledWith(T);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(spy).toHaveBeenLastCalledWith(null);
  });

  it('works inside Field, posts the day with name, and in a Modal Esc closes only the calendar', () => {
    const onClose = vi.fn();
    render(
      <Modal open title="Book" onClose={onClose}>
        <form><Field label="Delivery date" error="Pick a weekday"><DatePicker today={T} value="2026-03-14" onChange={() => {}} name="delivery" /></Field></form>
      </Modal>,
    );
    const box = screen.getByLabelText('Delivery date');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(box.getAttribute('aria-describedby')).textContent).toBe('Pick a weekday');
    expect(document.querySelector('input[type=hidden][name=delivery]').value).toBe('2026-03-14');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(focused(), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Choose date' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

function Range(props) {
  const [v, setV] = useState(props.initial ?? null);
  return <><DateRangePicker today={T} months={1} value={v} onChange={(x, o) => { setV(x); props.spy?.(x, o); }} {...props} /><p>Value: {JSON.stringify(v)}</p></>;
}

describe('DateRangePicker', () => {
  it('two clicks make a span (either order); the span shows while moving', () => {
    const spy = vi.fn();
    render(<Range spy={spy} />);
    fireEvent.click(day('Tuesday, December 15, 2026'));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/last day/);
    fireEvent.mouseEnter(day('Thursday, December 10, 2026'));
    expect(day('Saturday, December 12, 2026').closest('td').classList.contains('mk-cal-in')).toBe(true);
    fireEvent.click(day('Thursday, December 10, 2026'));
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-12-10', to: '2026-12-15' }, { done: true });
    expect(day('Thursday, December 10, 2026').closest('td').classList.contains('mk-cal-start')).toBe(true);
  });

  it('presets, and From/To typed', () => {
    const spy = vi.fn();
    render(<Range spy={spy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    expect(spy).toHaveBeenLastCalledWith({ preset: '7d' }, { done: true });
    expect(screen.getByRole('button', { name: 'Last 7 days' }).getAttribute('aria-pressed')).toBe('true');
    // A preset shows its days in the boxes; typing one end makes it a custom span.
    const from = screen.getByRole('textbox', { name: 'From' });
    expect(from.value).toBe('12/14/2026');
    fireEvent.change(from, { target: { value: '12/1' } });
    fireEvent.keyDown(from, { key: 'Enter' });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-12-01', to: T }, { done: false });
    const to = screen.getByRole('textbox', { name: 'To' });
    fireEvent.change(to, { target: { value: '' } });
    fireEvent.blur(to);
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-12-01', to: null }, { done: false });
  });

  it('own presets, or none', () => {
    const { unmount } = render(<Range presets={[{ key: 'q', label: 'Next 90 days', range: (t) => [t, t] }]} />);
    expect(screen.getByRole('group', { name: 'Presets' }).textContent).toBe('Next 90 days');
    unmount();
    render(<Range presets={false} />);
    expect(screen.queryByRole('group', { name: 'Presets' })).toBeNull();
  });
});

function FilterApp({ initial = '' }) {
  const [params, setParams] = useState(() => Object.fromEntries(new URLSearchParams(initial)));
  const when = dateRangeParam(params);
  return (
    <>
      <DateRangeFilter label="Created" today={T} months={1} value={when}
        onChange={(v) => setParams((p) => Object.fromEntries(Object.entries({ ...p, ...dateRangeValue(v) }).filter(([, x]) => x != null)))} />
      <p data-testid="url">{new URLSearchParams(params).toString()}</p>
    </>
  );
}

describe('DateRangeFilter', () => {
  it('says what is picked, keeps presets rolling in the URL, and closes when done', () => {
    render(<FilterApp />);
    const btn = screen.getByRole('button', { name: 'Any date' });
    fireEvent.click(btn);
    const dlg = screen.getByRole('dialog', { name: 'Created' });
    expect(focused().textContent).toBe('Today');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Last 7 days' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('url').textContent).toBe('when=7d');
    expect(screen.getByRole('button', { name: 'Created: Last 7 days' }).classList.contains('mk-filter-btn-active')).toBe(true);
    expect(focused()).toBe(screen.getByRole('button', { name: 'Created: Last 7 days' }));
  });

  it('a clicked span becomes from/to; Esc drops a half-picked span first; Clear', () => {
    render(<FilterApp initial="when=month" />);
    fireEvent.click(screen.getByRole('button', { name: 'Created: This month' }));
    fireEvent.click(day('Thursday, December 3, 2026'));
    fireEvent.keyDown(focused(), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('');
    fireEvent.click(day('Thursday, December 3, 2026'));
    fireEvent.click(day('Monday, December 14, 2026'));
    expect(screen.getByTestId('url').textContent).toBe('from=2026-12-03&to=2026-12-14');
    expect(screen.getByRole('button', { name: 'Created: Dec 3 – Dec 14' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Created: Dec 3 – Dec 14' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByTestId('url').textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Any date' })).toBeTruthy();
  });

  it('Esc puts back bad typed text before closing; a typed day counts when pressing outside', () => {
    render(<FilterApp />);
    fireEvent.click(screen.getByRole('button', { name: 'Any date' }));
    const from = screen.getByRole('textbox', { name: 'From' });
    fireEvent.change(from, { target: { value: 'zz' } });
    fireEvent.keyDown(from, { key: 'Enter' });
    expect(from.getAttribute('aria-invalid')).toBe('true');
    fireEvent.keyDown(from, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(from.value).toBe('');
    fireEvent.change(from, { target: { value: '12/1' } });
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('url').textContent).toBe('from=2026-12-01');
  });

  it('works under StrictMode', async () => {
    render(<StrictMode><FilterApp /></StrictMode>);
    fireEvent.click(screen.getByRole('button', { name: 'Any date' }));
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    expect(screen.getByTestId('url').textContent).toBe('when=yesterday');
  });
});
