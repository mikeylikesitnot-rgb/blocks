/* Smart Tools (PH-234): what the workbench hands an app's `ai` prop. Only the document's text goes out, never
   the file: pdf.js text or OCR lines, with words waiting to be deleted or redacted left out (cutLines) and
   edited lines as edited. The app decides which AI runs; Blocks stays AI-agnostic. */
import { rowsOf } from './export.js';
import { cutLines, removalRects } from './redact.js';

/** The fields "Pull vehicle fields" asks for, in form order. `kind` number fields are whole numbers. */
export const VEHICLE_FIELDS = [
  { key: 'vin', label: 'VIN', kind: 'text' },
  { key: 'year', label: 'Year', kind: 'number' },
  { key: 'make', label: 'Make', kind: 'text' },
  { key: 'model', label: 'Model', kind: 'text' },
  { key: 'trim', label: 'Trim', kind: 'text' },
  { key: 'mileage', label: 'Mileage', kind: 'number' },
  { key: 'owners', label: 'Owners', kind: 'number' },
  { key: 'accidents', label: 'Accidents', kind: 'number' },
  { key: 'serviceRecords', label: 'Service records', kind: 'number' },
  { key: 'titleBrand', label: 'Title brand', kind: 'text' },
];

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * One page's text lines as the download will hold them. `lines` are the page's own lines (pdf.js or OCR, not cut
 * yet); `marks` its marks. A line that loses letters to a removal keeps only what is left; an edited line reads as
 * edited, unless a removal covers the edit (then the edit's words are under a black or white box too, and only the
 * letters left of the old line are used).
 */
export function pageTextFor(lines, marks) {
  const kept = cutLines(lines || [], marks || []);
  const rects = removalRects(marks).filter((r) => r.scope !== 'image');
  const edits = new Map((marks || []).filter((m) => m.type === 'edit').map((m) => [m.lineId, m]));
  return kept.map((l) => {
    const e = edits.get(l.id);
    if (!e) return l;
    if (e.box && rects.some((r) => overlaps(r, e.box))) return l;
    return { ...l, text: e.text };
  }).filter((l) => l.text && l.text.trim());
}

/**
 * The document's text for AI: `pages` = [{ lines, marks }] in document order. Each page with text starts with a
 * "--- Page N ---" line; rows are read top to bottom, cells left to right (tab between them).
 * Returns { text, chars, pages (all), textPages (pages with any text) }.
 */
export function docText(pages) {
  const parts = [];
  let textPages = 0;
  pages.forEach((p, i) => {
    const lines = pageTextFor(p.lines, p.marks).map((l) => ({ ...l, x: l.x ?? 0, y: l.y ?? 0, size: l.size || 10 }));
    if (!lines.length) return;
    textPages += 1;
    parts.push(`--- Page ${i + 1} ---\n${rowsOf(lines).map((r) => r.cells.join('\t')).join('\n')}`);
  });
  const text = parts.join('\n\n');
  return { text, chars: text.length, pages: pages.length, textPages };
}

/** "~12k characters", "640 characters". */
export function charsLabel(n) {
  if (n < 1000) return `${n} character${n === 1 ? '' : 's'}`;
  return `~${n < 10000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') : Math.round(n / 1000)}k characters`;
}

/** What a Smart Tools button sends, in words: "Sends the text of 8 pages (~12k characters) to Claude". */
export function sendsLabel({ textPages, chars }, to = 'AI') {
  return `Sends the text of ${textPages} page${textPages === 1 ? '' : 's'} (${charsLabel(chars)}) to ${to}`;
}

/** A field's value from the form box: numbers as whole numbers (commas and "mi" allowed), text trimmed; '' = null. */
export function fieldValue(def, raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (def.kind !== 'number') return def.key === 'vin' ? s.toUpperCase().replace(/\s+/g, '') : s;
  const n = Number(s.replace(/[,\s]|mi(les)?$/gi, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/** The review form's values as plain text (Copy): "VIN: 1HG…" per line, empty fields left out. */
export function fieldsText(values) {
  return VEHICLE_FIELDS.filter((f) => values[f.key] != null && values[f.key] !== '').map((f) => `${f.label}: ${values[f.key]}`).join('\n');
}
