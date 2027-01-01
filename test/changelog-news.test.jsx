import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useEffect } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  Changelog, ChangelogPopup, SidebarLayout, BottomTabBar, changelogLabels, markChangesSeen, normalizeChangelog, unseenChanges, useChangelogUnread,
} from '../src/index.js';
import { readChangelog, staffCanSeeShot, staffChangelog } from '../server/index.js';

afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); });

const e = (id, date, more = {}) => ({ id, date, title: `Change ${id}`, type: 'fix', ...more });

describe('what is new to a person', () => {
  const seen = markChangesSeen([e('a', '2026-12-20'), e('b', '2026-12-19')], null, '2026-12-20');
  it('nothing on a first visit', () => expect(unseenChanges([e('a', '2026-12-20')], null)).toEqual([]));
  it('a second change on the same day counts, an old one written up later does not', () => {
    const list = [e('c', '2026-12-20'), e('a', '2026-12-20'), e('late', '2026-12-18'), e('old', '2026-11-02')];
    expect(unseenChanges(list, seen)).toEqual(['c', 'late']);
  });
  it('keeps ids a newer list held, and never moves back in time', () => {
    const later = markChangesSeen([e('c', '2026-12-24')], seen, '2026-12-24');
    const stale = markChangesSeen([e('a', '2026-12-20')], later, '2026-12-21');
    expect(stale.from).toBe(later.from);
    expect(unseenChanges([e('c', '2026-12-24')], stale)).toEqual([]);
  });
  it('a very busy week still fits a saved preference, with nothing seen coming back as new', () => {
    const list = Array.from({ length: 2000 }, (_, i) => e(`project:entry-with-a-long-name-${i}`, `2026-12-${String(24 - (i % 7)).padStart(2, '0')}`));
    const s = markChangesSeen(list, null, '2026-12-24');
    expect(JSON.stringify(s).length).toBeLessThan(16 * 1024);
    expect(unseenChanges(list, s)).toEqual([]);
  });
  it('a damaged saved value counts as a first visit', () => expect(unseenChanges([e('a', '2026-12-20')], { from: 'x', ids: 3 })).toEqual([]));
});

