#!/usr/bin/env node
/*
 * Writes CATALOG.md: one line per exported piece, so agents read the catalog
 * instead of the source.
 *
 *   npm run catalog         rewrite CATALOG.md
 *   npm run catalog:check   exit 1 if CATALOG.md is stale (part of npm test)
 *
 * Names come from the real exports of each entry point. Every export must be
 * described below (as a `name` or in an `also` list) and every name below must
 * still be exported, or the script fails. Adding a component = add one line to
 * AREAS.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'CATALOG.md');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const PKG = pkg.name;
const REPO = String(pkg.repository || '').replace(/^github:/, '');

// Entry points: subpath -> file. `subsetOf` entries re-export pieces listed elsewhere.
const ENTRIES = [
  { sub: '', file: 'src/index.js' },
  { sub: '/editor', file: 'src/editor/index.js' },
  { sub: '/editor/lite', file: 'src/editor/lite.js', subsetOf: '/editor',
    note: 'RichText, RichTextField and the value helpers without loading Tiptap up front (use in bundles customers download).' },
  { sub: '/editor/markdown', file: 'src/editor/markdown.js' },
  { sub: '/qa', file: 'src/qa/index.js' },
  { sub: '/drive', file: 'src/drive/index.js' },
  { sub: '/marketplace', file: 'src/marketplace/index.js' },
  { sub: '/pdf', file: 'src/pdf/index.js' },
  { sub: '/server', file: 'server/index.js' },
  { sub: '/server/changelog', file: 'server/changelog.js', subsetOf: '/server',
    note: 'readChangelog and changelogCommits alone, for a build or deploy script (no Express, jose or bcrypt needed).' },
  { sub: '/server/richtext', file: 'server/richText.js' },
  { sub: '/server/qa', file: 'server/qa.js' },
  { sub: '/server/drive', file: 'server/drive.js' },
  { sub: '/server/marketplace', file: 'server/marketplace.js' },
  { sub: '/server/ui-prefs', file: 'server/uiPrefs.js', subsetOf: '/server',
    note: 'uiPrefsRouter and its stores alone (needs only Express; no jose or bcrypt).' },
  { sub: '/browser', file: 'server/browser.js' },
  { sub: '/siteapi', file: 'server/siteapi.js' },
  { sub: '/server/spam', file: 'server/spam.js' },
  { sub: '/server/capture', file: 'server/capture.js' },
  { sub: '/desktop-update', file: 'server/desktopUpdate.js' },
  { sub: '/ext-update', file: 'src/extUpdate.js' },
  { sub: '/email', file: 'server/email.js', subsetOf: '/server',
    note: 'just the email templates, no Express or nodemailer needed.' },
];

/*
 * The catalog. One item per line in CATALOG.md:
 *   name, also (related exports shown and imported with it), does (one
 *   sentence), props (key props/options, short). `icons: true` covers every
 *   export ending in "Icon" not named by another item.
 */
