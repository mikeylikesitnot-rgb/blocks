// @vitest-environment jsdom
// BLK-158: pinned tabs: pins, the most-used slot, their settings, and SidebarLayout's pinTabs.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { NavMenu, SidebarLayout, TabPinSettings, InboxIcon, useTabPins } from '../src/index.js';
import { addVisit, cleanPins, pickedPage, readTabPins, readTabVisits, saveTabPins, tabPages } from '../src/tabPins.js';
import { resetTabWarnings } from '../src/TabBar.jsx';

beforeEach(() => {
  resetTabWarnings();
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); localStorage.clear(); });

const PAGES = ['home', 'leads', 'cars', 'tasks', 'users'];
const OPTS = { pages: PAGES, defaults: ['home', 'leads', 'cars'], fallback: ['tasks'] };

describe('pins and the picked slot', () => {
  it('drops unknown pages and repeats, and tops up from the defaults', () => {
    expect(cleanPins(null, OPTS)).toEqual(['home', 'leads', 'cars']);
    expect(cleanPins(['users', 'users', 'gone', 7], OPTS)).toEqual(['users', 'home', 'leads']);
  });
  it('tops up from the other pages when the defaults are not enough', () => {
    expect(cleanPins([], { pages: ['a', 'b', 'c'], defaults: ['a'] })).toEqual(['a', 'b', 'c']);
  });
  it('picks the most visited page that is not pinned; the newest wins a tie', () => {
    let v = {};
    for (const k of ['users', 'tasks', 'tasks', 'home', 'home', 'home']) v = addVisit(v, k, 1, PAGES);
    expect(pickedPage(['home', 'leads', 'cars'], v, OPTS)).toBe('tasks');
    expect(pickedPage(['home'], { tasks: { count: 2, last: 1 }, users: { count: 2, last: 9 } }, OPTS)).toBe('users');
  });
  it('falls back when nothing was visited, skipping pinned fallbacks', () => {
    expect(tabPages(['home', 'leads', 'cars'], {}, OPTS)).toEqual(['home', 'leads', 'cars', 'tasks']);
    expect(pickedPage(['tasks', 'home', 'leads'], {}, OPTS)).toBe('cars');
  });
  it('does not count unknown pages and ignores counts for pages that are gone', () => {
    const v = {};
    expect(addVisit(v, 'gone', 1, PAGES)).toBe(v);
    expect(pickedPage(['home'], { gone: { count: 9, last: 1 }, users: { count: 1, last: 1 } }, OPTS)).toBe('users');
  });
  it('keeps pins per storage key', () => {
    saveTabPins(['users'], 'a');
    saveTabPins(['tasks'], 'b');
    expect(readTabPins('a')).toEqual(['users']);
    expect(readTabPins('b')).toEqual(['tasks']);
  });
});

const NAV = [
  { value: 'home', label: 'Home', icon: <InboxIcon /> },
  { section: 'Sales' },
  { value: 'leads', label: 'Leads', count: 5, hot: true },
  { value: 'cars', label: 'Inventory' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'users', label: 'Users' },
];
const PIN_OPTS = { defaults: ['home', 'leads', 'cars'], fallback: ['tasks'] };

function App({ wide = false }) {
  const [page, setPage] = useState('home');
  return (
    <SidebarLayout brand="Dealer" pinTabs={PIN_OPTS} tabsWide={wide}
      sidebar={<NavMenu prefKey="t.pins" items={NAV} value={page} onChange={setPage} />}>
      <p>Page: {page}</p>
      <TabPinSettings {...PIN_OPTS} pages={NAV.filter((n) => n.value).map((n) => ({ value: n.value, label: n.label }))} />
    </SidebarLayout>
  );
}
const bar = () => screen.getByRole('navigation', { name: 'Main pages' });
const tabNames = () => [...bar().querySelectorAll('.mk-tabbar-label')].map((b) => b.textContent);

describe('SidebarLayout pinTabs', () => {
  it('shows the pins, the fallback slot, then Menu, with the menu counts', () => {
    render(<App />);
    expect(tabNames()).toEqual(['Home', 'Leads', 'Inventory', 'Tasks', 'Menu']);
    expect(bar().querySelector('.mk-tabbar-badge-hot')?.textContent).toBe('5');
  });
  it('the fourth slot becomes the page opened most', () => {
    render(<App />);
    const navMenu = screen.getAllByRole('button', { name: /Users/ })[0];
    fireEvent.click(navMenu);
    expect(screen.getByText('Page: users')).toBeTruthy();
    expect(tabNames()).toEqual(['Home', 'Leads', 'Inventory', 'Users', 'Menu']);
  });
  it('changing a pin in TabPinSettings updates the bar at once; a repeat swaps', () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText('Tab 1'), { target: { value: 'users' } });
    expect(tabNames()).toEqual(['Users', 'Leads', 'Inventory', 'Home', 'Menu']); // Home was opened, and is free now
    fireEvent.change(screen.getByLabelText('Tab 2'), { target: { value: 'users' } });
    expect(tabNames()).toEqual(['Leads', 'Users', 'Inventory', 'Home', 'Menu']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to Home, Leads, Inventory' }));
    expect(tabNames().slice(0, 3)).toEqual(['Home', 'Leads', 'Inventory']);
  });
  it('picks up pins saved in another tab', () => {
    render(<App />);
    act(() => {
      localStorage.setItem('tabbar.pins', JSON.stringify(['tasks', 'users', 'home']));
      window.dispatchEvent(new StorageEvent('storage', { key: 'tabbar.pins' }));
    });
    expect(tabNames()).toEqual(['Tasks', 'Users', 'Home', 'Leads', 'Menu']);
  });
  it('tabsWide keeps the bar on wide screens', () => {
    const { container } = render(<App wide />);
    expect(container.querySelector('.mk-shell-tabs-wide')).toBeTruthy();
    expect(bar().classList.contains('mk-tabbar-wide')).toBe(true);
  });
});

function Counter({ current, pages = PAGES }) {
  useTabPins({ ...OPTS, pages, current });
  return null;
}
describe('useTabPins visit counting', () => {
  it('counts a page again after a stop somewhere that is not a page', () => {
    const { rerender } = render(<Counter current="users" />);
    rerender(<Counter current="project-12" />);
    rerender(<Counter current={null} />);
    rerender(<Counter current="users" />);
    expect(readTabVisits().users.count).toBe(2);
    expect(readTabVisits()['project-12']).toBeUndefined();
  });
  it('waits for the pages to load before counting the first arrival', () => {
    const { rerender } = render(<Counter current="users" pages={[]} />);
    expect(readTabVisits().users).toBeUndefined();
    rerender(<Counter current="users" pages={PAGES} />);
    expect(readTabVisits().users.count).toBe(1);
  });
});
