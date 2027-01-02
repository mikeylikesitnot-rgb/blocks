import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/kit.css';
import premiumCss from '../src/premium.css?inline';
import {
  Button, CopyButton, Badge, PageHeader, Panel, StageCards, StatCard, StatGrid, Tabs, Segmented, Toolbar,
  Input, Textarea, SearchInput, Select, Field, EmptyState, SkeletonRows, SkeletonStats, Banner,
  Breadcrumbs, BottomTabBar, TabPinSettings, useTabPins, DataTable, Modal, OverlayProvider, ToastDock, useConfirm, useToast, useToastDrag, useToastPlace, useUrlState, useTheme, matchesQuery, usePageTitle, PageTitleProvider, titleParts,
  PlusIcon, TrashIcon, XIcon, SunIcon, MoonIcon, LoginPage, NavMenu, InboxIcon, FileTextIcon, MenuIcon, SearchIcon,
} from '../src/index.js';

// NavMenu look="tree": big headings with icons that fold, plain pages under them.
// foldSum="hot": fold Inbox and it reads a red 1 (the urgent Messages), not 5.
const TREE_NAV = [
  { value: 'ops', label: 'Operations', icon: <SearchIcon />, count: 3 },
  { section: 'Inbox', icon: <InboxIcon /> },
  { value: 'messages', label: 'Messages', icon: <InboxIcon />, count: 1, hot: true },
  { value: 'tasks', label: 'Tasks', icon: <FileTextIcon />, count: 4 },
  { section: 'Reports', icon: <FileTextIcon /> },
  { value: 'status', label: 'Fleet status', icon: <FileTextIcon /> },
  { value: 'insurance', label: 'Insurance expiring', icon: <FileTextIcon /> },
  { section: 'More', icon: <MenuIcon /> },
  { value: 'settings', label: 'Settings', icon: <MenuIcon /> },
];
function TreeNavDemo() {
  const [v, setV] = useState('ops');
  return <div style={{ maxWidth: 280 }}><NavMenu prefKey="demo.tree.menu" items={TREE_NAV} value={v} onChange={setV} foldable foldSum="hot" look="tree" defaultFolded={['More']} hint={false} editButton={false} /></div>;
}
import { HubDemo } from './HubDemo.jsx';
import { EditorDemo } from './EditorDemo.jsx';
import { FiltersDemo } from './FiltersDemo.jsx';
import { AttachmentsDemo } from './AttachmentsDemo.jsx';
import { ChangelogDemo } from './ChangelogDemo.jsx';
import { AutosaveDemo } from './AutosaveDemo.jsx';
import { QaDemo } from './QaDemo.jsx';
import { DriveDemo } from './DriveDemo.jsx';
import { SectionTabDemo } from './SectionTabDemo.jsx';
import { SidePaneDemo } from './SidePaneDemo.jsx';
import { SplitPaneDemo } from './SplitPaneDemo.jsx';
import { PdfDemo } from './PdfDemo.jsx';
import { MarketplaceDemo } from './MarketplaceDemo.jsx';
import { MailBridgeDemo } from './MailBridgeDemo.jsx';
import { McpDemo } from './McpDemo.jsx';
import { AndroidDemo } from './AndroidDemo.jsx';
import { PopoverDemo } from './PopoverDemo.jsx';
import { DisclosureDemo } from './DisclosureDemo.jsx';
import { DemoPalette, PaletteDemo } from './PaletteDemo.jsx';
import { ComboboxDemo } from './ComboboxDemo.jsx';
import { DateDemo } from './DateDemo.jsx';
import { SiteDemo } from './SiteDemo.jsx';
import { BoardDemo } from './BoardDemo.jsx';
import { ErrorsDemo } from './ErrorsDemo.jsx';
import { FormatDemo } from './FormatDemo.jsx';
import { SecondStepDemo } from './SecondStepDemo.jsx';

