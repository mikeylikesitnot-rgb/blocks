# BLK-111 Command palette and shortcuts

Status: approved 2026-12-19 ("ship it")

## Story

As the owner, I want ⌘K and "?" from one shortcut table, so every app gets fast navigation.

## Decisions (asked up front)

- ⌘K: the palette takes it when one is mounted; NavMenu keeps "/" for its own search box. Apps without a palette are unchanged.
- Results: pages, commands and records (NavMenu's `searchExtra`, so one function feeds both).
- Matching: fuzzy and ranked, matched letters marked.
- Recent: the last 5 picks, saved in this browser.
- Phones: the palette fills the screen under 640px. Sequences allow 1 second between keys.

## Acceptance criteria

1. `useHotkeys(table)`: one table, `mod` = ⌘ on a Mac and Ctrl elsewhere, sequences like `g i`; plain keys and sequences are ignored while typing (mod combos still work); a Modal, menu or field that handles the key first wins.
2. `CommandPalette` opens on ⌘K, searches pages, commands and records in groups, fuzzy and ranked with marks; ↑ ↓ Enter, Esc closes.
3. Nested pages: a command with `items` opens its own list; Backspace in the empty box, Esc in the empty box or the back button goes up. Array children are also found from the top level.
4. An empty box shows the last 5 picks under Recent, above the full grouped list.
5. NavMenu's pages show in the palette with nothing extra to pass; picking one calls NavMenu's `onChange`.
6. `ShortcutSheet` opens on "?" and lists every labelled key, grouped, with ⌘ or Ctrl to suit the computer. Command keys show in the palette from the same table.

## Built

- `src/hotkeys.js`: `useHotkeys`, `useHotkeyTable`, `formatKeys`, `isMac`, `parseChord`/`parseKeys`/`matchChord`, `hotkeyBound`. One window keydown listener (bubble phase, so Modal and menus on `document` handle their keys first). Keys inside `[role=dialog]`, `[role=menu]` or `.mk-popover` are skipped unless `anywhere: true`. Newest table wins a clash. Typed characters like `?` and `/` ignore Shift; letters and named keys are strict.
- `src/fuzzy.js`: `fuzzyMatch(query, text)` → `{ score, ranges }`. Each typed word in order: a word start, else a piece inside a word, else letters in order (jumping to a nearby word start only when the rest still fits). Keywords match with a lower score and no marks.
- `src/paletteSources.js`: NavMenu registers `{ items, onChange, searchExtra }`; the palette reads the newest one. A module registry, not the Shell context, so it also works when NavMenu is outside SidebarLayout.
- `src/CommandPalette.jsx`: on Modal (`size="lg"`, top-aligned on desktop, full screen on phones with the title row and close button). Combobox input + listbox with `aria-activedescendant`. Rows: commands (group "Commands" by default), labelled hotkeys not marked `palette: false`, then pages (group "Pages", section as detail), then record sections. A command's `keys` are also registered, so they run from anywhere and show in the sheet. Picks run after the palette closes and focus has gone back. Recent ids saved under `mk.palette.recent` (`{ ids }`); record results are not kept.
- `src/ShortcutSheet.jsx`: `ShortcutSheet`, `openShortcutSheet`, `Keys`. Groups in table order with General last.
- NavMenu: yields its ⌘K (or `mod+<shortcut>`) when any table is bound to it; `useExtraSearch` exported for the palette.
- Demo: one palette and sheet on every tab (Go to keys `g c`, `g t`…, Theme page, Demo tab page, dark mode toggle), and a Palette tab.

## Not doing

- Moving Project Hub off its own CommandPalette (follow-up in Project Hub).
- Keys people can rebind; keys that work across the whole computer.

## Review fixes

- Palette rows for hotkey entries forward to the table's latest `run`, so they never call an old closure; `disabled`, `id`, `keywords` and whether `run` is set now update the palette and sheet.
- NavMenu page changes reach the palette under StrictMode (notify in an effect keyed on items, searchExtra, value, label).
- Focus stays in the search box after opening a nested page or going back.
- The second key of a sequence is rechecked against fields and dialogs, so "g" then typing "i" in a field does nothing.
- Holding ⌘K doesn't flicker the palette (toggles ignore key repeat); the palette's own key (any `hotkey`, matched like useHotkeys) closes it.
- Keys on nested commands and on `href`-only commands are registered too.
- Ctrl+K inside another dialog is left to NavMenu (as before), not to the browser.
- Status lines (Searching…, nothing matches) sit outside the listbox; commands with the same label in different groups get different ids.
- Also: ⌘/Ctrl keys match by physical key on non-Latin layouts; checkboxes, radios and ranges don't count as typing.
- Left as is: shifted digits (`shift+1`) can't be bound; shadow-DOM fields; `run` gets no event when picked from the palette; phone notch inset on the full-screen sheet.
