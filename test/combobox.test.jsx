// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { Combobox, ChipInput, Field, Modal, splitText } from '../src/index.js';

afterEach(() => cleanup());

const COLORS = [
  { value: 'red', label: 'Red' },
  { value: 'green', label: 'Green', detail: 'go' },
  { value: 'navy', label: 'Navy blue', keywords: 'dark' },
  { value: 'off', label: 'Grey', disabled: true },
];
const box = () => screen.getByRole('combobox');
const opts = () => screen.queryAllByRole('option').map((o) => o.textContent);
const activeText = () => document.getElementById(box().getAttribute('aria-activedescendant'))?.textContent;
const type = (v) => fireEvent.change(box(), { target: { value: v } });
const key = (k, o = {}) => fireEvent.keyDown(box(), { key: k, ...o });

function Pick(props) {
  const [v, setV] = useState(props.initial ?? null);
  return <><Combobox value={v} onChange={(x, o) => { setV(x); props.spy?.(x, o); }} aria-label="Color" {...props} /><p>Value: {String(v)}</p></>;
}

describe('Combobox', () => {
  it('filters as you type, marks matches, and picks with Enter', () => {
    const spy = vi.fn();
    render(<Pick options={COLORS} spy={spy} />);
    key('ArrowDown');
    expect(box().getAttribute('aria-expanded')).toBe('true');
    expect(opts()).toEqual(['Red', 'Greengo', 'Navy blue', 'Grey']);
    type('nav');
    expect(opts()).toEqual(['Navy blue']);
    expect(screen.getByRole('option').querySelector('mark').textContent).toBe('Nav');
    type('dark');
    expect(opts()).toEqual(['Navy blue']);
    key('Enter');
    expect(spy).toHaveBeenCalledWith('navy', expect.objectContaining({ label: 'Navy blue' }));
    expect(box().value).toBe('Navy blue');
    expect(box().getAttribute('aria-expanded')).toBe('false');
  });

  it('moves with arrows, skips nothing but will not pick a disabled option', () => {
    const spy = vi.fn();
    render(<Pick options={COLORS} spy={spy} />);
    key('ArrowDown');
    expect(activeText()).toBe('Red');
    key('ArrowDown'); key('ArrowDown'); key('ArrowDown');
    expect(activeText()).toBe('Grey');
    key('Enter');
    expect(spy).not.toHaveBeenCalled();
    key('ArrowDown');
    expect(activeText()).toBe('Red');
    key('ArrowUp');
    expect(activeText()).toBe('Grey');
  });

  it('puts the picked label back on leave, and clears when the text is emptied', () => {
    render(<Pick options={COLORS} initial="red" />);
    expect(box().value).toBe('Red');
    type('gre');
    fireEvent.blur(box());
    expect(box().value).toBe('Red');
    expect(screen.getByText('Value: red')).toBeTruthy();
    type('');
    fireEvent.blur(box());
    expect(screen.getByText('Value: null')).toBeTruthy();
  });

  it('Esc closes the list, then puts the label back, then clears the text', () => {
    render(<Pick options={COLORS} initial="green" />);
    type('re');
    expect(box().getAttribute('aria-expanded')).toBe('true');
    key('Escape');
    expect(box().getAttribute('aria-expanded')).toBe('false');
    key('Escape');
    expect(box().value).toBe('Green');
    key('Escape');
    expect(box().value).toBe('');
  });

  it('asks the server after a pause and never shows an older answer', async () => {
    vi.useFakeTimers();
    try {
      let resolveFirst;
      const search = vi.fn((q) => (q === 'ca'
        ? new Promise((r) => { resolveFirst = () => r([{ value: 1, label: 'Old answer' }]); })
        : Promise.resolve([{ value: 2, label: 'Camry 2019', detail: 'Stock 4411' }])));
      render(<Pick search={search} />);
      type('ca');
      expect(screen.getByRole('status').textContent).toMatch(/Searching/);
      await act(async () => { vi.advanceTimersByTime(250); });
      type('cam');
      await act(async () => { vi.advanceTimersByTime(250); });
      await act(async () => { resolveFirst(); });
      expect(search).toHaveBeenCalledTimes(2);
      expect(opts()).toEqual(['Camry 2019Stock 4411']);
    } finally { vi.useRealTimers(); }
  });

  it('shows an error row when the search fails', async () => {
    render(<Pick search={() => Promise.reject(new Error('down'))} searchDelay={0} />);
    type('x');
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Couldn’t load/));
  });

  it('offers Add "X" when nothing matches exactly, and picks what onCreate returns', async () => {
    const onCreate = vi.fn(async (t) => ({ value: 'new1', label: t }));
    render(<Pick options={COLORS} onCreate={onCreate} />);
    type('Teal');
    expect(opts()).toEqual(['Add “Teal”']);
    type('red');
    expect(opts()).toEqual(['Red']);
    type('Teal');
    key('Enter');
    await waitFor(() => expect(screen.getByText('Value: new1')).toBeTruthy());
    expect(onCreate).toHaveBeenCalledWith('Teal');
    expect(box().value).toBe('Teal');
  });

  it('keeps the text and shows the error when onCreate fails', async () => {
    render(<Pick options={COLORS} onCreate={async () => { throw new Error('name taken'); }} />);
    type('Teal');
    key('Enter');
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/name taken/));
    expect(box().value).toBe('Teal');
    expect(screen.getByText('Value: null')).toBeTruthy();
  });

  it('wires into Field and has a clear button', () => {
    render(<Field label="Color" hint="Paint" error="Pick one"><Combobox options={COLORS} value="red" onChange={() => {}} /></Field>);
    const input = screen.getByLabelText('Color');
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear Red' })).toBeTruthy();
  });
});