const TABS = [{ value: 'components', label: 'Components' }, { value: 'list', label: 'List page' }, { value: 'table', label: 'Table' }, { value: 'formats', label: 'Money and CSV' }, { value: 'board', label: 'Board' }, { value: 'errors', label: 'Errors' }, { value: 'filters', label: 'Filters' }, { value: 'popover', label: 'Popover' }, { value: 'accordion', label: 'Accordion' }, { value: 'palette', label: 'Palette' }, { value: 'pickers', label: 'Pickers' }, { value: 'site', label: 'Site' }, { value: 'states', label: 'States' }, { value: 'hub', label: 'Project hub' }, { value: 'editor', label: 'Editor' }, { value: 'attachments', label: 'Attachments' }, { value: 'changelog', label: 'Changelog' }, { value: 'autosave', label: 'Autosave' }, { value: 'sections', label: 'Long page' }, { value: 'sidepane', label: 'Side pane' }, { value: 'splitpane', label: 'Split pane' }, { value: 'qa', label: 'Q&A' }, { value: 'drive', label: 'Files' }, { value: 'marketplace', label: 'Marketplace' }, { value: 'mail-bridge', label: 'Mail bridge' }, { value: 'mcp', label: 'MCP' }, { value: 'android', label: 'Android' }, { value: 'pdf', label: 'PDF' }, { value: 'login', label: 'Login' }, { value: 'second-step', label: 'Sign-in code' }];

const TRIPS = Array.from({ length: 40 }, (_, i) => ({
  id: i + 1,
  guest: ['Ana Lopez', 'Ben Carter', 'Chris Wu', 'Dana Kim', 'Eli Ross'][i % 5],
  car: ['Civic', 'Model 3', 'RAV4', 'F-150'][i % 4],
  start: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
  days: (i * 7) % 9 + 1,
  total: ((i * 37) % 900) + 80,
  status: ['Completed', 'Active', 'Pending', 'Overdue'][i % 4],
}));
const TRIP_COLS = [
  { key: 'guest', label: 'Guest', mobile: 'title' },
  { key: 'car', label: 'Car', mobile: 'subtitle' },
  { key: 'start', label: 'Start', mobile: 'subtitle' },
  { key: 'days', label: 'Days' },
  { key: 'total', label: 'Total', render: (v) => `$${v.toLocaleString()}` },
  { key: 'status', label: 'Status', render: (v) => <Badge text={v} />, mobile: 'badge', sortable: false },
];

const ROWS = [
  { name: 'Ana Lopez', phone: '(214) 555-2415', status: 'Active' },
  { name: 'Ben Carter', phone: '(469) 555-0199', status: 'Overdue' },
  { name: 'Chris Wu', phone: '(972) 555-7781', status: 'Completed' },
];

/** Preview the opt-in premium look: injects src/premium.css after kit.css while on. */
function usePremiumLook() {
  const [look, setLook] = useUrlState('look', 'standard');
  useEffect(() => {
    if (look !== 'premium') return undefined;
    const style = document.createElement('style');
    style.dataset.mkLook = 'premium';
    style.textContent = premiumCss;
    document.head.appendChild(style);
    return () => style.remove();
  }, [look]);
  return [look, setLook];
}

