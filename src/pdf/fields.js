/* Form fields I create (PH-230): text, checkbox, date and signature fields. Pure helpers shared by the markup layer,
   the workbench and the PDF writer (ops.js writeFields).

   A field is a mark (see marks.js), so it rides with its page (move, rotate, delete), is in Undo/Redo, is kept in the
   browser (PH-227) and prints (PH-228) with no change to those paths:
     { type: 'field', kind: 'text'|'checkbox'|'date'|'signature', name, required, size (text/date; 0 = Auto),
       format (date: an Acrobat AFDate format such as 'mm/dd/yyyy'), box, rot, created }
   What is typed into a field is not part of the mark (typing isn't an Undo step): it is a form value, kept with the
   PDF's own field values under FIELD_VALUES, by mark id (a rename keeps the value).

   Detect fields: detectFields() turns a page's blank underlines (thin horizontal lines, "____" runs) and empty boxes
   into suggested fields. */
import { newMarkId } from './marks.js';
import { charsOf } from './select.js';

export const FIELD_KINDS = [
  { value: 'text', tool: 'field-text', label: 'Text field', short: 'Text' },
  { value: 'checkbox', tool: 'field-checkbox', label: 'Checkbox', short: 'Checkbox' },
  { value: 'date', tool: 'field-date', label: 'Date field', short: 'Date' },
  { value: 'signature', tool: 'field-signature', label: 'Signature field', short: 'Signature' },
  // Initials (BLK-121): a signature field for initials; written as a /Sig field like a signature.
  { value: 'initials', tool: 'field-initials', label: 'Initials field', short: 'Initials' },
];
/** Kinds a person signs (drawn with Sign here, written as /Sig fields). */
export const isSignKind = (kind) => kind === 'signature' || kind === 'initials';
/** Ribbon tool -> field kind. */
export const FIELD_TOOLS = new Map(FIELD_KINDS.map((k) => [k.tool, k.value]));
const KINDS = new Set(FIELD_KINDS.map((k) => k.value));
export const fieldLabel = (kind) => FIELD_KINDS.find((k) => k.value === kind)?.label || 'Form field';
/** The key in the workbench's form values that holds my fields' values ({ markId: value }). Not a source id. */
export const FIELD_VALUES = '@fields';
export const DATE_FORMATS = ['mm/dd/yyyy', 'dd/mm/yyyy', 'yyyy-mm-dd', 'mmm d, yyyy'];
/** Font sizes for text and date fields; 0 is Auto (the text shrinks to fit, as PDF viewers do). */
export const FIELD_SIZES = [0, 8, 10, 12, 14, 18];
/** A field made by a click (no drag) gets this size, in points. */
export const DEFAULT_FIELD = { text: { w: 160, h: 20 }, checkbox: { w: 14, h: 14 }, date: { w: 100, h: 20 }, signature: { w: 180, h: 36 }, initials: { w: 60, h: 30 } };
export const MIN_FIELD = 8;