describe('useChangelogUnread', () => {
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const LIST = [e('new', day(0)), e('seen', day(1))];
  const SEEN = markChangesSeen([LIST[1]], null);
  let news;
  function Look() { useEffect(() => { news.open(); return news.leave; }, []); return null; } // eslint-disable-line react-hooks/exhaustive-deps
  function Probe({ entries, looking = false, ...io }) {
    news = useChangelogUnread(entries, { prefKey: 'x.seen', ...io });
    return <><output>{news.count}</output>{looking && <Look />}</>;
  }
  const count = () => document.querySelector('output').textContent;

  it('first visit: zero, and saved so the next change counts', async () => {
    const save = vi.fn().mockResolvedValue();
    render(<Probe entries={LIST} load={async () => null} save={save} />);
    await act(async () => {});
    expect(count()).toBe('0');
    expect(unseenChanges([e('next', day(0)), ...LIST], save.mock.calls[0][1])).toEqual(['next']);
  });
  it('looking clears the count on the account, keeps the marks until they leave', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const save = vi.fn().mockResolvedValue();
    const io = { load: async () => SEEN, save };
    const { rerender } = render(<Probe entries={LIST} {...io} />);
    await act(async () => {});
    expect(count()).toBe('1');
    expect(save).not.toHaveBeenCalled();
    rerender(<Probe entries={LIST} looking {...io} />);
    await act(async () => {});
    expect(count()).toBe('0');
    expect([...news.newIds]).toEqual(['new']);
    expect(save).toHaveBeenCalledTimes(1);
    // Popup closes as the page opens: still one visit.
    rerender(<Probe entries={LIST} {...io} />);
    rerender(<Probe entries={LIST} looking {...io} />);
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect([...news.newIds]).toEqual(['new']);
    rerender(<Probe entries={LIST} {...io} />);
    await act(async () => { vi.advanceTimersByTime(4000); });
    expect(news.newIds.size).toBe(0);
    expect(count()).toBe('0');
  });
  it('a list or account that failed to load clears and saves nothing', async () => {
    const save = vi.fn();
    const { rerender } = render(<Probe entries={null} looking load={async () => SEEN} save={save} />);
    await act(async () => {});
    expect(save).not.toHaveBeenCalled();
    rerender(<Probe entries={LIST} looking load={async () => SEEN} save={save} />);
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(1);
    cleanup();
    const save2 = vi.fn();
    render(<Probe entries={LIST} looking load={async () => { throw new Error('down'); }} save={save2} />);
    await act(async () => {});
    expect(count()).toBe('0');
    expect(save2).not.toHaveBeenCalled();
  });
  it('adds to what another device saved instead of replacing it', async () => {
    let account = SEEN;
    const io = { load: async () => account, save: async (_k, v) => { account = v; } };
    const { rerender } = render(<Probe entries={LIST} {...io} />);
    await act(async () => {});
    const phone = [e('phone', day(0)), ...LIST];
    account = markChangesSeen(phone, account);
    rerender(<Probe entries={LIST} looking {...io} />);
    await act(async () => {});
    expect(unseenChanges(phone, account)).toEqual([]);
  });
  it('closing the popup over the full page keeps the marks', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Probe entries={LIST} looking load={async () => SEEN} save={async () => {}} />);
    await act(async () => {});
    act(() => { news.open(); });
    act(() => { news.leave(); });
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect([...news.newIds]).toEqual(['new']);
  });
  it('reads { entries } and number ids like the list does', () => {
    expect(unseenChanges({ entries: [e(7, day(0))] }, SEEN)).toEqual(['7']);
  });
  it('without an account it is kept in this browser', async () => {
    render(<Probe entries={LIST} />);
    await act(async () => {});
    expect(JSON.parse(localStorage.getItem('x.seen')).ids).toHaveLength(2);
  });
});

