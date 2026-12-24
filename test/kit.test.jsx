import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import {
  Button, Badge, toneFor, Field, Skeleton, Input, SearchInput, Modal, OverlayProvider, useConfirm, useToast,
  matchesQuery, StageCards, StatCard, PlusIcon, XIcon, DataTable, Segmented,
} from '../src/index.js';

afterEach(cleanup);

describe('Button', () => {
  it('renders variant and size classes', () => {
    render(<Button variant="secondary" size="sm">Go</Button>);
    expect(screen.getByRole('button', { name: 'Go' }).className).toBe('mk-btn mk-btn-secondary mk-btn-sm');
  });
  it('falls back to primary for an unknown variant', () => {
    render(<Button variant="nope">X</Button>);
    expect(screen.getByRole('button').className).toContain('mk-btn-primary');
  });
  it('icon-only uses label as accessible name', () => {
    render(<Button icon={XIcon} label="Close" />);
    expect(screen.getByRole('button', { name: 'Close' }).className).toContain('mk-btn-icon');
  });
  it('loading disables and marks busy', () => {
    render(<Button loading icon={PlusIcon}>Save</Button>);
    const b = screen.getByRole('button');
    expect(b.disabled).toBe(true);
    expect(b.getAttribute('aria-busy')).toBe('true');
  });
  it('href renders a link', () => {
    render(<Button href="/x">Go</Button>);
    expect(screen.getByRole('link', { name: 'Go' }).getAttribute('href')).toBe('/x');
  });
});

describe('Badge', () => {
  it('plain shows the tone dot and muted text, no pill (BLK-048)', () => {
    const { container } = render(<Badge text="Overdue" plain />);
    const b = container.querySelector('.mk-badge');
    expect(b.className).toBe('mk-badge mk-tone-danger mk-badge-plain');
    expect(b.querySelector('.mk-badge-dot')).not.toBeNull();
    expect(b.querySelector('.mk-badge-text').textContent).toBe('Overdue');
  });
  it('without plain keeps the pill markup', () => {
    const { container } = render(<Badge text="Overdue" />);
    expect(container.querySelector('.mk-badge').innerHTML).toBe('Overdue');
  });
  it('guesses tone from status words, case-insensitive', () => {
    expect(toneFor('Overdue')).toBe('danger');
    expect(toneFor('completed')).toBe('success');
    expect(toneFor('Sold', { Sold: 'success' })).toBe('success');
    expect(toneFor('whatever')).toBe('neutral');
  });
  it('renders nothing for empty text', () => {
    const { container } = render(<Badge text="" />);
    expect(container.innerHTML).toBe('');
  });
  it('explicit tone wins', () => {
    render(<Badge tone="accent">Hi</Badge>);
    expect(screen.getByText('Hi').className).toContain('mk-tone-accent');
  });
});

describe('Field', () => {
  it('links label, input and error', () => {
    render(<Field label="Email" error="Bad email"><Input /></Field>);
    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')).textContent).toBe('Bad email');
  });

  it('leaves a wrapper child alone so the label reaches the real input', () => {
    const { container } = render(
      <Field label="Price" htmlFor="price"><div className="row"><input id="price" /></div></Field>,
    );
    expect(container.querySelectorAll('#price')).toHaveLength(1);
    expect(screen.getByLabelText('Price').tagName).toBe('INPUT');
  });

  it('wires a plain native input too', () => {
    render(<Field label="Name" hint="Full name"><input /></Field>);
    expect(screen.getByLabelText('Name').getAttribute('aria-describedby')).toBeTruthy();
  });
});

describe('Skeleton', () => {
  it('has no inline height, so a size class can set it', () => {
    const { container } = render(<Skeleton className="tall" />);
    expect(container.firstChild.style.height).toBe('');
    const { container: c2 } = render(<Skeleton style={{ height: 40 }} />);
    expect(c2.firstChild.style.height).toBe('40px');
  });
});

