/* Stamp every page (PH-231): page numbers, header & footer, watermark and Bates numbers.
   A stamp is a document-level setting, not text baked into pages: its numbers are worked out from the page list as
   it is when the PDF is written (download, print, extract, split), so moving or deleting pages keeps them right.
   Pure helpers shared by the workbench (screen preview) and the PDF writer (ops.js).

   A stamp: { id, kind: 'pages' | 'hf' | 'watermark' | 'bates', range: { mode: 'all'|'odd'|'even'|'custom', custom },
              size, color, mx, my (margins in points from the side and from the top/bottom edge), created, … }
     pages      { format, pos }                       page numbers: a format with {page} and {pages}
     hf         { header: [l, c, r], footer: [l, c, r] } text with {page} {pages} {date} {file} {bates}
     watermark  { text, angle, opacity, layer: 'over' | 'behind' }   centred on the page
     bates      { prefix, start, digits, suffix, pos } numbered in order over the pages in its range
   pos is t|b (top, bottom) + l|c|r. Layout is in the page's upright view (as shown, after its rotation), in points
   with the origin at the bottom left, so stamps follow a turned page. Text is Helvetica (like text marks). */
import { helveticaWidth } from './shapes.js';
import { shortDate, unsupportedChars } from './marks.js';

export const STAMP_KINDS = [
  { value: 'pages', label: 'Page numbers' },
  { value: 'hf', label: 'Header & footer' },
  { value: 'watermark', label: 'Watermark' },
  { value: 'bates', label: 'Bates numbers' },
];
export const PAGE_FORMATS = ['Page {page} of {pages}', 'Page {page}', '{page}', '{page} / {pages}', '{page} of {pages}', '- {page} -'];
export const POSITIONS = [
  { value: 'tl', label: 'Top left' }, { value: 'tc', label: 'Top centre' }, { value: 'tr', label: 'Top right' },
  { value: 'bl', label: 'Bottom left' }, { value: 'bc', label: 'Bottom centre' }, { value: 'br', label: 'Bottom right' },
];
export const STAMP_COLORS = [
  { value: '#000000', label: 'Black' },
  { value: '#6b6b6b', label: 'Grey' },
  { value: '#0b2a6b', label: 'Blue ink' },
  { value: '#c4161c', label: 'Red' },
];
export const TOKENS = ['{page}', '{pages}', '{date}', '{file}', '{bates}'];

let nextStamp = 1;
export const newStampId = () => `st${nextStamp++}`;
/** After restoring kept stamps: new ids start past `n`. */
export const stampIdsPast = (n) => { nextStamp = Math.max(nextStamp, n + 1); };

/** A new stamp of `kind` with its defaults (no id yet: Apply gives it one). */
export function defaultStamp(kind) {
  const base = { kind, range: { mode: 'all', custom: '' }, size: 10, color: '#000000', mx: 36, my: 24 };
  switch (kind) {
    case 'pages': return { ...base, format: PAGE_FORMATS[0], pos: 'bc' };
    case 'hf': return { ...base, header: ['', '', ''], footer: ['', '{date}', 'Page {page} of {pages}'] };
    case 'watermark': return { ...base, text: 'CONFIDENTIAL', size: 60, angle: 45, opacity: 0.25, color: '#c4161c', layer: 'over' };
    case 'bates': return { ...base, prefix: '', start: 1, digits: 6, suffix: '', pos: 'br' };
    default: throw new Error(`Unknown stamp kind ${kind}`);
  }
}

