/* The Comments panel (PH-229): every mark in the document, by page, as a list. Pure helpers. */
import { MARKUP_STYLES } from './select.js';
import { shapeLabel } from './shapes.js';
import { fieldLabel } from './fields.js';

const NAMES = { hl: 'Highlight', ink: 'Drawing', text: 'Text', stamp: 'Stamp', note: 'Note', image: 'Signature', edit: 'Edited line', markup: 'Markup' };

/** A mark's name as people see it ("Highlight", "Underline", "Redaction", "Arrow"…). */
export function markName(m) {
  if (m.type === 'markup') return MARKUP_STYLES[m.style]?.label || 'Markup';
  if (m.type === 'remove') return m.mode === 'redact' ? 'Redaction' : 'Deletion';
  if (m.type === 'shape') return shapeLabel(m.shape);
  if (m.type === 'image') return m.kind === 'initials' ? 'Initials' : 'Signature';
  if (m.type === 'field') return fieldLabel(m.kind);
  return NAMES[m.type] || 'Mark';
}

/** Form fields I made (PH-230) are marks too, but not comments: the panel and its counts leave them out. */
export const isComment = (m) => m.type !== 'field';

/** The filter groups, in the order the panel lists them. */
export const MARK_KINDS = [
  { value: 'note', label: 'Notes', types: ['note'] },
  { value: 'markup', label: 'Highlights & markup', types: ['hl', 'markup'] },
  { value: 'text', label: 'Text & edits', types: ['text', 'edit'] },
  { value: 'ink', label: 'Drawings', types: ['ink'] },
  { value: 'stamp', label: 'Stamps', types: ['stamp'] },
  { value: 'shape', label: 'Shapes', types: ['shape'] },
  { value: 'image', label: 'Signatures', types: ['image'] },
  { value: 'remove', label: 'Deletions & redactions', types: ['remove'] },
];
const KIND_OF = new Map(MARK_KINDS.flatMap((k) => k.types.map((t) => [t, k.value])));
export const markKind = (m) => KIND_OF.get(m.type) || 'other';

/** A one-line text for the list: the note, the words, the stamp… ('' when the mark has none). */
export function markSnippet(m) {
  const clip = (s) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > 120 ? `${t.slice(0, 119)}…` : t; };
  switch (m.type) {
    case 'edit': return clip(`${m.orig ?? ''} → ${m.text ?? ''}`);
    case 'stamp': return clip([m.label, m.date].filter(Boolean).join(' · '));
    case 'note': case 'text': case 'markup': case 'remove': case 'shape': return clip(m.text);
    default: return '';
  }
}

/** "Nov 30, 3:04 PM" (the year only when it isn't this year); '' for marks made before dates were kept. */
export function markDate(created, now = new Date()) {
  if (!created) return '';
  const d = new Date(created);
  if (Number.isNaN(d.getTime())) return '';
  const opts = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleString('en-US', opts);
}

/**
 * The panel's rows: [{ pageIndex, key, marks: [{ id, kind, name, text, created }] }] for pages with marks,
 * in page order and each page's own order (the order they were made). `kind` 'all' or a MARK_KINDS value filters.
 */
export function commentGroups(pages, kind = 'all') {
  const out = [];
  pages.forEach((p, pageIndex) => {
    const marks = (p.marks || [])
      .filter((m) => isComment(m) && (kind === 'all' || markKind(m) === kind))
      .map((m) => ({ id: m.id, type: m.type, kind: markKind(m), name: markName(m), text: markSnippet(m), created: m.created || null, removal: m.type === 'remove', mode: m.mode, shape: m.shape }));
    if (marks.length) out.push({ pageIndex, key: p.key, marks });
  });
  return out;
}

/** How many marks of each kind the document holds: { all, note, markup, … }. */
export function kindCounts(pages) {
  const n = { all: 0 };
  for (const p of pages) for (const m of (p.marks || []).filter(isComment)) { n.all += 1; const k = markKind(m); n[k] = (n[k] || 0) + 1; }
  return n;
}

/** Stamp a new mark with when it was made (marks from before PH-229 have no date). */
export const withCreated = (m, now = Date.now()) => (m && !m.created ? { ...m, created: now } : m);