const AREAS = [
  { title: 'Layout & shell', sub: '', items: [
    { name: 'SidebarLayout', does: 'App frame: sidebar on desktop, slide-out menu behind a top bar on phones; collapsible lets people hide it on desktop too (☰ opens it, picking a page closes it); resizable adds a drag handle on its edge (← → keys, double-click resets); rail (with collapsible) shrinks it to an icons-only strip instead of hiding it (names as tooltips, counts as badges, search icon or ⌘K slides the full menu out).', props: 'brand, sidebar, footer, label, collapsible, rail, pinned, defaultPinned, onPinnedChange, resizable, sidebarWidth, defaultSidebarWidth, onSidebarWidthChange, minWidth, maxWidth' },
    { name: 'NavList', does: 'Sidebar nav list; `section` items are headings, selected item gets aria-current.', props: 'items [{value,label,icon,count,hot,note,href} | {section}] (note: tooltip + screen-reader text for the count), value, onChange' },
    { name: 'SectionTab', also: ['useCurrentSection'], does: 'Section menu for a long page on a phone: a small tab on the left edge shows the section being read (and a red/amber dot) and opens a side panel to jump to a section, Fold all / Open all and Reorder (drag or arrows); hidden from 1024px, beside the pinned sidebar from 860px. useCurrentSection(ids joined by |) -> [current, lock(id)] is the scroll-follow alone.', props: 'items [{id (section element id), label, icon, dot: red|amber, meta}], onJump(id) (e.g. open a folded section), onReorder(ids, {persist}) (shows Reorder), onFoldAll(fold) (shows Fold all / Open all), title ("Sections"), offset (px above a section on jump), className' },
    { name: 'NavMenu', also: ['useNavMenu', 'arrangeNav', 'searchNav', 'navGroups', 'orderKeys', 'foldTotal', 'SHELL_OPEN_EVENT', 'useShell'], does: 'NavList people can search (⌘K or /, Enter opens the first match; searchExtra adds async record results), star into a Favorites group, rearrange or hide in Edit menu, and (foldable) fold sections, a folded one showing the total of its counts while the section with the current page stays open; choices saved per browser or account.', props: 'items (NavList items + keywords), value, onChange, prefKey, load, save, label, placeholder, favoritesLabel, shortcut (true: ⌘K and /; a key: ⌘ or Ctrl + that key; false: none), editing + onEditingChange (drive Edit menu from outside), editButton (false: no built-in Edit menu button), hint (false: no star tip), searchExtra(q, {signal}) → [{ section, items: [{ key, label, detail, href, onClick, icon }], more }] (record results under page matches; ↑/↓, Esc), searchMin (2), searchDelay (200), foldable, currentLabel (\'current page\')' },
    { name: 'InitialIcon', also: ['initials'], does: 'Coloured square with a name\'s initials (or any child) for nav rows.', props: 'name, color 0-n, tone, size' },
    { name: 'ThemeSwitch', does: 'Light / dark / system segmented switch wired to useTheme.', props: 'icons' },
    { name: 'useTheme', does: 'Light/dark/system choice, written to <html data-theme> and remembered as mk-theme.', props: 'returns [theme, setTheme]' },
    { name: 'usePageTitle', also: ['pageTitle', 'TITLE_STATUS', 'PageTitleProvider', 'useFavicon', 'TITLE_DOT'], does: 'Browser tab title for the current screen, app first so a cut-short tab still says which app it is ("⏳ Hub · ImageViewer · IV-015 Fixed-ratio…"); puts the old title back on unmount; the deepest page wins. Wrap the app once in <PageTitleProvider app="Hub" icon="/icon-192.png"> and pages pass only their parts; with no page title (sign-in, loading) the tab reads the app name, and icon gets a status dot (TITLE_DOT: attention red, new blue, busy amber, done green). useFavicon(href, {dot}) alone sets the tab icon. Naming rules (docs/tab-titles.md): app name 6 characters or fewer, page names that can\'t pass for another site ("FB imports", not "Facebook imports"), parts broad to specific with the record last, status mark only for something the person acts on.', props: '(parts [page, record…] broad to specific (blanks skipped, each cut to max), {app (short name, put first; default from PageTitleProvider), status: busy ⏳ | attention ⚠ | done ✓ | new ● | any symbol, sep (" · "), max (40)}) -> title; PageTitleProvider {app, icon}; useFavicon(href, {dot (CSS colour), size (64)})' },
    { name: 'PageHeader', does: 'Top of every page: title left, actions right, stacks on phones.', props: 'title, subtitle, actions, meta' },
    { name: 'Panel', does: 'Card section with optional header row.', props: 'title, subtitle, actions, flush, as' },
    { name: 'StatCard', does: 'One KPI tile with optional delta arrow; `count` ticks to each new number instead of jumping (no motion under reduce motion).', props: 'label, value, count (number, instead of value), format(n) (rounded with commas), sub, delta, deltaSuffix, invert, onClick' },
    { name: 'useCountUp', does: 'A number that ticks from its old value to a new one (ease-out, first value shows as-is, none under reduce motion).', props: '(target, {duration: 600}) -> shown' },
    { name: 'StatGrid', does: 'Responsive grid of StatCards.', props: 'cols (4)' },
    { name: 'Tabs', does: 'Underline tabs that scroll sideways on phones.', props: 'items [{value,label,count,icon}], value, onChange' },
    { name: 'Segmented', does: 'Segmented control for 2-5 options.', props: 'items ({ value, label, icon?, disabled?, title? }), value, onChange, label' },
    { name: 'Toolbar', does: 'Filter/action bar that wraps on phones.', props: 'children, right' },
    { name: 'Button', also: ['BUTTON_VARIANTS'], does: 'The one button: 7 variants, 4 sizes, loading, icon-only, or a link with href.', props: 'variant primary|accent|danger|secondary|soft|soft-danger|ghost, size, icon, iconRight, loading, label, block, href; type defaults to "button"' },
    { name: 'CopyButton', also: ['copyText'], does: 'Small icon button that copies text: check icon for 1.5s plus a toast; clicks don\'t bubble (safe in clickable rows); copyText falls back to execCommand on http.', props: 'text (string or () => string), label (tooltip/aria, "Copy"), toast (true | "Copied car info" | false), variant (ghost), size (sm), onCopied(text), children for a text button' },
    { name: 'Badge', also: ['toneFor', 'TONES', 'STATUS_TONE'], does: 'Status pill; picks a tone from common status words.', props: 'text, tone, tones (extra word->tone), dot, size' },
    { name: 'Icons', icons: true, does: 'Inline SVG icons, 1em square, currentColor; any `icon` prop also takes a lucide-react icon.', props: 'className, any svg prop' },
    { name: 'cx', does: 'Join class names, skipping falsy ones.' },
  ] },
  { title: 'Inputs', sub: '', items: [
    { name: 'Input', does: 'Text input, same height as Select and a md Button.', props: 'invalid, any <input> prop' },
    { name: 'Textarea', does: 'Multi-line text input.', props: 'invalid, any <textarea> prop' },
    { name: 'SearchInput', does: 'Search box with magnifier and clear button; Esc clears.', props: 'value, onChange(string), placeholder' },
    { name: 'Select', does: 'Native select styled like Input.', props: 'active (highlight when filtering), any <select> prop' },
    { name: 'Field', does: 'Label + hint/error around one control, wired for screen readers.', props: 'label, hint, error, htmlFor' },
    { name: 'useAutosave', does: 'Autosave for an edit form or window: sends only changed fields (picks now, typing after a pause; blur, ⌘S, tab hidden and leaving save sooner), one save at a time, each save an undo step (⌘Z/⌘⇧Z outside text fields, max 20), revertAll, validate, failed saves kept for Retry; flush/apply/undo/redo resolve to {ok}.', props: '({save(patch, {unloading}), validate(patch) -> {field: msg}, onSaved(patch), debounceMs, keysEnabled, scope (ref; inside a Modal). ⌘Z/⌘S stay off under any [role=dialog] or open <dialog> not holding the form}) -> {form, setField(key, v, delayMs), reset(values), adopt(values) (server-set values become saved: no save, no undo step), flush(), apply(values), undo, redo, revertAll, status, savedAt, error, errors, dirty, canUndo, canRedo, canRevert}' },
    { name: 'SaveStatus', does: 'The save line for useAutosave: Saving… / Saved just now · Undo / Unsaved / Couldn’t save · Retry, plus Revert all.', props: 'autosave (the hook\'s return), idleText ("Changes save automatically"), revert (true), revertTone (link | danger: red Revert all behind a divider), className' },
  ] },
  { title: 'Lists, filters & tables', sub: '', items: [
    { name: 'DataTable', does: 'Sortable table with sticky header, column drag, auto right-aligned numbers, loading/empty states and a card list on phones.', props: 'columns [{key,label,render,sortValue,align,mobile}], data, rowKey, onRowClick, defaultSort, onReorder | reorderable+storageKey, loading, filtered, onClearFilters, stickyHeader, dense, singleLayout (render only the active layout; use when cells hold controls)' },
    { name: 'SortTh', also: ['useSort', 'sortRows'], does: 'Sortable header cell for a table you build yourself.', props: 'col, sort (from useSort(rows, {values, defaultSort}) -> {rows, sortBy, sortDir, onSort}; omit for a plain non-sorting header, e.g. drag-only), align, prefix' },
    { name: 'ColumnOrder', also: ['useColumnOrder', 'orderColumns', 'OrderedCells', 'useHeaderDrag'], does: 'Show, hide and move columns (menu ↑↓ buttons, row drag, header drag), remembered per browser or account; OrderedCells reorders hand-written <td>/<th data-col> for tables that are not a DataTable.', props: 'useColumnOrder(prefKey, columns [{key,label,hidden|on:false,locked,noMove (no move controls),disabled}], {load, save, storageKey, migrate(value, columns)}) -> {columns, allColumns, order, isShown(key), moveNextTo(key,target,after), onReorder, menu}; <ColumnOrder {...cols.menu} buttonClassName />; <OrderedCells order onMove noMove> ; useHeaderDrag(onMove) -> (key) => th props' },
    { name: 'timeAgo', also: ['Ago'], does: '"just now", "5 min ago", "3 h ago", "2 d ago", then the date; Ago renders it in a <time> with the full date and time as tooltip.', props: "timeAgo(value, now?, {maxDays 7 (Infinity: never a date)}); <Ago value prefix maxDays className />" },
    { name: 'MenuButton', also: ['visibleMenuItems'], does: 'Button that opens a short action menu (row ⋯, toolbar More); closes on pick, Esc, Tab or outside click; ↑ ↓ Home End move.', props: "label, ariaLabel (icon-only), items [{label,onClick,danger,disabled,hidden,icon} | 'sep'], caret, align ('end'|'start'), variant, size, className (trigger), menuClassName, disabled, fixed (menu placed against the window so a scrolling parent can't clip it; flips up near the bottom, closes on scroll), buttonProps (extra trigger attributes, e.g. tabIndex)" },
    { name: 'FilterMenu', also: ['filterSummary'], does: 'Checklist dropdown for a category filter.', props: 'label, allLabel, options [{value,label}], value [], onChange(values), align, search (true, or a number = only past that many options), searchPlaceholder' },
    { name: 'RangeFilter', does: 'Number-range dropdown (price, cost, $/day, days): two-handle slider plus Min/Max boxes.', props: 'label, allLabel, value [min,max] (null = open), bounds, step, onChange(min,max), format, formatValue, unit ("/day" after the figures)' },
    { name: 'useSavedPref', does: 'One saved UI choice (an object) kept in this browser and on the account: starts from the browser copy, the account wins when it loads, a browser copy is sent up when the account has none.', props: '(key, {load, save, fallback, clean}) -> [value, set]' },
    { name: 'useSavedFilters', does: 'A list\'s filters in the URL, remembered per session and saved per browser or account; a shared link wins.', props: '(prefKey, keys, {load, save, linkKeys}) -> {filters, setFilters, resetFilters}' },
    { name: 'listParam', also: ['listValue'], does: 'Parse "a,b" from a filter param into an array; listValue joins ticks back (null when none), escaping commas inside values.', props: '(value); listValue(values)' },
    { name: 'rangeParam', does: 'Read [min, max] numbers from two params.', props: '(params, minKey, maxKey, legacyKey)' },
    { name: 'inRange', does: 'Whether a number passes a [min, max] range (null = open end).', props: '(n, [min, max])' },
    { name: 'rangeBounds', does: 'Slider ends from the data, rounded to step, widened to include a picked range.', props: '(values, step, picked)' },
    { name: 'rangeSummary', also: ['money', 'shortMoney'], does: 'Button text for a range ("$5k-$12k"); money/shortMoney format dollars.', props: '([min,max], {allLabel, upTo, format, unit})' },
    { name: 'GroupedList', does: 'Grouped rows (ID chip, badge, title, side cells) with search highlighting; cards on phones.', props: 'groups [{key,title,note,items}], columns, query, empty, loading, error, onRetry' },
    { name: 'highlight', does: 'Mark every typed word inside a string for search results.', props: '(text, query)' },
    { name: 'matchesQuery', does: 'Forgiving search: every word must prefix-match some field; digits match anywhere.', props: '(query, fields[])' },
    { name: 'useUrlState', does: 'A string kept in ?key= (replaceState, no router needed).', props: '(key, fallback) -> [value, setValue]' },
    { name: 'useUrlList', does: 'A list kept in ?key=a,b.', props: '(key) -> [values, setValues]' },
    { name: 'patchUrl', also: ['URL_EVENT'], does: 'Set or remove some query params and tell URL hooks to re-read; a router app dispatches URL_EVENT on its own navigations so the hooks follow.', props: "({key: value|null}); window.dispatchEvent(new Event(URL_EVENT))" },
  ] },
  { title: 'Attachments', sub: '', items: [
    { name: 'FileDrop', does: 'Drop zone with an "Add files" button; rejected files (type or size) go to onReject. UI only: the app uploads.', props: 'onFiles(files), onReject([{file,reason}]), accept [\'image/*\', \'.log\'], maxSize, multiple, disabled, label, hint, compact' },
    { name: 'usePasteFiles', also: ['filesFromPaste', 'nameClipboardFile'], does: 'Paste a screenshot or file anywhere inside a panel; text fields keep pasted text; clipboard images get a dated name; onText gets pasted plain text (no files, not into a text field).', props: '(ref | null, onFiles, {enabled, onText(text)})' },
    { name: 'AttachmentGrid', does: 'Images as thumbnails that open a Lightbox, other files as download rows; optional remove button.', props: 'items [{id,name,size,mime,url,thumbUrl,pending,error,preview}], onRemove(item), removeLabel' },
    { name: 'Lightbox', does: 'Full-size image in a modal (bottom sheet on phones).', props: 'open, onClose, src, alt, title, footer' },
    { name: 'checkFiles', also: ['fileAccepted', 'formatBytes', 'isImage'], does: 'File helpers: split into ok/rejected by type and size, match an accept list, "1.4 MB" sizes, image mime check.', props: '(files, {accept, maxSize}) -> {ok, rejected}' },
  ] },
  { title: 'Changelog', sub: '', items: [
    { name: 'Changelog', also: ['normalizeChangelog', 'changelogDay', 'CHANGE_TYPES'], does: 'What changed, newest first and grouped by day: New / Fixed / Improved badges, F-id, Open page / Commit / PR links and before/after screenshots, with a type filter and search; normalizeChangelog cleans a changelog.json (bad entries dropped, hashes and PR numbers become links, image paths resolved).', props: 'entries (raw file or normalized), baseUrl (image folder), repoUrl, loading, error, onRetry, query/onQueryChange, types/onTypesChange, empty, anchorPrefix (each entry gets id=prefix+entry id, to link or scroll to it), toolbar (false: no built-in search/Type row, for an app\'s own filters), toolbarRight' },
    { name: 'CompareImages', does: 'Before/after screenshots: drag slider (touch and arrow keys) or side by side; either opens full size in a Lightbox; one image shows alone; remember the view across images with defaultMode/defaultPos + onModeChange/onPosChange.', props: 'before, after, label, beforeLabel, afterLabel, defaultMode slider|side, defaultPos 0-100, onModeChange(mode), onPosChange(pos)' },
  ] },
  { title: 'States & overlays', sub: '', items: [
    { name: 'EmptyState', does: 'Empty, no-results or error message with the right icon and action.', props: 'variant empty|filtered|error, title, body, action, onClear, onRetry, compact' },
    { name: 'Skeleton', does: 'One grey loading block.', props: 'className, style' },
    { name: 'SkeletonRows', does: 'Loading placeholder for a table.', props: 'rows, cols' },
    { name: 'SkeletonStats', does: 'Loading placeholder for a StatGrid.', props: 'count' },
    { name: 'Banner', also: ['ErrorBanner'], does: 'Inline message bar, optionally with Retry.', props: 'tone (danger), onRetry' },
    { name: 'Modal', does: 'Dialog on desktop, bottom sheet on phones (grab handle: drag down or flick to close, short drags spring back); Esc/backdrop close, focus trapped. Mark a control in the title row `data-no-drag` to keep it out of the drag. side="right" makes it a drawer: full height on the right on desktop (size full = 80% wide), full screen on phones.', props: 'open, onClose, title, subtitle, footer, size, side (center | right)' },
    { name: 'OverlayProvider', does: 'Wrap the app once so confirm, alert and toasts render.' },
    { name: 'useConfirm', does: 'Promise-based confirm instead of window.confirm.', props: 'await confirm({title, body, confirmLabel, danger})' },
    { name: 'useAlert', does: 'Promise-based alert instead of window.alert.', props: 'await alert({title, body})' },
    { name: 'useToast', does: 'Toasts: slide in and out, more than 3 collapse to the newest 3 plus "+N more" (hover, focus or the chip expands), swipe sideways to dismiss on touch.', props: "toast('Saved'), toast.error(msg), toast.info(msg); second arg = ms on screen (0 = until dismissed)" },
  ] },
  { title: 'Sign-in UI', sub: '', items: [
    { name: 'SessionProvider', does: 'Holds the signed-in user from the server kit\'s /api/auth router.', props: 'apiBase (/api/auth)' },
    { name: 'useSession', does: 'Current session.', props: 'returns {user, loading, refresh, signOut, setUser, apiBase}' },
    { name: 'AuthGate', does: 'Renders children when signed in, the LoginPage when not.', props: 'login (LoginPage props), loading' },
    { name: 'LoginPage', does: 'Password, Google, emailed code and sign-up, as the server allows.', props: 'appName, logo, subtitle, apiBase, onSignedIn, footer, oneTap (Google One Tap card, default true)' },
  ] },
  { title: 'Editor', sub: '/editor', items: [
    { name: 'RichTextEditor', also: ['DEFAULT_TOOLBAR', 'LINK_PROTOCOLS'], does: 'Tiptap rich text editor that saves the same HTML AutoDealer and TuroApp stored.', props: 'value, onChange(html), toolbar (also heading1, heading2, taskList: shown only when their extension is loaded), disable [extension names], minRows, minHeight, storageKey, resizable, ariaLabel, disabled, extensions (extra Tiptap extensions), format (\'html\' | \'markdown\': use MarkdownEditor), autoFocus (true | \'start\')' },
    { name: 'RichTextField', does: 'RichTextEditor loaded on demand as its own chunk; same props.', props: 'same as RichTextEditor' },
    { name: 'RichText', does: 'Read-only view of a stored value, styled like the editor; no Tiptap. `clean` cleans it again in the browser and builds the nodes without innerHTML (for other people\'s HTML).', props: 'html, as, clean (true or a tag list)' },
    { name: 'installRichTrustedTypes', also: ['cleanRichHtml', 'cleanRichNodes', 'safeHref', 'RICH_TAGS', 'GOOGLE_GSI_URL'], does: 'Trusted Types default policy so a page can send CSP `require-trusted-types-for \'script\'`: HTML reaching any sink is cleaned to RICH_TAGS, script URLs must be same-origin or listed (Google sign-in by default), eval-like sinks stay blocked; call once before render. cleanRichHtml / cleanRichNodes are the dependency-free browser cleaner (same tags and link rules as server sanitizeRich); a CSP that lists policy names must include default and mk-rich-parse.', props: '({tags, scriptUrls}); cleanRichHtml(html, {tags})' },
    { name: 'editorExtensions', does: 'The exact Tiptap schema, for server-side or test round trips.', props: '({disable})' },
    { name: 'isBlankHtml', also: ['sameHtml', 'htmlToText', 'toRichHtml', 'looksLikeHtml', 'HTML_TAG'], does: 'Value helpers: blank check, equality, plain text, plain-text-to-HTML, and the "is this HTML or plain text" test (looksLikeHtml / HTML_TAG) a page uses to show a stored value as RichText or escaped text; the server keeps plain text raw by the same test.', props: '(html)' },
  ] },
  { title: 'Markdown editor (also needs @tiptap/markdown and @tiptap/extension-list)', sub: '/editor/markdown', items: [
    { name: 'MarkdownEditor', also: ['MARKDOWN_EXTENSIONS', 'MARKDOWN_TOOLBAR'], does: 'RichTextEditor that reads and writes Markdown: headings, bold, italic, strike, links, bulleted and numbered lists, checklists, quotes, code (no underline: Markdown has none). Drive docEditor uses it.', props: 'value, onChange(markdown), toolbar (MARKDOWN_TOOLBAR), plus RichTextEditor props (ariaLabel, minHeight, autoFocus, disabled, className)' },
  ] },
  { title: 'PDF (needs pdfjs-dist, pdf-lib, fflate)', sub: '/pdf', items: [
    { name: 'PdfWorkbench', does: 'Read and organise PDFs in the browser, nothing uploaded, laid out like Nitro PDF Pro: top bar (quick-access Open, Print, Undo, Redo; file name, page/mark count; Close, Add PDF, Download), ribbon tabs Home · Edit · Pages · Sign · Convert (named groups, up to three large icon-over-label tools, bigger groups two large and the rest small stacked three high; disabled when they cannot run; minimise to the tabs with the fold button or a double-click, then a tab opens as a pop-over; remembered on the device) with the active tool\'s options in a thin strip, a Format tab while a mark, shape, text box or field is picked (stroke, fill, opacity, text colour and size, mark colour, Delete; each change one undo step; goes back to the previous tab after), a right Properties panel on screens 1100px+ with the same controls (Nothing selected otherwise; hide/show remembered), a deeper grey work area with shadowed pages and the current page edged in the accent colour, a left rail with labelled icons toggling resizable panels (drag or arrow the edge, 160-480px, remembered per panel; thumbnails follow the width): Pages (thumbnails + rotate/delete/extract/insert bar), Search (every page, read scans too; click jumps), Bookmarks (the PDF outline) and Comments (every mark by page with type icon, words and date; filter by type; click scrolls to and picks it; Delete from the list), and a status bar (first/prev/next/last, typed page box; Single page / Continuous / Pages grid; zoom out, a zoom slider, a zoom menu with Fit page, Fit width and 50–400%, zoom in, Fit page and Fit width buttons); on phones the ribbon scrolls and panels open as a drawer. Read view and Pages grid; pick pages (⌘/Ctrl-click, Shift-click), rotate, delete, move (drag, Move buttons, Alt+←/→), Add PDF (inserts after the current page), Extract, Split (every page or ranges, as a zip), Compress (Light re-save, or Shrink scans: pages with no text redrawn as 150 dpi JPEG; shows the new size before Download), Undo (⌘Z) and Redo (⇧⌘Z / ⌘Y) for every change, Download, Print (⌘P or the button: all, current or picked pages, built like the download with marks drawn in and removals applied, printed from a hidden frame; a new tab if the browser blocks it). Read view scrolls continuously through every page (only pages near the view are drawn; the current page follows the scroll; jumps scroll to the page; every tool works on any page in view) and zooms with ⌘+ / ⌘− / ⌘0, ⌘+wheel or a pinch, keeping the point under the cursor still. Read view also fills form fields (text, checkbox, radio, dropdown; values written to the real fields, optional Lock form flattens them), has one Select tool (drag selects the page\'s words by letter across lines, double-click a word, triple-click a line, Shift-click extends, read scans too; click an image or a mark to outline it; drag on empty space for a box; a popup offers Copy/⌘C, Highlight, Underline, Strike (undoable marks drawn into the download) and Edit (opens those words in Edit text), Redact and Delete for the PDF\'s own words, images and boxes (pending marks shown white or black and undoable until download, then the content is taken out of the file: glyphs cut from the content stream with kerning so the rest stays put, images and shapes inside removed, partly covered images painted, shapes crossing a box clipped, OCR words dropped; pages that can\'t be cut safely, e.g. Type3 fonts or form fields in the area, become 200 dpi images and are named after download; Download says how many redactions will be permanent), Delete for marks; Esc clears, ⌫ deletes), marks up (Highlight, Draw, Text, Note as a PDF comment, Stamp, Date; select, move, resize, Delete, arrow-key nudge), draws shapes (Edit tab: Rectangle, Oval, Line, Arrow, Callout with leader and text; stroke colour and width, fill none/colour with opacity, Shift for square/circle/45°; 8 resize handles, line ends, callout tip; drawn into the download as vector), creates form fields (Sign tab → Form: Text field, Checkbox, Date field, Signature field drawn as a box; unique auto-suggested names from the label before them, properties popover with name, required, font size and date format, the shapes\' handles to move and resize, fillable at once, Sign here fits a signature into a signature field; written as real AcroForm fields: text, check box, date with Acrobat AFDate actions, /Sig; Detect fields proposes fields for blank lines and empty boxes on the page with Accept / Reject / Accept all) stamps every page (Pages tab → Stamp: Page numbers, Header & footer with {page} {pages} {date} {file} {bates}, Watermark with angle, opacity and over/behind content, Bates numbers with prefix, start, digits and suffix; all, odd, even or custom pages, position, margins, font size and colour; live preview on the pages, Apply as one undo step, a Stamps list to edit or remove them; kept as document settings and numbered from the pages as they are when the PDF is written, upright on turned pages) and signs (Signature or Initials: draw, type in a bundled handwriting font, or upload a photo; Remember on this browser); Edit text (click a line to retype it in the matched standard font, size and colour over a cover in the page colour; Find & replace across pages as one undo step; Download asks whether to keep pages or turn edited pages into 200 dpi images so the old words are gone); Read scanned pages with OCR when `ocr` is set (banner with Read this page / Read all, progress, Cancel; a hidden text layer makes downloads searchable; read lines work in Edit text and Find, unsure ones tinted); Export (Convert tab: Word, Excel, text, page images; offers to read scans first); combines files (Home or Pages tab → Combine, or Combine files… on the empty screen: pick or drop PDFs and photos, see name, pages and size, reorder by drag or ↑/↓ buttons, remove; replaces the open document or goes after the current page) and has page tools (Pages tab and a ⋯ menu on each thumbnail, also right-click, the context-menu key or Shift+F10: Insert blank page Letter/A4/same size before or after, Duplicate with marks (copied fields renamed name_2), Replace picked pages with pages picked from another file in place (their marks dropped, undoable), Crop (drag a box, adjust, apply to this/picked/all pages; written as the media and crop box, marks outside hidden), Resize to Letter/A4 (scaled to fit, centred, marks, notes and fields scaled; stamps laid out on the new paper)), each one undo step; protects downloads (Convert → Protect: Protect… sets a password to open with show/hide and a strength hint, no printing / no copying / no editing with an owner password, AES-256 (V5/R6) via WebCrypto, no library; a lock badge in the top bar while downloads are protected; Remove protection asks for the file\'s password; opening a protected PDF asks for its password and says when it is wrong, decrypting R2-R6 (RC4 40/128, AES-128, AES-256) to an editable copy, and downloads keep its own protection unless removed; passwords and keys are never kept, a protected file is kept encrypted and asks again after a reload); Smart Tools tab only when `ai` is given (Summarise, Ask the document as a chat, Pull vehicle fields into an editable review form with an optional by-VIN match and Send of ticked fields only; each says what it sends, only the text with pending deletions and redactions left out, never the file; the first send per browser session confirms; no text offers Read scans first); photos (JPG/PNG) open as upright pages; marks ride with their page and are in Undo; the open document is kept in this browser and put back after a reload, with Recent files (Remove, Clear all) on the empty screen and a Close button (PH-227); needs OverlayProvider.', props: "workerSrc (pdf.js worker URL; Vite: import from 'pdfjs-dist/build/pdf.worker.min.mjs?url'), ocr ({workerPath, corePath, langPath}: URLs of tesseract.js's worker.min.js, a folder with tesseract-core*-lstm.wasm.js, and a folder with eng.traineddata.gz (best_int); omit for no reading), maxSize (200e6), maxPages (500), warnSize (100e6), title (small label before the file name), fill (take the container\'s full height; give the container a height), store (where work is kept: default pdfStore(storageKey) in IndexedDB; memoryPdfStore() or your own; false keeps nothing; create it once), storageKey (separate kept work per person, e.g. a staff id), ai (Smart Tools, PH-234: {label ('Claude'), maxChars (the app's text limit, said on the buttons), summarise(text, meta) -> string, ask(text, question, history [{role, text}], meta) -> string, extract(text, fields, meta) -> {vin, year, make, model, trim, mileage, owners, accidents, serviceRecords, titleBrand, note?}, target (name of where Send goes, e.g. 'AutoDealer'), match?(values) -> {car: {id, title, url, values} | null, writable: [keys], note}, send?({id, vin, fields}) -> {changed: [{key, label, from, to}]}}; meta = {pages, textPages, chars, file}; throw an Error with a plain message to show it), className" },
    { name: 'docText', also: ['pageTextFor', 'sendsLabel', 'VEHICLE_FIELDS'], does: 'The text PdfWorkbench\'s Smart Tools send (PH-234): pages [{lines, marks}] to "--- Page N ---" blocks, rows top to bottom, with letters under pending deletions and redactions left out and edited lines as edited; the "Sends the text of 8 pages (~12k characters) to Claude" line; and the vehicle fields Pull asks for.', props: 'docText(pages) -> {text, chars, pages, textPages}; pageTextFor(lines, marks) -> lines; sendsLabel({textPages, chars}, to); VEHICLE_FIELDS [{key, label, kind}]' },
    { name: 'buildPdf', also: ['splitPdf', 'zipFiles', 'pageCount', 'formFieldCount', 'replacePages'], does: 'pdf-lib writers behind the workbench, usable in Node: a new PDF from pages in order with their added rotation and marks (form fields kept working), one file per group, a stored zip, page and form-field counts.', props: 'buildPdf(sources Map id->bytes, pages [{key,src,index,rotate,marks}], {replace Map key->{jpeg,width,height}, forms Map src->{field: value}, lockForms, fieldValues {markId: value} for field marks, stamps {list, total, file, date, numbers Map key->page number}}) -> Uint8Array; splitPdf(sources, pages, groups, name) -> [{name,bytes}]; zipFiles(files) -> Uint8Array; pageCount(bytes); replacePages(bytes, Map index->{jpeg,width,height})' },
    { name: 'toDocx', also: ['toXlsx', 'toText'], does: 'Exports from lines ({text, x, y, size} per page): a .docx (paragraphs, column rows as tables, page breaks), a .xlsx (a sheet per page; amounts, percentages and dates as numbers, IDs and ZIPs kept as text) or plain text; written directly as zipped XML, no Office library.', props: 'toDocx(pages [{lines}]) -> Uint8Array; toXlsx(pages) -> Uint8Array; toText(pages) -> string' },
    { name: 'parseRanges', also: ['pagesFor', 'rotatePages', 'removePages', 'movePage', 'insertPages', 'selectedInOrder', 'baseName', 'pushHistory'], does: 'The pure page-list model: "1-3, 5" to 0-based groups (plain-English errors), pages for a source, rotate/remove/move/insert by key, picks in document order, file base name, capped undo stack.', props: 'parseRanges(text, count); pagesFor(src, count); rotatePages(pages, keys, ±90); movePage(pages, from, to); insertPages(pages, at, added)' },
    { name: 'encryptPdf', also: ['decryptPdf', 'newProtection', 'readProtection', 'permissionBits', 'restrictionsOf'], does: 'PDF Standard Security Handler written with WebCrypto, no library (PH-233), browser or Node: AES-256 (V5/R6) protection with a password to open and owner restrictions, and decryption of R2-R6 (RC4 40/128-bit, AES-128, AES-256) to a plain copy pdf-lib can edit; a decrypted file\'s state re-encrypts it with its own passwords. Wrong passwords throw code PASSWORD, other protection UNSUPPORTED.', props: 'newProtection({userPassword, ownerPassword, restrictions {print, copy, edit}}) -> state; encryptPdf(bytes, state) -> Uint8Array; decryptPdf(bytes, password) -> {bytes, lock: {R, method, restrictions, openPassword, as, state}|null}; readProtection(bytes) -> settings|null; permissionBits(restrictions) -> P; restrictionsOf(P)' },
    { name: 'pdfStore', also: ['memoryPdfStore'], does: 'Where PdfWorkbench keeps work between reloads (PH-227): pdfStore(storageKey) is IndexedDB (database mn-blocks-pdf or mn-blocks-pdf:<key>, no library); memoryPdfStore() is the same in memory for tests. Both hold Recent rows, work state (pages, marks, form values, OCR, stamps, view) and original file bytes; nothing expires.', props: 'list(); load(id); save(id, recent, state); saveView(id, view); saveBytes(id, src, bytes); remove(id); clear(); last(); setLast(id)' },
    { name: 'nextZoom', also: ['parsePageBox', 'ZOOM_STEPS', 'outlineItems'], does: 'The workbench\'s status bar and Bookmarks helpers: the next zoom step in or out (percent of an 8.5in page at 96 dpi), a typed page number to a clamped 0-based index (null if it is not one), and a pdf.js document\'s outline flattened to [{title, depth, index}] (named and explicit destinations; index null when it points nowhere).', props: 'nextZoom(percent, dir ±1); parsePageBox(text, count); outlineItems(pdfjsDoc)' },
    { name: 'scrollWindow', also: ['clampZoom', 'keptZoom', 'undoStep', 'redoStep', 'printPdf'], does: 'PdfWorkbench reading helpers (PH-228): which pages to draw for a scroll position and which page is current (the one showing most), a zoom percent kept in 50–400%, a kept zoom read back (fit, page or a percent), Undo/Redo stack steps over page lists, and printing PDF bytes from a hidden iframe of a blob URL (a new tab if blocked; URLs revoked).', props: 'scrollWindow(slots [{top,height}], top, height, overscan=1) -> {from,to,current}; clampZoom(n); keptZoom(z); undoStep(history, future, pages) / redoStep(...) -> {pages, history, future} | null; printPdf(bytes) -> Promise<printed|tab|blocked>' },
  ] },
  { title: 'File drive with share links', sub: '/drive', items: [
    { name: 'Drive', also: ['ShareDialog', 'driveShareUrl', 'SHARE_EXPIRY'], does: 'A whole private file drive on one page (promoted from AutoDealer Files): breadcrumb, search across every folder, New folder, Upload (button, drag anywhere onto it, or paste) with per-file progress, sortable table folders-first (name, added by / location, size, added; phones show size and date under the name), ⋯ menu per row (Preview, Download, Share link…, Rename, Move…, Move to trash), image/PDF preview, Trash with Restore and Delete forever; where you are lives in the URL (?folder=, ?trash=1) and a ?share=<token> link opens the shared folder or file (bad, expired or trashed links say why); ShareDialog makes links (never / 1 / 7 / 30 days), copies, lists and removes them; needs OverlayProvider.', props: "apiBase ('/api/drive'), client (driveClient or a fake), urlPrefix ('' : folder/trash/share params), appName (in the 'Only people signed in to …' note), shareUrl(token) (default driveShareUrl: this page + ?share=), onTitle(name | null) for the tab title, docEditor (MarkdownEditor, or a lazy wrapper: adds New doc, opens .md files in it at ?doc=<id> with autosave, version check, rename, Share link, Download, trash; plain text pasted onto the drive becomes a new doc with Undo; without it Drive never loads Tiptap), className" },
    { name: 'DriveDoc', also: ['docNameFromText', 'docTitleOf', 'docUnsupported'], does: 'The page Drive shows for one .md doc (used inside Drive; exported for apps that open a doc elsewhere); a file with tables, images, HTML or footnotes opens read-only with an Edit anyway link, so a save never silently drops them. docNameFromText makes a safe file name from pasted text; docTitleOf drops .md; docUnsupported(md) lists what the editor can\'t keep.', props: 'id, client, Editor, onBack(folderId), onShare({type,id,name}), onTitle, rootName, fromPaste' },
    { name: 'driveClient', does: 'fetch wrapper for driveRouter (list, folders, createFolder, updateFolder, deleteFolder, updateFile, deleteFile, trash, restore, purge, shares, share, revoke, openShare, downloadUrl, previewUrl, readText, saveText(id, text, version), createDoc(name, text, folderId)) plus upload(file, folderId, {onProgress}) as a raw-body XHR; errors carry .status (409 = doc changed elsewhere).', props: "(apiBase '/api/drive', {fetch, headers, XMLHttpRequest})" },
  ] },
  { title: 'Facebook Marketplace manager', sub: '/marketplace', items: [
    { name: 'MarketplaceManager', also: ['figuresLine', 'MARKETPLACE_FILTERS', 'ITEM_CONDITIONS', 'ITEM_STATUSES'], does: 'The whole Facebook Marketplace page (promoted from AutoDealer Marketplace and Project Hub FB items): every item and app subject (e.g. cars) with its Facebook state (Filling form, Filled — posted?, Posted, Update FB price, Take down on FB, Taken down) and figures (age, clicks, per day, Stale, Renew due); List on Facebook, Relist (a new post linked to the old one, which shows as "Older post still up" until taken down), Take down (marks sold, never deletes), Sync with Facebook (Your listings, then a tick-to-apply review of what each item page shows), Posted by hand, Renewed, typed-in numbers; search, kind, state, profile and owner filters; tick rows for bulk Take down on Facebook (one after another), FB price updated, Renewed, Taken down by hand; Facebook profiles (one per account; "Acting as" says which one this Chrome is signed in to; a linked profile refuses the wrong Facebook login); item form with ordered photos; needs OverlayProvider.', props: "client (marketplaceClient or a fake), apiBase ('/api/marketplace'), extension (fbExtension()), photos(urls) -> data URLs (photoData), beforeList(row) -> false | {description} | undefined (the app's own preview, e.g. AutoDealer's ad text), intro, profileKey ('mn-marketplace-profile', localStorage), onLoaded(data), className" },
    { name: 'marketplaceClient', does: 'fetch wrapper for marketplaceRouter (list, addItem, saveItem, removeItem, uploadPhoto, photoUrl, profiles, addProfile, saveProfile, removeProfile, startListing, relist, finishRun, markPosted, markRemoved, markRenewed, recordManual, startTakedown, saveStats, history, bulk, sync, fbPage, savePulled, saveJobLog); errors carry .status.', props: "(apiBase '/api/marketplace', {fetch, headers, onUnauthorized})" },
    { name: 'fbExtension', also: ['photoData', 'olderThan', 'PROJECT_HUB_EXTENSION_ID', 'FB_EXTENSION_MIN', 'FB_DETAILS_MIN', 'MAX_SENT_PHOTO_BYTES'], does: 'The page-to-extension channel (chrome.runtime.sendMessage to the pinned id): send(message, ms) with install / lost-touch / timeout messages, version(min) -> {version, account} (account = the Facebook login the extension sees, when it can tell), last; photoData downloads photos with the page\'s cookie and hands them over as data: URLs (30 MB cap).', props: "({id, name ('Project Hub extension'), minVersion ('0.18.0'), win})" },
    { name: 'listJob', also: ['takeDownJob', 'takeDownManyJob', 'syncJob', 'checkAccount', 'fillLog', 'buildReview', 'reviewRows'], does: 'The Facebook jobs with their bookkeeping, for an app that builds its own screen: list/relist (opens the run, fills, closes it filled/error/cancelled), take down (records only what Facebook shows sold), bulk take down, sync (as the acting profile, then reads each live item page); checkAccount(profile, account) -> {error | note}; buildReview(items, reads) for the sync review.', props: '(target | listing | listings, {api, ext, photos, profile, profiles, cancelled, say})' },
  ] },
  { title: 'Q&A board (needs the editor peers)', sub: '/qa', items: [
    { name: 'QaBoard', also: ['QA_SORT_ITEMS'], does: 'A whole Stack Overflow-style board on one route: question list (Active / Newest / Votes / Unanswered, tag filter, search, pages), ask form, and question page with votes, accepted answer pinned first, answers, comments, edit/delete for owners and moderators, close/reopen for moderators; view and filters live in the URL (?qa=12, ?qa=ask, qaSort, qaTag, qaQ, qaPage) and Back returns to the list; needs OverlayProvider; the editor loads only when someone writes; post bodies are cleaned again in the browser (RichText clean).', props: "apiBase ('/api/qa'), client (qaClient or a fake), title, subtitle, urlKey ('qa'), onSignIn (shows Sign in to ask/answer when signed out), askLabel" },
    { name: 'QuestionList', also: ['TagList', 'Ago', 'timeAgo'], does: 'The board\'s question rows (votes, answers green when one is accepted, views, title, excerpt, tags, author, time; stacks on phones) with loading, empty, filtered and error states; TagList shows tags (buttons with onTag); Ago / timeAgo are the main package\'s, re-exported here.', props: 'items, loading, error, onRetry, onOpen(q), onTag(tag), hrefFor(q), query (highlights), filtered, onClearFilters, empty' },
    { name: 'VoteButtons', does: 'Up / score / down; clicking your current vote takes it back; aria-pressed buttons, score announced.', props: 'score, value -1|0|1, onVote(next), disabled, disabledReason (tooltip), label' },
    { name: 'TagInput', also: ['normalizeTag', 'QA_TAG_MAX'], does: 'Tag chips plus a text field: Enter, comma or Tab adds, ↑ ↓ pick a suggestion, Backspace removes the last; tags lowercased with spaces as dashes (normalizeTag, same rule as the server).', props: 'value [], onChange(tags), suggestions [string | {tag,count}], max (5), placeholder, id, invalid' },
    { name: 'qaClient', does: 'fetch wrapper for qaRouter (list, tags, me, get, ask, update, remove, answer, updateAnswer, removeAnswer, accept, vote, comment, removeComment); errors carry .status and .errors.', props: "(apiBase '/api/qa', {fetch, headers})" },
  ] },
  { title: 'Server: auth', sub: '/server', items: [
    { name: 'createAuth', does: 'Express sign-in: password, Google, email code, reset, sign-up, idle/hard timeouts, roles.', props: '{secret (32+), users, codeStore, mailer, brand, google:{clientId}, password (false = Google-only), rateLimitKey (req→client id), signup, idleMinutes 30, maxHours 8} -> {router, requireAuth, optionalAuth, requireRole, readSession, startSession}' },
    { name: 'pgStores', also: ['authSchemaSql'], does: 'Postgres user and code stores, plus the idempotent CREATE TABLE SQL.', props: '(pool, {users, codes}) -> {userStore, codeStore}' },
    { name: 'memoryUserStore', does: 'In-memory users for tests and prototypes.', props: '(users[])' },
    { name: 'createCodes', also: ['memoryCodeStore'], does: 'One-time 6-digit codes: 10 min, 5 tries, 3 per 15 min, HMAC stored.', props: '(store, secret) -> {issue, verify}' },
    { name: 'hashPassword', does: 'bcrypt hash (cost 12) for seeding users.', props: '(password)' },
    { name: 'makeGoogleVerifier', does: 'Verify a Google ID token against Google\'s keys.', props: '(clientId)' },
  ] },
  { title: 'Server: email', sub: '/server', items: [
    { name: 'createMailer', does: 'SMTP sender; prints to the console in dev when no host is set.', props: '{host, port, user, pass, from} or {getConfig} (SMTP_* env default) -> {send, sendQuietly, verify}' },
    { name: 'renderEmail', does: 'Branded HTML + text email from parts.', props: '{brand, subject, title, preheader, paragraphs, code, button, rows, footnote}' },
    { name: 'loginCodeEmail', does: 'Sign-in code email.', props: '{brand, code, minutes}' },
    { name: 'passwordChangedEmail', does: 'Password-changed notice.', props: '{brand, when}' },
    { name: 'inviteEmail', does: 'Invitation with a link.', props: '{brand, inviter, url}' },
    { name: 'notificationEmail', does: 'Alert email with a table of rows (new lead, etc.).', props: '{brand, title, intro, rows [[k,v]], button, footnote}' },
  ] },
  { title: 'Server: limits', sub: '/server', items: [
    { name: 'createLimiter', does: 'express-rate-limit factory; one counter per call.', props: '{minutes 15, limit, message, store}' },
    { name: 'createFormLimiter', does: 'Public form posts: 5 per 15 min.', props: 'same as createLimiter' },
    { name: 'createCostLimiter', does: 'Endpoints that cost money per call: 20 per hour.', props: 'same as createLimiter' },
  ] },
  { title: 'Server: changelog', sub: '/server', items: [
    { name: 'readChangelog', also: ['CHANGELOG_ID', 'CHANGELOG_IMAGE'], does: 'Reads changelog/<id>/entry.json folders into one list for Changelog: id = folder, images become "<id>/before-1.jpg", broken folders and missing images skipped.', props: '(dir, {commits}) — commits from changelogCommits fill links.commit' },
    { name: 'changelogCommits', does: 'The commit that added each changelog/<id>/entry.json ({id: hash}); {} without git, so run it at deploy and ship the result.', props: '(repoDir, {dir "changelog"})' },
  ] },
  { title: 'Server: rich text (needs sanitize-html)', sub: '/server/richtext', items: [
    { name: 'sanitizeRich', also: ['NOTE_TAGS', 'EDITOR_TAGS'], does: 'Cleans editor HTML on the server before it is stored: allowlisted tags only, links http/https/mailto/tel with rel=noopener, script/style text dropped, <div>/<b>/<i> become <p>/<strong>/<em>; needs the optional peer sanitize-html.', props: "(value, {tags EDITOR_TAGS | NOTE_TAGS | [...], plainText 'html' | 'keep' (no tags: stored as typed)}); null stays null" },
    { name: 'cleanRich', also: ['MAX_RICH_LENGTH'], does: 'sanitizeRich for a column where no note is NULL: blank ("", "<p></p>", "&nbsp;") becomes null, else cleaned and trimmed, with a length check.', props: '(value, {tags, plainText, maxLength 20000}) -> {value, tooLong}' },
    { name: 'isBlankRich', also: ['richToPlain', 'looksLikeHtml', 'HTML_TAG'], does: 'Server names for the editor value helpers: blank check, one-line plain text, and the "is this HTML or plain text" test RichText/toRichHtml use.', props: '(html)' },
  ] },
  { title: 'Server: file drive', sub: '/server/drive', items: [
    { name: 'driveRouter', also: ['purgeDriveTrash', 'cleanDriveName', 'isDriveDoc', 'DRIVE_PREVIEWABLE', 'DRIVE_LIMITS'], does: 'Express router for Drive (mount behind the gate for people who may see every file, e.g. requireAuth + an admin check: no per-file permissions, a share link is a pointer, not access control; parses its own JSON; refuses with 401 when user(req) is empty): folder tree, raw-body upload streamed to filesDir under a random name (size cap enforced while streaming), rename/move with cycle check, 30-day trash with restore (to the root when the parent is gone) and purge (bytes too), download always as an attachment, preview inline only for images and PDF with a CSP sandbox, share links (192-bit token, optional expiry, revoke; open only to signed-in people; stop working when the item is trashed). purgeDriveTrash hard-deletes expired trash (run on boot). Docs: GET/PUT /files/:id/text read and save a live .md file as UTF-8 (2 MB, written to a temp file then renamed; version = the bytes\' mtime, a stale save is 409, one save per doc at a time; the body is raw text with X-Doc-Version so an app-wide express.json limit doesn\'t apply; purgeDriveTrash also removes stale .tmp files); isDriveDoc(name) is the .md test.', props: "{store, filesDir, user (req) => name (req.user name/email; AutoDealer: req => req.admin?.username), maxBytes 50 MB, retentionDays 30, rootName 'My Drive', onError}; purgeDriveTrash({store, filesDir, retentionDays})" },
    { name: 'pgDriveStore', also: ['driveSchemaSql', 'sqliteDriveStore', 'driveSqliteSchemaSql', 'memoryDriveStore'], does: 'Stores for driveRouter: Postgres (tables drive_folders, drive_files, drive_shares by default, the names AutoDealer already uses; prefix or tables to rename; idempotent CREATE SQL), SQLite on a better-sqlite3 Database (creates its tables) and in-memory for tests and demos.', props: "(pool, {prefix 'drive_', tables {folders, files, shares}}); driveSchemaSql(opts); sqliteDriveStore(db, opts); memoryDriveStore({now})" },
  ] },
  { title: 'Server: Facebook Marketplace', sub: '/server/marketplace', items: [
    { name: 'marketplaceRouter', also: ['marketplaceEngine', 'formatItem', 'MARKETPLACE_LIMITS'], does: 'Express router for MarketplaceManager (mount behind the app sign-in; parses its own JSON): items with photos (raw-body upload, uuid names, served only by that shape), app subjects (subjects: {kind: {label, plural, list, get, listing(subject, {description}), fit}}), runs (POST /runs opens a running row; PATCH run closes it), posted / removed / renewed / manual / relist / takedown info / typed-in stats / history; GET / gives each row `posts` (one current listing per profile: a thing live on two profiles is two posts, and the other profile\'s take-down or price fix is flagged), bulk {removed|renewed|price}, Facebook profiles (unique names, hidden instead of removed once they have listings; PATCH /listings/:id/profile assigns one; works on AutoDealer\'s fb_profiles via tables.profiles), PATCH /listings/:id/published (a link read after Publish, once), POST /sync (parses Your listings, matches by Facebook item id on any profile, then by name within the syncing profile (with none, a thing posted on several profiles is left unmatched), records hand-made posts, follows price, renewals and Sold, adopts unowned listings, reports cards that belong to another profile, keeps the post the person kept when a card carries two ids; addUnmatched makes new items), POST /capture/page (a read listing page, tokens blanked), item page details (blanks only, or overwrite; photos only from Facebook hosts), job logs and sync captures in debugDir. marketplaceEngine is the same without Express.', props: "{store, photosDir, subjects, owners ([] or e.g. ['dealership','personal']), allowImage(src) (app photo links), itemListing(item, fields), addUnmatched (false), followItemPrice (false: Facebook's price never overwrites an item's), itemLabel ({label:'Item', plural:'Items'}), user(req), debugDir, syncGuard (middleware for sync and profile writes), fetch, now, onError}" },
    { name: 'pgMarketplaceStore', also: ['marketplaceSchemaSql', 'sqliteMarketplaceStore', 'marketplaceSqliteSchemaSql', 'memoryMarketplaceStore'], does: 'Stores for marketplaceRouter: Postgres (marketplace_items, _listings, _listing_events, _listing_stats, _profiles by default, the names AutoDealer already uses; idempotent SQL that only adds profiles, profile_id, relist_of and a column per kind to existing tables), SQLite on better-sqlite3 (creates its tables) and in-memory for tests and demos.', props: "(pool, {prefix 'marketplace_', tables, subjects {kind: column} ({item: 'item_id'}; AutoDealer adds vehicle: 'vehicle_id'), now}); marketplaceSchemaSql(opts); sqliteMarketplaceStore(db, opts); memoryMarketplaceStore({now})" },
    { name: 'listingState', also: ['currentListings', 'listingsByProfile', 'scrubPageData', 'MAX_PAGE_BLOB', 'listingMetrics', 'matchCard', 'carFit', 'titleFit', 'sameTitle', 'parseSellingText', 'parseListedOn', 'attachItemIds', 'cleanCards', 'cleanManualStats', 'cleanItem', 'cleanPrice', 'cleanListingUrl', 'cleanProfile', 'cleanPulled', 'conditionFrom', 'pulledNotes', 'isFbImageUrl', 'fbItemId', 'fbItemPageUrl', 'itemSoldAt', 'buildItemListing', 'unmatchedFromLatestSync', 'statsForListing', 'eventsForListing', 'activeOnFb', 'isLive', 'RUN_STATUSES', 'RUN_ENDS', 'ITEM_STATUSES', 'ITEM_CONDITIONS', 'MAX_PHOTOS', 'EVENT_KINDS', 'STALE_DAYS', 'STALE_CLICKS_PER_DAY', 'RENEW_DAYS', 'PHOTO_NAME'], does: 'The pure marketplace rules (no Node): which listing speaks for a thing (a live post beats a newer run), its state, its figures from events and counter snapshots (days live, clicks per day, 7-day and since-price deltas, stale, renew due, days to sell), reading Facebook\'s Your listings text, matching cards to listings and subjects, and input cleaning.', props: 'listingState(listing, subject); currentListings(rows, kind); listingMetrics({listing, events, stats, subject, now, history}); matchCard(card, {listings, kinds: [{kind, subjects, fit}]})' },
  ] },
  { title: 'Server: Q&A board (needs sanitize-html, express-rate-limit)', sub: '/server/qa', items: [
    { name: 'qaRouter', also: ['QA_SORTS', 'QA_LIMITS', 'normalizeTag'], does: 'Express router for QaBoard (mount after express.json(), behind requireAuth or optionalAuth): questions, answers, ±1 votes (one per person, none on your own post), accepted answer (asker only), plain-text comments, tags, sort/tag (any ticked)/search/pages, GET /me; authors edit/delete their own, moderators any and close/reopen; a question with answers is deleted only by a moderator; bodies cleaned with cleanRich; writes rate-limited per person and per kind (posts, votes, comments; signed-out callers get 401 first); author names never fall back to the email; 400s carry {errors: {field}}.', props: "{store, user (req) => {id, name}, moderator (req) => bool, moderatorRoles ['admin'], board ('main' | req => name), limits {posts 20, votes 60, comments 30} per 15 min, rateLimitKey (req => client id behind a proxy), limiter (one middleware for all, or false), onEvent(type 'question'|'answer'|'comment'|'accept', data, req), onError}" },
    { name: 'pgQaStore', also: ['qaSchemaSql', 'sqliteQaStore', 'qaSqliteSchemaSql', 'memoryQaStore'], does: 'Stores for qaRouter: Postgres (questions, answers, comments, votes, views tables with a configurable prefix; tags as text[] with a GIN index, full-text search; plus the idempotent CREATE TABLE SQL), SQLite on a better-sqlite3 Database (creates its tables itself; tags as JSON, word search; turn on foreign_keys) and in-memory for tests and demos.', props: "(pool, {prefix 'qa_'}); qaSchemaSql({prefix}); sqliteQaStore(db, {prefix, now}); memoryQaStore({now})" },
  ] },
  { title: 'Server: saved UI choices', sub: '/server', items: [
    { name: 'uiPrefsRouter', also: ['UI_PREF_KEY'], does: 'Express router (mount after express.json()) for saved screen choices per signed-in person (the server half of useSavedPref, useSavedFilters, useColumnOrder): GET /:key -> {key, value}, PUT /:key {value} (null deletes); 401 without a user, 400 bad key, 413 too large.', props: '{store {get(userId,key), set(userId,key,value)}, userId (req) => req.user?.id, keyPattern, maxBytes 16 KB, objectsOnly, onError}' },
    { name: 'pgUiPrefStore', also: ['uiPrefSchemaSql', 'memoryUiPrefStore'], does: 'Stores for uiPrefsRouter: Postgres (one JSONB row per person and key, plus the idempotent CREATE TABLE) and in-memory for tests; an app with its own table passes {get, set} instead.', props: "(pool, {table 'ui_prefs'}); uiPrefSchemaSql({table})" },
  ] },
  { title: 'Server: browser (needs playwright-core; Mac jobs only)', sub: '/browser', items: [
    { name: 'withPage', does: 'Opens a NEW tab in the already-running, already-logged-in automation Chrome, goes to url, runs fn(page), always closes the tab and disconnects (Chrome and the user\'s tabs are never touched); returns fn\'s result.', props: '(url, fn(page), {port 9222, host, timeoutMs, waitUntil, navTimeoutMs})' },
    { name: 'connectChrome', does: 'Connects Playwright to the running Chrome over CDP (chromium.connectOverCDP); clear errors for a missing playwright-core and for Chrome not running with remote debugging. browser.close() only disconnects.', props: '({port 9222, host \'127.0.0.1\', timeoutMs}) -> {browser, context}' },
    { name: 'downloadText', does: 'Waits for the download a trigger starts (e.g. clicking Export) and returns its text.', props: '(page, trigger(page), {timeoutMs}) -> {fileName, text}' },
    { name: 'needsLogin', does: 'True when the page is a sign-in page (URL contains login/signin/sign-in, or a password field), so a job reports "log in to the automation profile" instead of scraping it.', props: '(page, {urlIncludes})' },
    { name: 'chromeCommand', also: ['chromeArgs', 'DEFAULT_PORT', 'DEFAULT_PROFILE_DIR'], does: 'The command to start the automation Chrome (dedicated profile, debug port bound to 127.0.0.1; Chrome 136+ ignores the port on the default profile); chromeArgs gives {command, args}.', props: '({port 9222, profileDir \'~/ChromeAutomation\', chromePath})' },
  ] },
  { title: 'Server: contact-form spam checks (no deps)', sub: '/server/spam', items: [
    { name: 'spamCheck', also: ['botReason', 'contentReason', 'SPAM_MAYBE_HUMAN'], does: 'Every check in order: bots (filled honeypot, no time-to-fill value, under minMs) then content (fake 555-01xx phone, off-site link, sales pitch); returns the reason and the phrase groups the message hit, or null. The app decides what a hit does (keep as spam, skip alerts, show a fix-it page).', props: '({honeypot, elapsedMs, name, phone, message}, {minMs 3000, allowHosts [], phrases}) -> {reason honeypot|no-timing|too-fast|fake-phone|link|sales-pitch, groups} | null' },
    { name: 'isSalesPitch', also: ['pitchGroups', 'SPAM_PHRASES'], does: 'Vendor-pitch check on message wording: at least 2 different phrase groups (call, opt-out, money, marketing, ai, target, partner, intro), one of them strong. The list is server/spamPhrases.json, PCRE-compatible so PHP sites read the same file.', props: '(text, {phrases}) -> bool; pitchGroups(text) -> [group]' },
    { name: 'hasLink', also: ['isFakePhone'], does: 'Link check (http(s)://, www., [url, <a ) that lets links to your own hosts and their subdomains through; isFakePhone flags the fictional 555-0100..0199 range in any format.', props: '(text, {allowHosts []}); isFakePhone(phone)' },
  ] },
  { title: 'Server: debug captures (no deps)', sub: '/server/capture', items: [
    { name: 'saveCapture', also: ['readCapture', 'listCaptures', 'redactCapture', 'CAPTURE_KEEP', 'CAPTURE_MAX_BYTES', 'CAPTURE_REDACTED'], does: 'Keeps exactly what an outside source sent (a page an extension read, an API reply, a job log) as <dir>/<name>-<time>.json, newest `keep` only, secret-looking keys blanked, cut to maxBytes; never throws. readCapture gets it back for a replay test, so a failed run is debugged from real input instead of re-run by hand.', props: "(dir, name a-z0-9-, data, {keep 5, maxBytes 2 MB}) -> path | null; readCapture(dir, name, {index 0}) -> {at, name, data, truncated?} | null" },
  ] },
  { title: 'Server: siteapi (any website to an API; no deps, captureHar needs playwright-core)', sub: '/siteapi', items: [
    { name: 'siteFetch', also: ['SiteApiError'], does: 'Polite JSON client for one site\'s internal API: one request at a time with minGap between, cookie/token from ~/.config/siteapi/<site>.env, SiteApiError with .expired on 401/403 or an HTML page (logged out, bot wall).', props: '({base, site, minGap 1000, headers (object or (env) => object), timeoutMs, env}) -> {get(path, params), post(path, body, params), call(method, path, {params, body, headers}), env}' },
    { name: 'readSiteEnv', also: ['siteEnvPath'], does: 'A site\'s secrets: KEY=value lines from ~/.config/siteapi/<site>.env, with <SITE>_KEY env vars on top.', props: '(site, {home, env})' },
    { name: 'analyzeHar', also: ['normPath', 'jsonShape'], does: 'Ranks the JSON endpoints in a HAR by how likely they hold the page\'s data (text you saw on the page wins), groups ids/VINs into {id}, labels GraphQL ops, skips analytics and static files, and reports JSON embedded in HTML (__NEXT_DATA__, ld+json).', props: '(har, {find [], allHosts}) -> {pageHost, endpoints [{n, endpoint, status, queryKeys, authHeaders, found, shape, sample, request}], embedded}' },
    { name: 'probeRequest', does: 'Replays a captured request with fewer headers (none, browser, + cookies, full) and names the least that still returns JSON.', props: '(request, {fetch}) -> {levels, minimum, extraHeaders}' },
    { name: 'captureHar', does: 'Records a page\'s traffic (requests + JSON/HTML bodies) as a HAR: in a new tab of the signed-in automation Chrome (chrome: true, tab closed after) or a fresh installed-Chrome launch; browseMs keeps it open for a person to log in or click.', props: '(url, {chrome, headed, browseMs, waitMs, scroll, port})' },
  ] },
  { title: 'Server: crypto', sub: '/server', items: [
    { name: 'encrypt', also: ['decrypt'], does: 'AES-256-GCM for small stored secrets, keyed from an existing secret.', props: '(text, secret, salt)' },
  ] },
  { title: 'Desktop apps: auto update (Electron main, no other deps)', sub: '/desktop-update', items: [
    { name: 'createUpdater', also: ['UPDATE_MODES'], does: 'Checks the app\'s GitHub Releases (private repos with a read-only token), downloads in the background (size + sha256 checked) and installs: Windows runs the NSIS installer silently, macOS swaps the .app from the release .zip after quit (works unsigned; no Squirrel). Modes auto (install on quit, or Restart now) / notify / off; checks 15s after start and every 6h. From CommonJS: `await import(\'@mn/blocks/desktop-update\')`.', props: '({app, repo \'owner/name\', getToken, getMode () => auto|notify|off, onState({status idle|checking|up-to-date|available|downloading|ready|error, current, latest, notes, url, progress, canInstall, error, errorCode}), intervalHours (6), log}) -> {start, stop, check({manual}), download, install({relaunch}), state}' },
    { name: 'tokenStore', does: 'Keeps the GitHub token encrypted with Electron safeStorage in one file (mode 600).', props: '({safeStorage, file}) -> {get, set(token) (\'\' removes), has, encrypted() (false: OS has no encryption, stored as plain text)}' },
    { name: 'pickAsset', also: ['appBundlePath', 'SWAP_SCRIPT'], does: 'Which release file fits this computer (.exe on Windows, .zip on macOS, by arch); the running .app path; the swap script.', props: '(assets, {platform, arch})' },
    { name: 'compareVersions', also: ['isNewer'], does: 'Semver-ish compare; "v1.10.0" > "1.9.3", pre-releases sort first.', props: '(a, b) -> -1|0|1' },
  ] },
  { title: 'Chrome extensions: self update (service worker)', sub: '/ext-update', items: [
    { name: 'startExtUpdate', also: ['checkExtUpdate', 'diskVersion', 'EXT_UPDATE_KEY', 'EXT_UPDATE_ALARM'], does: 'For unpacked extensions kept current by ops/ext-update.sh: when manifest.json on disk is newer than the running version, reloads the extension (auto) or shows a ↑ badge (notify). Call once at the top of a module service worker; uses chrome.alarms when allowed.', props: '({mode auto|notify|off or () => mode, intervalMinutes (30), chrome, fetch}) -> {check, first}' },
    { name: 'extUpdateStatus', also: ['applyExtUpdate', 'compareVersions'], does: 'For the popup: the waiting update ({current, version} or null) and the Update now action (reload).', props: '({chrome})' },
  ] },
];

