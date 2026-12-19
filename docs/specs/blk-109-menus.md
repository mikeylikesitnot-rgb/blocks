# BLK-109 Dropdown and context menus

Approved 2026-12-19 ("ship it").

**Story:** As the owner, I want full menus (submenus, check/radio items, shortcut hints, right-click), so apps
stop building their own (Postbox `src/ContextMenu.tsx`).

## Acceptance criteria

1. Menu items gain `items` (a submenu), `checked` (with `radio: true` for a radio item), `shortcut`, `heading`
   and `keepOpen`, with the right roles (`menuitemcheckbox`, `menuitemradio`). Existing items work as before.
   MenuButton gets all of it as optional props, with nothing broken.
2. Keyboard: ↑ ↓ Home End move, typing letters jumps, → opens a submenu on its first item, ← or Esc closes only
   that level, Enter or Space picks, Tab closes the whole menu.
3. Pointer: hovering an item with a submenu opens it after a beat; moving diagonally into the submenu does not
   close it on the way (safe triangle); the submenu flips left when there is no room on the right.
4. `ContextMenu` wraps any area and opens at the pointer on right-click, after a 500ms press on touch (cancelled
   if the finger drifts), and at the focused element on Shift+F10 or the Menu key. It keeps the browser's
   menu away only where it opens, and only one is open at a time.
5. On touch screens and under 640px, submenus open as a page with a Back row instead of flying out.
6. Demo, tests, types and catalog are updated; `verify` is green; the demo is checked at 390px and 1280px in
   light and dark.

## Plan

- `src/Menu.jsx`: `Menu` and one `MenuLevel` per box. Each level owns its own Popover with `role="menu"`.
  A fly-out submenu is a child level rendered inside the parent's box, so the Popover Esc stack closes only
  the newest. Page mode keeps a path of open pages in one level.
- `src/ContextMenu.jsx` plus `pointAnchor(x, y, back)`, a zero-size anchor at a point.
- `Popover`: `left` and `right` sides with a horizontal flip; `boxRef`; `onClose` may return false on Esc to keep
  focus where it is.
- MenuButton renders through Menu. `visibleMenuItems` moves to Menu.jsx and MenuButton re-exports it.
- `kit.css`: mark, dot, shortcut, submenu arrow, heading, Back row, empty page.
- Demo: a "Menus" panel on the Popover tab (mail rows with a right-click menu, a View menu with radios and checks).
- `test/menu.test.jsx`. v0.104.0 and a README section.

## Decisions taken during the build

- Picking a check or radio item closes the menu, as on macOS. `keepOpen` keeps it open for ticking several.
- Hover moves focus to the item, so keyboard and pointer never disagree about which item is active.
- The safe triangle runs from the last pointer spot to the open submenu's near edge, 4px past its top and bottom.
  Inside it, switching waits 300ms.
- ContextMenu swallows the click that ends a long press (so the row doesn't also open), resets that flag on the
  next press, and lets Android's own long-press `contextmenu` event open the menu instead of the timer.
- Events from the open menu bubble through the wrapper in React's tree. ContextMenu ignores them, so a tap on
  an item never starts a long press or gets swallowed.
- jsdom has no `PointerEvent`. The menu and popover tests add a small one, so `pointerType` and coordinates
  reach the handlers. That also makes BLK-108's "no tooltip on touch" test a real check.

## Review fixes (fresh-eyes review)

- Switching from one fly-out to another remounts the submenu (keyed by item), so it is placed by its own item
  and doesn't carry the old one's open sub-submenu.
- ContextMenu keeps the clicked target, not a copy of the items, and reads `items` on every render, so check
  marks follow app state while it is open.
- In nested ContextMenus the inner one wins: right-click checks `defaultPrevented`, and a long press is claimed
  on the native event.
- Keys a submenu handles (Tab, arrows on an empty list) stop there and never reach the parent.
- Hover moves focus only when focus is already in the menu, so a Menu opened from a text field keeps the caret.
- ContextMenu closes on scroll, like native menus. The click ending a long press can't pick the item under the
  finger for 400ms. The one-open-at-a-time slot is cleared on close.
- Menu labels wrap again, as they did before. A no-wrap ellipsis would have cut off long labels in existing
  Drive, PDF and Marketplace menus.
- Pressing the same letter again cycles through the items starting with it.

**Known limitation:** a fly-out's `role="menu"` box is a DOM child of its parent menu box, not of its menuitem.
That keeps the Popover Esc stack working. It is linked by `aria-controls` and `aria-expanded`, but axe may
report aria-required-children. Radio items are not wrapped in `role="group"`.

## Not doing

- Moving Postbox onto it (its own story in its repo).
- The command palette (BLK-111), a desktop menu bar, RangeFilter and ColumnOrder.
