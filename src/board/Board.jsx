import { useMemo, useRef, useState } from 'react';
import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, MouseSensor, pointerWithin, TouchSensor, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cx } from '../cx.js';
import { Tabs } from '../Layout.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { useMatchMedia } from '../media.js';

/*
 * A board of columns with cards to drag between them (BLK-148). The one Blocks entry that uses a UI library:
 * dnd-kit, for touch, keyboard and screen-reader dragging done right (docs/decisions/board.md).
 */
const COL = 'mk-col:'; // a column's drop id, kept apart from card ids
const colId = (key) => COL + key;
const isCol = (id) => typeof id === 'string' && id.startsWith(COL);

/**
 * Where a card ends up: takes the columns' ids ({ todo: ['1', '2'], … }) and gives them back with `id` in column `to`
 * at `index` (null = the end), plus its new neighbours. Pure; onMove's figures come from here.
 */
export function planMove(layout, id, to, index = null) {
  const next = Object.fromEntries(Object.entries(layout).map(([k, ids]) => [k, ids.filter((x) => x !== id)]));
  const list = next[to] ?? (next[to] = []);
  const at = index == null ? list.length : Math.max(0, Math.min(index, list.length));
  list.splice(at, 0, id);
  return { layout: next, index: at, beforeId: list[at + 1] ?? null, afterId: list[at - 1] ?? null };
}
const columnOf = (layout, id) => Object.keys(layout).find((k) => layout[k].includes(id));

function Card({ item, column, renderCard, label, onOpen, disabled, menu, overlay = false, sortable }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = sortable || {};
  // The keyboard starts a drag from the card's face only, so Enter and Space in its menu stay the menu's.
  const { onKeyDown, ...pointer } = listeners || {};
  return (
    <div
      ref={setNodeRef}
      className={cx('mk-board-card', isDragging && 'mk-board-card-gone', overlay && 'mk-board-card-lifted', !disabled && 'mk-board-card-moves')}
      style={sortable ? { transform: CSS.Translate.toString(transform), transition } : undefined}
      {...pointer}
    >
      <div
        ref={setActivatorNodeRef}
        className="mk-board-face"
        {...(overlay ? {} : attributes)}
        role={onOpen || !disabled ? 'button' : undefined}
        tabIndex={overlay || (!onOpen && disabled) ? undefined : 0}
        aria-label={label}
        onClick={onOpen ? () => onOpen(item) : undefined}
        onKeyDown={overlay ? undefined : (e) => {
          onKeyDown?.(e);
          if (!e.defaultPrevented && !isDragging && onOpen && e.key === 'Enter') { e.preventDefault(); onOpen(item); }
        }}
      >
        {renderCard(item, { column, dragging: overlay })}
      </div>
      {menu?.length > 0 && (
        // A press on the menu is not the start of a drag.
        <div className="mk-board-menu" onMouseDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}>
          <MenuButton label="⋯" ariaLabel={`Move ${label}`} caret={false} variant="ghost" size="xs" items={menu} />
        </div>
      )}
    </div>
  );
}

function SortableCard({ reorder, ...p }) {
  const sortable = useSortable({ id: p.id, disabled: { draggable: p.disabled, droppable: !reorder } });
  return <Card {...p} sortable={reorder ? sortable : { ...sortable, transform: null, transition: undefined }} />;
}

function Column({ column, count, over, children, ids, empty, footer, bare }) {
  const { setNodeRef } = useDroppable({ id: colId(column.key) });
  const headId = `mk-board-${column.key}`;
  return (
    <section className={cx('mk-board-col', over && 'mk-board-col-over')} aria-labelledby={bare ? undefined : headId} aria-label={bare ? column.title : undefined}>
      {!bare && (
        <header className="mk-board-head" style={column.color ? { '--mk-board-tone': column.color } : undefined}>
          <h3 id={headId} className="mk-board-title">{column.title}</h3>
          <span className="mk-board-count">{count}<span className="mk-sr-only"> cards</span></span>
          {column.hint && <p className="mk-board-hint">{column.hint}</p>}
        </header>
      )}
      <div ref={setNodeRef} className="mk-board-cards">
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
        {!ids.length && <p className="mk-board-empty">{empty}</p>}
      </div>
      {footer}
    </section>
  );
}