function Demo() {
  const [theme, setTheme] = useTheme();
  const [look, setLook] = usePremiumLook();
  const [tab, setTab] = useUrlState('tab', 'components');
  const [q, setQ] = useUrlState('q');
  const [view, setView] = useState('list');
  const [tq, setTq] = useState('');
  const [tableLoading, setTableLoading] = useState(false);
  const trips = TRIPS.filter((t) => matchesQuery(tq, [t.guest, t.car, t.status]));
  const [open, setOpen] = useState(false);
  const [innerOpen, setInnerOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [revenue, setRevenue] = useState(48210);
  const [stage, setStage] = useState(null);
  const confirm = useConfirm();
  const toast = useToast();
  const rows = ROWS.filter((r) => matchesQuery(q, [r.name, r.phone, r.status]));
  // Tab title follows the demo tab; a status mark shows while the table is loading.
  usePageTitle(q ? titleParts.search(tab[0].toUpperCase() + tab.slice(1), q) : titleParts.list(tab[0].toUpperCase() + tab.slice(1)), { status: tableLoading ? 'busy' : null });

  return (
    <main style={{ maxWidth: 1100, margin: '0 auto', padding: '24px 16px 96px' }}>
      <PageHeader
        title="Blocks"
        subtitle="Shared UI for every app. Tokens, one button system, layout, inputs, states, overlays."
        meta={<Badge tone="info">v0.10</Badge>}
        actions={
          <>
            <Segmented label="Look" value={look} onChange={setLook}
              items={[{ value: 'standard', label: 'Standard' }, { value: 'premium', label: 'Premium' }]} />
            <Segmented label="Theme" value={theme} onChange={setTheme}
              items={[{ value: 'system', label: 'Auto' }, { value: 'light', label: 'Light', icon: SunIcon }, { value: 'dark', label: 'Dark', icon: MoonIcon }]} />
            <Button icon={PlusIcon} onClick={() => setOpen(true)}>Open modal</Button>
            <Button variant="secondary" onClick={() => setDrawerOpen(true)}>Open drawer</Button>
          </>
        }
      >
        <Tabs value={tab} onChange={setTab} label="Sections"
          items={TABS.map((t) => (t.value === 'list' ? { ...t, count: rows.length } : t))} />
      </PageHeader>

      {tab === 'components' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Panel title="Breadcrumbs" subtitle="Deep pages; the middle folds into … past 4; phones show ‹ Parent only">
            <Breadcrumbs items={[{ label: 'Inventory', href: '#inventory' }, { label: 'Toyota', onClick: () => toast('Toyota') }, { label: 'Camry', onClick: () => toast('Camry') }, { label: '2019 Camry SE', href: '#car' }, { label: 'Photos' }]} />
          </Panel>
          <Panel title="BottomTabBar wide" subtitle="wide: also on desktop, as a centred strip; phones keep the stacked tabs">
            <BottomTabBar wide value="leads" onChange={(v) => toast(String(v))} onMenu={() => toast('Menu')} menuLabel="More"
              items={[{ value: 'home', label: 'Home', icon: <InboxIcon /> }, { value: 'leads', label: 'Leads', icon: <InboxIcon />, count: 3 }, { value: 'cars', label: 'Inventory', icon: <InboxIcon />, count: 20 }, { value: 'chat', label: 'Chat', icon: <InboxIcon />, count: 'new', hot: true }]} />
          </Panel>
          <Panel title="Pinned tabs" subtitle="useTabPins + TabPinSettings: pin 3, the 4th is the page opened most; SidebarLayout pinTabs does this from the NavMenu">
            <PinnedTabsDemo />
          </Panel>
          <StatGrid cols={4}>
            <StatCard label="Revenue, Nov" count={revenue} format={(n) => `$${Math.round(n).toLocaleString()}`} delta={12.4} deltaLabel="vs Oct" sub="click: it ticks" onClick={() => setRevenue((r) => r + 1000 + Math.round(Math.random() * 4000))} />
            <StatCard label="Costs" value="$9,880" delta={4.1} invert deltaLabel="vs Oct" />
            <StatCard label="Open leads" value="37" sub="9 new today" note="Leads not yet contacted" title="Counts leads with no logged call or email." />
            <StatCard label="Overdue" value="5" onClick={() => toast.info('Clickable stat')} />
          </StatGrid>

          <StageCards label="Photo stages" active={stage} onPick={(k) => setStage((s) => (s === k ? null : k))} stages={[
            { key: 'new', label: 'Not started', value: 2, sub: '31 photos' },
            { key: 'editing', label: 'Editing', value: 1, sub: <>9/14 edited · <span style={{ color: 'var(--mk-tint-danger-fg)' }}>2 edits failed</span></> },
            { key: 'review', label: 'To review', value: 0, sub: '0 edits to approve' },
            { key: 'ready', label: 'Ready to send', value: 1, sub: '16 photos approved' },
            { key: 'done', label: 'Done', value: 3, sub: '2 sent · 1 exported' },
          ]} />

          <Panel title="Buttons" subtitle="Solid commits; soft is a row action.">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <Button>Primary</Button>
              <Button variant="accent">Accent</Button>
              <Button variant="danger">Danger</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="soft">Soft</Button>
              <Button variant="soft-danger" icon={TrashIcon}>Soft danger</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="ghost" icon={XIcon} label="Close" />
              <Button loading>Saving…</Button>
              <Button disabled>Disabled</Button>
              <Button variant="secondary" disabled>Disabled secondary</Button>
              <CopyButton text="37 | CHEVROLET SILVERADO 2500HD LS 2003 | DMO6117 | 1GCHC23U23F900002" label="Copy car info" toast="Copied car info" />
              <CopyButton variant="secondary" text="Hello">Copy</CopyButton>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 12 }}>
              <Button size="xs">xs</Button><Button size="sm">sm</Button><Button>md</Button><Button size="lg">lg</Button>
            </div>
          </Panel>

          <Panel title="Menu: tree look" subtitle="Headings with icons fold; More starts folded.">
            <TreeNavDemo />
          </Panel>

          <Panel title="Badges">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {['Active', 'Pending', 'Completed', 'Overdue', 'Closed', 'Draft'].map((s) => <Badge key={s} text={s} dot />)}
              <Badge tone="accent">Custom tone</Badge>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 12 }}>
              {['Active', 'Pending', 'Completed', 'Overdue', 'Draft'].map((s) => <Badge key={s} text={s} plain />)}
            </div>
          </Panel>

          <Panel title="Form">
            <form onSubmit={(e) => { e.preventDefault(); toast('Saved'); }} style={{ maxWidth: 420 }}>
              <div className="mk-form">
                <Field label="Email" hint="We only use it for receipts." error={email && !email.includes('@') ? 'Enter a valid email' : null}>
                  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                </Field>
                <Field label="Plan"><Select defaultValue="pro"><option value="free">Free</option><option value="pro">Pro</option></Select></Field>
                <Field label="Notes"><Textarea placeholder="Anything else?" /></Field>
              </div>
              <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
                <Button type="submit">Save</Button>
                <Button variant="secondary" onClick={() => toast.error('Couldn’t reach the server')}>Error toast</Button>
                <Button variant="secondary" onClick={() => toast('Task created', { action: { label: 'Edit', onClick: () => toast.info('Opening the task') } })}>Toast with action</Button>
                <Button variant="soft" onClick={() => ['Saved car 37', 'Lead assigned', 'Photo added', 'Price updated', 'Email sent'].forEach((m, i) => setTimeout(() => toast(m, 8000), i * 150))}>5 toasts</Button>
                <Button variant="secondary" onClick={() => window.dispatchEvent(new Event('demo-dock'))}>Docked card</Button>
              </div>
            </form>
          </Panel>

          <Panel title="Form layout" subtitle=".mk-form stacks fields with a gap; .mk-form-row puts them side by side from 640px">
            <div className="mk-form" style={{ maxWidth: 560 }}>
              <Field label="Company"><Input defaultValue="Lopez Auto" /></Field>
              <div className="mk-form-row">
                <Field label="City"><Input defaultValue="Dallas" /></Field>
                <Field label="State"><Select defaultValue="TX"><option value="TX">Texas</option><option value="OK">Oklahoma</option></Select></Field>
                <Field label="ZIP" hint="Five digits."><Input defaultValue="75201" inputMode="numeric" /></Field>
              </div>
              <Field label="Notes"><Textarea placeholder="Anything else?" /></Field>
            </div>
          </Panel>
        </div>
      )}

      {tab === 'list' && (
        <Panel flush>
          <div style={{ padding: 16 }}>
            <Toolbar right={`${rows.length} of ${ROWS.length}`}>
              <SearchInput value={q} onChange={setQ} placeholder="Name, phone, status" />
              <Select active={false} defaultValue="all"><option value="all">All statuses</option></Select>
              <Segmented label="View" value={view} onChange={setView} items={[{ value: 'list', label: 'List' }, { value: 'board', label: 'Board' }, { value: 'map', label: 'Map', disabled: true, title: 'Needs locations first' }]} />
            </Toolbar>
          </div>
          {rows.length === 0 ? (
            <EmptyState variant="filtered" onClear={() => setQ('')} />
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.name} style={{ borderTop: '1px solid var(--mk-border)' }}>
                    <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--mk-heading)' }}>{r.name}</td>
                    <td className="mk-tabular" style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>{r.phone}</td>
                    <td style={{ padding: '12px 16px' }}><Badge text={r.status} /></td>
                    <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                      <Button size="sm" variant="soft-danger" onClick={async () => {
                        if (await confirm({ title: `Delete ${r.name}?`, body: 'This can’t be undone.', confirmLabel: 'Delete', danger: true })) toast('Deleted');
                      }}>Delete</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )}

      {tab === 'table' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Toolbar right={`${trips.length} of ${TRIPS.length}`}>
            <SearchInput value={tq} onChange={setTq} placeholder="Guest, car, status" />
            <Button variant="secondary" size="sm" onClick={() => setTableLoading((v) => !v)}>{tableLoading ? 'Show rows' : 'Show loading'}</Button>
          </Toolbar>
          <DataTable
            label="Trips"
            columns={TRIP_COLS}
            data={tableLoading ? [] : trips}
            loading={tableLoading}
            filtered={!!tq}
            onClearFilters={() => setTq('')}
            onRowClick={(r) => toast.info(`Trip ${r.id}: ${r.guest}`)}
            defaultSort={{ key: 'start', dir: 'desc' }}
            reorderable
            storageKey="mk-demo-trip-cols"
            stickyHeader
            maxHeight="420px"
          />
          <DataTable label="Trips by car" columns={TRIP_COLS.filter((c) => c.key !== 'car')} data={trips} groupBy={(r) => r.car} stickyGroups onRowClick={(r) => toast.info(`Trip ${r.id}: ${r.guest}`)} />
          <DataTable label="Trips that open" columns={TRIP_COLS} data={trips.slice(0, 5)} rowKey={(r) => r.id} renderExpanded={(r) => <p>Trip {r.id}: {r.guest} had {r.car}.</p>} expandLabel={(r) => `trip ${r.id}`} />
          <DataTable label="Empty" columns={TRIP_COLS} data={[]} dense empty={{ title: 'No trips yet', body: 'Import an export to start.' }} />
          <DataTable
            label="Trips with controls"
            singleLayout
            dense
            columns={[
              { key: 'guest', label: 'Guest', mobile: 'title' },
              { key: 'status', label: 'Status', sortable: false, render: (v, r) => (
                <Select aria-label={`Status for ${r.guest}`} defaultValue={v}>
                  {[...new Set(TRIPS.map((t) => t.status))].map((s) => <option key={s} value={s}>{s}</option>)}
                </Select>
              ) },
            ]}
            data={TRIPS.slice(0, 4)}
          />
        </div>
      )}

      {tab === 'filters' && <FiltersDemo />}

      {tab === 'popover' && <PopoverDemo />}

      {tab === 'accordion' && <DisclosureDemo />}

      {tab === 'palette' && <PaletteDemo />}

      {tab === 'pickers' && <div style={{ display: 'grid', gap: 16 }}><ComboboxDemo /><DateDemo /></div>}

      {tab === 'site' && <SiteDemo />}

      {tab === 'pdf' && <PdfDemo />}

      {tab === 'states' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Banner onRetry={() => toast('Retried')}>Couldn’t refresh. Showing data from 2 minutes ago.</Banner>
          <Banner tone="info">Heads up: this is an info banner.</Banner>
          <SkeletonStats />
          <Panel flush><SkeletonRows rows={4} /></Panel>
          <Panel><EmptyState title="No customers yet" body="Add your first customer to get started." action={<Button size="sm" icon={PlusIcon}>Add customer</Button>} /></Panel>
          <Panel><EmptyState variant="error" body="The server returned 500." onRetry={() => toast('Retrying')} /></Panel>
        </div>
      )}

      {tab === 'hub' && (
        <Panel flush style={{ overflow: 'clip' }}><HubDemo /></Panel>
      )}

      {tab === 'editor' && <EditorDemo />}
      {tab === 'attachments' && <AttachmentsDemo />}
      {tab === 'changelog' && <ChangelogDemo />}
      {tab === 'autosave' && <AutosaveDemo />}
      {tab === 'sections' && <SectionTabDemo />}
      {tab === 'sidepane' && <SidePaneDemo />}
      {tab === 'splitpane' && <SplitPaneDemo />}
      {tab === 'qa' && <QaDemo />}
      {tab === 'drive' && <DriveDemo />}
      {tab === 'marketplace' && <MarketplaceDemo />}
      {tab === 'mail-bridge' && <MailBridgeDemo />}
      {tab === 'mcp' && <McpDemo />}
      {tab === 'android' && <AndroidDemo />}
      {tab === 'board' && <BoardDemo />}
      {tab === 'errors' && <ErrorsDemo />}
      {tab === 'formats' && <FormatDemo />}
      {tab === 'second-step' && <SecondStepDemo />}

      {tab === 'login' && (
        <Panel flush>
          <LoginPage appName="Blocks demo" subtitle="Try demo@example.com / demo-password (run npm run example)"
            onSignedIn={(u) => toast(`Signed in as ${u.email}`)} />
        </Panel>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Edit customer" subtitle="Bottom sheet on phones"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => { setOpen(false); toast('Saved'); }}>Save</Button></>}>
        <div className="mk-form">
          <Field label="Name"><Input defaultValue="Ana Lopez" /></Field>
          <Field label="Phone"><Input defaultValue="(214) 555-2415" /></Field>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setInnerOpen(true)}>Edit options… (a modal on top; Esc closes only it)</Button>
      </Modal>
      <Modal open={drawerOpen} onClose={() => setDrawerOpen(false)} title="2015 Volkswagen Jetta" subtitle="A drawer: full screen on phones" side="right" size="full"
        footer={<Button onClick={() => setDrawerOpen(false)}>Done</Button>}>
        <p>Work on one item without leaving the list behind it.</p>
      </Modal>
      <DemoPalette setTab={setTab} setTheme={setTheme} theme={theme} tabs={TABS} />
      <Modal open={innerOpen} onClose={() => setInnerOpen(false)} title="Edit options" size="sm"
        footer={<Button onClick={() => setInnerOpen(false)}>Done</Button>}>
        <Field label="New option"><Input defaultValue="VIP" /></Field>
      </Modal>
    </main>
  );
}

