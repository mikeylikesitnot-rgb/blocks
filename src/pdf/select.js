/* The Select tool's text model (PH-225). Pure helpers over a page's lines, the same lines
   Edit text, Search and Export use (pageTextLines, or the OCR result for a read scan).
   A line is { id, x, y (baseline), w, size, ascent, descent, text, chars? } in PDF points;
   `chars` is [{ ch, x0, x1 }] one per code point of `text`. Lines without `chars` (older
   reads) get them spread evenly over the line's width.

   A place in the text is a caret { line, i }: line is an index into lines, i is 0..chars.length.
   A selection is two carets (anchor and focus) in any order. */
import { newMarkId } from './marks.js';

/**
 * Characters of `str` laid over [x, x + w]: each gets a share of the width in proportion
 * to `measure(ch)` (a canvas measure in the browser; equal shares without one).
 */
export function spreadText(str, x, w, measure) {
  const cs = Array.from(String(str));
  if (!cs.length) return [];
  const ws = cs.map((ch) => {
    const m = measure ? measure(ch) : 1;
    return Number.isFinite(m) && m > 0 ? m : (/\s/.test(ch) ? 0.3 : 0.5);
  });
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  let at = x;
  return cs.map((ch, k) => {
    const x0 = at;
    at += (ws[k] / total) * w;
    return { ch, x0, x1: at };
  });
}

/** A line's characters (its own, or spread evenly over its width). */
export function charsOf(line) {
  if (Array.isArray(line.chars) && line.chars.length === Array.from(line.text || '').length) return line.chars;
  return spreadText(line.text || '', line.x, line.w);
}

/** Top and bottom (PDF y, top > bottom) of the band a line's letters fill. */
export function lineBand(l) {
  const asc = Number.isFinite(l.ascent) ? l.ascent : 0.8;
  const desc = Number.isFinite(l.descent) ? l.descent : -0.22;
  return { top: l.y + asc * l.size, bottom: l.y + desc * l.size };
}

/** The caret in `line` nearest x: before the first character whose middle is right of x. */
export function caretAt(line, x) {
  const cs = charsOf(line);
  for (let i = 0; i < cs.length; i += 1) if (x < (cs[i].x0 + cs[i].x1) / 2) return i;
  return cs.length;
}

/** The character of `line` under x (the nearest one at either end). */
export function charAt(line, x) {
  const cs = charsOf(line);
  for (let i = 0; i < cs.length; i += 1) if (x < cs[i].x1) return i;
  return Math.max(0, cs.length - 1);
}

/**
 * The caret under point [x, y] (PDF points). strict: only on a line's letters (a click that
 * starts a selection); otherwise the nearest line (a drag that wanders between lines).
 */
export function hitText(lines, [x, y], strict = true) {
  let best = -1;
  let bestD = Infinity;
  lines.forEach((l, k) => {
    const b = lineBand(l);
    const pad = l.size * 0.25;
    const dy = y > b.top ? y - b.top : y < b.bottom ? b.bottom - y : 0;
    const dx = x < l.x - pad ? l.x - pad - x : x > l.x + l.w + pad ? x - (l.x + l.w + pad) : 0;
    if (strict) {
      if (dy === 0 && dx === 0 && best < 0) best = k;
      return;
    }
    const d = dy * 4 + dx; // rows matter more than columns
    if (d < bestD) { bestD = d; best = k; }
  });
  return best < 0 ? null : { line: best, i: caretAt(lines[best], x) };
}

const before = (a, b) => a.line < b.line || (a.line === b.line && a.i <= b.i);
/** The two carets in reading order. */
export const ordered = (a, b) => (before(a, b) ? [a, b] : [b, a]);
/** True when nothing lies between the carets. */
export const collapsed = (a, b) => a.line === b.line && a.i === b.i;

/** Each line's part of a selection: [{ line, s, e }] with s < e (character indexes). */
export function selSegments(lines, a, b) {
  const [p, q] = ordered(a, b);
  const out = [];
  for (let k = p.line; k <= q.line; k += 1) {
    const n = charsOf(lines[k]).length;
    const s = k === p.line ? p.i : 0;
    const e = k === q.line ? q.i : n;
    if (e > s) out.push({ line: k, s, e });
  }
  return out;
}

/** The box (PDF points) a run of characters [s, e) of a line covers. */
export function segmentBox(line, s, e) {
  const cs = charsOf(line);
  const b = lineBand(line);
  const x0 = cs[s].x0;
  return { x: x0, y: b.bottom, w: Math.max(0.5, cs[e - 1].x1 - x0), h: b.top - b.bottom };
}

