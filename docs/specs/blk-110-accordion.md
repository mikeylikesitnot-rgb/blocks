# BLK-110 Accordion and Disclosure

Approved 2026-12-19 ("ship it"). Choices made up front: native `<details>`; several sections open by default
with `single` as an opt-in; an optional `saveKey`; three looks (card group, plain rows, inline Disclosure).

**Story:** As the owner, I want `Accordion` and `Disclosure` built on native `<details>`, for FAQs, settings and
mobile filters, so apps stop hand-rolling folds. AutoDealer has 8 raw `<details>`; Mail bridge had its own
Advanced toggle.

## Acceptance criteria

1. `Disclosure` is one native `<details>`/`<summary>`: `summary`, `children`, `open`/`defaultOpen`/`onToggle`,
   `look` (`inline` by default, `card`, `plain`). It works without JS, and find-in-page opens it.
2. `Accordion` takes `items` (`[{ id, title, content, meta?, disabled? }]`) as a card group or plain rows. Several
   open at once; `single` opens one at a time (native `name` plus a fallback). `defaultOpen`, or controlled
   `value`/`onChange`.
3. `saveKey` remembers the open sections in the browser (`useSavedPref`). Without it, nothing is stored. Ids
   that no longer exist are ignored.
4. The summary is the control (native Enter/Space), with a visible focus ring and 44px rows on touch screens.
   An optional heading `level` (2–4) wraps titles for FAQs. Disabled items can't open.
5. Opening animates smoothly where the browser supports it, is instant elsewhere, and is off under reduced
   motion. Tokens only; the chevron turns.
6. Mail bridge's "Advanced" toggle moves onto `Disclosure`. Demo, tests, types and catalog are added; `verify`
   is green; the demo is checked at 390px and 1280px in light and dark.

## Plan

- `src/Disclosure.jsx` holds `Disclosure` and `Accordion`. `kit.css` gets `.mk-disclosure-*` and `.mk-accordion-*`.
- `src/mail-bridge/MailBridge.jsx`: "Server settings" is a `Disclosure`, controlled by its existing `advanced` state.
  It still forces itself open for a custom provider or a server error.
- `demo/DisclosureDemo.jsx` on a new "Accordion" tab. `test/disclosure.test.jsx`. v0.105.0 and a README section.

## Decisions taken during the build

- A controlled Disclosure keeps the element on `open`. React writes the attribute only when the prop changes, so a
  layout effect re-syncs after each render, and a frame after a toggle that the parent didn't take.
- With `single`, the browser fires two toggle events at once (one opens, one closes). Accordion tracks the
  latest open list in a ref so the second event sees the first one's result. jsdom has no `<details name>` rule, so
  the tests exercise this fallback.
- The animation uses `::details-content` with `interpolate-size: allow-keywords`, inside `@supports`. Browsers
  without it open instantly.
- The chevron sits on the right for card and plain rows, and on the left for inline. Titles become headings only
  with `level`.

## Not doing

- Moving AutoDealer's raw `<details>` onto it (its own story in AutoDealer).
- NavMenu's folding sections.

## Review fixes

- Opening and closing animate with `overflow: clip` only while moving; an open section is `overflow: visible`, so focus rings, menus and popovers inside are not cut off. The card group rounds its first and last rows instead of clipping.
- A disabled item stays shut even when it is listed in `defaultOpen`, `value` or the saved state, with no flicker on later renders.
- Switching an Accordion between controlled (`value`) and uncontrolled is not supported (noted in the JSDoc), the same as React inputs.
- Mail bridge "Server settings" uses Disclosure and still opens by itself when the server rejects the host.
- Known, left as is: a heading put inside a `<summary>` (`level`) may be skipped by some screen readers' heading lists, since summary acts as a button. Changing `saveKey` on a mounted Accordion shows the old sections for one frame.