// Shell scripts under ops/: not imports, so listed by hand. Each file must exist.
const OPS = [
  { file: 'ops/backup.sh', does: 'Nightly VPS backup: Postgres dump + files + folders in one restic snapshot, encrypted to Google Drive via rclone, healthchecks.io pings, retries, keep rules that really delete, weekly restore test into a scratch database, local copies.', use: 'deploy copies it to the VPS; cron runs `backup.sh <config>` (config keys in the header: NAME, RESTIC_REPOSITORY, RESTIC_PASSWORD_FILE, HC_PING_URL, DB_CONTAINER, DB_FORMAT, DB_FILE, DB_CHECK_TABLE, RESTORE_TEST_TABLES, COPY_FILES, BACKUP_PATHS, KEEP_*); `RESTORE_TEST=1` runs the restore test now' },
  { file: 'ops/automation-chrome.sh', does: 'Starts the dedicated automation Chrome (profile ~/ChromeAutomation, debug port bound to 127.0.0.1); idempotent: exits 0 if the port already answers and is this profile (DevToolsActivePort matches), 1 if another Chrome has the port; on macOS starts Chrome with `open -na` so it survives a launchd job exiting.', use: 'run `ops/automation-chrome.sh` (env PORT, PROFILE_DIR, CHROME) from launchd or by hand; sign in to your sites in that window once; jobs then use @mn/blocks/browser' },
  { file: 'ops/automation-chrome.ps1', does: 'Windows twin of automation-chrome.sh (same checks, Program Files or per-user Chrome).', use: '`powershell -File automation-chrome.ps1 [-Port 9222] [-ProfileDir C:\\path]`' },
  { file: 'ops/desktop-release.mjs', does: 'Releases an Electron app for desktop-update (run on the Mac): checks a clean, up-to-date tree, sets the version, builds macOS dmg + zip and Windows NSIS (npm run dist:win if present), commits "Release X", tags vX, pushes, and `gh release create` with the files; a failed build commits nothing, a failed push undoes the local commit and tag.', use: '`node node_modules/@mn/blocks/ops/desktop-release.mjs <patch|minor|major|x.y.z> [--notes-file f | --notes "..."] [--mac] [--win] [--draft] [--dry-run]` from the app folder' },
  { file: 'ops/apps.mjs', does: 'Installs and updates Michael\'s own apps on this computer from ops/apps.json: electron-release apps from their latest GitHub release (macOS .zip swapped into /Applications after a sha256 check, reopened if it was running; Windows NSIS .exe run silently), script-repo apps cloned or pulled (--ff-only, never with local changes) into ~/apps or C:\\apps and then their per-OS hook (.sh / .ps1) run; install = missing or behind, update = installed and behind, --force anyway; all GitHub access through gh; --json for apps (Project Hub\'s Apps page).', use: '`node ops/apps.mjs status|install|update [name|all] [--json [--progress]] [--force] [--manifest f] [--apps-dir d]` (--progress: steps to stderr with --json, for a live UI like AppShelf); add an app = one entry in ops/apps.json (name, kind, repo, product or branch + hook {darwin, win32}, platforms, folder when the apps-folder name differs); hooks run with no terminal and must never prompt' },
  { file: 'ops/ext-update.sh', does: 'Keeps unpacked Chrome/Edge extensions current: for each line `<name> <git url> <branch> <folder|.> [build command]` in ~/.config/mn-ext-update/extensions, shallow-fetches the branch and copies the folder (with a build command: runs it first and copies its output folder) to ~/.mn-extensions/<name> when manifest.json "version" changed (your git login, so private repos work); `install` schedules it every 30 min (launchd / Task Scheduler), one run at a time; a build adds the nvm/fnm/Volta/mise/asdf default node when PATH has none (launchd), log in ~/.mn-extensions/.bin/ext-update.log.', use: '`ops/ext-update.sh run|install|uninstall|list [config]`; load ~/.mn-extensions/<name> once with Load unpacked (keep "key" in the manifest), then startExtUpdate reloads it on each new version' },
  { file: 'ops/changelog-shot.mjs', does: 'Before/after screenshots for a changelog entry: signs in to the LOCAL app (refuses any other address), opens each page at 1280px (and 390px with --phone), saves <name>-N.jpg (JPEG q80) and writes them into <out>/entry.json shots.', use: '`node node_modules/@mn/blocks/ops/changelog-shot.mjs --base http://localhost:5173 --out changelog/<id> --name before|after [--login \'POST /api/auth/dev-login {"role":"admin"}\'] [--phone] [--hide <css>] [--wait <css>] [--full] /page ...`; needs Playwright in the app' },
  { file: 'ops/siteapi.mjs', does: 'Find a website\'s internal JSON API: capture traffic (fresh browser, or --chrome for the signed-in automation Chrome), rank the endpoints, probe the least auth each needs; files in ~/.config/siteapi/out/<site>/ (outside every repo, they hold cookies). Used by the /siteapi skill.', use: '`node ops/siteapi.mjs capture <url> --site <name> [--chrome] [--browse 120]`, `analyze <site> [--find text]...`, `probe <site> <n>`' },
];
for (const o of OPS) {
  try { readFileSync(join(ROOT, o.file)); } catch { console.error(`catalog: ${o.file} is listed in OPS but missing`); process.exit(1); }
}

