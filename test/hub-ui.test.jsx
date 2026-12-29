import { describe, it, expect, afterEach, vi } from 'vitest';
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
