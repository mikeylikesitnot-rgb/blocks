# New Blocks features: ranked (2026-12-19)

Research on what Blocks should add next for menus, landing pages and general UI.
Weighting chosen: **both admin and public apps, admin first**; landing pages as
**section blocks** you compose; all four menu kinds in scope.

## How it was ranked

Each idea scored on four things:

1. **Reach:** how many apps would use it (Project Hub, TuroApp, AutoDealer admin and site, Postbox, AIAgent).
2. **Gap:** whether Blocks already covers it, or apps keep building it by hand.
3. **Unlocks:** whether other items depend on it.
4. **Cost:** S (a day or less), M (a few days), L (a week or more).

Blocks rules hold: plain CSS (`mk-*`), no icon lib, no router, and no new
headless-UI dependency. The 2026 browser platform makes this practical:
the Popover API, CSS anchor positioning, `<dialog>` and `<details name>` are
Baseline in every evergreen browser, so menus and tooltips can be built
on them instead of on Radix, Base UI or React Aria. Those libraries are the
reference for **behaviour** (keyboard, focus, ARIA). Blocks does not import them.

## Ranked list

| # | Feature | Kind | Cost | Why this rank |
|---|---|---|---|---|
| 1 | **Popover + Tooltip** (anchor-positioned, `popover` attribute, flip/shift) | Primitive | M | Every menu, picker and mega menu below sits on it. MenuButton and FilterMenu would move onto it too. |
| 2 | **DropdownMenu + ContextMenu** (submenus, typeahead, check/radio items, shortcuts shown) | Menu | M | Already wanted (BLK-105 ContextMenu, Postbox). Extends MenuButton instead of a second menu system. |
| 3 | **CommandPalette + `useHotkeys` + ShortcutSheet** | Menu | M | Cmd-K is the fastest way around an admin app. Project Hub and Postbox each have one. One shortcut table feeds the palette and the "?" sheet. |
| 4 | **Combobox + ChipInput** (search-as-you-type, async options, create new) | Input | M | Picking a customer, vehicle, label or recipient is in every admin app. `Select` can't search. |
| 5 | **BottomTabBar + Breadcrumbs** | Menu | S | NN/g: on phones a tab bar with labeled icons is the most discoverable pattern for a few destinations (≤5). The Shell would show it under 640px from the same nav list. Breadcrumbs for deep admin pages. |
| 6 | **DatePicker + DateRangePicker** (presets: Today, Last 7 days, This month) | Input | L | TuroApp reservations, AutoDealer reports and filters use native inputs. It pairs with RangeFilter and BLK-103 `fmtDate`. |
| 7 | **Accordion / Disclosure** (`<details name>` based) | Layout | S | Needed by FAQ (landing), settings pages and mobile filters. It's cheap and the landing kit depends on it. |
| 8 | **SiteHeader with mega menu + mobile drawer** | Menu / site | M | The public-site nav. NN/g finds mega menus work well when they're grouped, shown on hover with delay or on click, and not used for short lists. On mobile it becomes a drill-down drawer (uses Modal drawer). |
| 9 | **Landing sections** (`@mn/blocks/site`): Hero, LogoStrip, FeatureGrid, Stats, Testimonials, Pricing, FAQ, CtaBand, SiteFooter | Site | L | Covers every page in the Launch UI / TWBlocks / Page UI kits, in Blocks styling. Lower than admin items by the chosen weighting, but it's the biggest gap. |
| 10 | **Stepper / Wizard form** (steps, per-step validation, saved draft via useAutosave) | Form | M | AutoDealer financing application, onboarding and setup flows. |
| 11 | **Settings rows**: SwitchRow, ShortcutRecorder, Auto/Notify/Off update setting | Form | S | Already in "Later from the review". SnagIt builds it by hand. |
| 12 | **Activity timeline / ChangeHistory** | Data | M | "Later" item. AutoDealer `ChangeHistory.jsx` is ready to promote. |
| 13 | **Notification center** (bell, unread count, mark read) | Shell | M | Pairs with web push (Later list) and NavCount. |
| 14 | **Task board (Kanban)** | Data | L | TuroApp Tasks and Project Hub Board both have one. Drag on mobile is the hard part. |
| 15 | **Carousel / photo gallery** (swipe, thumbnails, Lightbox handoff) | Site | M | Vehicle pages on the NextGen site. Lightbox already exists. |
| 16 | **Virtualized list / table rows** | Data | M | Only needed when a list passes ~1,000 rows. Measure first. |
| 17 | **Charts lite**: Sparkline, BarList, Meter for StatCard | Data | M | Dashboards. Small SVG only, no chart lib. |
| 18 | **Product tour / coach marks** | Help | M | Nice-to-have. Built on Popover once #1 exists. |