// ---- read the real exports ----------------------------------------------

function exportsOf(file, seen = new Set()) {
  const path = join(ROOT, file);
  if (seen.has(path)) return [];
  seen.add(path);
  const src = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const names = [];
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name && name !== 'default') names.push(name);
    }
  }
  for (const m of src.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
    names.push(...exportsOf(join(dirname(file), m[1]), seen));
  }
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:const|let|function|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.push(m[1]);
  }
  return [...new Set(names)];
}

const errors = [];
const exported = Object.fromEntries(ENTRIES.map((e) => [e.sub, exportsOf(e.file)]));

const named = new Set(AREAS.flatMap((a) => a.items.flatMap((i) => (i.icons ? [] : [i.name, ...(i.also || [])]))));
const iconNames = (sub) => exported[sub].filter((n) => /Icon$/.test(n) && !named.has(n));
const namesOf = (item, sub) => (item.icons ? iconNames(sub) : [item.name, ...(item.also || [])]);

const described = Object.fromEntries(ENTRIES.filter((e) => !e.subsetOf).map((e) => [e.sub, new Set()]));
for (const area of AREAS) {
  for (const item of area.items) {
    if (!item.does) errors.push(`${item.name}: no description`);
    for (const n of namesOf(item, area.sub)) {
      if (!exported[area.sub]?.includes(n)) errors.push(`${n}: described under "${area.title}" but not exported from ${PKG}${area.sub}`);
      described[area.sub].add(n);
    }
  }
}
for (const e of ENTRIES) {
  const pool = described[e.subsetOf ?? e.sub];
  for (const n of exported[e.sub]) {
    if (!pool.has(n)) errors.push(`${PKG}${e.sub} exports ${n} with no description: add it to AREAS in scripts/catalog.mjs`);
  }
}
if (errors.length) {
  console.error(`catalog: ${errors.length} problem(s)\n  ${errors.join('\n  ')}`);
  process.exit(1);
}

