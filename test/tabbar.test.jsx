// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { SidebarLayout, NavMenu, BottomTabBar, Breadcrumbs, PageHeader, InboxIcon } from '../src/index.js';
import { resetTabWarnings, badgeOf } from '../src/TabBar.jsx';
import { NavList } from '../src/index.js';

beforeEach(() => {
  resetTabWarnings();
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

const NAV = [
  { value: 'home', label: 'Home', icon: <InboxIcon /> },
  { section: 'Sales' },
  { value: 'leads', label: 'Leads', count: 5, hot: true, note: '5 new' },
  { value: 'cars', label: 'Inventory', count: 42 },
  { value: 'tasks', label: 'Tasks' },
  { section: 'Admin' },
  { value: 'users', label: 'Users' },
  { value: 'settings', label: 'Settings' },
];

function App({ tabs = ['home', 'leads', 'cars', 'tasks'], menuTab, onChange = () => {} }) {
  const [tab, setTab] = useState('leads');
  return (
    <SidebarLayout brand="Dealer" tabs={tabs} menuTab={menuTab}
      sidebar={<NavMenu prefKey="t.tabs" items={NAV} value={tab} onChange={(v) => { setTab(v); onChange(v); }} />}>
      <p>Page: {tab}</p>
    </SidebarLayout>
  );
}
const bar = () => screen.getByRole('navigation', { name: 'Main pages' });
const tabNames = () => [...bar().querySelectorAll('.mk-tabbar-label')].map((b) => b.textContent);

describe('tab bar in SidebarLayout', () => {
  it('builds tabs from the NavMenu with labels, counts and the current page', () => {
    render(<App />);
    expect(tabNames()).toEqual(['Home', 'Leads', 'Inventory', 'Tasks', 'Menu']);
    expect(within(bar()).getByRole('button', { name: /Leads/ }).textContent).toBe('5Leads, 5 new');
    const leads = within(bar()).getByRole('button', { name: /Leads/ });
    expect(leads.getAttribute('aria-current')).toBe('page');
    expect(leads.querySelector('.mk-tabbar-badge-hot')).toBeTruthy();
    expect(document.querySelector('.mk-shell').classList.contains('mk-shell-has-tabs')).toBe(true);
  });

  it('opens a page through NavMenu onChange and moves the current mark', () => {
    const onChange = vi.fn();
    render(<App onChange={onChange} />);
    fireEvent.click(within(bar()).getByRole('button', { name: /Inventory/ }));
    expect(onChange).toHaveBeenCalledWith('cars');
    expect(screen.getByText('Page: cars')).toBeTruthy();
    expect(within(bar()).getByRole('button', { name: /Inventory/ }).getAttribute('aria-current')).toBe('page');
  });

  it('Menu opens the slide-out menu', () => {
    render(<App />);
    const menu = within(bar()).getByRole('button', { name: 'Menu' });
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menu);
    expect(document.querySelector('.mk-shell').classList.contains('mk-shell-open')).toBe(true);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
  });

  it('skips unknown values with a warning and keeps at most 4 pages beside Menu', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<App tabs={['home', 'nope', 'leads', 'cars', 'tasks', 'users']} />);
    expect(tabNames()).toEqual(['Home', 'Leads', 'Inventory', 'Tasks', 'Menu']);
    expect(warn.mock.calls.map((c) => c[0]).join('\n')).toMatch(/"nope"/);
    expect(warn.mock.calls.map((c) => c[0]).join('\n')).toMatch(/only 4 fit/);
  });

  it('menuTab={false} gives five pages, no Menu tab, and keeps ☰', () => {
    render(<App tabs={['home', 'leads', 'cars', 'tasks', 'users']} menuTab={false} />);
    expect(tabNames()).toEqual(['Home', 'Leads', 'Inventory', 'Tasks', 'Users']);
    expect(document.querySelector('.mk-shell').classList.contains('mk-shell-menu-tab')).toBe(false);
  });

  it('the Menu tab points at the menu it opens, and ☰ hides only then', () => {
    render(<App />);
    const menu = within(bar()).getByRole('button', { name: 'Menu' });
    const side = document.getElementById(menu.getAttribute('aria-controls'));
    expect(side.classList.contains('mk-shell-side')).toBe(true);
    expect(menu.hasAttribute('aria-haspopup')).toBe(false);
    expect(document.querySelector('.mk-shell').classList.contains('mk-shell-menu-tab')).toBe(true);
  });

  it('drops repeated values', () => {
    render(<App tabs={['home', 'leads', 'home', 'leads']} />);
    expect(tabNames()).toEqual(['Home', 'Leads', 'Menu']);
  });

  it('no false warning while the NavMenu items are still loading', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <SidebarLayout tabs={['home', 'leads']} sidebar={<NavMenu prefKey="t.load" items={[]} value="" onChange={() => {}} />}>
        <p>x</p>
      </SidebarLayout>,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once when the sidebar has no NavMenu', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <SidebarLayout tabs={['home']} sidebar={<NavList items={[{ value: 'home', label: 'Home' }]} value="home" onChange={() => {}} />}>
        <p>x</p>
      </SidebarLayout>,
    );
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(warn.mock.calls.map((c) => c[0]).join('\n')).toMatch(/needs a NavMenu/);
  });

  it('no tabs prop: no bar, no class', () => {
    render(<SidebarLayout sidebar={<NavMenu prefKey="t.x" items={NAV} value="home" onChange={() => {}} />}><p>x</p></SidebarLayout>);
    expect(screen.queryByRole('navigation', { name: 'Main pages' })).toBeNull();
    expect(document.querySelector('.mk-shell-has-tabs')).toBeNull();
  });
});

