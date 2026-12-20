# BLK-116 Date pickers

Status: shipped in v0.110.0 (taken from the backlog as BLK-114; that id went to the appSignIn export first).

## Story

As the owner, I want date pickers with presets that work in filter bars and keep their state in the URL, so lists can be filtered by date the same way in every app.

## Decisions (asked up front)

- Own month calendar in a Popover, typing too; the same on phones and desktop.
- Values are `'YYYY-MM-DD'` strings (null when empty); a range is `{ preset }`, `{ from, to }` or null.
- A preset stays a key in the URL (`?when=7d`, rolling); a custom span is `?from=…&to=…`.
- Dates only: DatePicker, DateRangePicker, DateRangeFilter and the URL helpers. Times of day later.

## Acceptance criteria

1. DatePicker: typed (3/14, 3/14/26, 2026-03-14, today) or picked; date-grid keys (arrows, PageUp/PageDown, Shift for a year, Home/End, Enter, Esc); today marked; `min`, `max`, `isDisabled`; works in Field; hands back `'YYYY-MM-DD'` or null.
2. DateRangePicker: two months on desktop, one on phones, presets (Today, Yesterday, Last 7 days, Last 30 days, This month, Last month, This year; replaceable or hidden); two clicks make the span (previewed while moving, swapped if backwards); From/To typed.
3. DateRangeFilter: RangeFilter-style button ("Any date", "Last 7 days", "Mar 3 – Mar 14", "Since Mar 3"); `dateRangeParam` / `dateRangeValue` keep it in the URL.
4. Helpers: `resolveRange`, `inDateRange`, `parseDay`, `fmtDay`, tested without the DOM; no time-zone drift.
5. `weekStart` (Sunday default) and `Intl` names.
6. Demo on the Pickers tab, tests, catalog, types, README; checked at 390px and 1280px, light and dark.

## Answers to the open questions

- Ranges include both ends.
- "Last 7 days" is today and the 6 days before.
- Typed dates are month first.

## Built

- `src/dates.js` (pure helpers and `DATE_PRESETS`), `src/Calendar.jsx`, `src/DatePicker.jsx` (DatePicker, DateRangePicker, DateRangeFilter), `dateRangeParam` / `dateRangeValue` in `src/filters.js`, `CalendarIcon`.
- Unreadable typed text stays in the box marked invalid (the value doesn't change) until it is fixed or Esc puts the value back.
- Days past min/max or disabled can be reached with the keys but not picked (`aria-disabled`).
- In DateRangeFilter, Esc first drops a half-picked span, then closes.
- "This month" and "This year" cover the whole month and year (so future days such as bookings count too).

## Not doing

Times of day and time zones; more than two months; year or decade views; moving app date inputs over (backlog follow-up).

## Review fixes

- Clear (or any outside change) after unreadable text resets the box.
- In DateRangeFilter, Esc first puts back bad typed text, then drops a half-picked span, then closes; pressing outside reports a day still being typed in From or To. In DatePicker, Esc with the calendar open also puts back bad text.
- Two months from 800px (one month plus the preset column from 640px), so tablets don't scroll sideways.
- `min` / `max` may be timestamps or Dates; `dayOf` takes epoch ms and reads a timestamp at exactly midnight UTC as that day (a Postgres `date` from a UTC server).
- Two-digit years: this century unless more than 30 years ahead (3/14/99 → 1999); one separator throughout.
- Today, Clear and the filter's Clear are 32px tall.
- Calendar: `month` without `onMonthChange` only sets the first month; a long span holding today (This year) opens on today; keys move from the focused day even outside the month; a previewed span doesn't pull focus.
- One `useMatchMedia` (src/media.js) shared with DataTable.

Kept as is: the preset buttons are a pressed-state list like Segmented, not actions; labels ("Since", "Until", "Any date") are English like the rest of the kit (`allLabel` is a prop); the date buttons keep their own 32px icon-button styles (`.mk-icon-btn` is a 24px in-field clear button).
