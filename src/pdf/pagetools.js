/* Page tools (PH-232): crop, resize, duplicate and replace, as pure helpers shared by the workbench and the writer.

   A page entry may carry, beside { key, src, index, rotate, marks }:
     crop  { x, y, w, h }  the part of the page kept, in the page's own unrotated space in PDF points (like marks)
     fit   { w, h }        the new paper size (Resize to Letter/A4), unrotated: the kept part is scaled to fit it, centred
   Both ride with the page (move, rotate, delete, Undo) and are kept in the browser with the page list.

   `geom` is a source page's geometry from pdf.js: { view: [x0, y0, x1, y1] (its own crop box), rotate (its /Rotate) }.
   "Shown" means as on screen: after the file's /Rotate plus the person's rotation, top-left origin, in fractions. */

import { newKey } from './model.js';
import { newMarkId } from './marks.js';
import { uniqueName } from './fields.js';

export const PAPERS = [
  { value: 'letter', label: 'Letter', w: 612, h: 792 },
  { value: 'a4', label: 'A4', w: 595.28, h: 841.89 },
];
export const paperSize = (value) => PAPERS.find((p) => p.value === value) || PAPERS[0];
const LETTER_GEOM = { view: [0, 0, 612, 792], rotate: 0 };
/** Smallest crop side, in points: a smaller box would draw a page from a few letters. */
export const MIN_CROP = 36;

const norm = (a) => ((((a || 0) % 360) + 360) % 360);
/** The angle the page is shown at: its file's /Rotate plus the person's turn. */
export const turnOf = (geom, p) => norm((geom?.rotate || 0) + (p?.rotate || 0));
const viewRect = (geom) => {
  const [x0, y0, x1, y1] = (geom || LETTER_GEOM).view;
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0) || 612, h: Math.abs(y1 - y0) || 792 };
};

/** A user-space point as shown fractions [u, v] of the whole page (top-left 0,0), at `turn` degrees (clockwise). */
export function toShown(geom, turn, [x, y]) {
  const v0 = viewRect(geom);
  const u = (x - v0.x) / v0.w;
  const v = (v0.y + v0.h - y) / v0.h;
  switch (norm(turn)) {
    case 90: return [1 - v, u];
    case 180: return [1 - u, 1 - v];
    case 270: return [v, 1 - u];
    default: return [u, v];
  }
}
/** The reverse: shown fractions [u, v] back to a user-space point. */
export function fromShown(geom, turn, [su, sv]) {
  let u; let v;
  switch (norm(turn)) {
    case 90: u = sv; v = 1 - su; break;
    case 180: u = 1 - su; v = 1 - sv; break;
    case 270: u = 1 - sv; v = su; break;
    default: u = su; v = sv;
  }
  const v0 = viewRect(geom);
  return [v0.x + u * v0.w, v0.y + v0.h - v * v0.h];
}

/** A user-space rect as shown fractions { l, t, r, b } of the whole page. */
export function fracOfRect(geom, turn, rect) {
  const a = toShown(geom, turn, [rect.x, rect.y]);
  const b = toShown(geom, turn, [rect.x + rect.w, rect.y + rect.h]);
  return { l: Math.min(a[0], b[0]), t: Math.min(a[1], b[1]), r: Math.max(a[0], b[0]), b: Math.max(a[1], b[1]) };
}
/** Shown fractions back to a user-space rect. */
export function rectOfFrac(geom, turn, f) {
  const a = fromShown(geom, turn, [f.l, f.t]);
  const b = fromShown(geom, turn, [f.r, f.b]);
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
}

/** The page's own crop box size as shown (points). */
export function fullSize(geom, p) {
  const v = viewRect(geom);
  return turnOf(geom, p) % 180 ? { w: v.h, h: v.w } : { w: v.w, h: v.h };
}

