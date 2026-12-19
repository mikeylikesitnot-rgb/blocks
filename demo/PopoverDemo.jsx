import { useRef, useState } from 'react';
import {
  Button, ContextMenu, FilterMenu, Field, Input, MenuButton, Modal, Panel, Popover, Tooltip, useToast, CopyIcon, PlusIcon, TrashIcon,
} from '../src/index.js';

const ROW_ACTIONS = [
  { label: 'Edit', onClick() {} },
  { label: 'Duplicate', icon: CopyIcon, onClick() {} },
  'sep',
  { label: 'Delete', icon: TrashIcon, danger: true, onClick() {} },
];
const MAKES = [
  { value: 'honda', label: 'Honda', count: 12 }, { value: 'toyota', label: 'Toyota', count: 9 },
  { value: 'ford', label: 'Ford', count: 7 }, { value: 'vw', label: 'Volkswagen', count: 4 },
];

const MAIL = [
  { id: 1, from: 'Carvana', subject: 'Your offer is ready', folder: 'Inbox' },
  { id: 2, from: 'Chase', subject: 'Statement for December', folder: 'Inbox' },
  { id: 3, from: 'Manheim', subject: 'Run list: Dallas, Tuesday', folder: 'Inbox' },
];
const FOLDERS = ['Inbox', 'Receipts', 'Auctions', 'Taxes'];
const LABELS = ['Work', 'Home', 'Cars'];

