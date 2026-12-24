import { Fragment, useEffect, useId, useMemo, useRef, useState, isValidElement } from 'react';
import { cx } from './cx.js';
import { useMatchMedia } from './media.js';
import { EmptyState, SkeletonRows } from './States.jsx';
import { ChevronRightIcon, GripIcon } from './icons.jsx';
import { SortTh, sortRows } from './SortTh.jsx';

/**
 * Sortable table that turns into a card list on phones (< 768px).
 *
 *   <DataTable columns={[
 *       { key: 'name', label: 'Name', mobile: 'title' },
 *       { key: 'status', label: 'Status', render: (v) => <Badge text={v} />, mobile: 'badge' },
 *       { key: 'total', label: 'Total', render: money },          // numbers right-align by themselves
 *     ]}
 *     data={rows} rowKey={(r) => r.id} onRowClick={open}
 *     filtered={!!q} onClearFilters={clear} stickyHeader />
 *
 * Column: key, label, render(value, row), sortable (false to opt out),
 *   sortValue(row) (what to sort by when the cell shows something else),
 *   align 'left'|'right'|'center' (numbers auto-detect right),
 *   mobile 'title'|'subtitle'|'badge'|'hide' (role in the phone card), className, width.
 *
 * Sorting is built in. Pass sortBy/sortDir/onSort(key, nextDir) to control it
 * (e.g. server-side sorting); onSort alone without sortBy is still controlled.
 * Column order: pass onReorder(from, to) to own it, or `reorderable` (plus an
 * optional `storageKey`) to let the table keep and remember it itself.
 *
 * Grouped rows: groupBy(row) gives each row's group key. Groups keep the order
 * they first appear in `data`, whatever the sort; sorting works inside each one.
 * groupLabel(key, rows) names a group; renderGroup(key, rows) draws the heading
 * when it needs more than text (a link). The heading folds its rows: the table
 * keeps that itself, or pass collapsed ({ [key]: true }) + onToggleGroup(key).
 * stickyGroups keeps the current group's heading in view while its rows scroll:
 * with the page, or under the header row when stickyHeader gives the table its own
 * scroll box. A table too wide for its box has to scroll sideways, and a sideways
 * scroll box can't hold a heading to the page, so there the headings scroll away.
 * Under a fixed page header, set --mk-dt-group-top to its height.
 *
 * Rows that open: renderExpanded(row) draws what shows under a row (and in its
 * phone card) while it is open. Each row gets a chevron button that opens it;
 * expandLabel(row) names it ("trips for Ann" gives "Show trips for Ann"). The table
 * keeps which rows are open, or pass expanded ({ [row key]: true }) +
 * onToggleExpanded(key, row). expandColumn={false} leaves the chevron out, for a
 * table where a control in one of your own cells opens the row.
 *
 * rowAttrs(row) adds attributes (data-*, title) to a row and its phone card.
 *
 * By default both layouts are rendered and CSS shows one. Pass `singleLayout`
 * when cells hold controls (inputs, selects, buttons): only the layout for the
 * current width is rendered (via matchMedia), so each control exists once, with
 * no duplicate ids, labels, tab stops or effects.
 */
