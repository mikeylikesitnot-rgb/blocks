# BLK-112 Combobox and ChipInput

Status: approved 2026-12-19 ("ship it")

## Story

As the owner, I want a searchable picker and a chip input, so picking a customer, vehicle, label or recipient is one control in every app.

## Decisions (asked up front)

- ChipInput holds picked options or typed text checked by a rule (emails).
- Options come from an array (filtered on the device) or an async `search(q, { signal })`.
- Create new: an Add "X" row; `onCreate(text)` makes the record and returns the option, which is picked.
- Blocks only in this story; AutoDealer's VehiclePicker and webmail's RecipientInput move over in their own stories.
- Defaults: with `options` the list shows the first 50 before typing; with `search` it waits for 1 character. Chips show an icon only when the option has one.

## Acceptance criteria

1. Combobox filters `options` (fuzzy, marked) or calls `search` after 200ms, dropping stale answers, with Searching and error rows. The value is the option's `value`; leaving puts the label back, emptying and leaving clears it.
2. Keys and roles: ↓ opens, ↑ ↓ move, Enter picks, Esc closes (then restores, then clears), Tab leaves; `combobox`/`listbox` with `aria-activedescendant`; works inside `Field`.
3. Create: with `onCreate`, Add "X" when nothing matches exactly; async, spinner while it runs, error kept with the text.
4. ChipInput: chips from options or validated text; comma, Enter, Tab-with-text and paste make chips; Backspace marks then removes; ← → move; duplicates skipped; `max`; failures stay with their error.
5. Phones: the list is a Popover under the box (flips above near the bottom), rows 44px at 390px; light and dark.

## Built

- `src/Combobox.jsx`: `Combobox`, plus `useOptionSearch` (on-device fuzzy filter or debounced, abortable search), `OptionList` (listbox in a Popover, at least as wide as the box) and `optionRows`, shared with ChipInput.
- `src/ChipInput.jsx`: `ChipInput`, `splitText`. Chips are a list; their remove buttons are out of the Tab order (Backspace and the mouse remove them), and a polite live region says what was added or removed.
- `Field` wires any child whose component has `mkField = true` (both of these), so label, hint and error reach the text box.
- Demo: a Pickers tab with a customer search that can add customers (a name with "test" fails, to show the error), a vehicle picker filtered on the device, labels with Add, email recipients with search and validation, and free-text tags with max 5.

## Not doing

- Moving AutoDealer's VehiclePicker or webmail's recipients (follow-ups in those apps).
- Grouped options.
