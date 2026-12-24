/* Canvas work both picture editors share: turning, resizing, covering and marking up. Browser only (or anything with a
   DOM canvas); the sizes come from geometry.js. */
import { shrinkSteps, straightenSize } from './geometry.js';

/** @param {number} w @param {number} h @returns {HTMLCanvasElement} */
const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
/** @param {HTMLCanvasElement} c @returns {CanvasRenderingContext2D} */
const ctxOf = (c) => { const x = c.getContext('2d'); if (!x) throw new Error("This browser can't draw images."); return x; };

/**
 * A new canvas with one turn applied: { t: 'rot', dir: 'l' | 'r' }, { t: 'flip', axis: 'h' | 'v' } or
 * { t: 'straighten', deg } (empty corners cut off).
 * @param {HTMLCanvasElement | ImageBitmap | HTMLImageElement} src @param {any} op @returns {HTMLCanvasElement}
 */
export function turnImage(src, op) {
  const w = src.width, h = src.height;
  if (op.t === 'rot') {
    const c = canvasOf(h, w), x = ctxOf(c);
    if (op.dir === 'r') { x.translate(h, 0); x.rotate(Math.PI / 2); } else { x.translate(0, w); x.rotate(-Math.PI / 2); }
    x.drawImage(src, 0, 0);
    return c;
  }
  if (op.t === 'flip') {
    const c = canvasOf(w, h), x = ctxOf(c);
    if (op.axis === 'h') { x.translate(w, 0); x.scale(-1, 1); } else { x.translate(0, h); x.scale(1, -1); }
    x.drawImage(src, 0, 0);
    return c;
  }
  const out = straightenSize({ w, h }, op.deg || 0), c = canvasOf(out.w, out.h), x = ctxOf(c);
  x.imageSmoothingQuality = 'high';
  x.translate(out.w / 2, out.h / 2); x.rotate(((op.deg || 0) * Math.PI) / 180);
  x.drawImage(src, -w / 2, -h / 2);
  return c;
}

/** A copy at w x h, halving first when shrinking a lot. `flatten` paints white behind it (JPEG has no clear pixels). @param {HTMLCanvasElement | ImageBitmap | HTMLImageElement} src @param {number} w @param {number} h @param {boolean} flatten @returns {HTMLCanvasElement} */
export function scaleImage(src, w, h, flatten = false) {
  let cur = src;
  for (const step of shrinkSteps({ w: src.width, h: src.height }, { w, h })) {
    const c = canvasOf(step.w, step.h), x = ctxOf(c);
    if (flatten && step.w === w && step.h === h) { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }
    x.imageSmoothingQuality = 'high';
    x.drawImage(cur, 0, 0, step.w, step.h);
    cur = c;
  }
  return /** @type {HTMLCanvasElement} */ (cur);
}

const norm = (r) => ({ x: Math.min(r.x, r.x + r.w), y: Math.min(r.y, r.y + r.h), w: Math.abs(r.w), h: Math.abs(r.h) });
const LIGHT = new Set(['#ffffff', '#facc15']);
/** Black or white, whichever reads on `color`. @param {string} color @returns {string} */
export const inkOn = (color) => (LIGHT.has(String(color).toLowerCase()) ? '#111' : '#fff');
const markFont = (px) => `700 ${px}px system-ui, sans-serif`;

/** Path of a rounded box. */
function roundBox(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

/** Pixelate a box of the canvas in place, `block` pixels a square. The old pixels are gone, not hidden. @param {HTMLCanvasElement} canvas @param {{x: number, y: number, w: number, h: number}} box @param {number} block */
export function pixelateBox(canvas, box, block) {
  const c = ctxOf(canvas), r = norm(box);
  const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y));
  const w = Math.min(canvas.width - x, Math.round(r.x + r.w) - x), h = Math.min(canvas.height - y, Math.round(r.y + r.h) - y);
  if (w < 2 || h < 2) return;
  const sw = Math.max(1, Math.round(w / block)), sh = Math.max(1, Math.round(h / block));
  const t = canvasOf(sw, sh);
  ctxOf(t).drawImage(canvas, x, y, w, h, 0, 0, sw, sh);
  c.save(); c.imageSmoothingEnabled = false; c.drawImage(t, 0, 0, sw, sh, x, y, w, h); c.restore();
}

/** Paint every box that is on (`on !== false`) solid. @param {HTMLCanvasElement} canvas @param {any[]} boxes @param {string} color */
export function coverBoxes(canvas, boxes, color = '#111') {
  const c = ctxOf(canvas);
  c.save(); c.fillStyle = color;
  for (const b of boxes) if (b.on !== false) c.fillRect(Math.floor(b.x), Math.floor(b.y), Math.ceil(b.w) + 1, Math.ceil(b.h) + 1);
  c.restore();
}

/** A highlighter stroke over a box. @param {CanvasRenderingContext2D} c @param {{x: number, y: number, w: number, h: number}} box @param {string} color */
export function drawHighlight(c, box, color) {
  const r = norm(box);
  c.save(); c.globalCompositeOperation = 'multiply'; c.globalAlpha = 0.45; c.fillStyle = color; c.fillRect(r.x, r.y, r.w, r.h); c.restore();
}

/** A numbered circle centred on x, y with radius `size`. @param {CanvasRenderingContext2D} c @param {{x: number, y: number, n: number, size: number, color: string}} o */
export function drawStep(c, { x, y, n, size, color }) {
  c.save();
  c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = size * 0.4; c.shadowOffsetY = size * 0.1;
  c.fillStyle = color; c.beginPath(); c.arc(x, y, size, 0, Math.PI * 2); c.fill();
  c.shadowColor = 'transparent';
  c.lineWidth = Math.max(2, size * 0.14); c.strokeStyle = inkOn(color); c.stroke();
  c.fillStyle = inkOn(color); c.font = markFont(Math.round(size * 1.1));
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(n), x, y + size * 0.05);
  c.restore();
}

/** A speech bubble with one line of text; x, y is its top left and `size` the text height. @param {CanvasRenderingContext2D} c @param {{x: number, y: number, text: string, size: number, color: string}} o */
export function drawCallout(c, { x, y, text, size, color }) {
  c.save();
  c.font = markFont(size);
  const pad = size * 0.55, w = c.measureText(text).width + pad * 2, h = size * 1.25 + pad * 1.2, tail = size * 0.7;
  c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = size * 0.5; c.shadowOffsetY = size * 0.12;
  c.fillStyle = color;
  roundBox(c, x, y, w, h, size * 0.4); c.fill();
  c.beginPath(); c.moveTo(x + pad, y + h - 1); c.lineTo(x + pad - tail * 0.6, y + h + tail); c.lineTo(x + pad + tail, y + h - 1); c.closePath(); c.fill();
  c.shadowColor = 'transparent';
  c.fillStyle = inkOn(color); c.textBaseline = 'middle'; c.fillText(text, x + pad, y + h / 2);
  c.restore();
}
