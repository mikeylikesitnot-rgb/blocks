import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import {
  SidebarLayout, NavList, InitialIcon, ThemeSwitch, initials, FilterMenu, filterSummary,
  GroupedList, highlight, useUrlList, useTheme, SHELL_OPEN_EVENT,
} from '../src/index.js';

afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); try { localStorage.clear(); } catch { /* */ } });

const OPTS = [{ value: 'live', label: 'Live' }, { value: 'progress', label: 'In progress' }, { value: 'planned', label: 'Planned' }];

describe('highlight', () => {
  it('marks every typed word, case-insensitive', () => {
    const { container } = render(<p>{highlight('Sync all projects', 'SYNC proj')}</p>);
    expect([...container.querySelectorAll('mark.mk-mark')].map((m) => m.textContent)).toEqual(['Sync', 'proj']);
    expect(container.textContent).toBe('Sync all projects');
  });
  it('returns the plain string with no query or no match, and escapes regex', () => {
    expect(highlight('abc', '')).toBe('abc');
    expect(highlight('abc', 'zz')).toBe('abc');
    const { container } = render(<p>{highlight('cost (est.)', '(est.')}</p>);
    expect(container.querySelector('mark').textContent).toBe('(est.');
  });
});

describe('FilterMenu', () => {
  it('summarises the choice like a select', () => {
    expect(filterSummary('Status', OPTS, [], 'All statuses')).toBe('All statuses');
    expect(filterSummary('Status', OPTS, ['live', 'planned'])).toBe('Live, Planned');
    expect(filterSummary('Status', OPTS, ['live', 'planned', 'progress'])).toBe('Status: 3 selected');
  });

  function Harness() {
    const [v, setV] = useState([]);
    return <><FilterMenu label="Status" allLabel="All statuses" options={OPTS} value={v} onChange={setV} /><output>{v.join(',')}</output><button>outside</button></>;
  }

  it('stays open while ticking, keeps option order, clears, closes on Esc and outside click', () => {
    render(<Harness />);
    const btn = screen.getByRole('button', { name: 'All statuses' });
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByLabelText('Planned'));
    fireEvent.click(screen.getByLabelText('Live'));
    expect(screen.getByRole('group', { name: 'Status' })).toBeTruthy();
    expect(document.querySelector('output').textContent).toBe('live,planned');
    expect(btn.className).toContain('mk-filter-btn-active');
    expect(btn.getAttribute('aria-label')).toBe('Status: Live, Planned');
    fireEvent.click(screen.getByLabelText('In progress'));
    expect(btn.getAttribute('aria-label')).toBeNull();
    expect(btn.textContent).toBe('Status: 3 selected');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(document.querySelector('output').textContent).toBe('');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group')).toBeNull();
    expect(document.activeElement).toBe(btn);
    fireEvent.click(btn);
    fireEvent.mouseDown(screen.getByText('outside'));
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('search: filters by label, Enter ticks the only match, clears on close; number = threshold', () => {
    function S({ search }) {
      const [v, setV] = useState([]);
      return <><FilterMenu label="Status" allLabel="All statuses" options={OPTS} value={v} onChange={setV} search={search} /><output>{v.join(',')}</output></>;
    }
    const { unmount } = render(<S search />);
    const btn = screen.getByRole('button', { name: 'All statuses' });
    fireEvent.click(btn);
    const box = screen.getByRole('searchbox', { name: 'Search Status' });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: 'PLAN' } });
    expect(screen.queryByLabelText('Live')).toBeNull();
    expect(screen.getByLabelText('Planned')).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(document.querySelector('output').textContent).toBe('planned');
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(screen.getByText('No matches')).toBeTruthy();
    fireEvent.click(btn); fireEvent.click(btn);
    expect(screen.getByRole('searchbox').value).toBe('');
    unmount();
    render(<S search={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'All statuses' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('says so when there is nothing to filter', () => {
    render(<FilterMenu label="Area" options={[]} value={[]} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Area' }));
    expect(screen.getByText('Nothing to filter yet')).toBeTruthy();
  });
});

describe('useUrlList', () => {
  it('reads and writes a comma list in the URL', () => {
    window.history.replaceState(null, '', '/?status=live,planned');
    let api;
    function H() { api = useUrlList('status'); return null; }
    render(<H />);
    expect(api[0]).toEqual(['live', 'planned']);
    act(() => api[1](['progress']));
    expect(window.location.search).toBe('?status=progress');
    act(() => api[1]([]));
    expect(window.location.search).toBe('');
    expect(api[0]).toEqual([]);
  });
  it('returns the same array until the URL changes', () => {
    window.history.replaceState(null, '', '/?s=a,b');
    const seen = [];
    function H({ n }) { seen.push(useUrlList('s')[0]); return n; }
    const { rerender } = render(<H n={1} />);
    rerender(<H n={2} />);
    expect(seen[0]).toBe(seen[1]);
  });
});

describe('NavList', () => {
  it('marks the current item, renders sections and hot counts, and reports picks', () => {
    const picked = [];
    render(<NavList label="Projects" value="kit" onChange={(v) => picked.push(v)} items={[
      { value: '', label: 'All projects', count: 8 },
      { section: 'Projects', count: 2 },
      { value: 'kit', label: 'mn-kit', count: '1 building', hot: true },
      { value: 'hub', label: 'Project Hub', count: 0 },
    ]} />);
    expect(screen.getByRole('navigation', { name: 'Projects' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /mn-kit/ }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: /All projects/ }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByText('1 building').className).toContain('mk-nav-count-hot');
    expect(screen.getByText('0')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Project Hub/ }));
    expect(picked).toEqual(['hub']);
  });
});

describe('InitialIcon', () => {
  it('uses capitals, else first letters, and wraps the colour', () => {
    expect(initials('Project Hub')).toBe('PH');
    expect(initials('mn-kit')).toBe('MN');
    const { container } = render(<><InitialIcon name="x" color={9} /><InitialIcon tone="ink">✱</InitialIcon></>);
    const [a, b] = container.querySelectorAll('.mk-initial');
    expect(a.style.background).toBe('var(--mk-cat-2)');
    expect(b.textContent).toBe('✱');
    expect(b.className).toContain('mk-initial-ink');
  });
});

describe('SidebarLayout', () => {
    // jsdom has no PointerEvent: without one, fireEvent.pointer* drops clientX.
    if (!window.PointerEvent) {
      window.PointerEvent = class extends MouseEvent {
        constructor(type, init = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
      };
    }
  it('opens the phone menu, closes on a nav pick and on Esc', () => {
    const { container } = render(
      <SidebarLayout brand="Hub" sidebar={<NavList items={[{ value: 'a', label: 'Alpha' }]} onChange={() => {}} />}>
        <p>Page</p>
      </SidebarLayout>,
    );
    const shell = container.querySelector('.mk-shell');
    const menu = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(menu);
    expect(shell.className).toContain('mk-shell-open');
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('main').hasAttribute('inert')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(shell.className).not.toContain('mk-shell-open');
    expect(container.querySelector('main').hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(menu);
    fireEvent.click(menu);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(shell.className).not.toContain('mk-shell-open');
    expect(document.activeElement).toBe(menu);
    expect(screen.getByRole('main').textContent).toBe('Page');
  });

  it('has no Hide menu button unless collapsible', () => {
    render(<SidebarLayout sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    expect(screen.queryByRole('button', { name: 'Hide menu' })).toBeNull();
  });

  it('collapsible: Hide menu turns the desktop sidebar into the slide-out menu, Keep menu open pins it', () => {
    const changes = [];
    const { container } = render(
      <SidebarLayout collapsible onPinnedChange={(p) => changes.push(p)} brand="Hub"
        sidebar={<NavList items={[{ value: 'a', label: 'Alpha' }]} onChange={() => {}} />}>
        <p>Page</p>
      </SidebarLayout>,
    );
    const shell = container.querySelector('.mk-shell');
    expect(shell.className).not.toContain('mk-shell-unpinned');
    fireEvent.click(screen.getByRole('button', { name: 'Hide menu' }));
    expect(shell.className).toContain('mk-shell-unpinned');
    expect(changes).toEqual([false]);
    // ☰ opens it over the page; picking a page closes it.
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(shell.className).toContain('mk-shell-open');
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(shell.className).not.toContain('mk-shell-open');
    // The shortcut event opens it on desktop too while it is hidden.
    act(() => { window.dispatchEvent(new Event(SHELL_OPEN_EVENT)); });
    expect(shell.className).toContain('mk-shell-open');
    fireEvent.click(screen.getByRole('button', { name: 'Keep menu open' }));
    expect(shell.className).not.toContain('mk-shell-unpinned');
    expect(shell.className).not.toContain('mk-shell-open');
    expect(changes).toEqual([false, true]);
  });

  it('has no resize handle unless resizable', () => {
    render(<SidebarLayout sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    expect(screen.queryByRole('separator', { name: 'Resize menu' })).toBeNull();
  });

  it('resizable: arrow keys, Home/End and Enter set the width within min/max; reset reports null', () => {
    const changes = [];
    const { container } = render(
      <SidebarLayout resizable defaultSidebarWidth={260} minWidth={200} maxWidth={400}
        onSidebarWidthChange={(w) => changes.push(w)} sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>,
    );
    const shell = container.querySelector('.mk-shell');
    const handle = screen.getByRole('separator', { name: 'Resize menu' });
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('260px');
    expect(handle.getAttribute('aria-valuenow')).toBe('260');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('276px');
    fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true });
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('228px');
    fireEvent.keyDown(handle, { key: 'End' });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('400px');
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('200px');
    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('');
    expect(changes).toEqual([276, 228, 400, 400, 200, null]);
  });

  it('resizable: dragging the handle reports the width once, when the drag ends; double-click resets', () => {
    const changes = [];
    const { container, rerender } = render(
      <SidebarLayout resizable sidebarWidth={250} onSidebarWidthChange={(w) => changes.push(w)} sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>,
    );
    const shell = container.querySelector('.mk-shell');
    const handle = screen.getByRole('separator', { name: 'Resize menu' });
    fireEvent.pointerDown(handle, { button: 0, clientX: 250, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 300, pointerId: 1 });
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('300px');
    fireEvent.pointerMove(handle, { clientX: 900, pointerId: 1 });
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('400px');
    expect(changes).toEqual([]);
    fireEvent.pointerUp(handle, { clientX: 900, pointerId: 1 });
    expect(changes).toEqual([400]);
    // Controlled: shows the saved value until the parent passes the new one.
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('250px');
    rerender(<SidebarLayout resizable sidebarWidth={400} onSidebarWidthChange={(w) => changes.push(w)} sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    expect(shell.style.getPropertyValue('--mk-sidebar-w')).toBe('400px');
    // A double-click right after a drag that moved the edge is the second drag, not a reset.
    fireEvent.doubleClick(handle);
    expect(changes).toEqual([400]);
    const now = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 1000);
    fireEvent.doubleClick(handle);
    spy.mockRestore();
    expect(changes).toEqual([400, null]);
  });

  it('resizable: unmounting mid-drag clears the page-wide resize cursor', () => {
    const { unmount } = render(<SidebarLayout resizable sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    const handle = screen.getByRole('separator', { name: 'Resize menu' });
    fireEvent.pointerDown(handle, { button: 0, clientX: 200, pointerId: 1 });
    expect(document.documentElement.classList.contains('mk-shell-resizing')).toBe(true);
    unmount();
    expect(document.documentElement.classList.contains('mk-shell-resizing')).toBe(false);
  });

  it('resizable: no handle while a collapsible sidebar is hidden', () => {
    render(<SidebarLayout resizable collapsible pinned={false} sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    expect(screen.queryByRole('separator', { name: 'Resize menu' })).toBeNull();
  });

  it('collapsible follows a controlled `pinned`', () => {
    const { container, rerender } = render(<SidebarLayout collapsible pinned={false} sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    expect(container.querySelector('.mk-shell').className).toContain('mk-shell-unpinned');
    rerender(<SidebarLayout collapsible pinned sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    expect(container.querySelector('.mk-shell').className).not.toContain('mk-shell-unpinned');
  });

  it('closes the slide-out when `pinned` turns true from outside, so the page is not left inert', () => {
    const { container, rerender } = render(<SidebarLayout collapsible pinned={false} sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(container.querySelector('main').hasAttribute('inert')).toBe(true);
    rerender(<SidebarLayout collapsible pinned sidebar={<p>Nav</p>}><p>Page</p></SidebarLayout>);
    expect(container.querySelector('.mk-shell').className).not.toContain('mk-shell-open');
    expect(container.querySelector('main').hasAttribute('inert')).toBe(false);
  });
});

describe('ThemeSwitch', () => {
  it('stays in step with other useTheme users', () => {
    let api;
    function Other() { api = useTheme(); return null; }
    render(<><ThemeSwitch /><Other /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(api[0]).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    act(() => api[1]('system'));
    expect(screen.getByRole('button', { name: 'Auto' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('ThemeSwitch compact (BLK-154)', () => {
  it('is full width by default and compact only when asked, alongside icons and className', () => {
    const { container, rerender } = render(<ThemeSwitch />);
    const sw = () => container.querySelector('.mk-theme-switch');
    expect(sw().classList.contains('mk-theme-switch-compact')).toBe(false);
    rerender(<ThemeSwitch compact icons className="mine" />);
    expect(sw().classList.contains('mk-theme-switch-compact')).toBe(true);
    expect(sw().classList.contains('mine')).toBe(true);
    expect(sw().querySelectorAll('svg').length).toBe(2);
  });
  it('still follows useTheme when compact', () => {
    render(<ThemeSwitch compact />);
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(screen.getByRole('button', { name: 'Light' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('group', { name: 'Appearance' })).toBeTruthy();
  });
});

describe('ThemeSwitch thumb (BLK-157)', () => {
  const WIDTHS = { Auto: 100, Light: 100, Dark: 100 };
  const origW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  const origL = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft');
  // jsdom has no layout: give each segment button a width, laid out left to right after 2px of padding.
  function stubLayout(widths) {
    const order = ['Auto', 'Light', 'Dark'];
    const w = (el) => (el.classList?.contains('mk-seg-btn') ? widths[el.textContent] : 0);
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return w(this); } });
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
      configurable: true,
      get() {
        if (!this.classList?.contains('mk-seg-btn')) return 0;
        let x = 2;
        for (const t of order) { if (t === this.textContent) break; x += widths[t]; }
        return x;
      },
    });
  }
  beforeEach(() => { localStorage.clear?.(); document.documentElement.removeAttribute('data-theme'); });
  afterEach(() => {
    if (origW) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origW); else delete HTMLElement.prototype.offsetWidth;
    if (origL) Object.defineProperty(HTMLElement.prototype, 'offsetLeft', origL); else delete HTMLElement.prototype.offsetLeft;
  });
  const track = () => screen.getByRole('group', { name: 'Appearance' });
  // jsdom may lack PointerEvent (and its clientX), so send a MouseEvent named like the pointer event with the extras attached.
  const fire = (el, type, init) => {
    const { pointerId = 1, pointerType = 'mouse', isPrimary = true, ...mouse } = init;
    const e = new MouseEvent(type.toLowerCase(), { bubbles: true, cancelable: true, ...mouse });
    Object.assign(e, { pointerId, pointerType, isPrimary });
    return fireEvent(el, e);
  };
  const ev = (type, x, pointerType = 'mouse', extra = {}) =>
    fire(track(), type, { clientX: x, pointerId: 1, pointerType, isPrimary: true, button: 0, buttons: type === 'pointerUp' ? 0 : 1, ...extra });
  const pressed = () => screen.getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true').textContent;
  const thumbX = () => track().style.getPropertyValue('--mk-thumb-x');

  it('shows no thumb until measured and keeps the pressed button as the highlight', () => {
    const { container } = render(<ThemeSwitch />);
    expect(container.querySelector('.mk-theme-switch').hasAttribute('data-thumb')).toBe(false);
    expect(container.querySelector('.mk-theme-thumb')).toBeTruthy();
  });

  it('rests the thumb behind the selected button once measured', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />);
    expect(track().hasAttribute('data-thumb')).toBe(true);
    expect(thumbX()).toBe('2px'); // Auto is selected first
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(thumbX()).toBe('202px');
    expect(track().style.getPropertyValue('--mk-thumb-w')).toBe('100px');
  });

  for (const type of ['mouse', 'touch', 'pen']) {
    it(`follows a ${type} drag and snaps to the nearest button on release`, () => {
      stubLayout(WIDTHS);
      render(<ThemeSwitch />);
      ev('pointerDown', 50, type);
      ev('pointerMove', 120, type);
      expect(track().classList.contains('mk-theme-switch-dragging')).toBe(true);
      expect(thumbX()).toBe('72px'); // centre 52 + 70 = 122, minus half of 100
      ev('pointerMove', 400, type); // far past the end: clamped to Dark's centre
      expect(thumbX()).toBe('202px');
      ev('pointerMove', 160, type); // centre 162: nearer Light (152) than Dark (252)
      ev('pointerUp', 160, type);
      expect(pressed()).toBe('Light');
      expect(track().classList.contains('mk-theme-switch-dragging')).toBe(false);
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });
  }

  it('clamps at the first button too', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />);
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    ev('pointerDown', 250);
    ev('pointerMove', -300);
    expect(thumbX()).toBe('2px');
    ev('pointerUp', -300);
    expect(pressed()).toBe('Auto');
  });

  it('snaps by button centre when compact buttons have unequal widths', () => {
    stubLayout({ Auto: 40, Light: 100, Dark: 44 }); // centres 22, 92, 164
    render(<ThemeSwitch compact />);
    ev('pointerDown', 22);
    ev('pointerMove', 130); // centre 130: Light (92, 38 away) vs Dark (164, 34 away)
    ev('pointerUp', 130);
    expect(pressed()).toBe('Dark');
    ev('pointerDown', 164);
    ev('pointerMove', 120); // centre 120: Light (28 away) vs Dark (44 away)
    ev('pointerUp', 120);
    expect(pressed()).toBe('Light');
  });

  it('a click selects once, with or without pointer events first', () => {
    stubLayout(WIDTHS);
    const save = vi.spyOn(Storage.prototype, 'setItem');
    render(<ThemeSwitch />);
    for (const type of ['mouse', 'touch']) {
      save.mockClear();
      ev('pointerDown', 250, type);
      ev('pointerUp', 250, type);
      fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
      expect(pressed()).toBe('Dark');
      expect(save.mock.calls.filter((c) => c[0] === 'mk-theme').length).toBe(1); // one change, never doubled
      fireEvent.click(screen.getByRole('button', { name: 'Auto' }));
    }
    save.mockRestore();
  });

  it('a press that moves less than the threshold stays a click, and a stuck press cannot block the next drag', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />);
    ev('pointerDown', 50);
    ev('pointerMove', 52);
    expect(track().classList.contains('mk-theme-switch-dragging')).toBe(false);
    // the pointer left the track without a pointerup reaching it; the next press still works
    ev('pointerDown', 50);
    ev('pointerMove', 160);
    ev('pointerUp', 160);
    expect(pressed()).toBe('Light');
  });

  it('a mouse that came back with no button down is hovering, not dragging', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />);
    ev('pointerDown', 50);
    ev('pointerMove', 52); // left the track and let go elsewhere: no pointerup reached us
    ev('pointerMove', 250, 'mouse', { buttons: 0 });
    ev('pointerMove', 252, 'mouse', { buttons: 0 });
    expect(track().classList.contains('mk-theme-switch-dragging')).toBe(false);
    ev('pointerUp', 252);
    expect(pressed()).toBe('Auto');
  });

  it('pressed away from the thumb, the thumb centres on the pointer; on the thumb, it keeps its grab offset', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />); // Auto selected, thumb centre 52
    ev('pointerDown', 250);
    ev('pointerMove', 240);
    expect(thumbX()).toBe('190px'); // centre 240, minus half of 100
    ev('pointerCancel', 240);
    ev('pointerDown', 20); // on the thumb, 32px left of its centre
    ev('pointerMove', 120);
    expect(thumbX()).toBe('102px'); // centre 152 = 120 + 32
  });

  it('a drag does not also click the button under the release point', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />);
    ev('pointerDown', 50);
    ev('pointerMove', 160);
    ev('pointerUp', 160);
    expect(pressed()).toBe('Light');
    fireEvent.click(screen.getByRole('button', { name: 'Dark' })); // the click a browser sends after a drag
    expect(pressed()).toBe('Light');
    fireEvent.click(screen.getByRole('button', { name: 'Dark' })); // a later, real click works
    expect(pressed()).toBe('Dark');
  });

  it('restores the thumb when the gesture is cancelled', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />);
    for (const cancel of [(x) => ev('pointerCancel', x), (x) => fire(track(), 'lostPointerCapture', { pointerId: 1 })]) {
      ev('pointerDown', 50);
      ev('pointerMove', 250);
      expect(thumbX()).toBe('202px');
      cancel(250);
      expect(thumbX()).toBe('2px');
      expect(pressed()).toBe('Auto');
    }
  });

  it('a lostpointercapture bubbling up from a button does not end a touch drag', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />);
    ev('pointerDown', 50, 'touch');
    ev('pointerMove', 250, 'touch');
    // on touch the pressed button holds the pointer first; handing it to the track fires this on the button
    fire(screen.getByRole('button', { name: 'Dark' }), 'lostPointerCapture', { pointerId: 1, pointerType: 'touch' });
    expect(track().classList.contains('mk-theme-switch-dragging')).toBe(true);
    expect(thumbX()).toBe('202px');
    ev('pointerUp', 250, 'touch');
    expect(pressed()).toBe('Dark');
  });

  it('Escape cancels a drag and leaves no listener behind', () => {
    stubLayout(WIDTHS);
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    render(<ThemeSwitch />);
    ev('pointerDown', 50);
    ev('pointerMove', 250);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(thumbX()).toBe('2px');
    ev('pointerUp', 250);
    expect(pressed()).toBe('Auto');
    const keydownAdds = add.mock.calls.filter((c) => c[0] === 'keydown').length;
    const keydownRemoves = remove.mock.calls.filter((c) => c[0] === 'keydown').length;
    expect(keydownAdds).toBeGreaterThan(0);
    expect(keydownRemoves).toBe(keydownAdds);
    add.mockRestore(); remove.mockRestore();
  });

  it('unmounting mid-drag removes the Escape listener and does not warn', () => {
    stubLayout(WIDTHS);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(<ThemeSwitch />);
    ev('pointerDown', 50);
    ev('pointerMove', 250);
    unmount();
    expect(remove.mock.calls.some((c) => c[0] === 'keydown')).toBe(true);
    expect(err).not.toHaveBeenCalled();
    err.mockRestore(); remove.mockRestore();
  });

  it('ignores a second pointer while one is dragging, and non-primary or right-button presses', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch />);
    ev('pointerDown', 50, 'touch');
    fire(track(), 'pointerDown', { clientX: 250, pointerId: 2, pointerType: 'touch', isPrimary: false });
    fire(track(), 'pointerMove', { clientX: 250, pointerId: 2, pointerType: 'touch', isPrimary: false });
    expect(track().classList.contains('mk-theme-switch-dragging')).toBe(false);
    ev('pointerUp', 50, 'touch');
    ev('pointerDown', 50, 'mouse', { button: 2 });
    ev('pointerMove', 250);
    expect(track().classList.contains('mk-theme-switch-dragging')).toBe(false);
  });

  it('keeps the group, aria-pressed buttons and keyboard selection', () => {
    stubLayout(WIDTHS);
    render(<ThemeSwitch icons />);
    expect(screen.getByRole('group', { name: 'Appearance' })).toBeTruthy();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    const light = screen.getByRole('button', { name: 'Light' });
    expect(light.tagName).toBe('BUTTON'); // a button: Tab focuses it, Enter and Space click it natively
    light.focus();
    expect(document.activeElement).toBe(light);
    fireEvent.click(light);
    expect(pressed()).toBe('Light');
  });
});

