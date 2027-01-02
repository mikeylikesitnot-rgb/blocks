# Blocks

`@mn/blocks` (called mn-kit, `@mn/kit`, before v0.9.0). Shared code for all of Michael's web apps, so no app rebuilds buttons,
modals, a login screen, sign-in sessions or emails again.

**UI (`@mn/blocks`)**

- **Tokens:** colour, type, spacing, radius and shadow from AutoDealer, plus a dark theme.
- **One button system:** 7 variants, 4 sizes, loading and icon-only.
- **Layout:** PageHeader, Panel, StatCard/StatGrid, Tabs, Segmented, Toolbar.
- **App frame:** `SidebarLayout` (sidebar on desktop, slide-out menu on phones), `NavList`, `InitialIcon`, `ThemeSwitch` (full width for a sidebar; `compact` makes it only as wide as its buttons, for a header or toolbar; drag its thumb with a mouse, pen or finger and it snaps to Auto, Light or Dark on release).
- **Lists:** `FilterMenu` (checklist dropdown), `RangeFilter` (price/cost slider with Min/Max boxes), `GroupedList` (grouped rows with ID, badge and side cells), `highlight`.
- **List filters:** `useSavedFilters` (filters in the URL, remembered per browser session and saved per browser or account; a shared link wins), `listParam`, `rangeParam`, `inRange`, `rangeBounds`.
- **Tables you build yourself:** `SortTh` + `useSort` (sortable header cells), `ColumnOrder` + `useColumnOrder` (show, hide and move columns, remembered), `OrderedCells` (hand-written cells in the saved order, with header drag), `MenuButton` (a short action menu).
- **Attachments:** `FileDrop` (drag, drop or pick, with type and size checks), `usePasteFiles` (⌘V a screenshot anywhere in a panel, even while typing; text pastes stay text), `AttachmentGrid` (image thumbnails that open in a `Lightbox`, other files as download rows), `formatBytes`, `checkFiles`. UI only: the app uploads and serves the files.
- **Inputs:** Input, Textarea, SearchInput, Select, Field (label + hint/error, wired for screen readers).
- **DataTable:** sortable columns, sticky header, drag-to-reorder columns, auto right-aligned numbers, built-in loading/empty/filtered states, and a card list on phones. Pass `singleLayout` when cells hold inputs, selects or buttons: only the layout for the current width is rendered, so each control exists once. `groupBy` puts rows under headings that fold, sorted inside each group (v0.117.0); `stickyGroups` keeps the current heading in view as you scroll, unless the table is too wide for its box (v0.118.0). `renderExpanded` opens a panel under a row, from a chevron or your own control (v0.120.0).
- **States:** EmptyState (empty / filtered / error), Skeleton, SkeletonRows, SkeletonStats, Banner.
- **Overlays:** Modal (bottom sheet on phones), plus `useConfirm`, `useAlert` and `useToast` to replace `window.confirm`/`alert`.
- **Login:** `LoginPage` (password, Google, emailed code, and sign-up when the server allows it; with Google on it also shows Google One Tap, the "Sign in as …" card in the top right, unless `oneTap={false}`), `SessionProvider`, `useSession`, `AuthGate`.
- **Rich text editor (`@mn/blocks/editor`, optional):** `RichTextEditor` (Tiptap), `RichText` viewer, lazy `RichTextField`. See below.
- **Money, dates and CSV:** `fmtMoney`, `fmtNumber`, `fmtDate`, `fmtTime`, `fmtDateTime`, `parseMoney`, `NumberInput`, `toCsv`, `downloadCsv`, `parseCsv`.
- **Live data:** `useEventStream` (server-sent events), `usePoll` (stops while the tab is hidden).
- **Board (`@mn/blocks/board`, optional):** drag cards between columns by mouse, touch or keyboard. See below.
- **Errors (`@mn/blocks/errors`):** `startErrorReports`, `ErrorBoundary`, `ErrorReports`. See below.
- **Helpers:** `matchesQuery` (forgiving search), `useUrlState` (state kept in `?key=`), `useUrlList` (a list kept as `?key=a,b`), `useTheme` (light/dark/system), and inline SVG icons.

**Server (`@mn/blocks/server`, Express)**
- **Sign-in:** `createAuth()` covers password, Google and email-code login, password reset, logout on every device, 30-minute idle and 8-hour hard timeouts, and roles.
- **Users:** `pgStores(pool)` + `authSchemaSql()` for a new Postgres app, `memoryUserStore()` for prototypes, or three functions over an existing users table.
- **Email:** `createMailer()` (SMTP; prints to the console in dev) and branded templates: `loginCodeEmail`, `passwordChangedEmail`, `inviteEmail`, `notificationEmail`, `renderEmail`.
- **Rich text (`@mn/blocks/server/richtext`):** `sanitizeRich` / `cleanRich` clean editor HTML before it is stored (needs `sanitize-html`; kept off the main `/server` entry so that one never needs it).
- **Saved UI choices:** `uiPrefsRouter({ store })` serves GET/PUT `/:key` (mount after `express.json()`) for `useSavedPref` and `useSavedFilters`; pass the app's own `{get, set}` or `pgUiPrefStore(pool)` (`@mn/blocks/server/ui-prefs` alone needs only Express).
- **Second sign-in step:** `createAuth({ secondStep })`: authenticator codes, recovery codes, trusted devices. See "Add sign-in to an app".
- **Jobs, health, live updates:** `createBeat` (`/server/jobs`), `healthRouter` (`/server/health`), `openSse` (`/server/live`).
- **Claude (`@mn/blocks/server/claude`):** one way to call it, with tokens and cost logged.
- **Also:** `createLimiter` / `createFormLimiter` / `createCostLimiter`, `encrypt` / `decrypt` for stored secrets.

**Auto update ([docs/decisions/auto-update.md](docs/decisions/auto-update.md))**
- **Desktop apps (`@mn/blocks/desktop-update`, Electron main):** `createUpdater()` checks GitHub Releases (private repos with a read-only token kept by `tokenStore`), downloads with a sha256 check and installs: silent NSIS on Windows, an .app swap from the release .zip on macOS (works unsigned). `ops/desktop-release.mjs` builds and publishes a release.
- **Chrome extensions (`@mn/blocks/ext-update`):** `startExtUpdate()` reloads an unpacked extension when `ops/ext-update.sh` has copied in a newer manifest version (or shows a ↑ badge in notify mode).
- **Version check (`ops/blocks-pins.mjs`):** `node node_modules/@mn/blocks/ops/blocks-pins.mjs` in an app fails when the app's package.json files (an app with a `client/` folder has two) pin different Blocks versions, when a lockfile or install is behind its pin, or when the CLAUDE.md `blocks:` line is stale. Put it in the app's `verify`, so a half-done bump can't ship the old UI.

Plain CSS with `mk-` prefixed classes and `--mk-` variables. No Tailwind,
no icon library, no router needed. Peer dependencies: React 18 or later for the UI, Express 4.21 or later for the server.

## Use it in an app

```bash
npm install github:mikeylikesitnot-rgb/blocks
```

A client-only app needs nothing else. An app that uses `@mn/blocks/server` or
`@mn/blocks/email` also installs the server packages itself (since v0.5.0 they are
optional peer dependencies, so client installs stay small):

```bash
npm install jose bcryptjs express-rate-limit nodemailer
```

```jsx
// main.jsx
import '@mn/blocks/kit.css';            // tokens + components; import before the app's own CSS
import '@mn/blocks/premium.css';        // optional: the calm Apple-style look (blue, cool greys, SF font, true-black dark)
import { OverlayProvider } from '@mn/blocks';

createRoot(root).render(<OverlayProvider><App /></OverlayProvider>);
```

```jsx
import { PageHeader, Button, Panel, Badge, useConfirm, useToast, PlusIcon } from '@mn/blocks';

<PageHeader title="Customers" actions={<Button icon={PlusIcon}>Add</Button>} />
```

Add `class="mk-root"` to `<body>` for the kit's base font, colour and background (optional).

**Update** to the newest version: `npm update @mn/blocks`. To pin a version: `github:mikeylikesitnot-rgb/blocks#v0.1.0`.

**Re-brand** by overriding tokens after the import. Never edit kit CSS from an app:

```css
:root { --mk-primary: #0f766e; --mk-primary-hover: #115e59; }
```

**Dark mode** follows the OS. Force it with `<html data-theme="dark">`, or use `const [theme, setTheme] = useTheme()`.

## TypeScript

Blocks ships its own types (v0.102.0+): `import { Button } from '@mn/blocks'` is typed in any app whose
`moduleResolution` is `bundler`, `node16` or `nodenext`. Delete any `declare module '@mn/blocks…'` file the
app wrote for itself (a leftover one hides the shipped types).

- Most types are generated from the source by `npm run types` into `types/` (checked in; `npm run verify`
  fails when they are stale). Plain JS never says what is required, so every generated argument and prop is
  optional, typed by its default or `any`.