/** Full menus: submenus, check and radio items, shortcuts, and a right-click menu on rows. */
function MenusDemo() {
  const toast = useToast();
  const [sort, setSort] = useState('date');
  const [labels, setLabels] = useState(['Work']);
  const [mail, setMail] = useState(MAIL);
  const toggle = (l) => setLabels((ls) => (ls.includes(l) ? ls.filter((x) => x !== l) : [...ls, l]));
  const rowItems = (m) => [
    { label: 'Reply', shortcut: 'R', onClick: () => toast(`Reply to ${m.from}`) },
    { label: 'Archive', shortcut: 'E', onClick: () => toast(`Archived “${m.subject}”`) },
    { label: 'Move to…', items: FOLDERS.map((f) => ({ label: f, checked: m.folder === f, radio: true,
      onClick: () => setMail((all) => all.map((x) => (x.id === m.id ? { ...x, folder: f } : x))) })) },
    { label: 'Label as…', items: LABELS.map((l) => ({ label: l, checked: labels.includes(l), keepOpen: true, onClick: () => toggle(l) })) },
    'sep',
    { label: 'Delete', icon: TrashIcon, danger: true, shortcut: '⌫', onClick: () => toast(`Deleted “${m.subject}”`) },
  ];
  const viewItems = [
    { heading: 'Sort by' },
    ...['date', 'sender', 'subject'].map((k) => ({ label: k[0].toUpperCase() + k.slice(1), radio: true, checked: sort === k, onClick: () => setSort(k) })),
    'sep',
    { heading: 'Show labels' },
    ...LABELS.map((l) => ({ label: l, checked: labels.includes(l), keepOpen: true, onClick: () => toggle(l) })),
  ];
  return (
    <Panel title="Menus" subtitle="Hover or → to open a submenu; type to jump. Right-click a row (long-press on a phone, Shift+F10 on a keyboard).">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <MenuButton label="View" align="start" items={viewItems} />
        <MenuButton label="⋯" ariaLabel="Message actions" caret={false} items={rowItems(mail[0])} />
      </div>
      <div style={{ border: '1px solid var(--mk-border)', borderRadius: 'var(--mk-radius)', overflow: 'hidden' }}>
        {mail.map((m) => (
          <ContextMenu key={m.id} items={rowItems(m)} label={`Actions for ${m.subject}`}>
            <button type="button" onClick={() => toast(`Open “${m.subject}”`)}
              style={{ display: 'flex', gap: 12, width: '100%', padding: '12px 16px', border: 0, borderTop: m.id > 1 ? '1px solid var(--mk-border)' : 0, background: 'none', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
              <strong style={{ minWidth: 0, flex: '0 0 30%', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.from}</strong>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.subject}</span>
              <span style={{ color: 'var(--mk-muted)', fontSize: 'var(--mk-text-sm)' }}>{m.folder}</span>
            </button>
          </ContextMenu>
        ))}
      </div>
      <p style={{ margin: '8px 0 0', color: 'var(--mk-muted)', fontSize: 'var(--mk-text-sm)' }}>Sorted by {sort}; labels shown: {labels.join(', ') || 'none'}.</p>
    </Panel>
  );
}

/** Popover + Tooltip: menus that no scrolling parent clips, inside a Modal, near every edge. */
export function PopoverDemo() {
  const [make, setMake] = useState([]);
  const [modal, setModal] = useState(false);
  const [snooze, setSnooze] = useState(false);
  const [until, setUntil] = useState('Tomorrow 9:00');
  const snoozeBtn = useRef(null);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <MenusDemo />

      <Panel title="Inside a clipped, scrolling box" subtitle="The box has overflow: hidden and a fixed height. The menus still show in full.">
        <div style={{ height: 120, overflow: 'auto', border: '1px solid var(--mk-border)', borderRadius: 'var(--mk-radius)', padding: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <FilterMenu label="Make" allLabel="All makes" options={MAKES} value={make} onChange={setMake} />
            <MenuButton label="Actions" align="start" items={ROW_ACTIONS} />
          </div>
          <p style={{ margin: '12px 0 0', color: 'var(--mk-muted)', height: 200 }}>Scroll this box with a menu open: the menu follows its button and closes when the button scrolls out of view.</p>
        </div>
      </Panel>

      <Panel title="Near the edges" subtitle="Each menu flips or shifts to stay 8px inside the window.">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <MenuButton label="Left" align="end" items={ROW_ACTIONS} />
          <MenuButton label="⋯" ariaLabel="Row actions" caret={false} items={ROW_ACTIONS} />
          <MenuButton label="Right" align="start" items={ROW_ACTIONS} />
        </div>
      </Panel>

      <Panel title="Tooltips" subtitle="Hover for half a second, or Tab to a button. Nothing shows on touch screens.">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Tooltip label="Add a car (N)"><Button variant="secondary" icon={PlusIcon} aria-label="Add a car" /></Tooltip>
          <Tooltip label="Copy the VIN"><Button variant="secondary" icon={CopyIcon} aria-label="Copy VIN" /></Tooltip>
          <Tooltip label="Delete moves it to Trash for 30 days" placement="bottom"><Button variant="soft-danger" icon={TrashIcon}>Delete</Button></Tooltip>
        </div>
      </Panel>

      <Panel title="Your own popover" subtitle="Popover around any content, opened above its button.">
        <Button ref={snoozeBtn} variant="secondary" onClick={() => setSnooze((o) => !o)} aria-expanded={snooze}>Snooze: {until}</Button>
        <Popover anchorRef={snoozeBtn} open={snooze} onClose={() => setSnooze(false)} placement="top-start" role="dialog" aria-label="Snooze until"
          style={{ padding: 12, width: 260, background: 'var(--mk-surface)', color: 'var(--mk-text)', border: '1px solid var(--mk-border)', borderRadius: 'var(--mk-radius)', boxShadow: 'var(--mk-shadow-lg)' }}>
          <form style={{ display: 'grid', gap: 8 }} onSubmit={(e) => { e.preventDefault(); setSnooze(false); }}>
            <Field label="Snooze until"><Input value={until} onChange={(e) => setUntil(e.target.value)} autoFocus /></Field>
            <Button type="submit" size="sm">Save</Button>
          </form>
        </Popover>
      </Panel>

      <Panel title="Inside a Modal" subtitle="Esc closes the menu first; a second Esc closes the Modal.">
        <Button variant="secondary" onClick={() => setModal(true)}>Open modal with menus</Button>
        <Modal open={modal} onClose={() => setModal(false)} title="Edit listing">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <FilterMenu label="Make" allLabel="All makes" options={MAKES} value={make} onChange={setMake} search />
            <MenuButton label="More" items={ROW_ACTIONS} />
          </div>
        </Modal>
      </Panel>
    </div>
  );
}
