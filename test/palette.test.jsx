// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { CommandPalette, Modal, NavMenu, ShortcutSheet, useHotkeys, formatKeys, fuzzyMatch, openCommandPalette, Keys } from '../src/index.js';
import { parseChord, setMacForTests, hotkeyBound } from '../src/hotkeys.js';

beforeEach(() => setMacForTests(false));
afterEach(() => { cleanup(); localStorage.clear(); setMacForTests(null); });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const key = (k, opts = {}, el = document.activeElement || document.body) => fireEvent.keyDown(el, { key: k, ...opts });
const dialog = () => screen.queryByRole('dialog');
const options = () => within(dialog()).queryAllByRole('option').map((o) => o.textContent);
const input = () => within(dialog()).getByRole('combobox');

describe('key names', () => {
  it('parses chords and shows ⌘ on a Mac, Ctrl elsewhere', () => {
    expect(parseChord('mod+shift+p')).toMatchObject({ key: 'p', mod: true, shift: true });
    expect(parseChord('esc').key).toBe('escape');
    expect(formatKeys('mod+k', true)).toBe('⌘K');
    expect(formatKeys('mod+k', false)).toBe('Ctrl+K');
    expect(formatKeys('mod+shift+p', true)).toBe('⇧⌘P');
    expect(formatKeys('g i', false)).toBe('G then I');
    expect(formatKeys('?', false)).toBe('?');
  });

  it('Keys draws one <kbd> per part', () => {
    const { container } = render(<Keys keys="mod+k" />);
    expect([...container.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Ctrl', 'K']);
  });
});

describe('useHotkeys', () => {
  function Keyed({ table }) { useHotkeys(table); return <div><input aria-label="Field" /><div role="dialog"><button type="button">In dialog</button></div></div>; }

  it('runs mod keys (Ctrl off a Mac, ⌘ on one), even while typing', () => {
    const run = vi.fn();
    render(<Keyed table={{ 'mod+s': run }} />);
    key('s', { ctrlKey: true }, document.body);
    expect(run).toHaveBeenCalledTimes(1);
    key('s', { metaKey: true }, document.body);
    expect(run).toHaveBeenCalledTimes(1);
    key('s', { ctrlKey: true }, screen.getByLabelText('Field'));
    expect(run).toHaveBeenCalledTimes(2);
    setMacForTests(true);
    key('s', { metaKey: true }, document.body);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('ignores plain keys while typing and inside a dialog, and keys already handled', () => {
    const run = vi.fn();
    render(<Keyed table={[{ keys: '?', run }]} />);
    key('?', { shiftKey: true }, screen.getByLabelText('Field'));
    key('?', { shiftKey: true }, screen.getByText('In dialog'));
    const e = new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true });
    e.preventDefault();
    document.body.dispatchEvent(e);
    expect(run).not.toHaveBeenCalled();
    key('?', { shiftKey: true }, document.body);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs a sequence typed within a second, and not after', () => {
    const run = vi.fn();
    render(<Keyed table={[{ keys: 'g i', run }]} />);
    vi.useFakeTimers();
    try {
      key('g', {}, document.body); vi.advanceTimersByTime(500); key('i', {}, document.body);
      expect(run).toHaveBeenCalledTimes(1);
      key('g', {}, document.body); vi.advanceTimersByTime(1200); key('i', {}, document.body);
      expect(run).toHaveBeenCalledTimes(1);
      key('g', {}, document.body); key('x', {}, document.body); key('i', {}, document.body);
      expect(run).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('uses the newest run function and unregisters on unmount', () => {
    const a = vi.fn(); const b = vi.fn();
    const { rerender, unmount } = render(<Keyed table={{ 'mod+j': a }} />);
    rerender(<Keyed table={{ 'mod+j': b }} />);
    key('j', { ctrlKey: true }, document.body);
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    expect(hotkeyBound('mod+j')).toBe(true);
    unmount();
    expect(hotkeyBound('mod+j')).toBe(false);
  });
});

describe('fuzzyMatch', () => {
  it('matches word starts and letters in order, and marks them', () => {
    expect(fuzzyMatch('inv rep', 'Inventory report').ranges).toEqual([[0, 3], [10, 13]]);
    expect(fuzzyMatch('ivrp', 'Inventory report')).not.toBeNull();
    expect(fuzzyMatch('xyz', 'Inventory report')).toBeNull();
    expect(fuzzyMatch('rep inv', 'Inventory report')).toBeNull();
  });

  it('ranks word starts over letters inside words', () => {
    const a = fuzzyMatch('le', 'Leads').score;
    const b = fuzzyMatch('le', 'Vehicle list').score;
    const c = fuzzyMatch('le', 'Settle up')?.score;
    expect(a).toBeGreaterThan(b);
    expect(fuzzyMatch('le', 'Leads').score).toBeGreaterThan(fuzzyMatch('le', 'Leads archive').score);
    expect(c == null || a > c).toBe(true);
  });
});

const NAV = [
  { value: 'home', label: 'Home' },
  { section: 'Sales' },
  { value: 'leads', label: 'Leads', keywords: 'prospects' },
  { value: 'inventory', label: 'Inventory report' },
  { section: 'Admin' },
  { value: 'users', label: 'Users' },
];

function App({ commands, searchExtra, onChange = () => {} }) {
  const [tab, setTab] = useState('home');
  return (
    <>
      <NavMenu prefKey="t.menu" items={NAV} value={tab} onChange={(v) => { setTab(v); onChange(v); }} searchExtra={searchExtra} searchDelay={0} />
      <p>Tab: {tab}</p>
      <CommandPalette commands={commands} />
    </>
  );
}

describe('CommandPalette', () => {
  it('takes ⌘K from NavMenu, lists its pages and opens one through onChange', async () => {
    const onChange = vi.fn();
    render(<App onChange={onChange} />);
    key('k', { ctrlKey: true }, document.body);
    await tick();
    expect(dialog()).not.toBeNull();
    expect(document.activeElement).toBe(input());
    expect(options()).toEqual(expect.arrayContaining(['Home', 'LeadsSales', 'Inventory reportSales', 'UsersAdmin']));
    fireEvent.change(input(), { target: { value: 'inv rep' } });
    expect(options()[0]).toBe('Inventory reportSales');
    expect(within(dialog()).getAllByRole('option')[0].querySelectorAll('mark').length).toBe(2);
    key('Enter', {}, input());
    await tick();
    expect(dialog()).toBeNull();
    expect(onChange).toHaveBeenCalledWith('inventory');
    expect(screen.getByText('Tab: inventory')).toBeTruthy();
  });

  it('leaves "/" with the menu search', async () => {
    render(<App />);
    key('/', {}, document.body);
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(dialog()).toBeNull();
    expect(document.activeElement?.getAttribute('aria-label') || document.activeElement?.placeholder).toMatch(/search menu/i);
  });

  it('finds pages by keyword, moves with arrows and closes on Esc', async () => {
    render(<App />);
    act(() => openCommandPalette());
    await tick();
    fireEvent.change(input(), { target: { value: 'prospects' } });
    expect(options()).toEqual(['LeadsSales']);
    fireEvent.change(input(), { target: { value: 'zzzz' } });
    expect(within(dialog()).getByRole('status').textContent).toMatch(/Nothing matches/);
    fireEvent.change(input(), { target: { value: '' } });
    const first = input().getAttribute('aria-activedescendant');
    key('ArrowDown', {}, input());
    expect(input().getAttribute('aria-activedescendant')).not.toBe(first);
    key('Escape', {}, input());
    await tick();
    expect(dialog()).toBeNull();
  });

  it('shows commands in groups with their keys, and the last picks under Recent', async () => {
    const save = vi.fn();
    function WithTable() { useHotkeys([{ keys: 'mod+s', label: 'Save', group: 'Actions', run: save }]); return null; }
    const newLead = vi.fn();
    render(<><WithTable /><App commands={[{ label: 'New lead', group: 'Create', keys: 'n l', run: newLead }]} /></>);
    act(() => openCommandPalette());
    await tick();
    const heads = [...dialog().querySelectorAll('.mk-palette-heading')].map((h) => h.textContent);
    expect(heads).toEqual(['Create', 'Actions', 'Pages']);
    expect(options()).toContain('New leadN then L');
    expect(options()).toContain('SaveCtrl+S');
    fireEvent.change(input(), { target: { value: 'save' } });
    key('Enter', {}, input());
    await tick();
    expect(save).toHaveBeenCalledTimes(1);
    act(() => openCommandPalette());
    await tick();
    expect(dialog().querySelector('.mk-palette-heading').textContent).toBe('Recent');
    expect(options()[0]).toBe('SaveCtrl+S');
    expect(JSON.parse(localStorage.getItem('mk.palette.recent')).ids[0]).toBe('key:Save');
  });

  it('opens a nested page, goes back with Backspace, and finds children from the top', async () => {
    const light = vi.fn(); const dark = vi.fn();
    render(<App commands={[{ label: 'Theme', items: [{ label: 'Light', run: light }, { label: 'Dark', run: dark }] }]} />);
    act(() => openCommandPalette());
    await tick();
    fireEvent.click(within(dialog()).getByText('Theme'));
    expect(options()).toEqual(['Light', 'Dark']);
    expect(within(dialog()).getByRole('button', { name: /Back from Theme/ })).toBeTruthy();
    key('Backspace', {}, input());
    expect(options()).toContain('Theme');
    fireEvent.change(input(), { target: { value: 'dark' } });
    expect(options()[0]).toBe('DarkTheme');
    key('Enter', {}, input());
    await tick();
    expect(dark).toHaveBeenCalledTimes(1);
    act(() => openCommandPalette());
    await tick();
    expect(options()[0]).toBe('DarkTheme');
  });

  it("adds the NavMenu's record search under the pages", async () => {
    const searchExtra = vi.fn(async (q) => [{ section: 'Cars', items: [{ key: 'c1', label: `2019 Camry (${q})`, detail: 'Stock 4411', onClick: vi.fn() }], more: { label: 'See all cars', href: '#cars' } }]);
    render(<App searchExtra={searchExtra} />);
    act(() => openCommandPalette());
    await tick();
    fireEvent.change(input(), { target: { value: 'camry' } });
    await waitFor(() => expect(options()).toContain('2019 Camry (camry)Stock 4411'));
    expect(options()).toContain('See all cars');
    expect([...dialog().querySelectorAll('.mk-palette-heading')].map((h) => h.textContent)).toContain('Cars');
  });

  it('works without a NavMenu from pages and onPage', async () => {
    const onPage = vi.fn();
    render(<CommandPalette pages={NAV} onPage={onPage} open onOpenChange={() => {}} />);
    await tick();
    fireEvent.click(within(dialog()).getByText('Users'));
    await tick();
    expect(onPage).toHaveBeenCalledWith('users');
  });
});

describe('ShortcutSheet', () => {
  it('opens on "?" and lists every labelled key by group, ⌘ on a Mac', async () => {
    setMacForTests(true);
    function Page() {
      useHotkeys([
        { keys: 'g i', label: 'Go to inventory', group: 'Go to', run: () => {} },
        { keys: ['mod+s', 'ctrl+enter'], label: 'Save', group: 'Actions', run: () => {} },
        { keys: 'x', run: () => {} },
        { label: 'Palette only', run: () => {} },
      ]);
      return <><ShortcutSheet /><CommandPalette /></>;
    }
    render(<Page />);
    key('?', { shiftKey: true }, document.body);
    await tick();
    const d = dialog();
    expect(within(d).getByText('Keyboard shortcuts', { selector: 'h2' })).toBeTruthy();
    const heads = [...d.querySelectorAll('.mk-shortcuts-heading')].map((h) => h.textContent);
    expect(heads).toEqual(['Go to', 'Actions', 'General']);
    const rows = [...d.querySelectorAll('.mk-shortcuts-row')].map((r) => r.textContent);
    expect(rows).toEqual(['Go to inventoryGthenI', 'Save⌘Sor⌃Enter', 'Keyboard shortcuts?', 'Search pages and commands⌘K']);
  });
});

describe('review fixes', () => {
  it('a palette row runs the latest function and drops an entry once it is disabled', async () => {
    const seen = [];
    function Page({ n, off }) { useHotkeys([{ label: 'Save', disabled: off, run: () => seen.push(n) }]); return null; }
    const cmds = [];
    const { rerender } = render(<><Page n={0} /><CommandPalette commands={cmds} /></>);
    rerender(<><Page n={2} /><CommandPalette commands={cmds} /></>);
    act(() => openCommandPalette());
    await tick();
    fireEvent.click(within(dialog()).getByText('Save'));
    await tick();
    expect(seen).toEqual([2]);
    rerender(<><Page n={3} off /><CommandPalette commands={cmds} /></>);
    act(() => openCommandPalette());
    await tick();
    expect(options()).not.toContain('Save');
  });

  it('NavMenu page changes reach the palette under StrictMode', async () => {
    function Host() {
      const [items, setItems] = useState(NAV);
      return <><button type="button" onClick={() => setItems([...NAV, { value: 'new', label: 'Brand new page' }])}>Add</button>
        <NavMenu prefKey="t.menu2" items={items} value="home" onChange={() => {}} /><CommandPalette /></>;
    }
    render(<StrictMode><Host /></StrictMode>);
    fireEvent.click(screen.getByText('Add'));
    await tick();
    act(() => openCommandPalette());
    await tick();
    expect(options()).toContain('Brand new pageAdmin');
  });

  it('keeps focus in the box after opening a nested page and going back', async () => {
    render(<CommandPalette commands={[{ label: 'Theme', items: [{ label: 'Light', run: () => {} }] }]} />);
    act(() => openCommandPalette());
    await tick();
    fireEvent.click(within(dialog()).getByText('Theme'));
    await tick();
    expect(document.activeElement).toBe(input());
    fireEvent.click(within(dialog()).getByRole('button', { name: /Back from Theme/ }));
    await tick();
    expect(document.activeElement).toBe(input());
  });

  it('does not finish a sequence in a text field, ignores key repeat, and binds nested command keys', async () => {
    const go = vi.fn(); const dark = vi.fn();
    function Page() { useHotkeys([{ keys: 'g i', run: go }]); return <input aria-label="Field" />; }
    render(<><Page /><CommandPalette commands={[{ label: 'Theme', items: [{ label: 'Dark', keys: 'mod+shift+d', run: dark }] }]} /></>);
    key('g', {}, document.body);
    key('i', {}, screen.getByLabelText('Field'));
    expect(go).not.toHaveBeenCalled();
    key('k', { ctrlKey: true }, document.body);
    await tick();
    key('k', { ctrlKey: true, repeat: true }, input());
    await tick();
    expect(dialog()).not.toBeNull();
    key('Escape', {}, input());
    await tick();
    key('d', { ctrlKey: true, shiftKey: true }, document.body);
    await tick();
    expect(dark).toHaveBeenCalledTimes(1);
  });

  it('lets NavMenu keep Ctrl+K inside another dialog', async () => {
    render(<><App /><Modal open onClose={() => {}} title="Edit"><input aria-label="Name" /></Modal></>);
    await tick();
    const e = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
    screen.getByLabelText('Name').dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(document.querySelector('.mk-palette')).toBeNull();
  });

  it('matches Ctrl+K on a non-Latin layout by the physical key', async () => {
    const run = vi.fn();
    function Page() { useHotkeys({ 'mod+k': run }); return null; }
    render(<Page />);
    key('л', { ctrlKey: true, code: 'KeyK' }, document.body);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