describe('GroupedList', () => {
  const groups = [
    { key: 'a', title: 'Alpha', note: '1 shown', items: [{ key: 1, id: 'F-001', badge: <span>Live</span>, title: 'Sync all', description: 'Sync every project', aside: ['Sync', '2026-11-13'] }] },
    { key: 'b', title: 'Beta', items: [] },
  ];
  it('renders headings, rows, side cells and highlights; skips empty groups', () => {
    const { container } = render(<GroupedList label="Features" query="sync" columns={['ID', 'Status', 'Feature', 'Area', 'Since']} groups={groups} />);
    expect(screen.getByRole('heading', { name: 'Alpha' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Beta' })).toBeNull();
    expect(container.querySelectorAll('.mk-glist-aside')).toHaveLength(2);
    expect(container.querySelectorAll('mark').length).toBe(3);
    expect(container.querySelector('.mk-glist').style.getPropertyValue('--mk-glist-cols')).toContain('repeat(2,');
  });
  it('has loading, error and default empty states', () => {
    const { rerender } = render(<GroupedList groups={[]} loading />);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    let retried = 0;
    rerender(<GroupedList groups={[]} error="Server said no" onRetry={() => { retried += 1; }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retried).toBe(1);
    rerender(<GroupedList groups={[]} />);
    expect(screen.getByText('Nothing here yet')).toBeTruthy();
  });
  it('names side cells for screen readers', () => {
    const { container } = render(<GroupedList columns={['ID', 'Status', 'Feature', 'Area']} groups={[{ key: 'a', items: [{ id: 'F-1', title: 'T', aside: ['Sync'] }] }]} />);
    expect(container.querySelector('.mk-glist-aside').textContent).toBe('Area: Sync');
  });
  it('shows `empty` when nothing is left', () => {
    render(<GroupedList groups={[{ key: 'b', title: 'Beta', items: [] }]} columns={['ID']} empty={<p>No features match</p>} />);
    expect(screen.getByText('No features match')).toBeTruthy();
    expect(document.querySelector('.mk-glist-head')).toBeNull();
  });
});