export function DataTable({
  columns, data, onRowClick, rowKey, rowClassName, rowAttrs,
  groupBy, groupLabel, renderGroup, collapsed: collapsedProp, onToggleGroup, stickyGroups = false,
  renderExpanded, expanded: expandedProp, onToggleExpanded, expandLabel, expandColumn = true,
  sortable = true, sortBy: sortByProp, sortDir: sortDirProp, onSort, defaultSort,
  onReorder, reorderable = false, storageKey,
  loading = false, empty, filtered = false, onClearFilters,
  dense = false, stickyHeader = false, maxHeight = '70vh', mobileCards = true, singleLayout = false,
  label, className = '',
}) {
  const rows = data || [];
  const phone = useMatchMedia(PHONE_QUERY);
  const showCards = mobileCards && (!singleLayout || phone);
  const showTable = !mobileCards || !singleLayout || !phone;
  const controlled = !!onSort;
  const [innerSort, setInnerSort] = useState(() => ({ key: defaultSort?.key ?? null, dir: defaultSort?.dir ?? 'asc' }));
  const sortBy = controlled ? sortByProp : innerSort.key;
  const sortDir = (controlled ? sortDirProp : innerSort.dir) === 'desc' ? 'desc' : 'asc';

  const [order, setOrder] = useState(() => readOrder(storageKey));
  const [dragIdx, setDragIdx] = useState(null);
  const [overIdx, setOverIdx] = useState(null);
  const dragRef = useRef(null);
  const canReorder = !!onReorder || reorderable;

  const cols = useMemo(() => (onReorder || !order ? columns : applyOrder(columns, order)), [columns, order, onReorder]);

  const aligns = useMemo(() => {
    const out = {};
    for (const col of cols) {
      if (col.align) { out[col.key] = col.align; continue; }
      const sample = rows.slice(0, 25).map((r) => r[col.key]).filter((v) => v != null && v !== '');
      out[col.key] = sample.length && sample.every((v) => typeof v === 'number') && !/id$/i.test(col.key) ? 'right' : 'left';
    }
    return out;
  }, [cols, rows]);

  const sorted = useMemo(() => {
    if (controlled || !sortBy) return rows;
    const col = columns.find((c) => c.key === sortBy);
    if (!col) return rows;
    return sortRows(rows, col.sortValue || ((r) => r[col.key]), sortDir);
  }, [rows, columns, sortBy, sortDir, controlled]);

  const uid = useId();
  const [innerCollapsed, setInnerCollapsed] = useState({});
  const collapsed = collapsedProp || innerCollapsed;
  const sticky = !!groupBy && stickyGroups;
  const [scroller, setScroller] = useState(null);
  const { fits, headHeight } = useTableFit(sticky ? scroller : null);
  const toggleGroup = (key, e) => {
    if (onToggleGroup) onToggleGroup(key); else setInnerCollapsed((c) => ({ ...c, [key]: !c[key] }));
    // Folding from a stuck heading takes the rows above the fold away: bring the heading back into view.
    const box = sticky && !collapsed[key] ? e?.currentTarget.closest('.mk-dt-group') : null;
    if (box) requestAnimationFrame(() => box.scrollIntoView?.({ block: 'nearest' }));
  };
  const [innerExpanded, setInnerExpanded] = useState({});
  const expanded = expandedProp || innerExpanded;
  const canExpand = !!renderExpanded && expandColumn;
  const toggleExpanded = (key, row) => {
    if (onToggleExpanded) onToggleExpanded(key, row); else setInnerExpanded((x) => ({ ...x, [key]: !x[key] }));
  };
  // One nameless section when not grouping, so both layouts have a single path.
  const sections = [];
  if (groupBy) {
    const byKey = new Map();
    for (const row of rows) {
      const key = String(groupBy(row));
      if (!byKey.has(key)) { const sec = { key, rows: [] }; byKey.set(key, sec); sections.push(sec); }
    }
    for (const row of sorted) byKey.get(String(groupBy(row))).rows.push(row);
  } else sections.push({ key: null, rows: sorted });

  const span = cols.length + (canExpand ? 1 : 0);

  const wrapCls = cx('mk-dt', dense && 'mk-dt-dense', sticky && 'mk-dt-sticky-groups', className);

  if (loading && rows.length === 0) {
    return <div className={wrapCls}><SkeletonRows cols={Math.min(cols.length, 6)} /></div>;
  }

  if (rows.length === 0) {
    if (isValidElement(empty)) return <div className={wrapCls}>{empty}</div>;
    const e = typeof empty === 'string' ? { title: empty } : (empty || {});
    return (
      <div className={wrapCls}>
        <EmptyState compact variant={filtered ? 'filtered' : 'empty'} title={e.title} body={e.body} action={e.action} onClear={onClearFilters} />
      </div>
    );
  }

  const keyOf = (row, i) => (rowKey ? rowKey(row, i) : row.id ?? i);
  const alignCls = (k) => (aligns[k] === 'right' ? 'mk-dt-right' : aligns[k] === 'center' ? 'mk-dt-center' : null);
  const cellValue = (col, row) => {
    const v = col.render ? col.render(row[col.key], row) : row[col.key];
    return v == null || v === '' ? <span className="mk-dt-blank">—</span> : v;
  };

  const sortState = {
    sortBy,
    sortDir,
    onSort: (key, nextDir) => (controlled ? onSort(key, nextDir) : setInnerSort({ key, dir: nextDir })),
  };

  const moveColumn = (from, to) => {
    if (onReorder) { onReorder(from, to); return; }
    const keys = cols.map((c) => c.key);
    const [k] = keys.splice(from, 1);
    keys.splice(to, 0, k);
    setOrder(keys);
    writeOrder(storageKey, keys);
  };
  const dragStart = (e, idx) => {
    setDragIdx(idx); dragRef.current = idx;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(idx));
  };
  const dragOver = (e, idx) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (idx !== overIdx) setOverIdx(idx); };
  const drop = (e, to) => {
    e.preventDefault();
    const from = dragRef.current;
    if (from != null && from !== to) moveColumn(from, to);
    setDragIdx(null); setOverIdx(null); dragRef.current = null;
  };
  const dragEnd = () => { setDragIdx(null); setOverIdx(null); dragRef.current = null; };

  const rowProps = (row) => (onRowClick ? {
    onClick: () => onRowClick(row),
    // Enter or Space opens it, like a button; keys pressed in a control inside the row are left alone.
    onKeyDown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onRowClick(row); } },
    tabIndex: 0,
  } : {});

  const isOpen = (key) => !!renderExpanded && !!expanded[key];
  const panelId = (layout, key) => `${uid}x${layout}${encodeURIComponent(key)}`; // aria-controls splits on spaces
  const expandButton = (row, key, layout) => (
    <button
      type="button"
      className="mk-dt-expand"
      aria-expanded={isOpen(key)}
      aria-controls={isOpen(key) ? panelId(layout, key) : undefined}
      aria-label={`${isOpen(key) ? 'Hide' : 'Show'} ${expandLabel ? expandLabel(row) : 'details'}`}
      onClick={(e) => { e.stopPropagation(); toggleExpanded(key, row); }}
    >
      <ChevronRightIcon className={cx('mk-dt-group-icon', isOpen(key) && 'mk-dt-group-open')} />
    </button>
  );
  // A click or key inside an open panel must not count as one on the row or card around it.
  const stop = (e) => e.stopPropagation();

  const groupHead = (sec, layout) => {
    const text = groupLabel ? groupLabel(sec.key, sec.rows) : sec.key;
    const shut = !!collapsed[sec.key];
    const id = `${uid}${layout}${sec.key}`;
    return (
      <div className="mk-dt-group-head">
        <button type="button" className="mk-dt-group-toggle" aria-expanded={!shut} aria-label={renderGroup ? `Show ${text}` : undefined} aria-labelledby={renderGroup ? undefined : id} onClick={(e) => toggleGroup(sec.key, e)}>
          <ChevronRightIcon className={cx('mk-dt-group-icon', !shut && 'mk-dt-group-open')} />
          {!renderGroup && <span id={id}>{text}</span>}
        </button>
        {renderGroup?.(sec.key, sec.rows)}
        <span className="mk-dt-group-count">{sec.rows.length}</span>
      </div>
    );
  };

  /* Phone layout: each row is a card. */
  let cards = null;
  if (showCards) {
    const titleCol = cols.find((c) => c.mobile === 'title') || cols.find((c) => !c.mobile) || cols[0];
    const subCols = cols.filter((c) => c !== titleCol && c.mobile === 'subtitle');
    const badgeCols = cols.filter((c) => c !== titleCol && c.mobile === 'badge');
    const bodyCols = cols.filter((c) => c !== titleCol && !c.mobile);
    const list = (sec, extra) => (
      <ul {...extra}>
        {sec.rows.map((row, i) => { const key = keyOf(row, i); return (
          <li key={key} {...rowAttrs?.(row)} className={cx('mk-dt-card', isOpen(key) && 'mk-dt-open', onRowClick && 'mk-dt-clickable', rowClassName?.(row))} {...rowProps(row)}>
            <div className="mk-dt-card-head">
              <div className="mk-dt-card-title">{cellValue(titleCol, row)}</div>
              {badgeCols.length > 0 && <div className="mk-dt-card-badges">{badgeCols.map((c) => <span key={c.key}>{cellValue(c, row)}</span>)}</div>}
              {canExpand && expandButton(row, key, 'c')}
            </div>
            {subCols.length > 0 && <div className="mk-dt-card-sub">{subCols.map((c) => <span key={c.key}>{cellValue(c, row)}</span>)}</div>}
            {bodyCols.length > 0 && (
              <dl className="mk-dt-card-body">
                {bodyCols.map((c) => (
                  <div key={c.key}>
                    <dt>{typeof c.label === 'string' ? c.label : c.key}</dt>
                    <dd className="mk-tabular">{cellValue(c, row)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {isOpen(key) && <div id={panelId('c', key)} className="mk-dt-panel" onClick={stop}>{renderExpanded(row)}</div>}
          </li>
        ); })}
      </ul>
    );
    cards = !groupBy ? list(sections[0], { className: 'mk-dt-cards', 'aria-label': label }) : (
      <div className="mk-dt-cards" role="group" aria-label={label}>
        {sections.map((sec) => (
          <div key={sec.key} className="mk-dt-group">
            {groupHead(sec, 'c')}
            {!collapsed[sec.key] && list(sec, { className: 'mk-dt-group-cards', 'aria-label': groupLabel ? groupLabel(sec.key, sec.rows) : sec.key })}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={wrapCls} aria-busy={loading || undefined}>
      {cards}
      {showTable && <div
        ref={setScroller}
        className={cx('mk-dt-scroll', mobileCards && !singleLayout && 'mk-dt-has-cards', stickyHeader && 'mk-dt-sticky', sticky && fits && !stickyHeader && 'mk-dt-fits')}
        style={stickyHeader ? { maxHeight, ...(sticky && { '--mk-dt-group-top': `${headHeight}px` }) } : undefined}
      >
        <table className="mk-dt-table" aria-label={label}>
          <thead>
            <tr>
              {canExpand && <th scope="col" className="mk-dt-expand-cell"><span className="mk-sr-only">Open</span></th>}
              {cols.map((col, idx) => {
                const canSort = sortable && col.sortable !== false;
                const thProps = {
                  key: col.key,
                  className: cx(dragIdx === idx && 'mk-dt-dragging', overIdx === idx && dragIdx !== idx && 'mk-dt-drop'),
                  style: col.width ? { width: col.width } : undefined,
                  draggable: canReorder || undefined,
                  onDragStart: canReorder ? (e) => dragStart(e, idx) : undefined,
                  onDragOver: canReorder ? (e) => dragOver(e, idx) : undefined,
                  onDrop: canReorder ? (e) => drop(e, idx) : undefined,
                  onDragEnd: canReorder ? dragEnd : undefined,
                };
                const grip = canReorder ? <GripIcon className="mk-dt-grip" /> : null;
                if (canSort) {
                  const { key, ...rest } = thProps;
                  return <SortTh key={key} {...rest} col={col.key} sort={sortState} align={aligns[col.key]} prefix={grip}>{col.label}</SortTh>;
                }
                const { key, ...rest } = thProps;
                return (
                  <th key={key} scope="col" {...rest} className={cx(alignCls(col.key), rest.className)}>
                    <span className="mk-dt-th">{grip}{col.label}</span>
                  </th>
                );
              })}
            </tr>
          </thead>
          {sections.map((sec) => (
            <tbody key={sec.key ?? 'rows'}>
              {groupBy && (
                <tr className="mk-dt-group">
                  <th scope="rowgroup" colSpan={span}>{groupHead(sec, 't')}</th>
                </tr>
              )}
              {!(groupBy && collapsed[sec.key]) && sec.rows.map((row, i) => { const key = keyOf(row, i); return (<Fragment key={key}>
                <tr {...rowAttrs?.(row)} className={cx(onRowClick && 'mk-dt-clickable', isOpen(key) && 'mk-dt-open', rowClassName?.(row))} {...rowProps(row)}>
                  {canExpand && <td className="mk-dt-expand-cell">{expandButton(row, key, 't')}</td>}
                  {cols.map((col) => (
                    <td key={col.key} className={cx(alignCls(col.key), col.className)}>{cellValue(col, row)}</td>
                  ))}
                </tr>
                {isOpen(key) && <tr id={panelId('t', key)} className="mk-dt-panel-row"><td colSpan={span}>{renderExpanded(row)}</td></tr>}
              </Fragment>); })}
            </tbody>
          ))}
        </table>
      </div>}
    </div>
  );
}

/** Whether the table fits its box without scrolling sideways, and how tall its header row is. */
function useTableFit(el) {
  const [fit, setFit] = useState({ fits: false, headHeight: 0 });
  useEffect(() => {
    const table = el?.querySelector('table');
    if (!table || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const next = { fits: table.offsetWidth <= el.clientWidth, headHeight: table.tHead?.offsetHeight || 0 };
      setFit((f) => (f.fits === next.fits && f.headHeight === next.headHeight ? f : next));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(table);
    measure();
    return () => ro.disconnect();
  }, [el]);
  return fit;
}

/* Matches kit.css: cards below 768px, table from 768px up. */
const PHONE_QUERY = '(max-width: 767.98px)';

/** Saved keys first (if still present), then any new columns in their given order. */
function applyOrder(columns, keys) {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const out = keys.filter((k) => byKey.has(k)).map((k) => byKey.get(k));
  return out.concat(columns.filter((c) => !keys.includes(c.key)));
}
function readOrder(storageKey) {
  if (!storageKey) return null;
  try {
    const v = JSON.parse(window.localStorage.getItem(storageKey));
    return Array.isArray(v) ? v : null;
  } catch { return null; }
}
function writeOrder(storageKey, keys) {
  if (!storageKey) return;
  try { window.localStorage.setItem(storageKey, JSON.stringify(keys)); } catch { /* private mode / quota: order just won't persist */ }
}