- Precise types (tones, menu items, table columns, hooks' return values) are hand-written in
  `typed/<entry>.d.ts` (`typed/index.d.ts` for `@mn/blocks`, `typed/server/drive.d.ts` for
  `@mn/blocks/server/drive`). They win for the names they declare. To tighten a type, add or edit it there
  and run `npm run types`; a test fails if a hand-written name isn't really exported.

## Without React

`kit.css` (which brings `tokens.css`) styles plain HTML too, so an extension page, a Python app or a static
site can look like the React apps without a rewrite (BLK-106). See `demo/plain.html`: no script, one link.

- **A page:** `<link rel="stylesheet" href="node_modules/@mn/blocks/src/kit.css">` (or copy the two files at a
  pinned tag) and `<body class="mk-root">` for the base font, colours and `box-sizing`.
- **With Tailwind:** `@import "@mn/blocks/kit.css" layer(components);` so utilities still win; keep Tailwind for
  layout and use `mk-*` for the parts.
- **In a shadow root** (an extension's in-page dialog): every token rule also matches `:host`, so the dialog gets
  the tokens and the page around it gets nothing. A constructed stylesheet ignores `@import`, so inline both
  files when you build it (Tailwind or Vite does this for `@import`). Force a theme with `data-theme` on the host.
- **Classes that need no JS:** `mk-btn` + `mk-btn-primary|secondary|ghost|danger|soft|accent` +
  `mk-btn-sm|xs|lg|icon|block`; `mk-input`, `mk-select`, `textarea.mk-input`; `mk-field` + `mk-label`, stacked in a
  `mk-form` (side by side in `mk-form-row`);
  `mk-switch` on a checkbox inside `mk-switch-row` (`mk-switch-text`, `-label`, `-hint`); `mk-badge` +
  `mk-tone-*` (`mk-badge-plain` + `mk-badge-dot`); `mk-panel` (`-head`, `-title`, `-subtitle`, `-body`);
  `mk-banner mk-tone-*` + `mk-banner-body`; `mk-empty` (`-title`, `-body`, `-actions`, `mk-empty-compact`); the
  toast look `mk-toast mk-toast-success|error|info` (showing, timing and stacking are the app's job).
- Menus, popovers, modals, tables and pickers need their React parts.

## A Project Hub style page

```jsx
import { SidebarLayout, NavList, InitialIcon, ThemeSwitch, FilterMenu, GroupedList, Badge,
  SearchInput, Toolbar, Button, EmptyState, useUrlState, useUrlList } from '@mn/blocks';

const [q, setQ] = useUrlState('q');
const [status, setStatus] = useUrlList('status');           // ?status=live,planned

<SidebarLayout brand="My App" footer={<ThemeSwitch />} sidebar={
  <NavList label="Projects" value={slug} onChange={setSlug} items={[
    { value: '', label: 'All', icon: <InitialIcon tone="ink">✱</InitialIcon>, count: 42 },
    { section: 'Projects' },
    { value: 'kit', label: 'Blocks', icon: <InitialIcon name="Blocks" color={1} />, count: '2 building', hot: true },
  ]} />
}>
  <Toolbar>
    <SearchInput value={q} onChange={setQ} />
    <FilterMenu label="Status" allLabel="All statuses" value={status} onChange={setStatus}
      options={[{ value: 'live', label: 'Live' }, { value: 'planned', label: 'Planned' }]} />
    <Button variant="ghost" size="sm" onClick={reset}>Reset filters</Button>
  </Toolbar>
  <GroupedList query={q} columns={['ID', 'Status', 'Feature', 'Area', 'Live since']} groups={groups}
    empty={<EmptyState variant="filtered" onClear={reset} />} />
</SidebarLayout>
```

A row passes when it matches any value ticked in a menu, and every menu together.
See the demo's **Project hub** tab for a full page.

## Form layout (`.mk-form`)

`Field` (`.mk-field`) has no margin of its own. Space stacked fields with a `gap` on their container (BLK-161):

```jsx
<div className="mk-form">                 {/* flex column, gap --mk-space-4 */}
  <Field label="Company"><Input /></Field>
  <div className="mk-form-row">           {/* side by side from 640px, one column below */}
    <Field label="City"><Input /></Field>
    <Field label="State"><Select>…</Select></Field>
  </div>
  <Field label="Notes"><Textarea /></Field>
</div>
```

Put only the fields in the `.mk-form`. Keep buttons, banners, dividers and hints that carry their own margin outside it
(as `AuthGate` does with `.mk-auth-actions`), or the form's gap adds to their margin. If a container already has a
`gap`, put the fields in a `.mk-form`. Adding the old 16px to that gap (gap + 16px) is only for keeping the old look
exactly; accept 16px if you don't need to. The demo's **Components** tab shows both
classes, in its **Form** and **Form layout** panels, and `demo/plain.html` uses `.mk-form` with no JS.

## Popover and Tooltip

v0.103.0+. `Popover` is the one anchored box every menu and picker opens in. It sits in the
browser's top layer, so a scrolling or `overflow: hidden` parent never clips it and a Modal never
covers it. It flips above its anchor near the bottom of the window, stays 8px inside the edges,
follows the anchor as the page scrolls, and closes on a press outside, on Esc (only the newest
popover; a Modal around it stays open) or when the anchor scrolls out of view.

```jsx
const btn = useRef(null);
<Button ref={btn} onClick={() => setOpen((o) => !o)}>Snooze</Button>
<Popover anchorRef={btn} open={open} onClose={() => setOpen(false)} placement="bottom-start" role="dialog" aria-label="Snooze">
  …
</Popover>

<Tooltip label="Archive (E)"><Button variant="ghost" icon={ArchiveIcon} aria-label="Archive" /></Tooltip>
```

`Tooltip` shows after 500ms of hover or at once on keyboard focus, and never on touch screens, so a
control must still carry its own label. `MenuButton` and `FilterMenu` open on `Popover` with the same
props as before: menus no longer get cut off inside scrolling panels, and FilterMenu spans the window on
phones. `fixed` on MenuButton now only means "close on any scroll".

## Menus and right-click

v0.104.0+. `MenuButton` items take the whole menu model, and `ContextMenu` puts the same menu on
right-click:

```jsx
const items = [
  { label: 'Archive', shortcut: 'E', onClick: archive },
  { label: 'Move to…', items: folders.map((f) => ({ label: f, radio: true, checked: f === row.folder, onClick: () => move(f) })) },
  { label: 'Label as…', items: labels.map((l) => ({ label: l, checked: has(l), keepOpen: true, onClick: () => toggle(l) })) },
  'sep',
  { heading: 'Danger' },
  { label: 'Delete', danger: true, onClick: remove },
];
<MenuButton label="⋯" ariaLabel="Row actions" caret={false} items={items} />
<ContextMenu items={items}><Row … /></ContextMenu>
```

Submenus fly out to the side on desktop and open as a page with a Back row on touch screens and
under 640px. Keys: ↑ ↓ Home End, letters jump, → opens a submenu, ← or Esc closes one level, Tab
closes the menu. `ContextMenu` opens at the pointer, after a 500ms press on touch, or on Shift+F10;
`items` may be a function of the clicked element, and no items leaves the browser's menu alone.
`Menu` is the box itself, for a menu opened some other way. Existing MenuButton props are unchanged.

## Accordion and Disclosure

v0.105.0+. Both are native `<details>`: they work without script, Enter and Space toggle them, and the
browser's find-in-page opens a closed section on a match.

```jsx
<Disclosure summary="Server settings">…rarely used fields…</Disclosure>

<Accordion single level={3} items={[
  { id: 'returns', title: 'Can I return it?', content: <p>Yes, within 7 days.</p> },
  { id: 'warranty', title: 'Is there a warranty?', content: <p>90 days.</p> },
]} />

<Accordion look="plain" saveKey="cars.filters" items={[{ id: 'make', title: 'Make', meta: '2 picked', content: … }]} />
```

`Disclosure` looks: `inline` (a quiet toggle, the default), `card`, `plain`. `Accordion` is a `card` group or
`plain` rows; several sections open at once unless you pass `single`. `saveKey` remembers which are open in
this browser. Pass `open` + `onToggle` (or `value` + `onChange`) to control them.

## Split pane

v0.119.0+. A list and its content side by side, with a divider to drag and a way to hide the list:

```jsx
<SplitPane persistKey="app.chats.split" sideLabel="Chats" defaultWidth={352} minWidth={260}
  side={<><SplitPaneToggle hideLabel="Hide chats" /><ChatList /></>}>
  <SplitPaneToggle showLabel="Show chats" />
  <Chat />
</SplitPane>
```

The divider takes ← / →, Home / End, and Enter or a double-click to reset; it keeps working over an `<iframe>`.
Hiding never remounts either panel. Give it a height, and show one panel at a time on phones. For a pane that
opens beside a page (a chat next to a record), use `SidePane`.

## Phone tab bar and breadcrumbs

v0.108.0+. On phones (under 640px) `SidebarLayout` can show a labelled tab bar along the bottom for the
few pages people use most; the rest stay in the menu.

```jsx
<SidebarLayout tabs={['leads', 'inventory', 'tasks', 'deals']} sidebar={<NavMenu items={nav} value={tab} onChange={setTab} />}>
```

The values are NavMenu values. Each tab takes its label (or `tabLabel`, for a shorter name), icon, count
and current state from the NavMenu, and opens through its `onChange`. The last tab is Menu, which slides
the full menu out and replaces the top bar's ☰ (`menuTab={false}` drops it). There are at most 5 tabs: 4
pages plus Menu. Outside the Shell, use `BottomTabBar` with its own `items`, `value` and `onChange`.

```jsx
<PageHeader title="Photos" breadcrumbs={[{ label: 'Inventory', href: '/cars' }, { label: '2019 Camry', onClick: openCar }, { label: 'Photos' }]} />
```

`Breadcrumbs` (also on its own) shows the trail on desktop and folds the middle into … past 4 items.
On phones it shows only "‹ Parent" as a back link.

## Combobox and ChipInput

v0.107.0+. A searchable picker and a chip input, both usable inside `Field`.

```jsx
<Field label="Customer">
  <Combobox value={id} onChange={(v, opt) => setId(v)} search={(q, { signal }) => api.customers(q, { signal })}
    selected={current} onCreate={async (name) => api.createCustomer({ name })} />
</Field>
<Combobox options={vehicles} value={vehicleId} onChange={setVehicleId} />

<ChipInput options={labels} value={picked} onChange={setPicked} onCreate={(t) => api.addLabel(t)} />
<ChipInput value={to} onChange={setTo} search={findPeople} validate={(t) => (isEmail(t) ? null : 'Not an email address')} />
```

`options` are filtered in the browser (fuzzy, like the palette); `search` asks the server after a 200ms pause and
drops answers to older text. The value is the option's `value`. Leaving the box puts the picked label back, and
emptying it clears the value. With `onCreate`, an Add "X" row appears when nothing matches exactly. Whatever
`onCreate` returns (it may be async) gets picked. ChipInput makes chips from comma, Enter, Tab and pasted lists;
text that fails `validate` stays in the box with its error. Backspace in the empty box marks the last chip, and a
second press removes it.

## Date pickers

v0.110.0+. Days are `'YYYY-MM-DD'` strings everywhere (no time zone, safe in the URL and in a Postgres `date`).

```jsx
<Field label="Delivery date">
  <DatePicker value={day} onChange={setDay} min={toDay()} isDisabled={isWeekend} name="delivery" />
</Field>

// A list page: the filter lives in the URL; a preset stays rolling (?when=7d), a span is ?from=…&to=…
const when = dateRangeParam(filters, 'from', 'to', 'when');
<DateRangeFilter label="Created" value={when} onChange={(v) => setFilters(dateRangeValue(v, 'from', 'to', 'when'))} />
const shown = rows.filter((r) => inDateRange(r.createdAt, when));

<DateRangePicker value={span} onChange={(v, { done }) => setSpan(v)} />   // inline, presets + two months
```

DatePicker reads typed text (3/14, 3/14/26, 2026-03-14, "today") on Enter or leaving the box, and opens a calendar from its
button or ↓. Text it can't read stays marked invalid until fixed or Esc. A range value is `{ preset }`, `{ from, to }` (either
may be null) or null for any date; `resolveRange(value)` gives `[from, to]` and `dateRangeSummary(value)` the button text. Pass
`presets` to replace `DATE_PRESETS` (each `{ key, label, range: (today) => [from, to] }`), or `presets={false}` to hide them.
`inDateRange` takes a day, an ISO timestamp (read on the device's clock) or a Date, and counts both ends.

## Public site sections

v0.111.0+. `@mn/blocks/site` builds landing and product pages from parts. Load its CSS after the other two:

```js
import '@mn/blocks/tokens.css';
import '@mn/blocks/kit.css';
import '@mn/blocks/site.css';
import { SiteHeader, Hero, Section, FeatureGrid, Pricing, Faq, CtaBand, SiteFooter } from '@mn/blocks/site';
```

```jsx
<SiteHeader brand={<Logo />} current="/pricing" actions={<Button href="/signup">Start free</Button>} nav={[
  { label: 'Product', groups: [{ title: 'Run the lot', items: [{ label: 'Inventory', href: '/inventory', description: 'Every car', icon: <CarIcon /> }] }] },
  { label: 'Pricing', href: '/pricing' },
]} />
<Hero layout="split" title="Run your lot from one screen" lead="…" actions={<Button size="lg" href="/signup">Start free</Button>} media={<img src="/shot.png" alt="…" />} />
<Section id="features" eyebrow="Why us" title="Everything in one place"><FeatureGrid items={features} /></Section>
<Section id="pricing" title="Pricing"><Pricing plans={plans} per={{ monthly: '/month', yearly: '/month, billed yearly' }} /></Section>
<Section title="Questions" width="narrow"><Faq items={[{ q: 'Can I cancel?', a: 'Yes.' }]} /></Section>
<CtaBand title="Ready?" actions={…} />
<SiteFooter brand={<Logo />} columns={[{ title: 'Product', links: [{ label: 'Pricing', href: '/pricing' }] }]} legal="© 2026 …" />
```

Every part is plain semantic HTML that server rendering can send; only SiteHeader's panels and phone menu need
script, and its links are ordinary `<a href>` (pass `onNavigate(event, href)` to route them yourself). Content grids
(FeatureGrid, LogoStrip, Stats, Testimonials, Pricing, Faq) go inside a `Section`, which gives the width, spacing,
tint and heading. Sizes are `--mk-site-*` tokens (page width, gutter, section spacing, title sizes); colours come
from the kit's tokens, so `--mk-primary*` re-brands it and `premium.css` applies. Pricing takes prices as text
('$29', 'Talk to us') so each app formats its own currency.

## Command palette and shortcuts

v0.106.0+. One table of keys feeds both: `useHotkeys` registers them, `CommandPalette` (⌘K) offers them as
commands next to the app's pages, and `ShortcutSheet` ("?") lists them.

```jsx
useHotkeys([
  { keys: 'g i', label: 'Go to inventory', group: 'Go to', run: () => setTab('inventory') },
  { keys: 'mod+s', label: 'Save', group: 'Actions', run: save },  // mod = ⌘ on a Mac, Ctrl elsewhere
  { label: 'Export CSV', group: 'Actions', run: exportCsv },       // no key: a palette command only
]);

<CommandPalette commands={[
  { label: 'New lead', group: 'Create', keys: 'n l', run: newLead },
  { label: 'Theme', items: [{ label: 'Light', run: () => setTheme('light') }, { label: 'Dark', run: () => setTheme('dark') }] },
]} />
<ShortcutSheet />
```

Pages come from the `NavMenu` on the page with nothing extra to pass: the palette lists its items, opens
them through its `onChange` and runs its `searchExtra` for records. With a palette mounted, NavMenu hands ⌘K
over and keeps "/" for its own search box. Matching is fuzzy ("inv rep" finds "Inventory report"); the last
five picks show first. Plain keys and sequences are ignored while typing in a field; keys pressed inside a
dialog or menu are left to it.

## Saved list filters

The rules are AutoDealer's `docs/decisions/list-filters.md`: checklists for categories,
a slider for money, everything in the URL, saved, and a shared link always wins.

```jsx
import { FilterMenu, RangeFilter, ColumnOrder, DataTable, useSavedFilters, useColumnOrder,
  listParam, rangeParam, inRange, rangeBounds } from '@mn/blocks';

// load/save are optional; without them the set is saved in this browser only.
const prefs = { load: (k) => api.get(`/ui-prefs/${k}`), save: (k, v) => api.put(`/ui-prefs/${k}`, v) };
const { filters, setFilters, resetFilters } = useSavedFilters('cars.filters', ['make', 'minPrice', 'maxPrice'],
  { ...prefs, linkKeys: ['q'] });                 // never put the search box or page number in keys
const make = listParam(filters.make);             // ?make=Honda,Toyota
const price = rangeParam(filters, 'minPrice', 'maxPrice');
const rows = cars.filter((c) => (!make.length || make.includes(c.make)) && inRange(c.price, price));
const cols = useColumnOrder('cars.columns', COLUMNS, prefs);

<FilterMenu label="Make" allLabel="All makes" value={make} options={makes}
  onChange={(v) => setFilters({ make: v.join(',') || null })} />
<RangeFilter label="Price" allLabel="Any price" value={price} step={500}
  bounds={rangeBounds(cars.map((c) => c.price), 500, price)}
  onChange={(min, max) => setFilters({ minPrice: min, maxPrice: max })} />
<ColumnOrder {...cols.menu} />
<Button variant="ghost" size="sm" onClick={() => resetFilters({ q: null })}>Reset filters</Button>
<DataTable columns={cols.columns} onReorder={cols.onReorder} data={rows} />
```

What the URL starts with: a link naming any key or `linkKey` is shown as is and saves nothing;
otherwise the filters last set on that list in this browser session; otherwise
the saved set. Every `setFilters` saves the whole set; `resetFilters` clears the URL and the
saved copy. For a table you build by hand, `useSort(rows)` + `<SortTh col="name" sort={sort}>`
gives the same sortable headers DataTable has. See the demo's **Filters** tab.

## Rich text editor

`@mn/blocks/editor` is a separate entry point, so apps that never edit rich text
never load Tiptap. Install the Tiptap packages yourself when you use it (they are
optional peer dependencies, like the server packages):

```bash
npm install @tiptap/react @tiptap/pm @tiptap/starter-kit
```

```jsx
import { RichTextEditor, RichText } from '@mn/blocks/editor';

<RichTextEditor value={notes} onChange={setNotes} ariaLabel="Notes" storageKey="myapp_notes_height" />
<RichText html={row.notes} />   // read-only view, styled like the editor
```

- **Props:** `value` (or `content`), `onChange` (or `onUpdate`) gets the HTML, `""` when empty.
  `toolbar` lists buttons in order (`'|'` is a separator; default: undo, redo, bold, italic,
  underline, strike, link, bullet and numbered lists, quote, code block). `disable` switches
  StarterKit extensions off, e.g. `['heading', 'codeBlock', 'horizontalRule']`, which also
  hides their buttons and stops that markup being typed or pasted in. `minRows` (4) or
  `minHeight` (px), `storageKey` (user-resizable, height remembered), `resizable`, `id`,
  `ariaLabel`, `disabled`, `className`. Ctrl/Cmd+K opens the link form.
- **A page of its own:** `look="page"` drops the border and the inner scroll, and `toolbarSlot={element}` draws the
  toolbar above a title, say. Find inside it with `FindBar` and `useFindText(ref, words)` from the main entry; the
  element behind `ref` must be there when the component that calls the hook mounts.
- **HTML:** the same as AutoDealer and TuroApp saved before v0.7.0, so stored notes load and
  re-save unchanged (`test/editor.test.jsx` round-trips both apps' output). Links come out as
  `<a target="_blank" rel="noopener noreferrer" href="...">`; only http, https, mailto and tel links
  can be added. A value with no tags (plain text from before an app had an editor) is shown with
  its line breaks. Still sanitize on the server when saving: the editor is not a security control.
- **Bundle size:** Tiptap is ~130KB gzipped. In an app whose customers download one bundle,
  import from `@mn/blocks/editor/lite` instead: `RichTextField` (same props) loads the editor as
  its own chunk the first time it renders, and `RichText` never needs Tiptap.
- **CSS:** `editor.css` (`mk-rte-*` classes) is imported by the editor modules themselves, so it
  ships only with apps that use them. It reads the kit tokens, so `kit.css` must be loaded too.
  `@mn/blocks/editor.css` is exported if you would rather import it yourself.
- Helpers: `isBlankHtml`, `sameHtml`, `htmlToText`, `toRichHtml`, `editorExtensions()`
  (the exact Tiptap schema, for a server-side or test round trip).

## Q&A board

A Stack Overflow-style board (questions, answers, votes, accepted answer, tags,
comments) on the app's own sign-in and Postgres. Server:

```js
import { qaRouter, pgQaStore, qaSchemaSql } from '@mn/blocks/server/qa'; // needs sanitize-html, express-rate-limit
await pool.query(qaSchemaSql());                       // tables qa_questions, qa_answers, … (prefix option)
// SQLite instead: qaRouter({ store: sqliteQaStore(betterSqliteDb) })  — creates its own tables
app.use('/api/qa', express.json(), auth.optionalAuth,  // requireAuth for a private board
  qaRouter({ store: pgQaStore(pool), onEvent: (type, data) => { /* email the asker on 'answer' */ } }));
```

Screen (one route; needs `OverlayProvider` and the editor's Tiptap peers):

```jsx
import { QaBoard } from '@mn/blocks/qa';
<QaBoard apiBase="/api/qa" title="Questions" onSignIn={() => navigate('/login')} />
```

Writes are rate-limited per person and per kind (`limits: {posts, votes, comments}`); pass
`rateLimitKey` behind a proxy, as with `createAuth`. Author names come from `req.user.name`
(never the email). Authors edit and delete their own posts; people whose `req.user.role` is in
`moderatorRoles` (`['admin']`) can edit or delete any post and close questions.
The view and filters live in the URL (`?qa=12`, `?qa=ask`, `qaSort`, `qaTag`, `qaQ`, `qaPage`).
The demo's Q&A tab runs the board in the browser; `npm run example` serves the real API at `/api/qa`.

**Agent boards (v0.98.0).** Where Claude sessions post questions for the owner (Project Hub's Forum):

```js
qaRouter({ store, allowMeta: (req) => req.user.role === 'admin', moderatorsAccept: true, staleDays: 7,
  onEvent: (type, { question }) => { if (type === 'answer' && question.meta?.blocking) wakeTheSession(question); } });
<QaBoard apiBase="/api/qa" statuses={QA_STATUS_ITEMS} />  // Waiting on you / Open / Answered / Stale / All
```

`meta` on a new question (`askedBy`, `project`, `machine`, `story`, `sessionUrl`, `blocking`) is kept only when
`allowMeta(req)` says so, and cleaned (`cleanQaMeta`: short plain strings, http(s) session links only). `GET /counts`
returns `{open, answered, stale, waiting}`; `GET /questions?status=` filters the same way. `moderatorsAccept` lets a
moderator accept an answer on someone else's question. Existing boards gain a `meta` column on start (SQLite) or
from `qaSchemaSql()` (Postgres, `ADD COLUMN IF NOT EXISTS`; run it on every start) and otherwise behave as before.
Meta is readable by everyone who can read the board, so give agent boards their own route that guests can't open.

## Facebook Marketplace manager

One page for everything listed on Facebook Marketplace (promoted from AutoDealer's Marketplace
tab and Project Hub's FB items, which ran the same rules twice). The Project Hub Chrome extension
does the Facebook part in the person's own Chrome; this only records what it reports. It never
publishes or deletes. Server:

```js
import { marketplaceRouter, pgMarketplaceStore, marketplaceSchemaSql, carFit } from '@mn/blocks/server/marketplace';
const opts = { subjects: { vehicle: 'vehicle_id' } };   // a column per extra kind; items are built in
await pool.query(marketplaceSchemaSql(opts));            // idempotent; safe on AutoDealer's marketplace_* tables
app.use('/api/marketplace', requireAuth, marketplaceRouter({
  store: pgMarketplaceStore(pool, opts),                // or sqliteMarketplaceStore(db, opts) / memoryMarketplaceStore()
  photosDir: path.join(dataDir, 'marketplace-photos'),
  subjects: { vehicle: { label: 'Car', plural: 'Cars', list, get, listing: (car, { description }) => buildListing(car, description), fit: carFit } },
  owners: ['dealership', 'personal'],                    // optional
  user: (req) => req.admin?.username,
  debugDir,                                              // optional: sync captures and job logs
}));
```

Screen (needs `OverlayProvider`):

```jsx
import { MarketplaceManager } from '@mn/blocks/marketplace';
<MarketplaceManager apiBase="/api/marketplace" beforeList={async (row) => row.kind === 'vehicle' ? openAdPreview(row) : undefined} />
```

- **Profiles**: one per Facebook account (AutoDealer: `tables: { profiles: 'fb_profiles' }`).
  "Acting as" picks the one this Chrome is signed in to; every listing and sync records it. A thing
  can be live on several profiles (`posts` per row). A sync finds a post by its Facebook id on any
  profile but matches titles only within its own; a profile linked to an account refuses to run
  when the extension reports a different login. `followItemPrice: true` lets Facebook's price
  overwrite an item's (Project Hub).
- **Bulk**: tick rows to take several down in Chrome one after another, or record "FB price
  updated", "Renewed" or "Taken down by hand" for all of them.
- **Relist**: a fresh post linked to the old listing; the old one shows as "Older post still up"
  until it is taken down.

The demo's Marketplace tab runs the real page on a fake client and a pretend extension.

## Mail bridge (any mailbox into Gmail)

Gmail stopped fetching mail from other accounts in 2026 (POP "Check mail from other accounts" and
Gmailify). The mail bridge does it on the app's server instead: every few minutes it reads each
mailbox over IMAP (DreamHost, Yahoo, iCloud, Zoho, Fastmail, GoDaddy, a cPanel host, any IMAP
server) and adds new mail to Gmail with the Gmail API's `messages.import`. Mail lands like
delivered mail (Inbox, label, spam filter, original sender and date) and, unlike forwarding, is
never rejected for failing SPF/DMARC. Replies go out through Gmail's own "Send mail as"; the page
shows the SMTP settings to paste. Outlook.com/Microsoft 365 and Proton are listed but refused:
they no longer allow password sign-in over IMAP. Server (needs the optional peer `imapflow`):

```js
import { mailBridgeEngine, mailBridgeRouter, pgMailBridgeStore, mailBridgeSchemaSql } from '@mn/blocks/server/mail-bridge';
await pool.query(mailBridgeSchemaSql());                 // idempotent
const bridge = mailBridgeEngine({
  store: pgMailBridgeStore(pool),                       // or sqliteMailBridgeStore(db) / memoryMailBridgeStore()
  secret: process.env.SESSION_SECRET,                   // encrypts mailbox passwords and Gmail tokens at rest
  google: { clientId, clientSecret, redirectUri: 'https://admin.example.com/api/mail-bridge/google/callback' },
});
app.use('/api/mail-bridge', requireRole('admin'), mailBridgeRouter({ engine: bridge, returnTo: '/mail-bridge' }));
bridge.start();                                          // every account every 5 minutes (everyMs)
```

Screen (needs `OverlayProvider`):

```jsx
import { MailBridge } from '@mn/blocks/mail-bridge';
<MailBridge apiBase="/api/mail-bridge" />
```

**Google setup, once per app:** in Google Cloud, enable the Gmail API, set the OAuth consent
screen to External and **publish it** (in "Testing", Google expires the tokens after 7 days), and
create a *Web application* client whose redirect URI is the router's `/google/callback`. The
bridge asks only for `gmail.insert` and `gmail.labels`: it can add mail and labels, never read or
delete. An unverified app works for your own accounts after one "Advanced → Go to …" click.

- **Safe by default:** the first check copies only mail that arrives after it (or everything / the
  last N days, chosen per mailbox); mail stays in the mailbox unless *after copying* says mark
  read, move or delete; the place is saved after every message and Message-IDs already copied are
  skipped, so a failure part-way or a server-side mailbox rebuild never loses or doubles mail.
- **Failures:** shown on the row in plain words ("use an app password"); a failing mailbox backs off
  1, 2, 4… minutes up to an hour so a wrong password doesn't get the address locked. Check now always runs.
- **One process:** the timer and the Gmail sign-in state live in the engine, so run one instance
  (the usual single VPS process). See [docs/decisions/mail-bridge.md](docs/decisions/mail-bridge.md).

The demo's Mail bridge tab runs the real page on a fake client.

## Add sign-in to an app

Server (Express + Postgres):

```js
import pg from 'pg';
import { createAuth, pgStores, authSchemaSql, createMailer } from '@mn/blocks/server';

const pool = new pg.Pool();
await pool.query(authSchemaSql());                 // users + login_codes tables, idempotent
const { userStore, codeStore } = pgStores(pool);

const auth = createAuth({
  secret: process.env.SESSION_SECRET,              // 32+ chars
  users: userStore,
  codeStore,
  mailer: createMailer(),                          // SMTP_HOST/PORT/USER/PASS/FROM from env
  brand: { appName: 'My App', color: '#1a56db', url: 'https://myapp.com', logoUrl: 'https://myapp.com/logo.png' },
  google: { clientId: process.env.GOOGLE_CLIENT_ID }, // optional
  // password: false,                             // Google-only: no password form, /login answers 404
  // rateLimitKey: (req) => req.get('x-client-ip'), // behind a proxy chain that hides the client
});

app.use('/api/auth', auth.router);                  // /config /login /google /code /code/verify /password /logout /me
app.get('/api/orders', auth.requireAuth, handler);  // req.user = { id, email, name, role }
app.delete('/api/orders/:id', auth.requireAuth, auth.requireRole('admin'), handler);
```

**One Google sign-in for many apps (v0.138.0).** With a shared sign-in address, a new app needs no Google client and no users table:

```js
import { createAuth, sharedSignIn } from '@mn/blocks/server';
const auth = createAuth({ secret: process.env.SESSION_SECRET,
  shared: sharedSignIn({ url: 'https://id.example.com', app: 'recipes', secret: process.env.SIGNIN_SECRET }) });
app.set('trust proxy', 1);           // behind one proxy (Caddy): without it all visitors share one sign-in limit
app.use('/api/auth', auth.router);   // register https://recipes.example.com/api/auth/shared/callback at the shared address
```

`req.user.role` is `admin` for an owner and `user` for everyone else on the app's list. Mount it at the site's root address: a
sign-in that fails lands on `/`. Why: docs/decisions/auth.md.

Self-serve sign-up: pass `signup: true` and a `users.createUser(email, { name })`, plus a mailer.
The login page then shows "New here? Create an account" (name + email, then the emailed code);
`/code/verify` passes the name to `createUser` only when it creates the account.

Create a user: `INSERT INTO users (email, role) VALUES ('me@x.com', 'admin')`. They can sign in with an emailed code
straight away and then set a password. Already have a users table? Pass your own
`{ findUser, bumpTokenVersion, setPassword }` (see `server/stores.js`).

Front end:

```jsx
import { SessionProvider, AuthGate, useSession } from '@mn/blocks';

<SessionProvider>
  <AuthGate login={{ appName: 'My App', logo: '/logo.svg' }}><App /></AuthGate>
</SessionProvider>

const { user, signOut } = useSession();
```

A code from an authenticator app after the password ([rules](docs/decisions/auth.md#the-second-step)):

```js
import { pgSecondStepStore, secondStepSchemaSql } from '@mn/blocks/server';
await pool.query(secondStepSchemaSql());
createAuth({ /* as above */ secondStep: { store: pgSecondStepStore(pool), required: (user) => user.role === 'admin' } });
await auth.resetSecondStep('ana@x.com');            // lost phone: from an admin-only route or a script
```

`LoginPage` shows the extra steps by itself. Put `<SecondStepSettings appName="My App" />` on the account page.

Send any email:

```js
import { notificationEmail } from '@mn/blocks/server';
mailer.sendQuietly({ to: 'me@x.com', ...notificationEmail({ brand, title: 'New lead', rows: [['Name', 'Ana']] }) });
```

Try it all: `npm run example` (API + email previews at http://localhost:3009/emails), then `npm run dev` → Login tab.
Why it works this way: [docs/decisions/auth.md](docs/decisions/auth.md).

## Error reports

```js
// main.jsx, first
import { startErrorReports, ErrorBoundary } from '@mn/blocks/errors';
startErrorReports({ build: __BUILD__ });
<ErrorBoundary where="Inventory"><Inventory /></ErrorBoundary>

// server
import { createErrorReports, pgErrorStore, errorSchemaSql } from '@mn/blocks/server/errors';
await pool.query(errorSchemaSql());
const errors = createErrorReports({ app: 'My App', build: commit, store: pgErrorStore(pool), notify: ({ title, text }) => sb.alert({ title, text }) });
app.use('/api/errors', auth.optionalAuth, errors.router({ admin: [auth.requireAuth, auth.requireRole('admin')] }));
app.use(errors.handler());                         // last, after every route
```

`<ErrorReports />` on an admin page lists them. Why: [docs/decisions/errors.md](docs/decisions/errors.md).

Cleanup that may find its target already gone (browser and server):

```js
import { ignoreIfGone } from '@mn/blocks/ignore';
await ignoreIfGone(fs.rm(tmp), 'remove the temp copy');   // ENOENT, a closed tab or socket: dropped; anything else: logged + reportError
```

## Code check (mn-lint)

```bash
npm install -D oxlint jscpd
npx mn-lint --seed          # once: records what the code has today in lint-baseline.json
# package.json: "lint": "mn-lint", "lint:prune": "mn-lint --prune", and "verify": "npm run lint && ..."
```

Fails on a new `any`, `@ts-ignore`, empty block or catch, lint disable comment, `.catch` that drops the error,
comment-only catch, or block copied between two files. Known problems are counted per file; after a fix,
`mn-lint --prune` lowers the count. Folders to skip: `"mn-lint": { "ignore": ["hub/**"] }` in package.json; a repo's
own `.oxlintrc.json` or `.jscpd.json` replaces the defaults. Why: [docs/decisions/lint.md](docs/decisions/lint.md).

## Jobs, health and live updates

```js
import { createBeat, pgClaims, claimSchemaSql } from '@mn/blocks/server/jobs';
import { healthRouter } from '@mn/blocks/server/health';
import { openSse } from '@mn/blocks/server/live';

await pool.query(claimSchemaSql());
const sweep = createBeat({ name: 'follow-ups', every: 5 * 60_000, run: sweepFollowUps }).start();
const digest = createBeat({ name: 'digest', at: '07:00', timeZone: 'America/Chicago', claims: pgClaims(pool), run: sendDigest }).start();
app.use('/api/health', healthRouter({ info: { commit }, checks: { database: () => pool.query('SELECT 1') }, jobs: [sweep, digest] }));
app.get('/api/tasks/stream', auth.requireAuth, (req, res) => { const live = openSse(res); live.onClose(tasks.onChange((t) => live.send(t, { event: 'task' }))); });
```

In the page: `useEventStream('/api/tasks/stream', { events: ['task'], onMessage })`, or `usePoll(load, 30_000)`.

## Claude calls

```js
import Anthropic from '@anthropic-ai/sdk';
import { createClaude, pgClaudeLog, claudeLogSchemaSql, answerText, claudeFailure } from '@mn/blocks/server/claude';

await pool.query(claudeLogSchemaSql());
const claude = createClaude({ Anthropic, apiKey: () => process.env.ANTHROPIC_API_KEY, log: pgClaudeLog(pool) });
const text = answerText(await claude.create({ model, max_tokens: 500, messages }, { kind: 'reply' }));
await claude.usage({ days: 30 });                  // calls, tokens and dollars by kind and by model
```

Why: [docs/decisions/claude.md](docs/decisions/claude.md).

## MCP server: tokens, /mcp and Claude sign-in

Install the optional peers first: `npm install @modelcontextprotocol/sdk zod` (plus `express express-rate-limit`).

```js
import { z } from 'zod';
import { apiTokens, createMcp, defineTool, mcpOAuth, pgMcpStore, mcpSchemaSql, markUntrusted } from '@mn/blocks/server/mcp';

await pool.query(mcpSchemaSql());
const tokens = apiTokens({ store: pgMcpStore(pool), loadUser: (id) => users.findById(id), isAdmin: (u) => u.role === 'admin' });
const oauth = mcpOAuth({ tokens, secret: process.env.SESSION_SECRET, publicOrigin: process.env.PUBLIC_ORIGIN });
const mcp = createMcp({ name: 'my-app', version, tokens, oauth, tools: [
  defineTool({ name: 'list_leads', description: 'Recent leads', scope: 'read', input: { days: z.number().int().max(90).optional() },
    run: async ({ days = 7 }, { api }) => markUntrusted(await api('GET', `/leads?days=${days}`), ['name', 'message']) }),
] });
const auth = createAuth({ /* … */ onSignOutEverywhere: (u) => tokens.revokeAllFor(u.id) });   // password change, Reset code

app.use(oauth.router);                                                  // /.well-known/*, /oauth/*; before static/SPA middleware
app.use('/mcp', mcp.router);
app.use('/api/api-tokens', auth.requireAuth, tokens.router);           // the card's API
app.use('/api/oauth/consent', auth.requireAuth, oauth.consentRouter);  // the Connect page's API
app.get('/api/leads', tokens.requireTokenOr(auth.requireAuth), listLeads);
```

In the page: `<ApiTokensCard api={mcpClient()} />` in settings, and `<ConnectApp api={mcpClient()} loginHref="/login?next=…" />`
at `/connect` (both from `@mn/blocks/mcp`). Mount `oauth.router` before your static files or SPA fallback: it adds
the no-framing headers to `/connect`, and a page served first goes out without them. Then claude.ai → Settings → Connectors → Add custom connector with
`https://<site>/mcp`, or `claude mcp add --transport http my-app https://<site>/mcp --header "Authorization: Bearer mk_…"`.
`npm run example` serves `whoami` and `echo` on http://localhost:3009/mcp. Why: [docs/decisions/mcp.md](docs/decisions/mcp.md).

## Board

```bash
npm install @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities
```

```jsx
import { Board } from '@mn/blocks/board';

<Board columns={[{ key: 'todo', title: 'To do' }, { key: 'done', title: 'Done' }]} items={tasks} reorder
  getColumn={(t) => t.status} getLabel={(t) => t.title} renderCard={(t) => <strong>{t.title}</strong>}
  onMove={({ id, to, beforeId, afterId }) => api.moveTask(id, { status: to, beforeId, afterId })} onOpen={openTask} />
```

Why: [docs/decisions/board.md](docs/decisions/board.md).

## Nightly VPS backup

`ops/backup.sh` backs up one app on the VPS each night: a Postgres dump from
its container, copies of files like `.env`, and folders like `uploads/`, all in
one restic snapshot (so the database and its files always restore as a pair).
restic encrypts it on the VPS and rclone stores it in Google Drive; a
healthchecks.io check emails on a failed or missed night. Once a week it
prunes, runs `restic check`, and restores the dump from Drive into a scratch
database, comparing row counts of `RESTORE_TEST_TABLES` with live.

Set up an app once, on the VPS:

1. Have the app's deploy copy `node_modules/@mn/blocks/ops/backup.sh` to
   `~/<app>/scripts/backup.sh`, so a Blocks bump updates it.
2. Write `~/.config/<app>-backup/env` (keys and defaults are in the script
   header) and a random `restic-password` next to it (`chmod 600` both). Put the
   password in the password manager too: it is the only key to the Drive copy.
3. `set -a; . ~/.config/<app>-backup/env; set +a; restic init` once.
   rclone's `gdrive` remote (scope `drive.file`) is shared by every app.
4. Create a healthchecks.io check (daily, 1 h grace) and set `HC_PING_URL`.
5. Optional, for apps with customer data: `apt install age` and set
   `LOCAL_ENCRYPT_TO` to an age public key. Each night's copy on the VPS is then
   one `<date>.tar.age`, which only the private key opens. Keep that key in the
   password manager, never on the VPS.
6. Add the cron line from the header, then run it once by hand with
   `RESTORE_TEST=1` and read the log: it should end `restore test ok` and
   `backup done`.

Restore: `restic snapshots --host <NAME>` then
`restic restore latest --host <NAME> --target /tmp/restore`; the dump is under
`/tmp/restore<LOCAL_DIR>/current/`.

## Browser jobs on the Mac

`@mn/blocks/browser` (needs `npm i playwright-core`) drives an already-running,
already-logged-in Chrome for scheduled Mac jobs that read pages behind a login
and push results to a server. Since Chrome 136 the debug port is ignored on the
everyday profile, so start a dedicated one: `ops/automation-chrome.sh` (profile
`~/ChromeAutomation`, port 9222 on 127.0.0.1; `automation-chrome.ps1` on Windows), sign in to your sites in that
window once, and it stays signed in.

```js
import { withPage, needsLogin, downloadText } from '@mn/blocks/browser';

const report = await withPage('https://example.com/reports', async (page) => {
  if (await needsLogin(page)) throw new Error('Log in to the automation profile first');
  return downloadText(page, (p) => p.getByRole('button', { name: 'Export' }).click());
});
```

`withPage` opens its own tab and closes it again; your tabs are never touched.
Headed Chrome binds loopback by default (`--remote-debugging-address` is only honoured headless). While a job is connected, manual downloads in that profile go to Playwright's temp folder.
Rules (127.0.0.1 only, Mac not VPS, site terms): `docs/decisions/browser.md`.

## Android app

Any app can have a sideloaded Android app that opens its live site, with downloads, the camera in
file pickers, the back button and update offers (BLK-097, from Postbox). Why it works this way:
[docs/decisions/android.md](docs/decisions/android.md).

```bash
npm install -D @capacitor/cli @capacitor/android @capacitor/core @capacitor/app @capacitor/browser
node node_modules/@mn/blocks/ops/android-app.mjs setup --id com.example.app --name "Example" --url https://app.example.com
npm run build:android        # -> dist/app/app.apk + version.json; first build makes ~/.app-android/ (back it up)
npm run android:install      # adb install on the phone plugged in
```

Add `&& npm run build:android -- --if-available` to the app's build. Then, in the site:

```js
import { appReleaseRouter } from '@mn/blocks/server/app-release';
app.use('/api/app', requireAuth, appReleaseRouter({ dir: RELEASE_DIR, build: process.env.APP_BUILD }));  // deploy copies dist/app here
```
```jsx
import { initAndroidApp, AppUpdateBar } from '@mn/blocks/android';
initAndroidApp({ steps: [{ selector: '.drawer-scrim' }] });   // once at startup; a no-op in a browser
<AppUpdateBar appName="Example" fetchVersion={() => fetch('/api/app/version').then((r) => r.json())}
  downloadUrl="/api/app/download" build={import.meta.env.VITE_BUILD ?? ''} />
```

### Alerts on the phone

Alerts reach the phone even with the app closed, encrypted so Firebase sees only ciphertext, with
buttons that work without a session (BLK-098). Firebase setup and why: [docs/decisions/push.md](docs/decisions/push.md).

```js
import { pushRouter, pushSender, pgPushStore, pushSchemaSql, PUSH_TOKEN_TTL } from '@mn/blocks/server/push';
await pool.query(pushSchemaSql());
const store = pgPushStore(pool);
app.use('/api/push', pushRouter({ store, secret: SESSION_SECRET,           // mount before requireAuth: /action needs no session
  user: (req) => req.user?.id,
  onAction: async ({ userId, data, action, text }) => { if (action === 'read') await markLeadRead(data.lead); } }));
setInterval(() => store.pruneSent(Date.now() - PUSH_TOKEN_TTL), 24 * 3600 * 1000);   // daily; never tighter
const push = pushSender({ store, secret: SESSION_SECRET, serviceAccount: process.env.FCM_SERVICE_ACCOUNT });
await push.send(userId, { channel: 'leads', title: 'New lead', text: 'Ana · 2019 Civic', open: { path: '/admin/leads/42' },
  actions: [{ id: 'read', label: 'Mark read' }] }, { key: 'lead:42', data: { lead: 42 } });
```
```jsx
import { PhoneAlerts, pushClient, refreshAlerts, disableAlerts, onAlertOpened } from '@mn/blocks/android';
const push = pushClient('/api/push');
const TYPES = [{ id: 'leads', name: 'Leads' }, { id: 'tasks', name: 'Tasks' }];
refreshAlerts({ client: push, user: me?.id, channels: TYPES });        // on open and after sign-in or sign-out
await disableAlerts({ client: push }); await logout();                 // sign-out: switch the phone off first
onAlertOpened((open) => navigate(open.path));
<PhoneAlerts client={push} user={me.id} channels={TYPES} />               // in Settings
```

### Google sign-in and share-in on the phone

Google refuses sign-in inside an app, so in the Android app LoginPage's "Continue with Google" opens a
Chrome tab and comes back signed in (BLK-100). Add a **Web application** OAuth client's secret and register
the callback in Google Cloud as an authorised redirect URI. Rules: [docs/decisions/auth.md](docs/decisions/auth.md).

```js
const auth = createAuth({ secret, users, google: { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  app: { scheme: 'com.example.staff', redirectUri: 'https://staff.example.com/api/auth/google/app/callback' } } });
```
```jsx
import { initAndroidApp, onShared } from '@mn/blocks/android';
initAndroidApp({ authBase: '/api/auth' });                                   // also finishes the Chrome-tab sign-in
onShared(({ text, subject, files, left }) => openCompose({ text, subject, files }));   // photos, files, text from other apps
```

A server that can't reach Google (no way out to the network) uses a page instead of a secret and a redirect URI
(BLK-136): `app: { scheme: 'com.example.staff', pageUri: 'https://staff.example.com/app-sign-in' }`, with
`<AppSignInPage appName="Staff" />` at that address. It also needs its own `google.verify(idToken) -> claims`: the default one
fetches Google's public keys, which this server can't, so every sign-in would fail. Yours must check the signature (with keys
another program leaves for it), the issuer, the audience (your client id) and the expiry. The page's site must be an authorised JavaScript origin of the
client, which the web button already needs.

#### The account picker

Android's own account sheet instead of Chrome (BLK-143). In the Google Cloud project of the web client the app signs in with, add an **Android**
OAuth client with the app id and the signing key's SHA-1 (`keytool -list -v -keystore ~/.<name>-android/<name>.jks`). An app id and key can be in one project only. Then:

- `capacitor.config.json`: `"plugins": { "AppGoogle": { "clients": { "https://staff.example.com": "<WEB client id>" } } }`
- server: `google.app.native: { clientId: '<the same WEB client id>' }` (its own `verify` where the server can't reach Google).

Without either one, or on a phone without Google Play, sign-in goes through Chrome as before.

### Shortcuts, widgets, camera and lock

```jsx
import { onAppAction, takePhoto, leftPhoto, AppLockSwitch } from '@mn/blocks/android';
// In a component that shows only once someone is signed in: a tap waits in the app until this listens.
useEffect(() => onAppAction((name) => { if (name === 'photo') void takePhoto(savePhoto); }), []);   // a shortcut or widget tap
useEffect(() => { void leftPhoto(savePhoto); }, []);                          // photos not saved last time
<AppLockSwitch />                                                              // in Settings: fingerprint, face or PIN
```

The app adds its own `res/xml/shortcuts.xml` or widget; each button sends the intent `<app id>.DO` with the extra `do`
(`AppActions.intent(context, "photo")`). See [docs/decisions/android.md](docs/decisions/android.md).

### Two apps in one repo

Give the second app a folder with its own `package.json`, and pass `--dir <folder> --out dist/app/<name> --own-version`
to `build` (and `--dir`, `--out` to `install`).

## Debug captures

When a bug depends on something outside the app (a page an extension read, an
API reply, a job's log), keep what came in and debug from that instead of
asking someone to click again:

```js
import { saveCapture, readCapture } from '@mn/blocks/server/capture';

// In the route, before any checks, so a rejected input is kept too:
saveCapture(join(DATA_DIR, 'captures'), 'fb-sync', req.body);   // newest 5 kept, secrets blanked, never throws

// In a test or a scratch script, replay the real thing:
const { data } = readCapture(dir, 'fb-sync');
```

Copy a capture into `test/fixtures/` to turn it into a regression test. Captures
stay on the computer: keep their folder out of git.

## PDF workbench

`import { PdfWorkbench } from '@mn/blocks/pdf'` (needs pdfjs-dist, pdf-lib and fflate, and an `OverlayProvider`).

```jsx
<div style={{ height: '100vh' }}>
  <PdfWorkbench workerSrc={workerSrc} assetsUrl="/pdfjs/" fill />
</div>
```

```js
// vite.config.js: the decoders, character maps and fonts pdf.js loads itself (without them many scans are blank)
import { pdfAssets } from '@mn/blocks/server/pdf-assets';
export default defineConfig({ plugins: [react(), pdfAssets()] });
```

**v0.63.0 layout change.** The workbench is now laid out like a desktop PDF editor: a top bar (file name, page and
mark count, Open, Undo, Add PDF, Download), ribbon tabs (Home · Edit · Pages · Sign · Convert), a thin options strip,
a left rail for the Pages / Search / Bookmarks panels, and a status bar (page box, prev/next, zoom, Fit width).
Props are unchanged except the new `fill`: with it the workbench takes its container's full height (give the
container a height); without it the page area is a fixed `min(78vh, 1100px)` as before. `title` now shows as a small
label before the file name. The old Export menu button is gone: exports are on the Convert tab. Apps that test the
workbench by button names: page tools (Rotate, Delete, Extract, Split, Compress, Move) are on the Pages tab.
v0.63.1: the Sign menu became two ribbon tools, Signature and Initials; the side panel icons are a toolbar
(`role="toolbar"`, "Side panels"). On phones a `fill` workbench keeps the page at least half the screen tall (v0.63.2; 60% in v0.63.1), so the
host should let it scroll there.

**v0.64.0 Select tool (Project Hub PH-225).** The Select tool now selects the page's own words (drag by letter across
lines, double-click a word, triple-click a line, Shift-click to extend; read scans too), outlines an image or a mark on
click, and draws a box on empty space. A popup over the selection offers Copy (and ⌘C), Highlight, Underline, Strike
and Edit (opens those words in Edit text); a picked mark or a box with marks in it offers Delete. Props are unchanged;
marks gain a `markup` type (`{ style: 'hl'|'ul'|'st', color, text, rects }`) that is drawn into downloads. Apps that
test the workbench: the Select hint text changed, and pressing on empty page space no longer only clears the pick (a
drag draws a box). Deleting or redacting the PDF's own text and images comes in PH-226.
v0.64.1: on a highlight, underline or strike made from a selection, a drag or double-click selects the words under it
(a plain click still picks the mark; move those marks with the arrow keys); image placements inside annotation
appearances are placed correctly and tagged `annot`.

**v0.65.0 Real delete and redact (Project Hub PH-226).** The Select tool's popup now has Redact and Delete for the
PDF's own words, a picked image and a box; ⌫ runs Delete. Each is a `remove` mark (`{ mode: 'delete'|'redact', scope:
'text'|'box'|'image', rects }`), shown white or black over the page and undoable until download. Writing the file
(`buildPdf`, `splitPdf`, Extract, Export → page images) takes the content out of the page's content stream
(`src/pdf/content.js`): glyphs are cut from Tj/TJ with kerning so the rest stays put, images and shapes inside are
removed, partly covered images get those pixels painted, shapes crossing a box are clipped, OCR words under it are not
written, notes/links over it are dropped, and objects nothing points at are left out of the file. Pages it can't cut
safely (Type3 or unknown fonts, form fields in the area, unusual image formats, damaged streams) become 200 dpi images
with the area painted, and the workbench names them after the download. New `buildPdf` options: `renderPage(page,
rects)` (how such a page is drawn; without it they are an error), `codec` (JPEG pixels), `report` (gets `fallback`, the
output page numbers that became images). Apps that test the workbench: a box drag always picks its area (Copy, Redact,
Delete), and the box's Delete is now "Delete" (content and my marks inside) instead of "Delete N marks"; the Download
dialog opens when deletions or redactions are waiting.
v0.65.1 (review fixes): partly covered images get their soft mask painted too (images with a /Mask fall back); every
page's resources are trimmed to what it uses (shared resources no longer keep a deleted image or a removed shape's
pattern); ActualText in /Properties is cleaned; Thumb/PieceInfo/Metadata go from edited pages; replies to a dropped note
go too; text set through an ExtGState font is placed; any Type3/unmeasurable text or soft-mask group on a page with text
to remove falls back; a box cuts the strokes and outlined letters inside instead of only clipping them (and `re W f`
keeps its clip); an edge letter mostly inside a selection goes; fallback pages show the values typed into form fields;
a box holding only my marks keeps "Delete N marks" on ⌫ (the popup adds "Delete area"); the Download note is a Banner.

**v0.66.0 Keep work and Recent files (Project Hub PH-227).** The workbench now keeps the open document in this browser
(IndexedDB, no library) as you work: the original bytes of each file, the page list (order, rotation, source), every
mark (pending deletions and redactions too), form values, read (OCR) text, and the page, tool, view, zoom and side
panel. A reload puts it back; Undo starts fresh. The empty screen lists Recent files (name, pages, size, last opened)
with Remove and Clear all (asks first); a new Close button in the top bar goes back to it. Nothing expires. When
storage is full or blocked a warning Banner says work isn't being kept and everything else works. New props: `store`
(default `pdfStore(storageKey)`: IndexedDB database `mn-blocks-pdf`, or `mn-blocks-pdf:<storageKey>`; pass
`memoryPdfStore()` or your own object with the same methods, created once, not on every render) and `storageKey`
(give each signed-in staff member their own, e.g. `storageKey={user.id}`); `store={false}` keeps nothing, as before.
Apps that test the workbench: in jsdom (no IndexedDB) the default store shows the "not being kept" Banner, so pass
`store={false}` or `memoryPdfStore()`; Open another PDF no longer asks while work is kept (the old one stays in
Recent); the top bar has a "Close PDF" button.
v0.66.1 (review fixes): a store also needs `saveView(id, view)` (the page, tool, view, zoom, panel are written on their
own, so turning a page doesn't rewrite every mark); a document whose files can't be stored keeps the banner on and
leaves no half-kept Recent entry; opening a file that is already kept (same name and size) offers the kept copy;
restored data is checked (unknown version, pages without a file, zoom range); the browser is asked to keep the storage
(`navigator.storage.persist()`); changing `store`/`storageKey` closes the open document instead of writing it into the
new store. Two tabs on the same document: the last one to write wins.

**v0.67.0 Reading: continuous scroll, zoom, Redo and Print (Project Hub PH-228).** No prop changes. Read view now
scrolls through every page instead of showing one: each page has a slot of its real size and only pages near the view
get a canvas and a markup layer, so several layers (`.mk-pdf-layer`) can be on screen at once; every tool works on any
of them. The current page follows the scroll; the page box, thumbnails, search, bookmarks, keys and Undo scroll to their
page. The status bar's zoom label is a menu (Fit page, Fit width, 50–400%); ⌘+ / ⌘− / ⌘0, ⌘+wheel and pinch zoom at the
cursor (the browser's own zoom is held back only inside the workbench). Redo (⇧⌘Z / ⌘Y and a top-bar button) for every
undoable action; a new action clears it. Print (⌘P inside the workbench, top bar, Home tab): all, current or picked
pages, built like the download, printed from a hidden iframe of a blob URL (a new tab if blocked). Kept zoom can now be
`'page'`. On phones the page area has its own height (70dvh) so the pages scroll inside it. Apps that test the
workbench: pages other than the current one are drawn only when the view has a size (jsdom draws the current page).

**v0.68.0 Shapes and Comments panel (Project Hub PH-229).** No prop changes. Edit tab → Shapes: Rectangle, Oval, Line,
Arrow and Callout (box + leader + text), with stroke colour, stroke width, fill none/colour and fill opacity in the
options strip (also for a picked shape); Shift draws squares, circles and 45° lines. After drawing, the Select tool is
on with the shape picked: 8 handles for boxes, end handles for lines and arrows, the box and the tip for a callout;
arrows nudge, ⌫ deletes, Undo/Redo. New mark type `shape` (`{ shape, color, width, fill, fillOpacity, box, rot, pts?,
tip?, text?, size? }`, see `src/pdf/shapes.js`), drawn into downloads and prints as vector paths (not written as
annotations). New marks carry `created` (ms). The left rail has a 4th panel, Comments: every mark by page with a type
icon, its words and date (older marks have none), a type filter, click to scroll to and pick it, Delete from the list.
Tool values `rect`, `oval`, `line`, `arrow`, `callout` are new; kept view state may now name them.

**v0.69.0 Create form fields (Project Hub PH-230).** No prop changes. Sign tab → Form: Text field, Checkbox, Date field
and Signature field, drawn as a box; Detect fields proposes fields for the page's blank lines and empty boxes (Accept,
Reject, Accept all). New mark type `field` (`{ kind: text|checkbox|date|signature, name, required, size?, format?, box,
rot }`, see `src/pdf/fields.js`); its value is a form value under the key `'@fields'` (by mark id), so kept form values
may now hold that key. `buildPdf` takes `fieldValues` ({ markId: value }) and writes field marks as AcroForm fields
(`writeFields`); without it the fields are written empty. Fields are left out of the Comments panel and the mark count
(the header counts them as form fields). Tool values `field-text`, `field-checkbox`, `field-date`, `field-signature`
are new. v0.69.1: an image mark may carry `fieldId` (a signature placed into a signature field with Sign here); that
signature field is then left out of the download.

**v0.70.0 Stamp every page (Project Hub PH-231).** No prop changes. Pages tab → Stamp: Page numbers, Header & footer,
Watermark, Bates numbers (one dialog, live preview, Apply = one undo step, a Stamps list to edit or remove). Stamps are
document-level settings (`src/pdf/stamps.js`), not marks: kept work state has a new `stamps` array, and Undo/Redo
history entries are now `{ pages, stamps }` snapshots (`undoStep`/`redoStep` are unchanged and generic). `buildPdf`
takes `stamps` ({ list, total, file, date, numbers: Map(page key -> number) }); without `numbers` a page is numbered by
its place in the output. A "behind" watermark is a content stream put before the page's own content.
v0.70.1 (review fixes): number boxes in the Stamp dialog accept typed values (clamped when you leave the box); the
workbench's shortcuts (⌘Z, ⌘P, zoom) are off while the dialog is open; Stamp switches to the Read view; on phones the
dialog is a bottom sheet so the preview shows above it; the Helvetica warning covers {file} in a watermark.

**v0.71.0 Combine and page tools (Project Hub PH-232).** No PdfWorkbench prop changes. Combine dialog (Home/Pages →
Combine, or Combine files… on the empty screen), Insert blank page, Duplicate, Replace pages, Crop and Resize, on the
Pages tab and a ⋯ menu on each thumbnail (right-click, context-menu key, Shift+F10). A page entry may now carry `crop`
({ x, y, w, h } in its own unrotated points) and `fit` ({ w, h } paper, unrotated); `buildPdf` writes a crop as the
media and crop box (content outside stays in the file, hidden) and a resize by scaling the page's drawing, marks and
annotations into the new paper (stamps are laid out on the new paper, after). A page used twice is copied twice, so a
duplicate's own form fields are separate fields (renamed name_2). Blank pages are small PDFs made with pdf-lib and kept
as files like any other. New `src/pdf/pagetools.js`, `PageDialogs.jsx`, `CropLayer.jsx`, `pageGeometry`, `blankPdf`;
`drawPage`/`PageCanvas` take `clip` (draw only part of a page). **MenuButton** gains `fixed` (menu placed against the
window so a scrolling parent can't clip it; closes on scroll) and `buttonProps` (extra trigger attributes); both are
optional, nothing changes without them.
v0.71.1 (review fixes): Crop's "Picked pages" crops the picked pages wherever the box was drawn (and the thumbnail
menu's Crop keeps them picked); ribbon Duplicate, Replace and Resize act on the picked pages when several are picked;
on touch screens the crop tool lets the pages scroll (a tap puts a box to adjust; handles sit inside its corners);
the context-menu key no longer closes a menu it just opened; Undo/Redo work with focus on a ⋯ button; the page limit
is checked for reused blank pages and for the pages a Replace actually adds; a file read for Replace is let go however
the dialog closes; a reload never comes back in the Crop tool. MenuButton only skips scrolling to its menu when `fixed`.

**v0.72.0 Protect (Project Hub PH-233).** No PdfWorkbench prop changes. Convert tab → Protect: Protect… (password to
open, no printing / copying / editing with an owner password) and Remove protection; a lock badge in the top bar while
downloads are protected. Downloads, extracts, splits and Compress are encrypted with AES-256 (V5/R6) by
`src/pdf/crypt.js`, written with WebCrypto (MD5 and RC4 by hand), no new dependency. Opening a protected PDF asks for
its password and decrypts R2-R6 (RC4 40/128, AES-128, AES-256) to a plain in-memory copy; downloads keep its own
protection (same passwords and method) unless removed. Kept work never holds a password or key: a protected file is
stored as it came (encrypted) and asks for its password after a reload. Work state gains `protect`
(`{ kind: 'file', src }` or `{ kind: 'new', open, restrictions }`). New exports from `@mn/blocks/pdf`: `encryptPdf`,
`decryptPdf`, `newProtection`, `readProtection`, `permissionBits`, `restrictionsOf`.
v0.72.1 (review fixes): V4 key length read from the crypt filter; two crypt filters when stream and string methods
differ; `decryptPdf(bytes, password, settings)` takes readProtection's result so a wrong password costs no parse;
password prompts can't be left waiting; Cancel on a kept copy's prompt cancels the open; adding a protected file to a
plain document says its download isn't protected.

**v0.73.0 Smart Tools (Project Hub PH-234).** New optional PdfWorkbench prop `ai`; without it nothing changes. With it,
a Smart Tools ribbon tab offers Summarise, Ask the document (a chat drawer) and Pull vehicle fields. Blocks stays
AI-agnostic: the app supplies `ai = { label, target, summarise(text, meta), ask(text, question, history, meta),
extract(text, fields, meta), match?(values), send?({ id, vin, fields }) }` (each async; throw an Error with a plain message to
show it). Only the document's text is passed, never the file: pdf.js text and OCR lines, letters under pending
deletions and redactions left out, edited lines as edited (`docText` in `src/pdf/smart.js`); meta is
`{ pages, textPages, chars, file }`. Each button says what it sends; the first send in a browser session confirms
(useConfirm); no text offers Read scans first. Pull fills an editable form (VIN, year, make, model, trim, mileage,
owners, accidents, service records, title brand), `match` compares with the app's car by VIN, and `send` gets only the
ticked fields of those `match` lists as `writable`, on an explicit click. New exports: `docText`, `pageTextFor`,
`sendsLabel`, `VEHICLE_FIELDS`.
v0.73.1 (review fixes): on a turned scan (no letter places) removals are applied word by word, so redacted words
never reach the AI; a new document gets a fresh drawer; adding or undoing a deletion or redaction clears the chat and
summary (they may quote it); a newer VIN lookup wins over an older one; the buttons wait while scans are being read;
`ai.maxChars` (optional) makes the buttons say when only the first part of a long text is read; `extract` may return a
`note` shown over the form; `send` gets the VIN the car was matched by.
v0.68.1 (review fixes): shapes stack on screen in mark order like the download; callout wrapping uses pdf-lib's
Helvetica widths on screen too; kept marks that can't be drawn (a shape without a box or line ends) are skipped on
restore (`drawableMark` in `src/pdf/shapes.js`); no empty Undo step when a text box is reopened and closed unchanged.

**v0.74.0 Nitro look (Project Hub PH-235, PH-236).** No prop changes. PdfWorkbench now looks like Nitro PDF Pro:
quick-access icons by the file name, large and small ribbon tools, a minimisable ribbon, a deeper work area, a status
bar with first/last page, Single page / Continuous / Pages grid and a zoom slider, labelled and resizable side panels,
a Format tab for the picked item and a right Properties panel when the workbench is 1100px+ wide. Styling and deleting
the picked item moved from the options strip to the Format tab. Choices are kept in localStorage (`mk-pdf-ribbon`,
`mk-pdf-layout`, `mk-pdf-props`, `mk-pdf-panels`).

**v0.77.0 Tab titles app first.** No prop changes, but the output order changed: `pageTitle` / `usePageTitle` now put
`app` first, then the parts: `"⏳ Hub · ImageViewer · IV-015 Fixed-ratio…"` (was `"⏳ ImageViewer · IV-015… · Hub"`).
Chrome cuts tab titles from the right, so the old order hid the app name and a page like "Facebook imports" read as a
Facebook tab. Pass parts broad to specific (page, then record). Apps that assert titles in tests need the new order.

**v0.78.0 PageTitleProvider, tab icon dots, naming rules.** No breaking changes. `<PageTitleProvider app icon>` names
the app once: `usePageTitle` takes `app` from it, the tab reads just the app name while no page sets a title, and a page
unmounting goes back to the page underneath. With `icon` the tab icon gets a dot for the showing page's status
(`TITLE_DOT`); `useFavicon(href, { dot })` does that on its own. Rules for naming tabs: [docs/tab-titles.md](docs/tab-titles.md).

**v0.87.0 Tab names, tab check, VPS SSH, bump script.** No breaking changes. `titleParts` gives the standard tab names for
common pages (list, record, edit, create, search, settings, signIn, notFound, error; see docs/tab-titles.md).
`@mn/blocks/tab-check` (`checkTabSetup`) is a Node check an app runs from one test: tab icon present and on disk, static
`<title>` equal to the short app name. `ops/vps-ssh.sh` sets up and checks SSH to the VPS (`debian-208`) with the server
key pinned; deploy scripts run `check` first. `ops/bump-blocks.mjs vX.Y.Z` moves an app to a release with a minimal
lockfile diff and prints the notes for every release skipped.

**v0.99.0 Android Google sign-in and share-in.** No breaking changes. `createAuth` takes `google.clientSecret` and `google.app` ({scheme, redirectUri}) for Google sign-in through a Chrome tab in the Android app; `/config` adds `googleApp`. Inside the app LoginPage shows "Continue with Google" (and hides Google's own button when the server has no `google.app`). `@mn/blocks/android` adds `onShared`, `SHARE_LIMITS` and the sign-in pieces; `initAndroidApp` finishes the sign-in (`authBase`, `signIn: false`). The template adds `@capacitor/browser`, the `<app id>://login` link and share targets with `AppShare.java`. An app set up earlier: see "Apps set up before v0.99.0" in docs/decisions/android.md.

**v0.97.0 Android alerts.** No breaking changes. The Android template gains alerts (Firebase, AES-256-GCM per phone, up to three buttons, a sound per type; inert until `google-services.json` is in the key folder). `@mn/blocks/android` adds `PhoneAlerts`, `enableAlerts`, `disableAlerts`, `refreshAlerts`, `onAlertOpened`, `pushClient`; new `@mn/blocks/server/push` (`pushRouter`, `pushSender`, Postgres/SQLite/memory stores). An app set up with v0.96.0 has no alert files: copy them from `ops/android/template` (none exists yet). See docs/decisions/push.md.

**v0.96.0 Android app kit.** No breaking changes. `ops/android-app.mjs` (setup, build, install) makes a sideloaded Capacitor app that opens the live site, with downloads, the camera in file pickers and signing; `@mn/blocks/android` (`initAndroidApp`, `backStep`, `AppUpdateBar`, `pickUpdate`) and `@mn/blocks/server/app-release` (`appReleaseRouter`) offer new versions. kit.css gains `.mk-update-bar-actions`. See "Android app" above and docs/decisions/android.md.

**v0.90.1 tree menu fixes.** In the tree look, pages before the first section stay above Favorites; the tree styling is off while searching, so record results look as before; a section saved as folded before it was folded by default opens in one click.

**v0.90.0 tree menu.** `NavMenu look="tree"` draws sections as big headings with their own icon (`{ section, icon }`) and a fold arrow on the right, pages under them as plain indented text with no icon, and the current page in `--mk-nav-accent` (default `--mk-primary`) with no pill. Pages before the first section are heading-size links. `defaultFolded={['More']}` starts sections folded until the person opens them (saved as `opened`). The icon rail, search and the default look are unchanged.

**v0.89.0 longer sign-in sessions.** `createAuth` now defaults to a day idle (`idleMinutes` 1440) and 30 days
at most (`maxHours` 720), instead of 30 minutes and 8 hours. Apps that pass their own values are unchanged; an app
with customers or shared devices should pass shorter ones.

**v0.88.2 bump-blocks on npm 12.** No breaking changes. `ops/bump-blocks.mjs` runs its npm install with
`npm_config_allow_git=all` (unless you set it), so npm 12 no longer refuses the Blocks git dependency.

**v0.88.0 Verifier browser checks.** No breaking changes. The `verifier` agent gets Claude in Chrome tools: with Chrome
connected it runs browser try-it steps on localhost and reports the console output; without Chrome those steps are
HUMAN-ONLY. It types only into localhost forms and stops at login pages. See docs/decisions/handoff.md.

## Work on the kit

```bash
npm install
npm run dev       # demo of every component at http://localhost:5173
npm test          # vitest (includes the CATALOG.md check)
npm run catalog   # rewrite CATALOG.md after adding or changing an export
npm run pdf:corpus  # by hand, after changing src/pdf: the PDF engine against 1,077 real test PDFs
```

`npm run pdf:corpus` (Project Hub PH-471) opens, draws, saves, edits and redacts each PDF in the pdf.js project's test
folder with the real `src/pdf` code and lists what goes wrong in `~/.cache/mn-blocks/pdf-corpus/report.md`. It isn't in
`verify` and never fails a build: run it before and after a change, and the second report opens with what is new and what
is gone (the first is kept as `report-previous.md`). The first run downloads about 150 MB;
the PDFs stay in that cache folder, pinned to one pdf.js commit, and are never committed. `-- --only <part of a name>`
runs a few, `-- --dir <folder>` your own files (both write `report-partial.md`); the other options are at the top of `scripts/pdf-corpus.mjs`. It runs
in Node, with a canvas in place of the browser's, so check how something looks in the demo too.

[CATALOG.md](CATALOG.md) lists every export in one line each, for agents and apps to
read instead of the source. It is generated from `scripts/catalog.mjs`: a new export
needs a line there, or `npm test` fails.

Tests run on Node 22 to 26. Node 25+ has its own global `localStorage` that hides jsdom's, so
`vite.config.js` starts the test workers with `--no-experimental-webstorage` (only where
that Node knows the flag); keep vitest on the `forks` pool.

Rules for changes are in [docs/decisions/style-guide.md](docs/decisions/style-guide.md).

**v0.147.0 Form spacing (BLK-161, DFW-020).** Breaking CSS, a minor bump: `.mk-field + .mk-field { margin-top }` is gone, so `.mk-field` has no outer margin and a form that relied on it loses its spacing the day an app updates Blocks. New: `.mk-form` (flex column, `--mk-space-4` gap) and `.mk-form-row` (side-by-side grid, one column below 640px). To migrate an app:
1. Find the forms: `grep -rn "mk-field\|<Field" src` (use `client/src`, `web/src` or `app` where the app has one; dfwtechies keeps its form in `app/components`), and your own CSS for `.mk-field + .mk-field` and `mk-field {` with a margin.
2. Wrap adjacent fields in `<div className="mk-form">`, or give the parent a `gap`. Where the parent already had a gap *g*, the old spacing was *g* + 16px, so use that sum to keep the look, or accept 16px.
3. Where a heading, hint or other element sat between fields, the old margin never applied there: leave that spacing alone.
4. Drop your overrides that cancelled the margin (`.mk-field + .mk-field { margin-top: 0 }`, `.mk-field { margin: 0 }`, Tailwind `[&_.mk-field]:m-0` and the like). They do nothing now.
5. Fields in a grid or flex row stop being pushed down 16px; check them.

Found by scanning each app's pushed code on 2026-12-30 for two or more `Field` siblings next to each other (it can miss fields split across components, so run the grep):
- **AutoDealer:** `src/components/SendForSignature.jsx:161` (`.sig-send`) and `:196` (`.sig-send-cobuyer`), `src/pages/admin/Countersign.jsx:39` (`.sig-send`). Flex columns with their own gap, so they had gap + 16px and get 16px tighter: raise the gap by 16px or accept it.
- **switchboard:** `src/Apps.jsx:104` and `src/Services.jsx:71` (`.stack`, a 16px grid gap, so 32px before): same choice.
- **vitals:** `src/pages/Settings.jsx:16` (a Panel with no gap) loses its spacing and needs `.mk-form`. `:151` and `:226` (`.v-runaway`, a grid with a 12px gap) line up better.
- **TuroApp:** nothing to fix. Its sign-in is Blocks' `AuthGate`, so this release covers it. Drop the override at `client/src/index.css:134`.
- **Project Hub:** the main web app and the extension share an override at `web/src/styles.css:65`: drop it. The smaller apps have no override and need a look: `keys/web/src/Dns.tsx:87`, `keys/web/src/KeyList.tsx:64`, `signin/web/src/Apps.tsx:73`, `signin/web/src/Google.tsx:64`, `updates/web/src/People.tsx:43` (all `grid gap-3`) and `portal/web/src/ProjectScreen.tsx:200` (`space-y-3`).
- **dfwtechies:** only `ContactForm.tsx`, handled by DFW-020. It keeps its own 20px layout and does not use `.mk-form`.
- **AppShelf, BigLoveInstall, SnagIt, Tock and edge-workspace-switcher:** scanned on 2026-12-30, no forms to change.

**v0.124.0 Switchboard client.** No breaking changes. `@mn/blocks/server/switchboard`: `createSwitchboard({ url, token, secret, store })` sends email, Slack, alerts, texts and push through Switchboard, and keeps what it can't deliver in your database until it can. `pushSender` takes `deliver` in place of `serviceAccount`. Why: docs/decisions/switchboard.md.

**v0.139.0 Which answers settle a blocking question (BLK-151).** No breaking changes and no database change. The Q&A stores take `settles(answer, question)`: a blocking question stays on Waiting on you until an answer it returns true for, so a question back ("Which machine?") doesn't take it off. Without it any answer does, as before. List items and questions carry `waiting`, which the board uses for its status and the Blocking a session badge. First used by Project Hub's Forum.

**v0.138.0 Shared Google sign-in (BLK-150).** No breaking changes. `sharedSignIn` and `createAuth({ shared })`: one Google client for many apps. Off until an app passes it.

**v0.137.0:** error reports (`@mn/blocks/errors`, `/server/errors`), a second sign-in step (`createAuth({ secondStep })`), `createBeat`, `healthRouter`, `openSse` with `useEventStream` and `usePoll`, one Claude helper with costs logged (`/server/claude`), money, date and CSV helpers with `NumberInput`, and a drag-and-drop `Board` (`@mn/blocks/board`, needs dnd-kit). Nothing to change in an app: all of it is off or unused until you add it. Two sign-in fixes reach every app: an emailed code now allows one password change, not one after another, and an open event stream (`Accept: text/event-stream`) no longer keeps an unattended tab signed in.

**v0.136.1 The VPS's details are out of this repo (BLK-144).** `ops/vps-ssh.sh` no longer holds the server's address, user and key
fingerprint: this repo is public. It reads one line, `alias|host|user|key file|SHA256:fingerprint`, from `$VPS_HOSTS_FILE`, the app's
`ops/vps-hosts` (its own private repo) or `~/.config/blocks/vps-hosts`. **Before bumping AutoDealer or TuroApp, add their
`ops/vps-hosts`.** Without it `check` still signs in through the `~/.ssh/config` entry, but no longer compares the pinned
fingerprint, and `setup` stops and says what to write. Tests now run on nodemailer 10.6 (7.x has known holes): an app on an older one
should install `nodemailer@^10.6`.

**v0.136.0 Android's account picker (BLK-143).** No breaking changes. `google.app.native`, `LoginPage appSignIn`,
`canPickGoogleAccount` and `forgetGoogleAccount`. An app set up earlier copies `AppGoogle.java`, `Downloads.java`, `MainActivity.java`
(if you haven't changed it) and `proguard-rules.pro` from `ops/android/template`, and adds the three `AppGoogle` lines of its `build.gradle`; without them sign-in stays in Chrome. Also add `"CapacitorHttp": { "disabled": true }, "CapacitorCookies": { "disabled": true }` under `plugins` in
`capacitor.config.json`, and `"resolveServiceWorkerRequests": false` under `android` (needed before `server.allowNavigation` lists a second site; docs/decisions/android.md).

**v0.135.0 Checks side by side (BLK-142).** No breaking changes. `ops/lanes.sh` runs a repo's checks at the same time from its
`scripts/ci-local.sh`: `lanes_start`, one `lane <name> <command>` per check, `lanes_wait || exit 1`, and `lanes_finish` as the last line (a script that
stops before it has failed). Each check's output is
shown whole with its time, and one that dies without a result counts as failed.

**v0.134.0 Pictures in a Markdown note (BLK-141).** No breaking changes. New `notePictures(host)` in `@mn/blocks/editor/markdown`: add it to
`extensions` and `'picture'` to `toolbar`, and pictures can be pasted, dropped or picked into a note, and resized. The note keeps
`![name|480](#pic-<id>)`; your app's `add(file)` stores the picture and `load(id)` gives its URL back. An editor without the
extension drops these references when it saves, so every page that edits such notes needs it.

**v0.133.1 The shell clears the phone's status bar (BLK-140).** No breaking changes. In an edge-to-edge app (the Android kit, with
`viewport-fit=cover`) the top bar, slide-in menu, right drawer and page end now leave room for the status bar and Android's buttons,
which had been taking the taps. An app that pins something under the 56px bar should use `calc(56px + env(safe-area-inset-top, 0px))`.

**v0.133.0 The page you pick is the page you save (BLK-138).** No breaking changes. In a PDF with a damaged page, pdf-lib leaves
that page out while pdf.js still counts it, so Extract, Split and a partial Print saved the page after the one picked. Pass
`buildPdf` and `splitPdf` the pdf.js document, `shownDoc: (src) => doc`, and pages are found by object number instead of
position; the workbench does. A page only pdf.js can read is saved as an image (`report.damaged`); one neither can read becomes
a blank page, listed in `report.unreadable` and named by the workbench. `renderPage` may also return `rotate` and `userUnit`, the page's own turn and scale.
Without `shownDoc`, pages go by position as before.
**A link no longer brings the page it leads to (BLK-139).** Saving a page with a link to another one put a hidden copy of that
page in the file: also one that was redacted, deleted or left out of an Extract. Update any app that uses `buildPdf`. Links between
saved pages now lead to the saved page.

**v0.132.0 No page goes blank silently (BLK-137).** No breaking changes. A page that draws with something pdf-lib can't read
(a damaged font, picture, stamp or field, on its own or in a compressed object stream) lost it in every saved file, with no word about it. `buildPdf` and `splitPdf` now
save such a page as an image through `renderPage`, and list it in `report.damaged` (`report.fallback` stays for pages that
became images because content was removed). Without `renderPage` such a page is an error, as a page whose content can't be removed safely already was. The workbench names the pages after
Download, Print, Extract, Split and Compress.

**v0.131.1 Shortcut taps wait for the app lock (BLK-136).** No breaking changes. An app made with v0.131.0 copies `AppActions.java` again.

**v0.131.0 Android shortcuts, camera and lock (BLK-136).** No breaking changes. `@mn/blocks/android` adds `onAppAction`, `takePhoto`,
`leftPhoto`, `canTakePhoto`, `AppLockSwitch`, `appLockStatus`; the main entry adds `AppSignInPage`, and `google.app` takes
`pageUri` for a server that can't reach Google. `ops/android-app.mjs` takes `--out` and `--own-version` for a second app in one
repo. An app set up earlier copies `AppActions.java`, `AppCamera.java` and `AppLock.java` from `ops/android/template`, registers them
in its `MainActivity.java` (see the template's) and adds `androidx.biometric:biometric:1.1.0`; without them these do nothing.

**v0.130.2 The VPS check signs in (BLK-093).** No breaking changes. `ops/vps-ssh.sh check` (and the end of `setup`) now signs in
to the server once, so "ready" means a deploy can log in. It exits 1 and says which when the key is refused, is locked with a
passphrase, or the server can't be reached. It checks the key file your `~/.ssh/config` names, not always `id_ed25519`.

**v0.129.0 Scans that were blank, and hidden layers (BLK-134, BLK-135).** No breaking changes, but **an app that shows PDFs
needs two lines** or many scans stay blank: pdf.js 6 decodes fax (CCITT), JBIG2 and JPEG 2000 pictures with files it loads
itself. Add `pdfAssets()` from `@mn/blocks/server/pdf-assets` to the Vite plugins (it serves pdf.js's decoders, character
maps and fonts at `/pdfjs/<version>/`, about 4 MB, loaded only when a PDF needs one) and pass `assetsUrl="/pdfjs/"` to
`PdfWorkbench`. A site under a Vite `base` passes
`` `${import.meta.env.BASE_URL}pdfjs/` `` instead. A Content-Security-Policy needs `'wasm-unsafe-eval'` in `script-src`. Layers a PDF hides now stay hidden in
every file the workbench writes, locked forms included, and their words are left out of Edit text, Search and the exports;
before, they showed in the download.

**v0.128.0 Edit text really replaces (Project Hub PH-470).** No breaking changes. A line changed with Edit text or Find &
replace loses its old words in every file the PDF workbench writes; before, they were covered and copy or search still
found them. On a scan the pixels under the line are painted out too. A page where that isn't safe becomes a 200 dpi image
and is named after the download, as with Redact. `buildPdf` and `splitPdf` do the same for `edit` marks, so pass
`renderPage` (without it such a page is an error). Apps that test the workbench: Download no longer opens a dialog for
edited lines, only for waiting deletions and redactions.

**v0.127.0 Find in a page.** No breaking changes. New `FindBar` + `useFindText(ref, query)`: every match marked by the browser over the text, "2 of 5", next and previous; works over an open editor and never changes it. `RichTextEditor` and `MarkdownEditor` take `look="page"` (no border, as tall as the text) and `toolbarSlot` (an element to draw the toolbar in). First used by Project Hub's Papers.

**v0.126.0 A shorter question list.** No breaking changes. `QaBoard` and `QuestionList` take `compact`: each question is its status, title and one quiet line; votes and views show above zero, the excerpt only while searching. `TagList` takes `max`. Off by default. First used by Project Hub's Forum.

**v0.123.0 Q&A posts you can scan.** No breaking changes. `QaBoard` takes `formatPosts` (typed bullets, numbered steps, "Label:" lines and `**bold**` show as real lists and headings, and an opening "Short answer:" is set apart; what is saved and what Edit opens don't change) and `collapseAnswered` (a long question shows about 6 lines and Show more once it has an answer). Both are off by default. `RichText` takes `transform(nodes)` with `clean`. First used by Project Hub's Forum.

**v0.121.2 What's new, polished.** No API change. Phone pictures are at most 560px tall on the page (full size on click), a dialog whose focus starts on its text opens at its top, and the Spanish staff label is "Equipo".

**v0.121.0 What's new.** No breaking changes. `Changelog` takes `group="week"` (entries with `"highlight": true` as cards, the rest folded, `foldBy` for one line per project), `newIds`, `openEntry`, `showAudience`, `locale="es"` and `undated`. New `ChangelogPopup`, `useChangelogUnread` (a menu count that clears on every device; pass `load`/`save` from your ui-prefs) and `changelogLabels`. On the server, `staffChangelog(entries, { canOpen })` and `staffCanSeeShot(dir, id, file)` keep staff to entries marked `"audience": "staff"` and shots marked `"staff": true`; anything unmarked stays admin-only. `SidebarLayout` and `BottomTabBar` take `menuDot` (and `openMenuLabel`). `Modal closeLabel` and `EmptyState clearLabel`/`retryLabel` for other languages.

**v0.103.1 Q&A board types.** No breaking changes. `@mn/blocks/qa` exports `QaBoardAnswer` and `QaBoardQuestion`, and `answerExtra`/`questionExtra` are typed with them (moved from Project Hub's Forum).

**v0.102.0 TypeScript types.** No breaking changes. Every JS entry has a `types` condition (BLK-107): TypeScript apps get Blocks' types and delete their own `declare module '@mn/blocks…'` files (a leftover one hides the shipped types). Generated types are loose (every prop optional); precise ones are hand-written in `typed/`. Plain JS apps see no change.

**v0.101.0 Q&A board options.** No breaking changes. `QaBoard` takes `actions` (buttons beside Ask), `answerExtra` and `questionExtra` (an app's content under an answer and under the answers, with `reload`), and a `{ value: 'mine', label: 'Mine' }` status tab; `qaRouter` answers `status=mine` with the viewer's own questions and `/counts` adds `mine` when signed in (BLK-102). Stores take `authorId` on `listQuestions` and `counts`.

**v0.100.0 Side pane.** No breaking changes. `SidePane` and `SidePaneLayout` (BLK-101): a pane beside the page that leaves it usable, no backdrop or focus trap. It docks from `breakpoint` (1024px), covers the screen with Back below it, moves focus in and back, closes on Esc, keeps a `footer` at the bottom, and with `resizable` + `persistKey` remembers its width. Built for Project Hub's feature Chat.