describe('SearchInput', () => {
  it('clears on Escape and on the clear button', () => {
    let v = 'abc';
    const onChange = (x) => { v = x; };
    const { rerender } = render(<SearchInput value={v} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(v).toBe('');
    v = 'abc';
    rerender(<SearchInput value={v} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(v).toBe('');
  });
});

describe('StatCard', () => {
  it('colours delta by direction and invert', () => {
    render(<><StatCard label="Rev" value="1" delta={5} /><StatCard label="Cost" value="1" delta={5} invert /></>);
    const deltas = document.querySelectorAll('.mk-delta');
    expect(deltas[0].className).toContain('mk-delta-good');
    expect(deltas[1].className).toContain('mk-delta-bad');
  });
  it('shows a note line and puts title on the tile', () => {
    render(<StatCard label="YTD" value="$9" note="Split by days rented" title="Long explanation" />);
    expect(screen.getByText('Split by days rented').className).toBe('mk-stat-note');
    expect(document.querySelector('.mk-stat').getAttribute('title')).toBe('Long explanation');
  });
});

describe('StageCards', () => {
  const stages = [
    { key: 'new', label: 'Not started', value: 2, sub: '30 photos' },
    { key: 'review', label: 'To review', value: 0, sub: '0 edits' },
    { key: 'done', label: 'Done', value: 1, sub: '1 sent' },
  ];
  it('calls onPick with the key, outlines the active stage and names the group', () => {
    const picked = [];
    render(<StageCards label="Stages" stages={stages} active="done" onPick={(k) => picked.push(k)} />);
    expect(screen.getByRole('group', { name: 'Stages' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Not started/ }));
    expect(picked).toEqual(['new']);
    expect(screen.getByRole('button', { name: /Done/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /Not started/ }).getAttribute('aria-pressed')).toBe('false');
  });
  it('stages at 0 are not clickable unless emptyClickable', () => {
    const picked = [];
    const { rerender } = render(<StageCards stages={stages} onPick={(k) => picked.push(k)} />);
    expect(screen.getByRole('button', { name: /To review/ }).disabled).toBe(true);
    rerender(<StageCards stages={stages} onPick={(k) => picked.push(k)} emptyClickable />);
    fireEvent.click(screen.getByRole('button', { name: /To review/ }));
    expect(picked).toEqual(['review']);
  });
  it('without onPick the tiles are plain', () => {
    render(<StageCards stages={stages} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('Modal', () => {
  it('closes on Escape and renders nothing when closed', () => {
    let closed = false;
    const { rerender } = render(<Modal open title="Hi" onClose={() => { closed = true; }}>Body</Modal>);
    expect(screen.getByRole('dialog', { name: 'Hi' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closed).toBe(true);
    rerender(<Modal open={false} title="Hi" onClose={() => {}}>Body</Modal>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('with two modals open, Escape closes only the top one, then the next', () => {
    const closed = [];
    const view = (inner) => (
      <>
        <Modal open title="Outer" onClose={() => closed.push('outer')}>Form</Modal>
        <Modal open={inner} title="Inner" onClose={() => closed.push('inner')}>Options</Modal>
      </>
    );
    const { rerender } = render(view(false));
    rerender(view(true));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closed).toEqual(['inner']);
    rerender(view(false));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closed).toEqual(['inner', 'outer']);
  });

  it('side="right" renders a drawer, and the default stays centered', () => {
    const { rerender } = render(<Modal open title="Drawer" side="right" size="full" onClose={() => {}}>Body</Modal>);
    const d = screen.getByRole('dialog', { name: 'Drawer' });
    expect(d.className).toContain('mk-modal-right');
    expect(d.parentElement.className).toContain('mk-modal-root-right');
    rerender(<Modal open title="Plain" onClose={() => {}}>Body</Modal>);
    const p = screen.getByRole('dialog', { name: 'Plain' });
    expect(p.className).not.toContain('mk-modal-right');
    expect(p.parentElement.className).not.toContain('mk-modal-root-right');
  });
});

describe('OverlayProvider', () => {
  function Harness({ onResult }) {
    const confirm = useConfirm();
    const toast = useToast();
    return (
      <>
        <button onClick={async () => onResult(await confirm({ title: 'Delete?', confirmLabel: 'Delete', danger: true }))}>ask</button>
        <button onClick={() => toast('Saved!')}>toast</button>
      </>
    );
  }
  it('confirm resolves true/false and toast shows', async () => {
    const results = [];
    render(<OverlayProvider><Harness onResult={(r) => results.push(r)} /></OverlayProvider>);
    fireEvent.click(screen.getByText('ask'));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Delete' })); });
    fireEvent.click(screen.getByText('ask'));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Cancel' })); });
    expect(results).toEqual([true, false]);
    fireEvent.click(screen.getByText('toast'));
    expect(await screen.findByText('Saved!')).toBeTruthy();
  });
});

describe('matchesQuery', () => {
  it('matches word prefixes and digits anywhere', () => {
    expect(matchesQuery('ana 2415', ['Ana Lopez', '(214) 555-2415'])).toBe(true);
    expect(matchesQuery('lop', ['Ana Lopez'])).toBe(true);
    expect(matchesQuery('ben', ['Ana Lopez'])).toBe(false);
    expect(matchesQuery('', [])).toBe(true);
  });
});

describe('DataTable', () => {
  const COLS = [
    { key: 'name', label: 'Name', mobile: 'title' },
    { key: 'city', label: 'City' },
    { key: 'total', label: 'Total' },
  ];
  const DATA = [
    { id: 1, name: 'Ben', city: 'Plano', total: 20 },
    { id: 2, name: 'Ana', city: 'Dallas', total: 300 },
    { id: 3, name: 'Chris', city: 'Frisco', total: 5 },
  ];
  const table = () => within(screen.getByRole('table'));
  const names = () => table().getAllByRole('row').slice(1).map((r) => r.cells[0].textContent);

  it('renders a row per item, plus a phone card per item', () => {
    render(<DataTable columns={COLS} data={DATA} />);
    expect(table().getAllByRole('row')).toHaveLength(4);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(table().getByText('Frisco')).toBeTruthy();
  });

  it('sorts ascending then descending on header click', () => {
    render(<DataTable columns={COLS} data={DATA} />);
    expect(names()).toEqual(['Ben', 'Ana', 'Chris']);
    fireEvent.click(table().getByRole('button', { name: 'Total' }));
    expect(names()).toEqual(['Chris', 'Ben', 'Ana']);
    expect(table().getAllByRole('columnheader')[2].getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(table().getByRole('button', { name: 'Total' }));
    expect(names()).toEqual(['Ana', 'Ben', 'Chris']);
    expect(table().getAllByRole('columnheader')[2].getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(table().getByRole('button', { name: 'Name' }));
    expect(names()).toEqual(['Ana', 'Ben', 'Chris']);
  });

  it('hands sorting to onSort when controlled', () => {
    const calls = [];
    render(<DataTable columns={COLS} data={DATA} sortBy="total" sortDir="asc" onSort={(...a) => calls.push(a)} />);
    expect(names()).toEqual(['Ben', 'Ana', 'Chris']);
    fireEvent.click(table().getByRole('button', { name: 'Total' }));
    expect(calls).toEqual([['total', 'desc']]);
  });

  it('right-aligns numeric columns only', () => {
    render(<DataTable columns={COLS} data={DATA} />);
    const [nameTh, , totalTh] = table().getAllByRole('columnheader');
    expect(totalTh.className).toContain('mk-dt-right');
    expect(nameTh.className).not.toContain('mk-dt-right');
    expect(table().getByText('300').className).toContain('mk-dt-right');
  });

  it('shows the empty state', () => {
    render(<DataTable columns={COLS} data={[]} empty={{ title: 'No trips yet', body: 'Import one.' }} />);
    expect(screen.getByText('No trips yet')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('shows the filtered state with a working Clear filters', () => {
    let cleared = 0;
    render(<DataTable columns={COLS} data={[]} filtered onClearFilters={() => { cleared += 1; }} />);
    expect(screen.getByText('Nothing matches these filters')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(cleared).toBe(1);
  });

  it('shows a skeleton while loading with no rows', () => {
    render(<DataTable columns={COLS} data={[]} loading />);
    expect(screen.getByLabelText('Loading').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('Nothing here yet')).toBeNull();
  });

  it('remembers a reordered column order under storageKey', () => {
    localStorage.setItem('dt-test', JSON.stringify(['total', 'name']));
    render(<DataTable columns={COLS} data={DATA} reorderable storageKey="dt-test" />);
    expect(table().getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Total', 'Name', 'City']);
    localStorage.removeItem('dt-test');
  });

  describe('renderExpanded (BLK-125)', () => {
    const X_COLS = [{ key: 'name', label: 'Name' }, { key: 'cost', label: 'Cost' }];
    const X = [{ id: 1, name: 'Ann', cost: 5 }, { id: 2, name: 'Bo', cost: 9 }];
    const props = { columns: X_COLS, data: X, rowKey: (r) => r.id, renderExpanded: (r) => <button type="button">Trips of {r.name}</button>, expandLabel: (r) => `trips for ${r.name}` };
    const table = () => within(document.querySelector('.mk-dt-table'));
    it('opens and closes by itself, in the table and in the cards, and stays with its row when sorted', () => {
      render(<DataTable {...props} />);
      expect(document.querySelectorAll('.mk-dt-panel-row')).toHaveLength(0);
      fireEvent.click(table().getByRole('button', { name: 'Show trips for Ann' }));
      const btn = table().getByRole('button', { name: 'Hide trips for Ann' });
      expect(btn.getAttribute('aria-expanded')).toBe('true');
      const panel = document.getElementById(btn.getAttribute('aria-controls'));
      expect(panel.textContent).toBe('Trips of Ann');
      expect(panel.firstChild.colSpan).toBe(3);
      expect(document.querySelectorAll('.mk-dt-card .mk-dt-panel')).toHaveLength(1);
      fireEvent.click(table().getByRole('button', { name: /Cost/ }));
      fireEvent.click(table().getByRole('button', { name: /Cost/ }));
      expect([...document.querySelectorAll('.mk-dt-table tbody tr')].map((r) => r.textContent)).toEqual(['Bo9', 'Ann5', 'Trips of Ann']);
      fireEvent.click(btn);
      expect(document.querySelectorAll('.mk-dt-panel-row')).toHaveLength(0);
    });
    it('the chevron and the panel do not click the row', () => {
      const clicks = [];
      render(<DataTable {...props} onRowClick={(r) => clicks.push(r.id)} />);
      fireEvent.click(table().getByRole('button', { name: 'Show trips for Bo' }));
      screen.getAllByRole('button', { name: 'Trips of Bo' }).forEach((b) => fireEvent.click(b));
      expect(clicks).toEqual([]);
      fireEvent.click(table().getByText('Bo'));
      expect(clicks).toEqual([2]);
    });
    it('controlled: expanded + onToggleExpanded; expandColumn={false} leaves the chevron out; group headings span it', () => {
      const calls = [];
      const { rerender } = render(<DataTable {...props} expanded={{ 2: true }} onToggleExpanded={(k, r) => calls.push([k, r.name])} groupBy={() => 'All'} />);
      expect(document.querySelector('.mk-dt-panel-row').textContent).toBe('Trips of Bo');
      expect(document.querySelector('tr.mk-dt-group th').colSpan).toBe(3);
      fireEvent.click(table().getByRole('button', { name: 'Show trips for Ann' }));
      expect(calls).toEqual([[1, 'Ann']]);
      expect(document.querySelectorAll('.mk-dt-panel-row')).toHaveLength(1);
      rerender(<DataTable {...props} expanded={{ 2: true }} expandColumn={false} />);
      expect(document.querySelectorAll('.mk-dt-expand')).toHaveLength(0);
      expect(document.querySelector('.mk-dt-panel-row td').colSpan).toBe(2);
    });
    it('the chevron points at its panel when the row key has spaces', () => {
      render(<DataTable {...props} rowKey={(r) => `${r.name} Lee`} expanded={{ 'Ann Lee': true }} />);
      const id = table().getByRole('button', { name: 'Hide trips for Ann' }).getAttribute('aria-controls');
      expect(id).not.toMatch(/\s/);
      expect(document.getElementById(id).textContent).toBe('Trips of Ann');
    });
    it('without renderExpanded nothing changes', () => {
      render(<DataTable columns={X_COLS} data={X} rowKey={(r) => r.id} expanded={{ 1: true }} />);
      expect(document.querySelectorAll('.mk-dt-expand, .mk-dt-panel-row, .mk-dt-panel, .mk-dt-open')).toHaveLength(0);
    });
  });

  describe('groupBy (BLK-122)', () => {
    const G_COLS = [{ key: 'name', label: 'Name' }, { key: 'cost', label: 'Cost' }];
    const G = [
      { id: 1, car: 'B', name: 'Tires', cost: 5 }, { id: 2, car: 'A', name: 'Oil', cost: 9 },
      { id: 3, car: 'B', name: 'Bulb', cost: null }, { id: 4, car: 'B', name: 'Fuse', cost: 7 },
    ];
    const tableRows = () => [...document.querySelectorAll('.mk-dt-table tbody tr')].map((r) => r.textContent);
    it('keeps the groups in data order and sorts inside each, blanks last both ways', () => {
      render(<DataTable columns={G_COLS} data={G} rowKey={(r) => r.id} groupBy={(r) => r.car} />);
      const cost = within(document.querySelector('.mk-dt-table')).getByRole('button', { name: /Cost/ });
      fireEvent.click(cost);
      expect(tableRows()).toEqual(['B3', 'Tires5', 'Fuse7', 'Bulb—', 'A1', 'Oil9']);
      fireEvent.click(cost);
      expect(tableRows()).toEqual(['B3', 'Fuse7', 'Tires5', 'Bulb—', 'A1', 'Oil9']);
    });
    it('folds a group by itself, in the table and in the cards', () => {
      render(<DataTable columns={G_COLS} data={G} rowKey={(r) => r.id} groupBy={(r) => r.car} groupLabel={(k) => `Car ${k}`} />);
      const b = within(document.querySelector('.mk-dt-table')).getByRole('button', { name: 'Car B' });
      expect(b.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(b);
      expect(b.getAttribute('aria-expanded')).toBe('false');
      expect(tableRows()).toEqual(['Car B3', 'Car A1', 'Oil9']);
      expect(document.querySelectorAll('.mk-dt-card')).toHaveLength(1);
    });
    it('controlled: collapsed + onToggleGroup; renderGroup draws the heading; rowAttrs reach the row', () => {
      const calls = [];
      render(<DataTable columns={G_COLS} data={G} rowKey={(r) => r.id} groupBy={(r) => r.car} groupLabel={(k) => `Car ${k}`}
        renderGroup={(k) => <a href={`/${k}`}>Open {k}</a>} collapsed={{ A: true }} onToggleGroup={(k) => calls.push(k)} rowAttrs={(r) => ({ 'data-task-id': r.id })} />);
      const t = within(document.querySelector('.mk-dt-table'));
      expect(t.getByRole('link', { name: 'Open A' })).toBeTruthy();
      fireEvent.click(t.getByRole('button', { name: 'Show Car A' }));
      expect(calls).toEqual(['A']);
      expect([...document.querySelectorAll('tr[data-task-id]')].map((r) => r.dataset.taskId)).toEqual(['1', '3', '4']);
    });
    it('stickyGroups (BLK-123) only applies with groupBy, and drops the sideways scroll box only when the table fits', () => {
      const RO = globalThis.ResizeObserver;
      globalThis.ResizeObserver = class { observe() {} disconnect() {} };
      const wide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
      const setWidth = (v) => Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => v });
      try {
        setWidth(0);
        const props = { columns: G_COLS, data: G, rowKey: (r) => r.id, stickyGroups: true };
        const { rerender, unmount } = render(<DataTable {...props} />);
        expect(document.querySelector('.mk-dt-sticky-groups, .mk-dt-fits')).toBeNull();
        rerender(<DataTable {...props} groupBy={(r) => r.car} />);
        expect(document.querySelector('.mk-dt-sticky-groups .mk-dt-fits')).toBeTruthy();
        unmount();
        setWidth(900); // wider than its box (0 in jsdom)
        render(<DataTable {...props} groupBy={(r) => r.car} />);
        expect(document.querySelector('.mk-dt-sticky-groups')).toBeTruthy();
        expect(document.querySelector('.mk-dt-fits')).toBeNull();
      } finally { globalThis.ResizeObserver = RO; Object.defineProperty(HTMLElement.prototype, 'offsetWidth', wide); }
    });
  });

  describe('singleLayout', () => {
    const original = window.matchMedia;
    let phone = false;
    const listeners = new Set();
    const mockMedia = () => {
      window.matchMedia = (query) => ({
        get matches() { return phone && query.includes('max-width'); },
        media: query,
        addEventListener: (_, fn) => listeners.add(fn),
        removeEventListener: (_, fn) => listeners.delete(fn),
      });
    };
    afterEach(() => { window.matchMedia = original; phone = false; listeners.clear(); });
    const COLS_INPUT = [
      { key: 'name', label: 'Name', mobile: 'title' },
      { key: 'city', label: 'City', render: (v, r) => <input id={`city-${r.id}`} aria-label={`City for ${r.name}`} defaultValue={v} /> },
    ];

    it('renders only the table on a wide screen, so each control exists once', () => {
      mockMedia();
      render(<DataTable columns={COLS_INPUT} data={DATA} singleLayout />);
      expect(screen.getByRole('table')).toBeTruthy();
      expect(screen.queryAllByRole('listitem')).toHaveLength(0);
      expect(screen.getAllByLabelText('City for Ana')).toHaveLength(1);
    });

    it('renders only the cards on a phone and follows width changes', () => {
      phone = true;
      mockMedia();
      render(<DataTable columns={COLS_INPUT} data={DATA} singleLayout />);
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.getAllByRole('listitem')).toHaveLength(3);
      expect(screen.getAllByLabelText('City for Ana')).toHaveLength(1);
      phone = false;
      act(() => listeners.forEach((fn) => fn()));
      expect(screen.getByRole('table')).toBeTruthy();
      expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    });

    it('falls back to the table when matchMedia is missing', () => {
      window.matchMedia = undefined;
      render(<DataTable columns={COLS} data={DATA} singleLayout />);
      expect(screen.getByRole('table')).toBeTruthy();
      expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    });

    it('still renders both layouts by default', () => {
      mockMedia();
      render(<DataTable columns={COLS_INPUT} data={DATA} />);
      expect(screen.getAllByLabelText('City for Ana')).toHaveLength(2);
    });
  });
});

describe('Segmented', () => {
  const items = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B', disabled: true, title: 'Add a key first' }, { value: 'c', label: 'C' }];
  it('calls onChange for each enabled option clicked', () => {
    const picks = [];
    render(<Segmented label="Pick" items={items} value="a" onChange={(v) => picks.push(v)} />);
    fireEvent.click(screen.getByRole('button', { name: 'C' }));
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(picks).toEqual(['c', 'a']);
    expect(screen.getByRole('button', { name: 'A' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('a disabled option is shown with its reason and cannot be picked', () => {
    const picks = [];
    render(<Segmented label="Pick" items={items} value="a" onChange={(v) => picks.push(v)} />);
    const b = screen.getByRole('button', { name: 'B' });
    // Focusable, so keyboard and screen-reader users reach the reason.
    expect(b.disabled).toBe(false);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.title).toBe('Add a key first');
    expect(document.getElementById(b.getAttribute('aria-describedby')).textContent).toBe('Add a key first');
    fireEvent.click(b);
    expect(picks).toEqual([]);
  });
});