function Chips(props) {
  const [v, setV] = useState(props.initial ?? []);
  return <><ChipInput value={v} onChange={(x) => setV(x)} aria-label="Tags" {...props} /><p>Chips: {v.join('|')}</p></>;
}
const chips = () => screen.getByText(/^Chips:/).textContent.replace('Chips: ', '');
const EMAIL = (t) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? null : 'Not an email address');

describe('ChipInput', () => {
  it('makes chips from typing with comma and Enter, skipping duplicates', () => {
    render(<Chips />);
    type('a, b,');
    expect(chips()).toBe('a|b');
    expect(box().value).toBe('');
    type('c');
    key('Enter');
    type('a');
    key('Enter');
    expect(chips()).toBe('a|b|c');
  });

  it('validates typed text and keeps what fails in the box with its error', () => {
    render(<Chips validate={EMAIL} />);
    type('ana@x.com, nope,');
    expect(chips()).toBe('ana@x.com');
    expect(box().value).toBe('nope');
    expect(screen.getByRole('alert').textContent).toBe('Not an email address');
    expect(box().getAttribute('aria-invalid')).toBe('true');
  });

  it('turns a pasted list into chips', () => {
    render(<Chips validate={EMAIL} />);
    fireEvent.paste(box(), { clipboardData: { getData: () => 'a@x.com\nb@x.com; c@x.com' } });
    expect(chips()).toBe('a@x.com|b@x.com|c@x.com');
  });

  it('Backspace marks the last chip, then removes it; arrows move the mark', () => {
    render(<Chips initial={['a', 'b', 'c']} />);
    key('Backspace');
    expect(document.querySelector('.mk-chip-armed').textContent).toMatch(/^c/);
    key('ArrowLeft');
    expect(document.querySelector('.mk-chip-armed').textContent).toMatch(/^b/);
    key('Backspace');
    expect(chips()).toBe('a|c');
    key('ArrowRight'); key('ArrowRight');
    expect(document.querySelector('.mk-chip-armed')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove a' }));
    expect(chips()).toBe('c');
  });

  it('picks from options, leaves picked ones out of the list, and respects max', () => {
    render(<Chips options={COLORS} max={2} />);
    fireEvent.focus(box());
    expect(opts()).toContain('Red');
    fireEvent.click(screen.getByText('Red'));
    expect(chips()).toBe('red');
    key('ArrowDown');
    expect(opts()).not.toContain('Red');
    type('nav');
    key('Enter');
    expect(chips()).toBe('red|navy');
    expect(screen.getByText('Red')).toBeTruthy();
    type('gre');
    expect(opts()).toEqual([]);
  });

  it('with options only, typed text that matches no option is refused', () => {
    render(<Chips options={COLORS} />);
    type('Purple');
    fireEvent.keyDown(box(), { key: 'Tab' });
    expect(chips()).toBe('');
    type('Purple,');
    expect(screen.getByRole('alert').textContent).toMatch(/Pick one/);
    type('green,');
    expect(chips()).toBe('green');
  });

  it('creates a new option from the Add row', async () => {
    const onCreate = vi.fn(async (t) => ({ value: t.toLowerCase(), label: t }));
    render(<Chips options={COLORS} onCreate={onCreate} />);
    type('Urgent');
    expect(opts()).toEqual(['Add “Urgent”']);
    key('Enter');
    await waitFor(() => expect(chips()).toBe('urgent'));
    expect(document.querySelector('.mk-chip').textContent).toMatch(/Urgent/);
  });

  it('splitText splits on separators, newlines and tabs', () => {
    expect(splitText(' a, b;c\n\td ')).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('review fixes', () => {
  it('ChipInput: an async create adds to the chips as they are then, not as they were', async () => {
    let finish;
    const onCreate = vi.fn(() => new Promise((r) => { finish = () => r({ value: 'zed', label: 'Zed' }); }));
    render(<Chips options={[{ value: 'beta', label: 'Beta' }]} onCreate={onCreate} />);
    type('Zed');
    key('Enter');
    type('Beta');
    key('Enter');
    expect(chips()).toBe('beta');
    await act(async () => { finish(); });
    expect(chips()).toBe('beta|zed');
  });

  it('ChipInput: text over max stays with an error, and only what fit is announced', () => {
    render(<Chips max={2} />);
    fireEvent.paste(box(), { clipboardData: { getData: () => 'a, b, c' } });
    expect(chips()).toBe('a|b');
    expect(box().value).toBe('c');
    expect(screen.getByRole('alert').textContent).toBe('Up to 2');
    expect(document.querySelector('[aria-live]').textContent).toBe('Added a, b');
  });

  it('ChipInput: Enter in an empty box adds nothing, and Enter keeps a typed address over suggestions', async () => {
    const submit = vi.fn((e) => e.preventDefault());
    const search = async () => [{ value: 'ana@x.com', label: 'Ana' }];
    render(<form onSubmit={submit}><Chips options={COLORS} /></form>);
    fireEvent.focus(box());
    key('Enter');
    expect(chips()).toBe('');
    cleanup();
    render(<Chips search={search} searchDelay={0} validate={EMAIL} />);
    type('an@x.com');
    await waitFor(() => expect(opts()).toEqual(['Ana']));
    key('Enter');
    expect(chips()).toBe('an@x.com');
  });

  it('ChipInput: Tab leaves even when the text is not valid', () => {
    render(<Chips validate={EMAIL} />);
    type('nope');
    expect(fireEvent.keyDown(box(), { key: 'Tab' })).toBe(true); // not prevented: focus moves on
    expect(screen.getByRole('alert').textContent).toMatch(/email/);
  });

  it('ChipInput: Esc in a Modal clears the text and leaves the Modal open', async () => {
    const close = vi.fn();
    render(<Modal open onClose={close} title="Send"><Chips search={async () => []} searchDelay={0} validate={EMAIL} /></Modal>);
    type('bob');
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    key('Escape');
    expect(close).not.toHaveBeenCalled();
    expect(box().value).toBe('');
  });

  it('Combobox: Enter waits while a search runs, name submits the value, inline search does not refetch', async () => {
    const calls = [];
    function Host() {
      const [v, setV] = useState('navy');
      const [, tick] = useState(0);
      return (
        <form data-testid="f" onSubmit={(e) => e.preventDefault()}>
          <Combobox name="color" value={v} onChange={setV} selected={COLORS[2]} search={async (q) => { calls.push(q); return COLORS; }} searchDelay={0} aria-label="Color" />
          <button type="button" onClick={() => tick((n) => n + 1)}>Rerender</button>
        </form>
      );
    }
    render(<Host />);
    expect(new FormData(screen.getByTestId('f')).get('color')).toBe('navy');
    type('re');
    expect(fireEvent.keyDown(box(), { key: 'Enter' })).toBe(false); // prevented: the form waits
    await waitFor(() => expect(opts().length).toBeGreaterThan(0));
    fireEvent.click(screen.getByText('Rerender'));
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(calls).toEqual(['re']);
  });

  it('Combobox: a value set from outside ends the edit', () => {
    function Host() {
      const [v, setV] = useState('red');
      return <><Combobox options={COLORS} value={v} onChange={setV} aria-label="Color" /><button type="button" onClick={() => setV('green')}>Set green</button></>;
    }
    render(<Host />);
    type('Na');
    fireEvent.click(screen.getByText('Set green'));
    expect(box().value).toBe('Green');
  });
});

describe('StrictMode', () => {
  it('both controls still pick what an async onCreate returns', async () => {
    const onCreate = async (t) => ({ value: t.toLowerCase(), label: t });
    render(<StrictMode><Pick options={COLORS} onCreate={onCreate} /></StrictMode>);
    type('Teal');
    key('Enter');
    await waitFor(() => expect(screen.getByText('Value: teal')).toBeTruthy());
    cleanup();
    render(<StrictMode><Chips options={COLORS} onCreate={onCreate} /></StrictMode>);
    type('Ready');
    key('Enter');
    await waitFor(() => expect(chips()).toBe('ready'));
  });
});