describe('Changelog grouped by week', () => {
  const LIST = [
    e('big', '2026-12-22', { highlight: true, title: 'Pipeline board', audience: 'staff', shots: [{ after: 'p.jpg' }] }),
    e('s1', '2026-12-23', { project: 'Blocks' }), e('s2', '2026-12-21', { project: 'Hub' }),
    e('p1', '2026-12-20', { project: 'Hub' }),
  ];
  it('highlights are cards, the rest fold into one line, Monday starts the week', () => {
    render(<Changelog entries={LIST} group="week" toolbar={false} />);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Pipeline board' })).toBeTruthy();
    expect(screen.getByText('2 smaller changes')).toBeTruthy();
    expect(screen.getByText('1 smaller change')).toBeTruthy();
    expect(screen.queryByText('Change s1')).toBeNull();
  });
  it('a fold with something new, or the linked entry, starts open', () => {
    render(<Changelog entries={LIST} group="week" toolbar={false} newIds={new Set(['s1'])} openEntry="p1" anchorPrefix="n-" />);
    expect(within(document.getElementById('n-s1')).getByText('New to you')).toBeTruthy();
    expect(document.getElementById('n-p1')).toBeTruthy();
    expect(screen.getByText('1 new')).toBeTruthy();
  });
  it('a link opens a fold closed by hand', async () => {
    const { rerender } = render(<Changelog entries={LIST} group="week" toolbar={false} newIds={['s1']} anchorPrefix="n-" />);
    const d = document.querySelector('details');
    d.open = false;
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.getElementById('n-s2')).toBeNull();
    rerender(<Changelog entries={LIST} group="week" toolbar={false} newIds={[]} openEntry="s2" anchorPrefix="n-" />);
    expect(document.getElementById('n-s2')).toBeTruthy();
  });
  it('the toolbar and day headings are in Spanish too', () => {
    render(<Changelog entries={LIST} locale="es" />);
    expect(screen.getByPlaceholderText('Buscar cambios')).toBeTruthy();
    expect(screen.getByText('4 de 4')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 })[0].textContent).toMatch(/dic/);
  });
  it('a search shows every match unfolded', () => {
    render(<Changelog entries={LIST} group="week" toolbar={false} query="Change" />);
    for (const id of ['s1', 's2', 'p1']) expect(document.querySelector('.mk-cl').textContent).toContain(id.slice(0, 2));
    expect(document.querySelectorAll('.mk-cl-entry')).toHaveLength(3);
    expect(document.querySelector('details')).toBeNull();
  });
  it('foldBy gives one line per project', () => {
    render(<Changelog entries={LIST.slice(1)} group="week" toolbar={false} foldBy={(x) => x.project} />);
    expect([...document.querySelectorAll('.mk-disclosure-title')].map((x) => x.textContent)).toEqual(['Blocks', 'Hub', 'Hub']);
  });
  it('older weeks wait for a click, except a linked one', () => {
    const many = Array.from({ length: 12 }, (_, i) => e(`w${i}`, new Date(Date.UTC(2026, 11, 21 - i * 7)).toISOString().slice(0, 10)));
    const { rerender } = render(<Changelog entries={many} group="week" toolbar={false} />);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(12);
    cleanup();
    render(<Changelog entries={many} group="week" toolbar={false} openEntry="w10" anchorPrefix="n-" />);
    expect(document.getElementById('n-w10')).toBeTruthy();
    void rerender;
  });
  it('the popup takes focus without scrolling its text', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    vi.useFakeTimers();
    render(<ChangelogPopup open onClose={() => {}} entries={LIST} />);
    vi.runAllTimers();
    vi.useRealTimers();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });
  it('Spanish words, the Staff label only when asked, and undated entries last', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 28, 12), toFake: ['Date'] });
    render(<Changelog entries={LIST} group="week" toolbar={false} locale="es" showAudience />);
    expect(screen.getByText('Semana del 21 de dic')).toBeTruthy();
    expect(screen.getByText('Equipo')).toBeTruthy();
    cleanup();
    render(<Changelog entries={LIST} group="week" toolbar={false} />);
    expect(screen.queryByText('Staff')).toBeNull();
    expect(normalizeChangelog([{ title: 'x' }])).toHaveLength(0);
    cleanup();
    render(<Changelog entries={[{ id: 'n', title: 'No date' }, ...LIST]} group="week" toolbar={false} undated />);
    expect(screen.getAllByRole('heading', { level: 2 }).at(-1).textContent).toBe('Date unknown');
  });
  it('both languages have the same words', () => {
    expect(Object.keys(changelogLabels('es')).sort()).toEqual(Object.keys(changelogLabels('en')).sort());
  });
});