## Build order

- **Wave 1 (foundation):** 1 → 2 → 7. Each is small or medium, and every later menu needs them.
- **Wave 2 (admin speed):** 3, 4, 5, 6.
- **Wave 3 (public site):** 8, 9, 15, shipped as the `@mn/blocks/site` entry so admin apps don't load them.
- **Then:** 10–18 as apps ask.

These come after BLK-103 to BLK-106, which the 2026-12-18 review already put first. Items 1–9 are backlog stories BLK-108 to BLK-115.

## Patterns worth copying

- **cmdk (Paco Coursey):** fuzzy filter, groups, nested pages, empty state. Keep items in a flat list for screen readers.
- **Sonner / Vaul (Emil Kowalski):** already reflected in Blocks' toast stack and sheet drag. Use the same motion tokens for menus (fast in, faster out, no motion when reduced motion is on).
- **React Aria:** reference for Combobox and DatePicker keyboard behaviour and ARIA roles. It has the most complete date components (six of them).
- **Base UI / Radix:** reference for menu submenu safe-triangle (pointer can cross to the submenu without closing it) and typeahead.
- **shadcn/ui blocks (2026):** shows the sections a marketing page needs. Its Luma and Sera styles show "softer surfaces, more open spacing" to match in premium.css.
- **Refactoring UI (Wathan & Schoger):** landing hero = one claim, one supporting line, one primary CTA. Use fewer borders and more spacing and shadow.
- **NN/g:** labeled icons over icon-only. Mega menus are grouped with headings, and the drop-down opens on click on touch devices. The hamburger hides navigation, so on phones prefer a tab bar for primary destinations.

## Sources

- shadcn/ui changelog (Base UI default, React Aria base, blocks, Luma/Sera styles, toast): https://ui.shadcn.com/docs/changelog
- shadcn React Aria base: https://ui.shadcn.com/docs/changelog/2026-07-react-aria
- shadcn blocks: https://ui.shadcn.com/docs/changelog/2026-02-blocks
- React Aria components: https://react-spectrum.adobe.com/react-aria/components.html
- Base UI vs React Aria (Untitled UI): https://www.untitledui.com/blog/base-ui-vs-react-aria
- Headless UI alternatives (LogRocket): https://blog.logrocket.com/headless-ui-alternatives-radix-primitives-react-aria-ark-ui
- NN/g, mega menus work well: https://www.nngroup.com/articles/mega-menus-work-well/
- NN/g, mobile navigation patterns: https://www.nngroup.com/articles/mobile-navigation-patterns/
- NN/g, mobile subnavigation: https://www.nngroup.com/articles/mobile-subnavigation/
- NN/g, menu design: https://www.nngroup.com/articles/menu-design/
- Smashing, golden rules of bottom navigation: https://smashingmagazine.com/2016/11/the-golden-rules-of-mobile-navigation-design
- Launch UI: https://github.com/launch-ui/launch-ui
- Page UI: https://docsearch.algolia.com/mcp/docs/repo/pageai-pro/page-ui
- TWBlocks: https://shadcn.io/template/tommyjepsen-twblocks