const num = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
/** A stamp read back from storage (or a dialog) with every setting inside its limits; null if it isn't one. */
export function cleanStamp(s) {
  if (!s || typeof s !== 'object' || !STAMP_KINDS.some((k) => k.value === s.kind)) return null;
  const d = defaultStamp(s.kind);
  const mode = ['all', 'odd', 'even', 'custom'].includes(s.range?.mode) ? s.range.mode : 'all';
  const out = {
    ...d,
    id: typeof s.id === 'string' ? s.id : undefined,
    created: Number.isFinite(s.created) ? s.created : undefined,
    range: { mode, custom: String(s.range?.custom ?? '') },
    size: num(s.size, 4, 200, d.size),
    color: /^#[0-9a-f]{6}$/i.test(String(s.color)) ? s.color : d.color,
    mx: num(s.mx, 0, 300, d.mx),
    my: num(s.my, 0, 300, d.my),
  };
  const pos = POSITIONS.some((p) => p.value === s.pos) ? s.pos : d.pos;
  const three = (a) => [0, 1, 2].map((i) => String((Array.isArray(a) ? a[i] : '') ?? ''));
  if (s.kind === 'pages') Object.assign(out, { format: String(s.format ?? d.format), pos });
  if (s.kind === 'hf') Object.assign(out, { header: three(s.header), footer: three(s.footer) });
  if (s.kind === 'watermark') {
    Object.assign(out, {
      text: String(s.text ?? ''), angle: num(s.angle, -180, 180, d.angle), opacity: num(s.opacity, 0.05, 1, d.opacity),
      layer: s.layer === 'behind' ? 'behind' : 'over',
    });
  }
  if (s.kind === 'bates') {
    Object.assign(out, {
      prefix: String(s.prefix ?? ''), suffix: String(s.suffix ?? ''), pos,
      start: Math.floor(num(s.start, 0, 1e12, 1)), digits: Math.floor(num(s.digits, 1, 12, 6)),
    });
  }
  return out;
}

/** The 1-based page numbers a custom range names ("1-3, 7"), ignoring parts past `total` (pages deleted since). */
function customPages(text, total) {
  const set = new Set();
  for (const part of String(text || '').split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    for (let n = Math.max(1, a); n <= Math.min(b, total); n += 1) set.add(n);
  }
  return set;
}

/** Is page `n` (1-based) of `total` in the stamp's range? */
export function inRange(range, n, total) {
  const mode = range?.mode || 'all';
  if (mode === 'odd') return n % 2 === 1;
  if (mode === 'even') return n % 2 === 0;
  if (mode === 'custom') return customPages(range.custom, total).has(n);
  return true;
}

/** What's wrong with a custom range for the dialog ('' when fine): bad parts, backwards, or no page in it. */
export function rangeError(range, total) {
  if (range?.mode !== 'custom') return '';
  const parts = String(range.custom || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return 'Type pages, like 1-3, 7.';
  for (const part of parts) {
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part);
    if (!m) return `“${part}” is not a page or range.`;
    if (m[2] !== undefined && Number(m[2]) < Number(m[1])) return `“${part}” runs backwards.`;
    if (Number(m[1]) < 1) return `“${part}” is not a page.`;
  }
  if (!customPages(range.custom, total).size) return `None of those pages are in this ${total}-page document.`;
  return '';
}

/** Bates label for the `i`th stamped page (0-based): prefix + start + i padded to `digits` + suffix. */
export const batesLabel = (s, i) => `${s.prefix || ''}${String((s.start ?? 1) + i).padStart(s.digits || 1, '0')}${s.suffix || ''}`;

/** Fill a text's tokens for page `n` of `total`. */
export function fillTokens(text, { n, total, date, file, bates }) {
  return String(text || '').replace(/\{(page|pages|date|file|bates)\}/g, (_, t) => ({
    page: String(n), pages: String(total), date: date || '', file: file || '', bates: bates || '',
  })[t]);
}

/** Every character the stamps would write that Helvetica can't draw (they print as "?"). */
export function stampUnsupported(s, file = '') {
  const texts = s.kind === 'pages' ? [s.format] : s.kind === 'hf' ? [...s.header, ...s.footer] : s.kind === 'watermark' ? [s.text] : [s.prefix, s.suffix];
  if (s.kind === 'hf' && texts.some((t) => t.includes('{file}'))) texts.push(file);
  return unsupportedChars(texts.join(''));
}

