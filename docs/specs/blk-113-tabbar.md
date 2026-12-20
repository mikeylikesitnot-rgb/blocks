# BLK-113 Phone tab bar and breadcrumbs

Status: approved 2026-12-20 ("ship it")

## Story

As the owner, I want the Shell to show a labelled bottom tab bar on phones and `Breadcrumbs` on deep pages, so the main pages are a thumb away on a phone and people can see where they are on desktop.

## Decisions (asked up front)

- Tabs: the app names up to 5 NavMenu values; labels, icons, counts and the current page come from the NavMenu on the page (the registry the palette uses).
- Last slot: Menu opens the slide-out menu; ☰ in the top bar goes away while the tab bar shows.
- Breadcrumbs: items passed in; desktop shows the trail with the middle folded into … when long; phones show only ‹ Parent.
- The bar stays visible while scrolling (no hide on scroll).
- Phones only: under 640px (tablets keep the slide-out menu behind ☰).

## Acceptance criteria

1. `SidebarLayout tabs={[…]}` shows a bar at the bottom under 640px, tabs of 44px+ with icon, label and count badge from the NavMenu; desktop unchanged.
2. A tab opens its page through NavMenu's onChange (or the item's href/onClick); the current one has `aria-current="page"` and the accent colour; unknown values and tabs over the limit are left out with a warning while developing.
3. The last slot is Menu, which opens the slide-out menu; ☰ is hidden while the bar shows; at most 5 (4 + Menu, or 5 with `menuTab={false}`).
4. Safe-area inset at the bottom; nothing on the page hides under the bar; hidden while the on-screen keyboard is up; light and dark at 390px.
5. `Breadcrumbs`: a nav with a list, the last item `aria-current`; the middle folds into … past 4 items on desktop; phones show ‹ Parent only; PageHeader `breadcrumbs`.

## Built

- `src/TabBar.jsx`: `BottomTabBar` (items, value, onChange, onMenu) and `useNavTabs(values)`, which reads the newest NavMenu through `paletteSources.js`. Count badges show the number (999+ at most; "2 building" shows 2), red when the item is `hot`; the full count or note is read out. `tabLabel` on a NavMenu item gives the tab a shorter name.
- `SidebarLayout`: `tabs`, `menuTab`, `menuTabLabel`. The bar is a sticky third grid row on phones, so it works when the shell fills the window and when it is embedded with `--mk-shell-h`; it is inert while the menu is open, and focus returns to the Menu tab when the menu closes.
- `src/Breadcrumbs.jsx`: `Breadcrumbs`; the … is a MenuButton listing the folded items. PageHeader `breadcrumbs`.
- Demo: Project hub has tabs (All, Requests, AutoDealer, Blocks, Menu) and breadcrumbs on a project page; Components has a five-level Breadcrumbs example.

## Not doing

- Hiding the bar on scroll.
- Breadcrumbs from routes (Blocks has no router).

## Noticed, not changed

- The demo's Components tab already scrolls sideways at 390px (its panels are 454px wide); not from this change.
