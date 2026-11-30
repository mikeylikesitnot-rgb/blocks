/* Shapes (PH-229): rectangle, oval, line, arrow and callout marks. Pure helpers shared by the
   markup layer (drawing, handles) and the PDF writer (ops.js drawMark), so both draw the same geometry.

   A shape is a mark { type: 'shape', shape, color, width, fill, fillOpacity, box, rot, created } in PDF points
   (see marks.js):
     rect, oval   box is the shape's bounds (in the page's own space, so it turns with the page)
     line, arrow  pts [[x, y], [x, y]] start and end (the arrow's head is at the end); box is their bounds, padded
     callout      box is the text box (upright as the person saw it, like a text mark: rot), tip [x, y] is where
                  the leader points, text and size the words in Helvetica
   fill is null (none) or a colour; fillOpacity 0..1. width is the stroke in points. */

import { StandardFontEmbedder, StandardFonts } from 'pdf-lib';
import { unsupportedChars } from './marks.js';
import { validField } from './fields.js';

export const SHAPES = [
  { value: 'rect', label: 'Rectangle' },
  { value: 'oval', label: 'Oval' },
  { value: 'line', label: 'Line' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'callout', label: 'Callout' },
];
export const SHAPE_TOOLS = new Set(SHAPES.map((s) => s.value));
export const shapeLabel = (shape) => SHAPES.find((s) => s.value === shape)?.label || 'Shape';
export const STROKE_WIDTHS = [1, 2, 3, 4, 6];
export const FILL_OPACITIES = [{ value: 0.25, label: '25%' }, { value: 0.5, label: '50%' }, { value: 1, label: '100%' }];
export const CALLOUT_PAD = 4;
export const CALLOUT_WIDTH = 150;
export const LINE_HEIGHT = 1.2;
/** A shape made by a click (no drag) gets this size, in points. */
export const DEFAULT_SIZE = { w: 100, h: 60 };

/** Shift while drawing: a square box (the larger side wins), keeping the drag's direction. */
export function squareFrom(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  return [a[0] + (dx < 0 ? -n : n), a[1] + (dy < 0 ? -n : n)];
}

/** Shift while drawing a line: snap the end to the nearest 45° from `a`, keeping its length. */
export function snap45(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (!len) return [...b];
  const step = Math.PI / 4;
  const ang = Math.round(Math.atan2(dy, dx) / step) * step;
  const r = (n) => Math.round(n * 1000) / 1000;
  return [r(a[0] + len * Math.cos(ang)), r(a[1] + len * Math.sin(ang))];
}

/** Arrow head size for a stroke width, in points. */
export const headLength = (width = 2) => Math.max(8, width * 4);

/**
 * The arrow head for a line from a to b: `end` is where the shaft stops (so a thick stroke's square end doesn't
 * poke through the point) and `head` the triangle [tip, left, right]. A very short line gets a smaller head.
 */
export function arrowHead(a, b, width = 2) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const L = Math.min(headLength(width), len * 0.6);
  const ux = dx / len;
  const uy = dy / len;
  const base = [b[0] - ux * L, b[1] - uy * L];
  const half = L * 0.45;
  return {
    end: [b[0] - ux * L * 0.6, b[1] - uy * L * 0.6],
    head: [[b[0], b[1]], [base[0] - uy * half, base[1] + ux * half], [base[0] + uy * half, base[1] - ux * half]],
  };
}

/** The box around a line or arrow, padded so its stroke and head are inside (for picking and box select). */
export function lineBounds(pts, width = 2, arrow = false) {
  const pad = Math.max(width, 2) / 2 + (arrow ? headLength(width) * 0.45 : 0);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + pad * 2, h: Math.max(...ys) - Math.min(...ys) + pad * 2 };
}

/** Where a callout's leader leaves its box: the box edge on the way from its middle to the tip; null when the tip is inside. */
export function calloutAnchor(box, tip) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = tip[0] - cx;
  const dy = tip[1] - cy;
  if (Math.abs(dx) <= box.w / 2 && Math.abs(dy) <= box.h / 2) return null;
  const t = Math.min(dx ? (box.w / 2) / Math.abs(dx) : Infinity, dy ? (box.h / 2) / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

/**
 * Break text into lines no wider than maxW (newlines kept, words wrapped, a word longer than the line split by
 * letters). `widthOf(str)` measures in the same units as maxW.
 */
export function wrapText(text, maxW, widthOf) {
  const out = [];
  const split = (line) => {
    while (line.length > 1 && widthOf(line) > maxW) {
      let k = line.length - 1;
      while (k > 1 && widthOf(line.slice(0, k)) > maxW) k -= 1;
      out.push(line.slice(0, k));
      line = line.slice(k);
    }
    return line;
  };
  for (const para of String(text ?? '').split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      if (/^\s+$/.test(word)) {
        if (!line || widthOf(line + word) <= maxW) line += word; else { out.push(line); line = ''; }
        continue;
      }
      if (widthOf(line + word) <= maxW) { line += word; continue; }
      if (line.trim()) out.push(line.replace(/\s+$/, ''));
      line = split(word);
    }
    out.push(line);
  }
  return out;
}