/** A name a PDF form can use: no dots (they make a field hierarchy), single spaces, at most 60 characters. */
export function cleanName(s) {
  return String(s ?? '').replace(/[.\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
}

/** `base`, or base_2, base_3… — the first one not in `taken` (a Set of names). */
export function uniqueName(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

/** The words just right of a box on its row (a checkbox's label: "☐ Extended warranty"), '' when there are none. */
export function labelAfter(lines, box) {
  let best = null;
  for (const l of lines || []) {
    if (l.y < box.y - 6 || l.y > box.y + box.h) continue;
    const after = charsOf(l).filter((c) => c.x0 >= box.x + box.w - 2);
    if (!after.length) continue;
    const gap = after[0].x0 - (box.x + box.w);
    // Up to the next wide gap: the label, not the rest of the row.
    let end = 1;
    while (end < after.length && after[end].x0 - after[end - 1].x1 < 12) end += 1;
    const text = cleanLabel(after.slice(0, end).map((c) => c.ch).join(''));
    if (gap < 24 && text && (!best || gap < best.gap)) best = { text, gap };
  }
  return best?.text || '';
}

/**
 * The words that label a field at `box` (PDF points): the text just left of it on the same row ("Buyer name:" before a
 * blank line, including the part of a line before its "____"), else the line just above it. '' when there is none.
 */
export function labelFor(lines, box) {
  const mid = box.y + Math.min(box.h, 24) / 2;
  let best = null;
  for (const l of lines || []) {
    const top = l.y + (l.ascent ?? 0.8) * l.size;
    const bottom = l.y + (l.descent ?? -0.22) * l.size;
    const sameRow = (l.y >= box.y - 6 && l.y <= box.y + box.h) || (mid >= bottom && mid <= top);
    if (sameRow) {
      const before = charsOf(l).filter((c) => c.x1 <= box.x + 2);
      if (!before.length) continue;
      const gap = box.x - before[before.length - 1].x1;
      const text = before.map((c) => c.ch).join('');
      if (gap < 160 && cleanLabel(text) && (!best || best.row !== true || gap < best.gap)) best = { text, gap, row: true };
      continue;
    }
    // The line just above (a label over a box), overlapping it sideways.
    const above = bottom - (box.y + box.h);
    if (above >= -1 && above < 18 && l.x < box.x + box.w && l.x + l.w > box.x - 4 && !best?.row && (!best || above < best.gap)) {
      if (cleanLabel(l.text)) best = { text: l.text, gap: above, row: false };
    }
  }
  return best ? cleanLabel(best.text) : '';
}

/** "Buyer name: ____" -> "Buyer name"; the last few words of a long label. */
export function cleanLabel(text) {
  let t = String(text || '').replace(/_{2,}|\.{3,}|…+/g, ' ').replace(/[\s:;\-–—*#(]+$/g, '').replace(/^[\s:;\-–—*#)]+/g, '');
  t = t.replace(/\s+/g, ' ').trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return '';
  const words = t.split(' ');
  if (t.length > 32) t = words.slice(-4).join(' ');
  return cleanName(t);
}

/** The kind a label suggests: "Signature"/"Sign here" -> signature, "Date"/"DOB" -> date, else `fallback`. */
export function kindForLabel(label, fallback = 'text') {
  if (fallback === 'checkbox') return fallback;
  const l = String(label || '');
  const date = /\b(date|dob)\b/i;
  const sign = /\bsign(ature|ed|\s+here)?\b/i;
  // The last word decides ("Date signed" is a date, "Signature date" too); then any mention.
  const last = l.trim().split(/\s+/).pop() || '';
  if (date.test(last) || /^date\b/i.test(l.trim())) return 'date';
  if (sign.test(l)) return 'signature';
  if (date.test(l)) return 'date';
  return fallback;
}

/** A unique name for a new field: its label ("Buyer name", "Buyer name_2") or kind_n ("text_1", "checkbox_2"). */
export function suggestName(kind, label, taken) {
  const base = cleanName(label);
  if (base) return uniqueName(base, taken);
  for (let n = 1; ; n += 1) if (!taken.has(`${kind}_${n}`)) return `${kind}_${n}`;
}

/** A new field mark. */
export function fieldMark({ kind, box, rot = 0, name, required = false, size = 0, format = DATE_FORMATS[0], signer = null }) {
  const m = { id: newMarkId(), type: 'field', kind, name, required, box, rot };
  if (signer != null) m.signer = signer;
  if (kind === 'text' || kind === 'date') m.size = size;
  if (kind === 'date') m.format = format;
  return m;
}

/**
 * Fields only (BLK-121): the field marks as a plain list, for an app that stores the layout instead of writing it into
 * the PDF: [{ page (0-based page of the original file, so moving pages in the workbench changes nothing), kind, name, required, signer, x, y, w, h (PDF points,
 * the page's unrotated space, origin bottom-left), rot, format? }], in page order.
 */
export function exportFields(pages) {
  const out = [];
  (pages || []).forEach((p, i) => {
    for (const m of p.marks || []) {
      if (m.type !== 'field') continue;
      const f = { page: Number.isInteger(p.index) ? p.index : i, kind: m.kind, name: m.name, required: !!m.required, signer: m.signer ?? null,
        x: m.box.x, y: m.box.y, w: m.box.w, h: m.box.h, rot: m.rot || 0 };
      if (m.kind === 'date') f.format = m.format || DATE_FORMATS[0];
      out.push(f);
    }
  });
  return out;
}

/** The other way: a list from exportFields back to field marks, as { [original page index]: [marks] }. Unusable rows are skipped. */
export function importFields(list) {
  const byPage = {};
  for (const f of Array.isArray(list) ? list : []) {
    const m = fieldMark({ kind: f?.kind, box: { x: f?.x, y: f?.y, w: f?.w, h: f?.h }, rot: f?.rot || 0, name: cleanName(f?.name),
      required: !!f?.required, signer: f?.signer ?? null, format: f?.format || DATE_FORMATS[0] });
    if (!Number.isInteger(f?.page) || f.page < 0 || !validField(m)) continue;
    (byPage[f.page] ||= []).push(m);
  }
  return byPage;
}

/** Names of the field marks in `pages`, skipping the mark `exceptId`. */
export function fieldNames(pages, exceptId = null) {
  const out = new Set();
  for (const p of pages || []) for (const m of p.marks || []) if (m.type === 'field' && m.id !== exceptId) out.add(m.name);
  return out;
}

/** How many fields I've made. */
export const fieldCount = (pages) => (pages || []).reduce((n, p) => n + (p.marks || []).filter((m) => m.type === 'field').length, 0);

const num = (n) => typeof n === 'number' && Number.isFinite(n);
/** A kept field mark is usable: a known kind, a name and a box. */
export function validField(m) {
  const b = m?.box;
  return KINDS.has(m?.kind) && typeof m.name === 'string' && !!cleanName(m.name) && !!b && [b.x, b.y, b.w, b.h].every(num);
}

/** What a date format looks like filled in, for the field's placeholder ("mm/dd/yyyy"). */
export const datePlaceholder = (format) => format || DATE_FORMATS[0];

/* ---- Detect fields ---- */

const overlap = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};
/** True when two boxes cover the same place (more than `share` of the smaller one). */
export const sameSpot = (a, b, share = 0.3) => overlap(a, b) > share * Math.min(a.w * a.h, b.w * b.h);

/** Does any letter (not an underscore or dot leader) sit inside `box`? A filled-in blank isn't proposed. */
function hasWords(lines, box) {
  for (const l of lines || []) {
    for (const c of charsOf(l)) {
      if (/[\s_.…]/.test(c.ch)) continue;
      const cx = (c.x0 + c.x1) / 2;
      const cy = l.y + l.size * 0.3;
      if (cx > box.x && cx < box.x + box.w && cy > box.y && cy < box.y + box.h) return true;
    }
  }
  return false;
}

/** Runs of three or more underscores in the page's lines: [{ x0, x1, y }] (y where the underscore is drawn). */
export function underscoreRuns(lines) {
  const out = [];
  for (const l of lines || []) {
    const cs = charsOf(l);
    for (const m of String(l.text || '').matchAll(/_{3,}/g)) {
      // text is indexed by UTF-16; chars by code point. Count code points up to the match.
      const start = Array.from(l.text.slice(0, m.index)).length;
      const end = start + m[0].length;
      if (!cs[start] || !cs[end - 1]) continue;
      out.push({ x0: cs[start].x0, x1: cs[end - 1].x1, y: l.y - l.size * 0.12 });
    }
  }
  return out;
}

/**
 * Suggested fields for one page. `lines` are its text lines (select.js shape), `rules` { hlines: [{ x0, x1, y }],
 * rects: [{ x, y, w, h }] } from pathRules (pageObjects.js), `view` the page box [x0, y0, x1, y1], `existing` boxes
 * already holding a field (the PDF's own and mine), `taken` the names in use.
 * Returns [{ id, kind, box, name, label }] top to bottom, left to right. Simple on purpose:
 *   - a blank underline 30pt or longer (not a near full-width rule) -> a text field sitting on it;
 *   - an empty square box 6–24pt -> a checkbox; an empty box 40pt+ wide and 12–60pt tall -> a text field;
 *   - the label before it names it, and "Date"/"Signature" in the label make it a date or signature field.
 */
export function detectFields({ lines = [], rules = {}, view = [0, 0, 612, 792], existing = [], taken = new Set() } = {}) {
  const pageW = Math.abs(view[2] - view[0]) || 612;
  const cands = [];
  // Boxes first: a box drawn with its own bottom line is a box, not an underline.
  for (const r of rules.rects || []) {
    if (r.w < 6 || r.h < 6) continue;
    const square = Math.abs(r.w - r.h) <= 3 && r.w <= 24;
    if (square) { cands.push({ kind: 'checkbox', box: { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 } }); continue; }
    if (r.w < 40 || r.h < 12 || r.h > 60 || r.w > pageW * 0.9) continue;
    cands.push({ kind: 'text', box: { x: r.x + 2, y: r.y + 2, w: r.w - 4, h: r.h - 4 }, boxed: true });
  }
  const unders = [...(rules.hlines || []), ...underscoreRuns(lines)]
    .filter((u) => u.x1 - u.x0 >= 30 && u.x1 - u.x0 <= pageW * 0.8)
    .sort((a, b) => b.y - a.y || a.x0 - b.x0);
  for (const u of unders) {
    const box = { x: u.x0, y: u.y + 1, w: u.x1 - u.x0, h: 16 };
    cands.push({ kind: 'text', box });
  }
  const out = [];
  const names = new Set(taken);
  for (const c of cands) {
    if (hasWords(lines, c.box)) continue;
    if (existing.some((b) => sameSpot(b, c.box))) continue;
    if (out.some((o) => sameSpot(o.box, c.box))) continue;
    const label = (c.kind === 'checkbox' && labelAfter(lines, c.box)) || labelFor(lines, c.box);
    const kind = kindForLabel(label, c.kind);
    // A signature line gets room for a signature above it.
    const box = kind === 'signature' && !c.boxed ? { ...c.box, h: 28 } : c.box;
    const name = suggestName(kind, label, names);
    names.add(name);
    out.push({ kind, box, name, label });
  }
  out.sort((a, b) => (b.box.y + b.box.h) - (a.box.y + a.box.h) || a.box.x - b.box.x);
  return out.map((s, i) => ({ id: `s${i + 1}`, ...s }));
}
