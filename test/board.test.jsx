import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Board, planMove } from '../src/board/index.js';
import { applyMove } from '../demo/BoardDemo.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const COLUMNS = [{ key: 'todo', title: 'To do' }, { key: 'doing', title: 'Doing' }, { key: 'done', title: 'Done' }];
const TASKS = [{ id: 1, title: 'A', status: 'todo' }, { id: 2, title: 'B', status: 'todo' }, { id: 3, title: 'C', status: 'todo' }, { id: 4, title: 'D', status: 'doing' }];

function Shop({ onMove, ...p }) {
  const [tasks, setTasks] = useState(TASKS);
  return <Board columns={COLUMNS} items={tasks} getColumn={(t) => t.status} renderCard={(t) => t.title} reorder {...p}
    onMove={(m) => { const r = onMove?.(m); if (r?.then) return r.then(() => setTasks((t) => applyMove(t, m))); setTasks((t) => applyMove(t, m)); return undefined; }} />;
}
const col = (name) => screen.getByRole('region', { name });
const cards = (name) => within(col(name)).queryAllByRole('button').filter((b) => b.classList.contains('mk-board-face')).map((b) => b.textContent);
const menu = async (card, item) => {
  fireEvent.click(screen.getByRole('button', { name: `Move ${card}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};

describe('planMove', () => {
  const l = { a: ['1', '2', '3'], b: ['4'] };
  it('gives the new layout and neighbours', () => {
    expect(planMove(l, '1', 'a', 1)).toEqual({ layout: { a: ['2', '1', '3'], b: ['4'] }, index: 1, beforeId: '3', afterId: '2' });
    expect(planMove(l, '1', 'b')).toEqual({ layout: { a: ['2', '3'], b: ['4', '1'] }, index: 1, beforeId: null, afterId: '4' });
    expect(planMove(l, '4', 'a', 0).layout).toEqual({ a: ['4', '1', '2', '3'], b: [] });
    expect(planMove(l, '4', 'a', 99).index).toBe(3);
    expect(l.a).toEqual(['1', '2', '3']);
  });
});

describe('Board', () => {
  it('shows columns with counts, and moves a card from its menu', async () => {
    const onMove = vi.fn();
    render(<Shop onMove={onMove} />);
    expect(cards('To do')).toEqual(['A', 'B', 'C']);
    expect(within(col('Done')).getByText('Nothing here')).toBeTruthy();
    await menu('A', 'Move to Doing');
    expect(cards('Doing')).toEqual(['D', 'A']);
    expect(onMove).toHaveBeenLastCalledWith({ id: 1, item: TASKS[0], from: 'todo', to: 'doing', index: 1, beforeId: null, afterId: 4 });
    await menu('C', 'Move up');
    expect(cards('To do')).toEqual(['C', 'B']);
    expect(onMove).toHaveBeenLastCalledWith(expect.objectContaining({ id: 3, from: 'todo', to: 'todo', index: 0, beforeId: 2, afterId: null }));
  });
  it('without reorder there is no up or down, and no place is sent', async () => {
    const onMove = vi.fn();
    render(<Shop onMove={onMove} reorder={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move B' }));
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual(['Move to Doing', 'Move to Done']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to Done' }));
    expect(onMove).toHaveBeenLastCalledWith(expect.objectContaining({ to: 'done', index: null, beforeId: null, afterId: null }));
  });
  it('keeps the card where it was dropped while saving, and puts it back when that fails', async () => {
    let fail; const onError = vi.fn();
    render(<Shop onMove={() => new Promise((_, no) => { fail = no; })} onError={onError} />);
    await menu('A', 'Move to Done');
    expect(cards('Done')).toEqual(['A']);
    await act(async () => { fail(new Error('offline')); });
    expect(cards('Done')).toEqual([]);
    expect(cards('To do')).toEqual(['A', 'B', 'C']);
    expect(onError.mock.calls[0][0].message).toBe('offline');
  });
  it('Enter or a click opens; canMove and canDrag limit the menu', async () => {
    const onOpen = vi.fn();
    render(<Shop onOpen={onOpen} canMove={(_t, to) => to !== 'done'} canDrag={(t) => t.id !== 4} />);
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'B' }), { key: 'Enter', code: 'Enter' });
    expect(onOpen.mock.calls.map(([t]) => t.id)).toEqual([1, 2]);
    expect(screen.queryByRole('button', { name: 'Move D' })).toBe(null);
    fireEvent.click(screen.getByRole('button', { name: 'Move A' }));
    await waitFor(() => expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Move down', 'Move to Doing']));
  });
  it('on a phone shows one column under tabs', async () => {
    vi.stubGlobal('matchMedia', (q) => ({ matches: /max-width: 639px/.test(q), media: q, addEventListener() {}, removeEventListener() {} }));
    render(<Shop />);
    expect(screen.getAllByRole('region')).toHaveLength(1);
    expect(cards('To do')).toEqual(['A', 'B', 'C']);
    fireEvent.click(screen.getByRole('tab', { name: /Doing/ }));
    expect(cards('Doing')).toEqual(['D']);
  });
});

describe('Board, two moves at once', () => {
  it('a second move keeps the first, and only the one that fails goes back', async () => {
    const ends = []; const onError = vi.fn(); const seen = [];
    render(<Shop onError={onError} onMove={(m) => { seen.push(m); return new Promise((ok, no) => { ends.push({ ok, no }); }); }} />);
    await menu('A', 'Move to Done');
    await menu('B', 'Move to Done');
    expect(cards('Done')).toEqual(['A', 'B']);
    expect(seen[1]).toMatchObject({ id: 2, index: 1, afterId: 1 });
    await act(async () => { ends[0].no(new Error('offline')); });
    expect(cards('Done')).toEqual(['B']);
    expect(cards('To do')).toEqual(['A', 'C']);
    await act(async () => { ends[1].ok(); });
    expect(cards('Done')).toEqual(['B']);
    expect(onError).toHaveBeenCalledTimes(1);
  });
  it('column keys that are numbers come back as numbers', async () => {
    const onMove = vi.fn(); const canMove = vi.fn(() => true);
    render(<Board columns={[{ key: 1, title: 'One' }, { key: 2, title: 'Two' }]} items={[{ id: 7, title: 'A', column: 1 }]}
      renderCard={(t) => t.title} onMove={onMove} canMove={canMove} />);
    await menu('A', 'Move to Two');
    expect(onMove).toHaveBeenLastCalledWith(expect.objectContaining({ id: 7, from: 1, to: 2 }));
  });
});