/**
 *   <Board columns={[{ key: 'todo', title: 'To do' }, { key: 'doing', title: 'Doing' }, { key: 'done', title: 'Done' }]}
 *     items={tasks} getColumn={(t) => t.status} getLabel={(t) => t.title}
 *     renderCard={(t) => <><strong>{t.title}</strong><Badge text={t.priority} /></>}
 *     onMove={({ id, to, beforeId, afterId }) => api.moveTask(id, { status: to, beforeId, afterId })}
 *     onOpen={(t) => setOpen(t)} reorder />
 *
 * Moving: drag with a mouse, hold then drag on a touch screen (a quick swipe still scrolls), Space and the arrow keys
 * on a focused card, or the card's ⋯ menu, which works everywhere. Under 640px one column shows at a time with tabs
 * above; cards change column from the menu there.
 *
 * - items stay the app's: onMove({ id, item, from, to, index, beforeId, afterId }) says what was asked, the app changes
 *   its data. While a promise from onMove is pending the card stays where it was dropped; if it rejects, it goes back
 *   and onError(error) runs.
 * - reorder: order inside a column matters and is kept (items come sorted; index and the neighbours say where). Without
 *   it only the column changes, and cards keep the order `items` has.
 * - canMove(item, toKey) false refuses a column; canDrag(item) false pins a card.
 * - renderCard(item, { column, dragging }) draws plain content: the card itself is the button, so no links or buttons inside.
 * - column: key, title, hint, color (a line over the title). renderFooter(column) goes under a column (an Add button).
 */