let helv;
/**
 * Width in points of `str` in Helvetica at `size`, with pdf-lib's own Helvetica widths, so the screen wraps a callout
 * exactly where the download does. Letters the standard font can't draw are measured as "?" (what the PDF writes).
 */
export function helveticaWidth(str, size) {
  if (!helv) helv = StandardFontEmbedder.for(StandardFonts.Helvetica);
  const bad = unsupportedChars(str);
  const text = bad ? [...String(str)].map((ch) => (bad.includes(ch) ? '?' : ch)).join('') : String(str);
  try { return helv.widthOfTextAtSize(text, size); } catch { return text.length * size * 0.55; }
}

/** The lines of a callout's text for a box `uprightW` points wide. */
export const calloutLines = (text, size, uprightW, widthOf = (s) => helveticaWidth(s, size)) =>
  wrapText(text, Math.max(1, uprightW - CALLOUT_PAD * 2), widthOf);

/** Upright height a callout's box needs for its text at width `uprightW`. */
export const calloutHeight = (text, size, uprightW, widthOf) =>
  calloutLines(text, size, uprightW, widthOf).length * size * LINE_HEIGHT + CALLOUT_PAD * 2;

/**
 * Resize a view rect {left, top, width, height} by dragging handle `h` ('n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw')
 * by (dx, dy) pixels. `keepRatio` (Shift on a corner) keeps the shape's proportions. Dragging past the opposite
 * edge flips it; it never gets smaller than `min` pixels.
 */
export function resizeRect(r, h, dx, dy, { keepRatio = false, min = 4 } = {}) {
  let l = r.left;
  let t = r.top;
  let rt = r.left + r.width;
  let b = r.top + r.height;
  if (h.includes('w')) l += dx;
  if (h.includes('e')) rt += dx;
  if (h.includes('n')) t += dy;
  if (h.includes('s')) b += dy;
  if (keepRatio && h.length === 2 && r.width && r.height) {
    const ratio = r.width / r.height;
    const w = Math.abs(rt - l);
    const ht = Math.abs(b - t);
    // The larger change wins; the fixed corner stays put.
    if (w / ratio > ht) {
      const nh = w / ratio;
      if (h.includes('n')) t = b - Math.sign(b - t || 1) * nh; else b = t + Math.sign(b - t || 1) * nh;
    } else {
      const nw = ht * ratio;
      if (h.includes('w')) l = rt - Math.sign(rt - l || 1) * nw; else rt = l + Math.sign(rt - l || 1) * nw;
    }
  }
  const left = Math.min(l, rt);
  const top = Math.min(t, b);
  return { left, top, width: Math.max(min, Math.abs(rt - l)), height: Math.max(min, Math.abs(b - t)) };
}

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
/** Where handle `h` sits on a view rect. */
export function handlePoint(r, h) {
  const x = h.includes('w') ? r.left : h.includes('e') ? r.left + r.width : r.left + r.width / 2;
  const y = h.includes('n') ? r.top : h.includes('s') ? r.top + r.height : r.top + r.height / 2;
  return [x, y];
}

const num = (n) => typeof n === 'number' && Number.isFinite(n);
const pair = (p) => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]);
/** A kept mark is safe to draw (PH-229 checks shapes, PH-230 form fields; other marks pass): a box, and two ends for a line or arrow. */
export function drawableMark(m) {
  if (!m || typeof m !== 'object' || typeof m.id !== 'string') return false;
  if (m.type === 'field') return validField(m);
  if (m.type !== 'shape') return true;
  const b = m.box;
  if (!b || ![b.x, b.y, b.w, b.h].every(num) || !SHAPE_TOOLS.has(m.shape)) return false;
  if (m.shape === 'line' || m.shape === 'arrow') return Array.isArray(m.pts) && m.pts.length === 2 && m.pts.every(pair);
  if (m.shape === 'callout') return m.tip == null || pair(m.tip);
  return true;
}