describe('ChangelogPopup', () => {
  const LIST = Array.from({ length: 7 }, (_, i) => e(`c${i}`, `2026-12-${20 - i}`, i === 0 ? { highlight: true, summary: 'Why it helps', shots: [{ after: '/c0.jpg' }] } : { summary: 'hidden text' }));
  it('shows the latest five, what is new, and how many more', () => {
    const onSeeAll = vi.fn();
    render(<ChangelogPopup open onClose={() => {}} entries={LIST} newIds={['c0', 'c1', 'c6']} onSeeAll={onSeeAll} />);
    const box = screen.getByRole('dialog', { name: 'What’s new' });
    expect(within(box).getAllByRole('listitem')).toHaveLength(5);
    expect(within(box).getByText('3 new since your last visit')).toBeTruthy();
    expect(within(box).getByAltText('Screenshot: Change c0')).toBeTruthy();
    expect(within(box).getByText('Why it helps')).toBeTruthy();
    expect(within(box).queryByText('hidden text')).toBeNull();
    fireEvent.click(within(box).getByRole('button', { name: 'See all changes (1 more new)' }));
    expect(onSeeAll).toHaveBeenCalled();
  });
  it('starts with focus on the list', async () => {
    render(<ChangelogPopup open onClose={() => {}} entries={LIST} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(document.activeElement.className).toBe('mk-cl-pop-body');
  });
  it('closed draws nothing; an error offers to try again, in Spanish too', () => {
    const { rerender } = render(<ChangelogPopup entries={LIST} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    const onRetry = vi.fn();
    rerender(<ChangelogPopup open onClose={() => {}} entries={null} error="500" onRetry={onRetry} locale="es" />);
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onRetry).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeTruthy();
  });
});

describe('menu dot', () => {
  it('marks ☰ and the Menu tab, and says what is new', () => {
    render(<SidebarLayout sidebar={<nav />} menuDot="3 new changes"><p>Page</p></SidebarLayout>);
    expect(screen.getByRole('button', { name: 'Open menu, 3 new changes' }).querySelector('.mk-shell-menu-dot')).toBeTruthy();
    cleanup();
    render(<BottomTabBar items={[]} onMenu={() => {}} menuDot="3 new changes" />);
    expect(screen.getByRole('button', { name: /Menu.*3 new changes/ }).querySelector('.mk-tabbar-menu-dot')).toBeTruthy();
    cleanup();
    render(<SidebarLayout sidebar={<nav />}><p>Page</p></SidebarLayout>);
    expect(screen.getByRole('button', { name: 'Open menu' }).querySelector('.mk-shell-menu-dot')).toBeNull();
  });
});

describe('staff see only what is marked for them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'blocks-staff-'));
  const put = (id, entry) => {
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, 'entry.json'), JSON.stringify({ id, date: '2026-12-20', title: id, ...entry }));
    for (const f of ['before-1.jpg', 'after-1.jpg', 'after-2.jpg']) writeFileSync(join(dir, id, f), 'x');
  };
  put('unmarked', { shots: [{ after: 'after-1.jpg', staff: true }] });
  put('marked', {
    audience: 'staff', secretNote: 'margin', links: { page: '/admin?tab=leads', commit: 'abcdef1', pr: 3 },
    shots: [{ before: 'before-1.jpg', after: 'after-1.jpg', staff: true }, { after: 'after-2.jpg' }],
  });
  put('wrong', { audience: 'everyone', shots: [{ after: 'after-1.jpg', staff: 'yes' }] });
  const list = readChangelog(dir);

  it('drops unmarked entries and pictures, commit and PR links, and unknown fields', () => {
    const out = staffChangelog(list, { canOpen: (p) => p.includes('tab=leads') });
    expect(out.map((x) => x.id)).toEqual(['marked']);
    expect(out[0].links).toEqual({ page: '/admin?tab=leads' });
    expect(out[0].shots).toEqual([{ label: '', before: 'marked/before-1.jpg', after: 'marked/after-1.jpg' }]);
    expect(JSON.stringify(out)).not.toMatch(/margin|abcdef1|after-2/);
    expect(staffChangelog(list)[0].links).toEqual({});
    expect(staffChangelog(null)).toEqual([]);
  });
  it('the picture check agrees with the list', () => {
    expect(staffCanSeeShot(dir, 'marked', 'after-1.jpg')).toBe(true);
    expect(staffCanSeeShot(dir, 'marked', 'before-1.jpg')).toBe(true);
    for (const [id, f] of [['marked', 'after-2.jpg'], ['unmarked', 'after-1.jpg'], ['wrong', 'after-1.jpg'], ['nope', 'after-1.jpg'], ['../marked', 'after-1.jpg'], ['marked', 'entry.json']]) {
      expect(staffCanSeeShot(dir, id, f)).toBe(false);
    }
  });
});