/** A one-line description of a stamp for the Stamps list. */
export function stampSummary(s) {
  const range = { all: 'all pages', odd: 'odd pages', even: 'even pages', custom: `pages ${s.range.custom}` }[s.range.mode];
  const where = (p) => POSITIONS.find((x) => x.value === p)?.label.toLowerCase();
  if (s.kind === 'pages') return `“${s.format}”, ${where(s.pos)}, ${range}`;
  if (s.kind === 'hf') {
    const parts = [...s.header, ...s.footer].filter((t) => t.trim());
    return `${parts.length ? parts.map((t) => `“${t}”`).join(' · ') : 'Empty'}, ${range}`;
  }
  if (s.kind === 'watermark') return `“${s.text}”, ${Math.round(s.opacity * 100)}% ${s.layer === 'behind' ? 'behind' : 'over'} content, ${range}`;
  return `${batesLabel(s, 0)}…, ${where(s.pos)}, ${range}`;
}

/**
 * Work out every stamp for a document of `total` pages. Returns itemsFor(n, w, h): the texts to draw on page n
 * (1-based), laid out in its upright view w × h points: [{ text, x, y, size, angle, color, opacity, behind }]
 * with (x, y) the start of the baseline and angle in degrees counter-clockwise. `widthOf(text, size)` measures.
 */
export function stampPlan(stamps, total, { file = '', date = shortDate() } = {}, widthOf = helveticaWidth) {
  const list = (stamps || []).filter(Boolean);
  // Bates numbers count the pages in their own range, in order.
  const bates = list.map((s) => {
    if (s.kind !== 'bates') return null;
    const m = new Map();
    let i = 0;
    for (let n = 1; n <= total; n += 1) if (inRange(s.range, n, total)) m.set(n, batesLabel(s, i++));
    return m;
  });
  const firstBates = bates.find(Boolean);
  return (n, w, h) => {
    const ctx = { n, total, date, file, bates: firstBates?.get(n) || '' };
    const out = [];
    const at = (text, pos, s) => {
      const t = String(text || '');
      if (!t.trim()) return;
      const tw = widthOf(t, s.size);
      const x = pos[1] === 'l' ? s.mx : pos[1] === 'c' ? (w - tw) / 2 : w - s.mx - tw;
      const y = pos[0] === 't' ? h - s.my - s.size * 0.72 : s.my; // 0.72: Helvetica's cap height
      out.push({ text: t, x, y, size: s.size, angle: 0, color: s.color, opacity: 1, behind: false });
    };
    list.forEach((s, k) => {
      if (!inRange(s.range, n, total)) return;
      if (s.kind === 'pages') at(fillTokens(s.format, ctx), s.pos, s);
      else if (s.kind === 'bates') at(bates[k].get(n), s.pos, s);
      else if (s.kind === 'hf') {
        // A text with {bates} on a page without a Bates number is left off (not "ID " on its own).
        const fill = (t) => (!ctx.bates && String(t).includes('{bates}') ? '' : fillTokens(t, ctx));
        ['l', 'c', 'r'].forEach((side, i) => {
          at(fill(s.header[i]), `t${side}`, s);
          at(fill(s.footer[i]), `b${side}`, s);
        });
      } else if (s.kind === 'watermark') {
        const t = fillTokens(s.text, ctx);
        if (!t.trim()) return;
        const tw = widthOf(t, s.size);
        const a = (s.angle * Math.PI) / 180;
        // Centre the text's middle (half its width, about a third of its size up) on the page's middle.
        const dx = -tw / 2;
        const dy = -s.size * 0.35;
        out.push({
          text: t, x: w / 2 + dx * Math.cos(a) - dy * Math.sin(a), y: h / 2 + dx * Math.sin(a) + dy * Math.cos(a),
          size: s.size, angle: s.angle, color: s.color, opacity: s.opacity, behind: s.layer === 'behind',
        });
      }
    });
    return out;
  };
}
