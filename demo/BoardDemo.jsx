import { useState } from 'react';
import { Badge, Button, Panel, PlusIcon, Segmented, fmtMoney, useToast } from '../src/index.js';
import { Board } from '../src/board/index.js';

const COLUMNS = [
  { key: 'todo', title: 'To do', hint: 'Picked up in order', color: 'var(--mk-cat-2)' },
  { key: 'doing', title: 'Doing', color: 'var(--mk-cat-1)' },
  { key: 'parts', title: 'Waiting on parts', color: 'var(--mk-cat-7)' },
  { key: 'done', title: 'Done', color: 'var(--mk-cat-4)' },
];
const TASKS = [
  { id: 1, title: 'Replace front brake pads', car: '2015 Toyota Camry', cost: 180, status: 'todo' },
  { id: 2, title: 'Detail interior', car: '2012 Honda Accord', cost: 90, status: 'todo' },
  { id: 3, title: 'New battery', car: '2008 Lexus ES 350', cost: 145.5, status: 'todo' },
  { id: 4, title: 'Fix AC compressor', car: '2011 Chevrolet Silverado', cost: 420, status: 'doing' },
  { id: 5, title: 'Order side mirror', car: '2013 Toyota Corolla', cost: 65, status: 'parts' },
  { id: 6, title: 'State inspection', car: '2014 Honda Civic', cost: 25.5, status: 'done' },
];

/** What an app's server does with onMove: change the column, then put the card before or after its neighbour. */
export function applyMove(tasks, { id, to, beforeId, afterId }) {
  const card = { ...tasks.find((t) => t.id === id), status: to };
  const rest = tasks.filter((t) => t.id !== id);
  const at = beforeId != null ? rest.findIndex((t) => t.id === beforeId) : afterId != null ? rest.findIndex((t) => t.id === afterId) + 1 : rest.length;
  return [...rest.slice(0, at), card, ...rest.slice(at)];
}

export function BoardDemo() {
  const [tasks, setTasks] = useState(TASKS);
  const [server, setServer] = useState('ok');
  const toast = useToast();
  const move = async (m) => {
    await new Promise((r) => setTimeout(r, 500));
    if (server === 'down') throw new Error('Couldn’t save the move. The card is back where it was.');
    setTasks((t) => applyMove(t, m));
  };
  return (
    <Panel title="Board" subtitle="Drag a card; on a touch screen hold it first. Space and arrows, or ⋯, work too. Inspected cars can’t go back to To do."
      actions={<Segmented label="Saving" value={server} onChange={setServer} items={[{ value: 'ok', label: 'Saves' }, { value: 'down', label: 'Fails' }]} />}>
      <Board label="Shop work" columns={COLUMNS} items={tasks} getColumn={(t) => t.status} reorder
        renderCard={(t) => (
          <>
            <strong style={{ display: 'block', color: 'var(--mk-heading)' }}>{t.title}</strong>
            <span style={{ color: 'var(--mk-muted)' }}>{t.car}</span>
            <span style={{ display: 'flex', gap: 8, marginTop: 8 }}><Badge tone="neutral">{fmtMoney(t.cost, { cents: 'auto' })}</Badge></span>
          </>
        )}
        canMove={(t, to) => !(t.status === 'done' && to === 'todo')}
        onMove={move} onError={(e) => toast.error(e.message)} onOpen={(t) => toast.info(`Opening “${t.title}”`)}
        renderFooter={(c) => (c.key === 'todo' ? <Button variant="ghost" size="sm" icon={PlusIcon} onClick={() => setTasks((t) => [...t, { id: Date.now(), title: 'New task', car: 'No car yet', cost: 0, status: 'todo' }])}>Add</Button> : null)} />
    </Panel>
  );
}
