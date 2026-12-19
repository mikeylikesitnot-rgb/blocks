# BLK-108 Popover and Tooltip

Approved 2026-12-19 ("ship it").

**Story:** As the owner, I want one anchored popover in Blocks, so every menu, picker and tooltip opens,
positions and closes the same way.

## Acceptance criteria

1. `Popover` (`anchorRef`, `open`, `onClose`, `placement`, `offset`, `role`) renders in the top layer
   (`popover="manual"`), so a scrolling or `overflow:hidden` parent never clips it. It flips above near the
   bottom of the window, stays 8px inside the edges, follows the anchor on scroll and closes once the anchor
   scrolls out of view.
2. It closes on a press outside, and on Esc without also closing a Modal around it. Focus goes back to the trigger.
3. `Tooltip`: shows after 500ms of hover and at once on keyboard focus. Hides on Esc, blur or leave.
   `role="tooltip"` + `aria-describedby`. Nothing on touch screens.
4. MenuButton and FilterMenu move onto `Popover` with no prop changes, and their existing tests pass unchanged.
5. A demo section shows menus inside a clipped scrolling box, inside a Modal and near the edges. Tests, types,
   `catalog` and `verify` are green.
6. The demo is checked at 390px and 1280px, light and dark, with motion off under reduced motion.

## Plan

- `src/Popover.jsx`: pure `placePopover(anchorRect, size, view, placement, offset)` plus the component. Falls
  back to `position: fixed` where the popover API is missing (older browsers, jsdom).
- `src/Tooltip.jsx`.
- `kit.css`: `.mk-popover`, `.mk-tooltip`, tokens only.
- `MenuButton.jsx` and `FilterMenu.jsx` rewired. The box stays in their DOM, so focus and clicks inside it
  count as inside.
- Exports, `npm run types`, `npm run catalog`, demo tab "Popover", `test/popover.test.jsx`.
- v0.103.0 (minor: new components) and a README section.

## Decisions taken during the build

- Positioning is done in script, not CSS anchor positioning: it is the same in every browser and in tests.
- MenuButton `fixed` keeps closing on any scroll. An existing test pins that, and criterion 4 says existing
  tests pass unchanged. Without `fixed` the menu follows its button.
- Esc goes to the newest open popover that holds no other open one. Effects run child-first, so open order
  alone would put a nested popover under its parent.
- Tooltip decides "keyboard focus" by whether a press came first on its wrapper, not by `:focus-visible`.

## Not doing

- Submenus and ContextMenu (BLK-109).
- Moving RangeFilter, ColumnOrder or NavMenu onto Popover.
- Swapping Button's `title` tooltip for `Tooltip`. Wrap a Button that has its own `label` and both show; pass
  `aria-label` instead, as the demo does.