export function Board({
  columns, items, getId = (i) => i.id, getColumn = (i) => i.column, getLabel = (i) => i.title ?? String(getId(i)),
  renderCard, onMove, onOpen, onError, canMove = () => true, canDrag = () => true, reorder = false,
  renderFooter, empty = 'Nothing here', label = 'Board', className,
}) {
  const phone = useMatchMedia('(max-width: 639px)');
  const [tab, setTab] = useState(columns[0]?.key);
  const [drag, setDrag] = useState(null); // { id, from, layout } while a card is in the air
  const pending = useRef([]); // moves the app is still saving, oldest first
  const [, redraw] = useState(0);

  const byId = useMemo(() => new Map(items.map((i) => [String(getId(i)), i])), [items, getId]);
  const base = useMemo(() => {
    const out = Object.fromEntries(columns.map((c) => [c.key, []]));
    for (const i of items) out[getColumn(i)]?.push(String(getId(i)));
    return out;
  }, [columns, items, getColumn, getId]);
  // What the app has, with the moves still being saved on top. One that fails drops out and the rest stay.
  const withPending = () => pending.current.reduce((l, m) => (
    !l[m.to] || !columnOf(l, m.id) || (!reorder && l[m.to].includes(m.id)) ? l : planMove(l, m.id, m.to, m.index).layout), base);
  const settled = withPending();
  const layout = drag?.layout || settled;
  // Ids and column keys are text in here; the app gets back what it gave.
  const keyOf = (to) => columns.find((c) => String(c.key) === String(to))?.key ?? to;
  const titleOf = (key) => columns.find((c) => String(c.key) === String(key))?.title ?? key;
  const nameOf = (id) => (byId.has(String(id)) ? getLabel(byId.get(String(id))) : '');

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    // Enter opens a card, so only Space picks one up.
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  );
  // The card under the pointer, else the column under it, else (keyboard, or between columns) the nearest.
  const collide = (args) => {
    const hits = pointerWithin(args);
    if (!hits.length) return closestCorners(args);
    const cards = hits.filter((h) => !isCol(h.id));
    return cards.length ? cards : hits;
  };

  async function commit(id, to, index) {
    const item = byId.get(id);
    const now = withPending();
    const from = columnOf(now, id);
    if (!item || !from || !now[to]) return;
    const plan = planMove(now, id, to, reorder ? index : null);
    if (from === String(to) && (!reorder || now[from].indexOf(id) === plan.index)) return;
    const move = { id, to, index: reorder ? plan.index : null };
    const idOf = (x) => (x == null ? null : getId(byId.get(x)));
    try {
      const saved = onMove?.({
        id: getId(item), item, from: keyOf(from), to: keyOf(to), index: reorder ? plan.index : null,
        beforeId: reorder ? idOf(plan.beforeId) : null, afterId: reorder ? idOf(plan.afterId) : null,
      });
      if (typeof saved?.then !== 'function') return;
      pending.current = [...pending.current, move];
      redraw((n) => n + 1);
      await saved;
    } catch (e) { onError?.(e); } finally {
      if (pending.current.includes(move)) {
        pending.current = pending.current.filter((m) => m !== move);
        redraw((n) => n + 1);
      }
    }
  }

  const start = ({ active }) => setDrag({ id: String(active.id), from: columnOf(settled, String(active.id)), layout: settled });
  const target = (d, over) => {
    if (!over) return null;
    const to = isCol(over.id) ? String(over.id).slice(COL.length) : columnOf(d.layout, String(over.id));
    return to && (to === d.from || canMove(byId.get(d.id), keyOf(to))) ? to : null;
  };
  // Crossing into another column: move it there in the picture, so the gap opens where it would land.
  const overAt = ({ active, over }) => setDrag((d) => {
    if (!d) return d;
    const to = target(d, over);
    if (!to || columnOf(d.layout, d.id) === to) return d;
    if (!reorder) return { ...d, layout: planMove(d.layout, d.id, to).layout };
    let index = null;
    if (!isCol(over.id)) {
      const below = active.rect.current.translated && active.rect.current.translated.top > over.rect.top + over.rect.height / 2;
      index = d.layout[to].indexOf(String(over.id)) + (below ? 1 : 0);
    }
    return { ...d, layout: planMove(d.layout, d.id, to, index).layout };
  });
  const drop = ({ over }) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    const to = target(d, over);
    if (!to) return;
    const list = d.layout[to] || [];
    const index = !reorder ? null : isCol(over.id) ? (list.includes(d.id) ? list.indexOf(d.id) : list.length) : list.indexOf(String(over.id));
    commit(d.id, to, index);
  };

  function menuFor(item, key) {
    const id = String(getId(item));
    if (!canDrag(item)) return [];
    const others = columns.filter((c) => String(c.key) !== String(key) && canMove(item, c.key))
      .map((c) => ({ label: `Move to ${c.title}`, onClick: () => commit(id, c.key, null) }));
    if (!reorder) return others;
    const at = settled[key]?.indexOf(id) ?? 0;
    const last = (settled[key]?.length ?? 1) - 1;
    const within = [
      at > 0 && { label: 'Move up', onClick: () => commit(id, key, at - 1) },
      at < last && { label: 'Move down', onClick: () => commit(id, key, at + 1) },
    ].filter(Boolean);
    return [...within, ...(within.length && others.length ? ['sep'] : []), ...others];
  }

  const where = (over) => (over ? titleOf(isCol(over.id) ? String(over.id).slice(COL.length) : columnOf(layout, String(over.id))) : null);
  const announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${nameOf(active.id)} is over ${where(over)}.` : `${nameOf(active.id)} is not over a column.`),
    onDragEnd: ({ active, over }) => (over ? `${nameOf(active.id)} dropped in ${where(over)}.` : `${nameOf(active.id)} put back.`),
    onDragCancel: ({ active }) => `${nameOf(active.id)} put back.`,
  };
  const instructions = { draggable: `${onOpen ? 'Press Enter to open. ' : ''}Press Space to pick up, arrow keys to move, Space to drop, Escape to put back. Or use the Move menu.` };

  const current = columns.some((c) => c.key === tab) ? tab : columns[0]?.key;
  const shown = phone ? columns.filter((c) => c.key === current) : columns;
  const lifted = drag && byId.get(drag.id);

  return (
    <div className={cx('mk-board', className)} role="group" aria-label={label}>
      {phone && <Tabs label={label} value={current} onChange={setTab} items={columns.map((c) => ({ value: c.key, label: c.title, count: layout[c.key].length }))} />}
      <DndContext sensors={sensors} collisionDetection={collide} accessibility={{ announcements, screenReaderInstructions: instructions }}
        onDragStart={start} onDragOver={overAt} onDragEnd={drop} onDragCancel={() => setDrag(null)}>
        <div className="mk-board-cols" style={{ '--mk-board-n': shown.length }}>
          {shown.map((c) => (
            <Column key={c.key} column={c} ids={layout[c.key]} count={layout[c.key].length} empty={empty} bare={phone}
              over={Boolean(drag) && drag.from !== String(c.key) && columnOf(layout, drag.id) === String(c.key)} footer={renderFooter?.(c)}>
              {layout[c.key].map((id) => byId.has(id) && (
                <SortableCard key={id} id={id} item={byId.get(id)} column={c} renderCard={renderCard} label={getLabel(byId.get(id))} onOpen={onOpen}
                  reorder={reorder} disabled={!canDrag(byId.get(id))} menu={menuFor(byId.get(id), c.key)} />
              ))}
            </Column>
          ))}
        </div>
        <DragOverlay>
          {lifted && <Card item={lifted} column={columns.find((c) => String(c.key) === drag.from)} renderCard={renderCard} label={getLabel(lifted)} overlay />}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