/** Boxes to shade for a selection, one per line. */
export const selRects = (lines, a, b) => selSegments(lines, a, b).map(({ line, s, e }) => segmentBox(lines[line], s, e));

const sameRow = (l, m) => Math.abs(l.y - m.y) < Math.min(l.size, m.size) * 0.35;

/** The selected text: lines joined by newlines (pieces of one row by a space). */
export function selText(lines, a, b) {
  let out = '';
  let prev = null;
  for (const { line, s, e } of selSegments(lines, a, b)) {
    const l = lines[line];
    if (prev) out += sameRow(prev, l) ? ' ' : '\n';
    out += charsOf(l).slice(s, e).map((c) => c.ch).join('');
    prev = l;
  }
  return out;
}

/** The word around character i of a line: [s, e). Spaces between words select themselves. */
export function wordAt(line, i) {
  const cs = charsOf(line);
  if (!cs.length) return [0, 0];
  const k = Math.max(0, Math.min(cs.length - 1, i));
  const space = (c) => /\s/.test(c.ch);
  const kind = space(cs[k]);
  let s = k;
  let e = k + 1;
  while (s > 0 && space(cs[s - 1]) === kind) s -= 1;
  while (e < cs.length && space(cs[e]) === kind) e += 1;
  return [s, e];
}

/** UTF-16 offsets in line.text of a character range (for an input's setSelectionRange). */
export function textOffsets(line, s, e) {
  const cs = charsOf(line);
  const len = (from, to) => cs.slice(from, to).reduce((n, c) => n + c.ch.length, 0);
  return [len(0, s), len(0, e)];
}

/* Text markup marks: highlight, underline and strike-through over selected words.
   { type: 'markup', style: 'hl'|'ul'|'st', color, text, rects: [{ x, y, w, h }], box, rot: 0 }
   `rects` are the filled boxes drawn (the band for a highlight, a thin bar under the baseline or
   through the middle for the others); `box` is the words' area, so the mark is picked by
   clicking the words. rot is 0: the boxes sit in the page's own space and turn with it. */
export const MARKUP_STYLES = {
  hl: { label: 'Highlight', color: '#ffd60a' },
  ul: { label: 'Underline', color: '#0b2a6b' },
  st: { label: 'Strike', color: '#c4161c' },
};

const union = (boxes) => {
  const x = Math.min(...boxes.map((r) => r.x));
  const y = Math.min(...boxes.map((r) => r.y));
  return { x, y, w: Math.max(...boxes.map((r) => r.x + r.w)) - x, h: Math.max(...boxes.map((r) => r.y + r.h)) - y };
};

/** A markup mark over the selection, or null when nothing is selected. */
export function markupMark(lines, a, b, style, color) {
  const segs = selSegments(lines, a, b);
  if (!segs.length) return null;
  const areas = segs.map(({ line, s, e }) => segmentBox(lines[line], s, e));
  const rects = segs.map(({ line }, k) => {
    const l = lines[line];
    const r = areas[k];
    if (style === 'hl') return r;
    const t = Math.max(0.6, l.size * 0.06);
    const y = style === 'ul' ? l.y - l.size * 0.1 - t / 2 : l.y + l.size * 0.28 - t / 2;
    return { x: r.x, y, w: r.w, h: t };
  });
  return {
    id: newMarkId(),
    type: 'markup',
    style,
    color: color || MARKUP_STYLES[style]?.color || '#ffd60a',
    text: selText(lines, a, b),
    rects,
    box: union([...areas, ...rects]),
    rot: 0,
  };
}

const inside = (box, [x, y]) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
const centre = (r) => [r.x + r.w / 2, r.y + r.h / 2];

/**
 * What a dragged box holds: the text whose letters' middles fall inside, the images and
 * marks whose middles fall inside. Returns { text, markIds, imageIds }.
 */
export function boxContents(box, { lines = [], images = [], marks = [] } = {}) {
  let text = '';
  let prev = null;
  for (const l of lines) {
    const b = lineBand(l);
    const cy = (b.top + b.bottom) / 2;
    const got = charsOf(l).filter((c) => inside(box, [(c.x0 + c.x1) / 2, cy])).map((c) => c.ch).join('').trim();
    if (!got) continue;
    if (prev) text += sameRow(prev, l) ? ' ' : '\n';
    text += got;
    prev = l;
  }
  return {
    text,
    markIds: marks.filter((m) => m.box && inside(box, centre(m.box))).map((m) => m.id),
    imageIds: images.filter((img) => inside(box, centre(img.box))).map((img) => img.id),
  };
}