// ---- write -----------------------------------------------------------------

const line = (item, sub) => {
  const names = namesOf(item, sub);
  const shown = item.icons ? `Icons (${names.map((n) => n.replace(/Icon$/, '')).join(', ')})` : item.name;
  const extra = item.icons || !item.also ? '' : ` (+ ${item.also.join(', ')})`;
  const imp = item.icons ? `import { PlusIcon } from '${PKG}${sub}'` : `import { ${names.join(', ')} } from '${PKG}${sub}'`;
  const props = item.props ? ` Props: ${item.props}.` : '';
  return `- **${shown}**${extra}: ${item.does}${props} \`${imp}\``;
};

const install = REPO ? `github:${REPO}#v${pkg.version}` : `${PKG}@${pkg.version}`;
const out = [
  `# Blocks catalog (\`${PKG}\` v${pkg.version})`,
  '',
  '<!-- Generated by `npm run catalog` from scripts/catalog.mjs. Do not edit by hand. -->',
  '',
  'Every exported piece, one line each. Read this instead of the source; use a block',
  'before writing your own. Missing an option? Add it to the block here, never fork it into an app.',
  '',
  '## How apps use it',
  '',
  `- **Install (client):** \`npm install "${PKG}@${install}"\`. A client-only app needs nothing else.`,
  `- **Server pieces** (\`${PKG}/server\`, \`${PKG}/email\`): the app also installs \`jose bcryptjs express-rate-limit nodemailer\` (optional peers); \`${PKG}/server/richtext\` needs \`sanitize-html\` instead; \`${PKG}/server/drive\` and \`${PKG}/server/marketplace\` need only \`express\` (plus \`better-sqlite3\` or \`pg\`); \`${PKG}/server/qa\` needs \`sanitize-html express-rate-limit\` (plus \`better-sqlite3\` or \`pg\`, which the app already has); \`${PKG}/browser\` needs \`playwright-core\`.`,
  `- **Editor** (\`${PKG}/editor\`): the app also installs \`@tiptap/react @tiptap/pm @tiptap/starter-kit\`; \`${PKG}/editor/markdown\` (MarkdownEditor, Drive docs) also \`@tiptap/markdown @tiptap/extension-list\`.`,
  `- **PDF** (\`${PKG}/pdf\`): the app also installs \`pdfjs-dist pdf-lib fflate\` and passes the pdf.js worker URL as \`workerSrc\`; for reading scans also \`tesseract.js @tesseract.js-data/eng\`, hosting the worker, the three \`*-lstm.wasm.js\` cores and \`4.0.0_best_int/eng.traineddata.gz\`, passed as \`ocr\`.`,
  `- **CSS:** \`import '${PKG}/kit.css'\` once (brings tokens.css), before the app's own CSS. With Tailwind, put it in the components layer (\`@import "${PKG}/kit.css" layer(components);\`) so utilities passed as \`className\` win. The editor imports its own \`editor.css\`. Optional \`import '${PKG}/premium.css'\` right after kit.css (same layer) switches to the premium look: blue accent, cool greys, system font, true-black dark.`,
  '- **Wrap** the app in `<OverlayProvider>` (confirm, alert, toasts); add `class="mk-root"` to `<body>` for base font and colours (optional).',
  '- **Theme:** override tokens after the import, e.g. `:root { --mk-primary: #0f766e; --mk-primary-hover: #115e59; }`; set the same tokens in the dark blocks too. Never edit kit CSS; classes stay `mk-*`.',
  '- **Dark mode** follows the OS; force with `<html data-theme="light|dark">` or `useTheme()`.',
  '',
];
for (const e of ENTRIES) {
  const areas = AREAS.filter((a) => a.sub === e.sub);
  if (e.subsetOf) {
    out.push(`**\`${PKG}${e.sub}\`**: ${e.note}`, '');
    continue;
  }
  out.push(`## \`${PKG}${e.sub}\``, '');
  for (const a of areas) {
    out.push(`### ${a.title}`, '');
    for (const item of a.items) out.push(line(item, a.sub));
    out.push('');
  }
}
out.push('## Ops scripts (`node_modules/' + PKG + '/ops/`)', '');
for (const o of OPS) out.push(`- **${o.file.replace(/^ops\//, '')}**: ${o.does} Use: ${o.use}.`);
out.push('');
const text = out.join('\n').replace(/\n+$/, '\n');

if (process.argv.includes('--check')) {
  let current = '';
  try { current = readFileSync(OUT, 'utf8'); } catch { /* missing counts as stale */ }
  if (current !== text) {
    console.error('CATALOG.md is stale: run `npm run catalog` and commit it.');
    process.exit(1);
  }
  console.log('CATALOG.md is up to date.');
} else {
  writeFileSync(OUT, text);
  console.log(`Wrote CATALOG.md (${text.split('\n').length - 1} lines).`);
}