/** The part of the page that is kept, in user space: the person's crop inside the page's own box, else that box. */
export function keptRect(geom, p) {
  const v = viewRect(geom);
  const c = p?.crop;
  if (!c) return v;
  const x0 = Math.max(v.x, c.x);
  const y0 = Math.max(v.y, c.y);
  const x1 = Math.min(v.x + v.w, c.x + c.w);
  const y1 = Math.min(v.y + v.h, c.y + c.h);
  if (x1 - x0 < 1 || y1 - y0 < 1) return v; // a crop outside the page (it came from another page): ignore it
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The page's size as written (points, as shown): its new paper when resized, else the kept part. */
export function outSize(geom, p) {
  const turned = turnOf(geom, p) % 180;
  if (p?.fit) return turned ? { w: p.fit.h, h: p.fit.w } : { w: p.fit.w, h: p.fit.h };
  const k = keptRect(geom, p);
  return turned ? { w: k.h, h: k.w } : { w: k.w, h: k.h };
}

/** Scale and move (user space, unrotated) that put `rect` centred inside paper `fit` at its largest. */
export function fitTransform(rect, fit) {
  const s = Math.min(fit.w / rect.w, fit.h / rect.h);
  return { s, tx: (fit.w - rect.w * s) / 2 - rect.x * s, ty: (fit.h - rect.h * s) / 2 - rect.y * s };
}

/**
 * How to draw a page on screen: `aspect` (height / width of its slot), `box` where the kept part sits in the slot
 * (fractions; the whole slot unless resized), `crop` the kept part as shown fractions of the whole page, and `full`
 * the whole page's height / width. `plain` when there is nothing to crop or resize.
 */
export function pageFrame(geom, p) {
  const full = fullSize(geom, p);
  const plain = !p?.crop && !p?.fit;
  const crop = p?.crop ? fracOfRect(geom, turnOf(geom, p), keptRect(geom, p)) : { l: 0, t: 0, r: 1, b: 1 };
  const cw = full.w * (crop.r - crop.l);
  const ch = full.h * (crop.b - crop.t);
  let box = { x: 0, y: 0, w: 1, h: 1 };
  let out = { w: cw, h: ch };
  if (p?.fit) {
    out = outSize(geom, p);
    const s = Math.min(out.w / cw, out.h / ch);
    box = { x: (out.w - cw * s) / 2 / out.w, y: (out.h - ch * s) / 2 / out.h, w: (cw * s) / out.w, h: (ch * s) / out.h };
  }
  return { plain, aspect: out.h / out.w, out, box, crop, full: full.h / full.w };
}

/** Paper for Resize: Letter or A4 turned to match the kept part as shown (a wide page gets landscape paper), as an
    unrotated { w, h } for the page entry. */
export function fitFor(geom, p, paper) {
  const k = keptRect(geom, p);
  const turned = turnOf(geom, p) % 180;
  const shownWide = turned ? k.h > k.w : k.w > k.h;
  const sw = shownWide ? Math.max(paper.w, paper.h) : Math.min(paper.w, paper.h);
  const sh = shownWide ? Math.min(paper.w, paper.h) : Math.max(paper.w, paper.h);
  return turned ? { w: sh, h: sw } : { w: sw, h: sh };
}

/** A crop for page `p` from shown fractions drawn on another page (same place on the page, whatever its size). */
export function cropFromFrac(geom, p, frac) {
  const f = { l: clamp01(frac.l), t: clamp01(frac.t), r: clamp01(frac.r), b: clamp01(frac.b) };
  if (f.r - f.l > 0.999 && f.b - f.t > 0.999) return null; // the whole page: no crop
  const r = rectOfFrac(geom, turnOf(geom, p), f);
  return { x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) };
}
const clamp01 = (n) => Math.max(0, Math.min(1, Number(n) || 0));
const round = (n) => Math.round(n * 100) / 100;

/**
 * Marks copied for a duplicate page: new ids, my form fields renamed to stay unique (`taken`, a Set, is updated), a
 * signature that fills a field points at the copy of that field. Returns { marks, ids: Map(old id -> new id) }.
 */
export function copyMarks(marks, taken) {
  const ids = new Map();
  const out = (marks || []).map((m) => {
    const id = newMarkId();
    ids.set(m.id, id);
    const c = { ...m, id };
    if (m.type === 'field') { c.name = uniqueName(m.name, taken); taken.add(c.name); }
    return c;
  });
  for (const m of out) if (m.fieldId && ids.has(m.fieldId)) m.fieldId = ids.get(m.fieldId);
  return { marks: out, ids };
}

/**
 * Duplicate the pages whose key is in `keys`: each copy goes right after its original (crop, size, turn and marks
 * copied). Returns { pages, added: [new keys], ids: Map(old mark id -> new mark id) }.
 */
export function duplicatePages(pages, keys, taken = new Set()) {
  const pick = new Set(keys);
  const out = [];
  const added = [];
  const ids = new Map();
  for (const p of pages) {
    out.push(p);
    if (!pick.has(p.key)) continue;
    const { marks, ids: got } = copyMarks(p.marks, taken);
    for (const [a, b] of got) ids.set(a, b);
    const copy = { ...p, key: newKey(), marks };
    out.push(copy);
    added.push(copy.key);
  }
  return { pages: out, added, ids };
}

/**
 * Replace the pages whose key is in `keys` with `added` pages, keeping their place: one for one when the counts
 * match (each new page takes the old one's place), else all new pages where the first picked page was.
 * Returns { pages, dropped: number of marks on the replaced pages }.
 */
export function replacePagesWith(pages, keys, added) {
  const pick = new Set(keys);
  const olds = pages.filter((p) => pick.has(p.key));
  const dropped = olds.reduce((n, p) => n + (p.marks || []).length, 0);
  if (!olds.length) return { pages, dropped: 0 };
  if (olds.length === added.length) {
    let i = 0;
    return { pages: pages.map((p) => (pick.has(p.key) ? added[i++] : p)), dropped };
  }
  const at = pages.findIndex((p) => pick.has(p.key));
  const rest = pages.filter((p) => !pick.has(p.key));
  const before = pages.slice(0, at).filter((p) => !pick.has(p.key)).length;
  return { pages: [...rest.slice(0, before), ...added, ...rest.slice(before)], dropped };
}

/** Set (or clear, with null) a page entry's `crop` or `fit` on the pages in `keys`; `make(p)` gives each its value. */
export function setOnPages(pages, keys, prop, make) {
  const pick = new Set(keys);
  return pages.map((p) => {
    if (!pick.has(p.key)) return p;
    const v = make(p);
    const next = { ...p };
    if (v) next[prop] = v; else delete next[prop];
    return next;
  });
}

const num = (n) => typeof n === 'number' && Number.isFinite(n);
/** A kept page's crop and paper read back safely (PH-227 restore): anything malformed is dropped. */
export function cleanPage(p) {
  const out = { ...p };
  const c = p.crop;
  if (c && !(num(c.x) && num(c.y) && num(c.w) && num(c.h) && c.w > 0 && c.h > 0)) delete out.crop;
  const f = p.fit;
  if (f && !(num(f.w) && num(f.h) && f.w > 0 && f.h > 0)) delete out.fit;
  return out;
}
