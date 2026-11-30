/* The page list behind PdfWorkbench, as pure functions so it can be tested
   without a browser. A page is { key, src, index, rotate }:
     key     unique id for this page in the list (survives moves)
     src     id of the source file it came from
     index   0-based page number inside that source
     rotate  extra rotation the person added: 0, 90, 180 or 270
   Every change returns a new array; the caller keeps the history. */

let nextKey = 1;
export const newKey = () => `p${nextKey++}`;
/** After restoring kept pages (PH-227): new keys start past `n` so they never repeat a restored one. */
export const keysPast = (n) => { nextKey = Math.max(nextKey, n + 1); };

/** Pages for a freshly opened source: one entry per page, no extra rotation. */
export function pagesFor(src, count) {
  const out = [];
  for (let index = 0; index < count; index += 1) out.push({ key: newKey(), src, index, rotate: 0, marks: [] });
  return out;
}

/** Turn the pages whose key is in `keys` by `delta` degrees (±90). */
export function rotatePages(pages, keys, delta) {
  const pick = new Set(keys);
  return pages.map((p) => (pick.has(p.key) ? { ...p, rotate: (((p.rotate + delta) % 360) + 360) % 360 } : p));
}

/** Drop the pages whose key is in `keys`. */
export function removePages(pages, keys) {
  const pick = new Set(keys);
  return pages.filter((p) => !pick.has(p.key));
}

/** Move the page at `from` so it ends up at position `to`. */
export function movePage(pages, from, to) {
  if (from === to || from < 0 || from >= pages.length) return pages;
  const out = pages.slice();
  const [moved] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, moved);
  return out;
}

/** Put `added` pages in at position `at` (0 = before the first page). */
export function insertPages(pages, at, added) {
  const out = pages.slice();
  out.splice(Math.max(0, Math.min(at, out.length)), 0, ...added);
  return out;
}

/** The chosen pages in document order (not in the order they were clicked). */
export function selectedInOrder(pages, keys) {
  const pick = new Set(keys);
  return pages.filter((p) => pick.has(p.key));
}

/**
 * Read "1-3, 5, 7-8" into groups of 0-based positions: [[0,1,2],[4],[6,7]].
 * Throws an Error with a plain message when the text is not valid for `count` pages.
 */
export function parseRanges(text, count) {
  const parts = String(text || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Type page ranges, like 1-2, 3, 4-5.');
  return parts.map((part) => {
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part);
    if (!m) throw new Error(`“${part}” is not a page or range.`);
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a < 1 || b < 1 || a > count || b > count) throw new Error(`“${part}” is outside pages 1-${count}.`);
    if (b < a) throw new Error(`“${part}” runs backwards.`);
    const group = [];
    for (let n = a; n <= b; n += 1) group.push(n - 1);
    return group;
  });
}

/** "Deal 2291.pdf" -> "Deal 2291"; used to name extracted and split files. */
export function baseName(name) {
  return String(name || 'document').replace(/\.pdf$/i, '') || 'document';
}

/** Undo stack: keeps at most `max` earlier page lists. */
export function pushHistory(history, pages, max = 30) {
  const out = [...history, pages];
  return out.length > max ? out.slice(out.length - max) : out;
}

/** Zoom steps, in percent of a 8.5in page at 96 dpi (816 px). */
export const ZOOM_STEPS = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];
export const ZOOM_BASE = 816;

/** The next zoom step in (dir 1) or out (dir -1) from `percent`; stays at the ends. */
export function nextZoom(percent, dir) {
  if (dir > 0) return ZOOM_STEPS.find((z) => z > percent + 1) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return [...ZOOM_STEPS].reverse().find((z) => z < percent - 1) ?? ZOOM_STEPS[0];
}

/** A typed page number ("3", " 12 ") as a 0-based index inside 0..count-1, or null if it isn't one. */
export function parsePageBox(text, count) {
  const t = String(text ?? '').trim();
  if (!/^\d+$/.test(t) || count < 1) return null;
  const n = Number(t);
  return Math.max(0, Math.min(count - 1, n - 1));
}

/** PH-228: a zoom percent from a pinch or ⌘+wheel, kept inside the menu's 50–400% and whole. */
export function clampZoom(percent) {
  const n = Math.round(Number(percent));
  if (!Number.isFinite(n)) return 100;
  return Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], n));
}

/** A kept zoom ('fit', 'page' or a percent) read back safely; anything else is Fit width. */
export function keptZoom(z) {
  if (z === 'page' || z === 'fit') return z;
  return Number.isFinite(z) ? clampZoom(z) : 'fit';
}

/**
 * Continuous scroll (PH-228). `slots` are the pages' boxes down the scroll area, [{ top, height }] in order;
 * `top`/`height` the part of it on screen. Returns the pages to draw (on screen plus `overscan` pages either
 * side) and the current page: the one showing the most, the earlier one on a tie.
 */
export function scrollWindow(slots, top, height, overscan = 1) {
  if (!slots.length) return { from: 0, to: -1, current: 0 };
  const bottom = top + height;
  // First page whose bottom is below the top of the view (binary search; slots are in order).
  let lo = 0;
  let hi = slots.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (slots[mid].top + slots[mid].height <= top) lo = mid + 1; else hi = mid;
  }
  let best = lo;
  let bestShown = -1;
  let last = lo;
  for (let i = lo; i < slots.length && slots[i].top < bottom; i += 1) {
    const shown = Math.min(bottom, slots[i].top + slots[i].height) - Math.max(top, slots[i].top);
    if (shown > bestShown + 0.5) { best = i; bestShown = shown; }
    last = i;
  }
  return { from: Math.max(0, lo - overscan), to: Math.min(slots.length - 1, last + overscan), current: best };
}

/** Redo stack (PH-228): undo moves the page list onto it, redo takes it back; a new action empties it. */
export function undoStep(history, future, pages) {
  if (!history.length) return null;
  return { pages: history[history.length - 1], history: history.slice(0, -1), future: [...future, pages] };
}
export function redoStep(history, future, pages) {
  if (!future.length) return null;
  return { pages: future[future.length - 1], history: pushHistory(history, pages), future: future.slice(0, -1) };
}
