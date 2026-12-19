import { useState } from 'react';
import {
  Button, Panel, CommandPalette, ShortcutSheet, openCommandPalette, openShortcutSheet, useHotkeys, Keys, useToast,
  SearchIcon, SunIcon, MoonIcon, PlusIcon, FileTextIcon,
} from '../src/index.js';

const GO = [
  ['g c', 'components', 'Components'], ['g l', 'list', 'List page'], ['g t', 'table', 'Table'],
  ['g p', 'popover', 'Popover'], ['g a', 'accordion', 'Accordion'], ['g h', 'hub', 'Project hub'],
];

/**
 * The demo's one palette and shortcut sheet, mounted for every tab: ⌘K lists
 * the demo tabs (as "Go to" keys), a Theme page, and the pages of the NavMenu
 * on the current tab (Project hub has one).
 */
export function DemoPalette({ setTab, theme, setTheme, tabs }) {
  const toast = useToast();
  useHotkeys([
    ...GO.map(([keys, value, label]) => ({ keys, label: `Go to ${label}`, group: 'Go to', run: () => setTab(value) })),
    { keys: 'mod+shift+l', label: 'Toggle dark mode', group: 'Actions', icon: <MoonIcon />, run: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
    { label: 'Export trips as CSV', group: 'Actions', icon: <FileTextIcon />, keywords: 'download spreadsheet', run: () => toast('Exported 6 trips') },
  ]);
  return (
    <>
      <CommandPalette
        commands={[
          { label: 'New lead', group: 'Create', icon: <PlusIcon />, keys: 'n l', run: () => toast('New lead') },
          { label: 'Theme', group: 'Actions', icon: <SunIcon />, keywords: 'dark light appearance', items: [
            { label: 'Light', run: () => setTheme('light') },
            { label: 'Dark', run: () => setTheme('dark') },
            { label: 'Same as this computer', run: () => setTheme('system') },
          ] },
          { label: 'Demo tab', group: 'Go to', keywords: 'section', items: tabs.map((t) => ({ id: t.value, label: t.label, run: () => setTab(t.value) })) },
        ]}
      />
      <ShortcutSheet extra={[{ keys: 'escape', label: 'Close a dialog or menu', group: 'General' }]} />
    </>
  );
}

export function PaletteDemo() {
  const [n, setN] = useState(0);
  useHotkeys([{ keys: 'mod+j', label: 'Count up (this tab only)', group: 'This tab', run: () => setN((x) => x + 1) }]);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Panel title="Command palette" subtitle="One table of keys feeds the palette and the shortcut sheet">
        <p style={{ marginTop: 0 }}>
          Press <Keys keys="mod+k" /> anywhere (or the button) to search the demo tabs, actions and, on Project hub, the
          sidebar's pages. Try "inv rep", "dark" or "exp". Commands with an arrow open a page of their own; Backspace goes back.
          The last five picks show first next time.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Button icon={SearchIcon} onClick={openCommandPalette}>Search and commands</Button>
          <Button variant="secondary" onClick={openShortcutSheet}>Keyboard shortcuts (?)</Button>
        </div>
      </Panel>
      <Panel title="Keys on this tab" subtitle="Registered while the tab is open; the sheet and palette list them too">
        <p style={{ margin: 0 }}>
          <Keys keys="mod+j" /> counts up: <strong>{n}</strong>. <Keys keys="g t" /> goes to the Table tab,
          <Keys keys="mod+shift+l" /> switches dark mode. Plain keys are ignored while you type in a field.
        </p>
      </Panel>
    </div>
  );
}