describe('BottomTabBar on its own', () => {
  it('takes items, value and onChange, and links with href', () => {
    const onChange = vi.fn();
    render(<BottomTabBar value="a" onChange={onChange} items={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta', href: '#b' }]} />);
    expect(screen.getByRole('button', { name: 'Alpha' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(screen.getByRole('link', { name: 'Beta' }));
    expect(onChange).toHaveBeenCalledWith('b', expect.anything());
  });
});

describe('BottomTabBar wide', () => {
  it('marks the bar wide only when asked, so it stays on wider screens', () => {
    const { container, rerender } = render(<BottomTabBar items={[{ value: 'a', label: 'Alpha' }]} />);
    expect(container.querySelector('nav').className).not.toContain('mk-tabbar-wide');
    rerender(<BottomTabBar wide items={[{ value: 'a', label: 'Alpha' }]} />);
    expect(container.querySelector('nav').className).toContain('mk-tabbar-wide');
  });
});

describe('badgeOf', () => {
  it('numbers, 99+, a dot for words, nothing for 0 or empty', () => {
    expect(badgeOf(5)).toBe('5');
    expect(badgeOf('12')).toBe('12');
    expect(badgeOf(210)).toBe('99+');
    expect(badgeOf(0)).toBe('');
    expect(badgeOf('0')).toBe('');
    expect(badgeOf('')).toBe('');
    expect(badgeOf(null)).toBe('');
    expect(badgeOf('new')).toBe('•');
    expect(badgeOf(<b>3</b>)).toBe('•');
  });
});

describe('Breadcrumbs', () => {
  it('marks the current page and links the rest', () => {
    const open = vi.fn();
    render(<Breadcrumbs items={[{ label: 'Inventory', href: '#cars' }, { label: '2019 Camry', onClick: open }, { label: 'Photos' }]} />);
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    const list = nav.querySelector('ol');
    expect(within(list).getByRole('link', { name: 'Inventory' }).getAttribute('href')).toBe('#cars');
    fireEvent.click(within(list).getByRole('button', { name: '2019 Camry' }));
    expect(open).toHaveBeenCalled();
    expect(within(list).getByText('Photos').getAttribute('aria-current')).toBe('page');
  });

  it('folds the middle into a … menu past max, and has a back link to the parent', async () => {
    const go = vi.fn();
    render(<Breadcrumbs items={[{ label: 'Home', href: '#' }, { label: 'Sales', onClick: go }, { label: 'Leads', href: '#l' }, { label: 'Ana Lopez', href: '#a' }, { label: 'Notes' }]} />);
    const list = document.querySelector('.mk-crumbs-list');
    expect([...list.children].map((li) => li.textContent.replace('/', ''))).toEqual(['Home', '…', 'Ana Lopez', 'Notes']);
    fireEvent.click(within(list).getByRole('button', { name: '2 more' }));
    await act(async () => {});
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sales' }));
    expect(go).toHaveBeenCalled();
    const back = document.querySelector('.mk-crumbs-back a');
    expect(back.getAttribute('href')).toBe('#a');
    expect(back.textContent).toBe('Ana Lopez');
  });

  it('max above 4 keeps more of the trail; folded items with neither link nor action are left out', () => {
    const items = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((l) => ({ label: l, href: l === 'C' || l === 'G' ? undefined : `#${l}` }));
    render(<Breadcrumbs items={items} max={6} />);
    const list = document.querySelector('.mk-crumbs-list');
    expect([...list.children].map((li) => li.textContent.replace('/', ''))).toEqual(['A', '…', 'D', 'E', 'F', 'G']);
    expect(within(list).getByRole('button', { name: '1 more' })).toBeTruthy();
  });

  it('a folded item runs its onClick and then follows its href', async () => {
    const assign = vi.fn();
    const orig = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...orig, assign } });
    try {
      const hit = vi.fn();
      render(<Breadcrumbs items={[{ label: 'A', href: '#a' }, { label: 'B', href: '#b', onClick: hit }, { label: 'C', href: '#c' }, { label: 'D', href: '#d' }, { label: 'E' }]} />);
      fireEvent.click(screen.getByRole('button', { name: '2 more' }));
      await act(async () => {});
      fireEvent.click(screen.getByRole('menuitem', { name: 'B' }));
      expect(hit).toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith('#b');
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: orig });
    }
  });

  it('the back link skips a parent that is plain text', () => {
    render(<Breadcrumbs items={[{ label: 'Inventory', href: '#cars' }, { label: '2019 Camry' }, { label: 'Photos' }]} />);
    const back = document.querySelector('.mk-crumbs-back a');
    expect(back.getAttribute('href')).toBe('#cars');
    expect(back.textContent).toBe('Inventory');
  });

  it('needs two items, and PageHeader puts them above the title', () => {
    const { container } = render(<Breadcrumbs items={[{ label: 'Only' }]} />);
    expect(container.innerHTML).toBe('');
    render(<PageHeader title="Photos" breadcrumbs={[{ label: 'Inventory', href: '#' }, { label: 'Photos' }]} />);
    const header = document.querySelector('.mk-page-header');
    expect(header.firstElementChild.classList.contains('mk-crumbs')).toBe(true);
  });
});
