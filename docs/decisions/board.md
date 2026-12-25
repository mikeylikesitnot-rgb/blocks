# Board

`@mn/blocks/board` (BLK-148): columns of cards to drag between.

- **It uses dnd-kit, the one Blocks UI entry built on a UI library besides the editor.** Dragging that also works by touch,
  keyboard and screen reader, with scrolling at the edges, is where hand-made code goes wrong. It has its own entry and optional
  peer dependencies, so an app without a board installs nothing.
- **Every move also has a menu** (the card's ⋯). Dragging is never the only way (WCAG 2.5.7).
- **Touch: hold, then drag.** A quick swipe still scrolls the page.
- **Under 640px, one column shows at a time.** Dragging sideways across columns wider than the screen doesn't work; the menu moves
  a card to another column.
- **The app owns the data.** `onMove` says what was asked, with the new neighbours, so an app can store a position
  between two others. The card waits where it was dropped until the promise ends, and goes back if it fails.
- **The card is the button** (Enter opens, Space lifts), so nothing clickable goes inside `renderCard`.
- `test/board-browser.test.js` drags in a real Chrome (`npm run test:browser`); jsdom has no layout to drag over.