/* BLK-159: a card that sits and moves with the toasts (drag it or a toast; arrows on its grip). */
function DemoDock() {
  const move = useToastDrag();
  const { place } = useToastPlace();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen((o) => !o);
    window.addEventListener('demo-dock', on);
    return () => window.removeEventListener('demo-dock', on);
  }, []);
  if (!open) return null;
  return (
    <ToastDock>
      <Panel {...move.handlers} aria-label="Docked card" style={{ width: 'min(24rem, calc(100vw - 2rem))', cursor: 'grab' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Badge tone="warning">Waiting</Badge>
          <strong style={{ flex: 1 }}>Approve the deploy?</strong>
          <Button variant="ghost" size="xs" aria-label="Move with arrow keys" {...move.grip}>Move</Button>
        </div>
        <p style={{ margin: '8px 0 0', color: 'var(--mk-muted)', fontSize: 'var(--mk-text-sm)' }}>Drag me or a toast. Now: {place ?? 'usual spot'}.</p>
      </Panel>
    </ToastDock>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode><PageTitleProvider app="Blocks"><OverlayProvider movableToasts><Demo /><DemoDock /></OverlayProvider></PageTitleProvider></StrictMode>,
);

/** BLK-158: a bar with pinned tabs and its settings, side by side. Opening a page counts a visit. */
const PIN_PAGES = [{ value: 'home', label: 'Home' }, { value: 'leads', label: 'Leads' }, { value: 'cars', label: 'Inventory' }, { value: 'tasks', label: 'Tasks' }, { value: 'chat', label: 'Chat' }, { value: 'reports', label: 'Reports' }];
function PinnedTabsDemo() {
  const [page, setPage] = useState('home');
  const opts = { defaults: ['home', 'leads', 'cars'], fallback: ['tasks'], storageKey: 'demo.tabpins' };
  const { tabs } = useTabPins({ ...opts, pages: PIN_PAGES.map((p) => p.value), current: page });
  const items = tabs.map((v) => ({ value: v, label: PIN_PAGES.find((p) => p.value === v)?.label, icon: <InboxIcon /> }));
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <TabPinSettings {...opts} pages={PIN_PAGES} />
      <BottomTabBar wide value={page} onChange={setPage} items={items} label="Demo pinned tabs" />
      <p className="mk-muted" style={{ margin: 0 }}>Open a page: <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>{PIN_PAGES.map((p) => <Button key={p.value} size="sm" variant="ghost" onClick={() => setPage(p.value)}>{p.label}</Button>)}</span></p>
    </div>
  );
}
