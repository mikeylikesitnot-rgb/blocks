/* Selecting the words read off a picture. Pure. Boxes are in image pixels, so it works at any zoom. */
import { ocrRows } from './redact.js';

/** Words read with less confidence than this (0-100) are marked as unsure. */
export const UNSURE = 75;

/** tesseract.js blocks as { lines: [{ text, words: [{ t, x, y, w, h, conf }] }] }. `scale` = pixels read per picture pixel. @param {any[]} blocks @param {number} scale @returns {import('./redact.js').OcrResult} */
export function fromTesseract(blocks, scale = 1) {
  const lines = [];
  for (const b of blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const words = (l.words || []).filter((w) => String(w.text || '').trim()).map((w) => ({
      t: String(w.text).trim(), x: w.bbox.x0 / scale, y: w.bbox.y0 / scale, w: (w.bbox.x1 - w.bbox.x0) / scale, h: (w.bbox.y1 - w.bbox.y0) / scale, conf: w.confidence ?? 0,
    }));
    if (words.length) lines.push({ text: words.map((w) => w.t).join(' '), words });
  }
  return { lines };
}

/** Every word in reading order (top to bottom, then left to right), each with the row it is on. @param {import('./redact.js').OcrResult} ocr @returns {(import('./redact.js').OcrWord & { row: number })[]} */
export function readingOrder(ocr) {
  return ocrRows((ocr && ocr.lines) || []).flatMap((r, row) => r.words.map(({ from, to, ...w }) => ({ ...w, row })));
}

/** The word at a point, or the closest one within `reach` pixels; -1 when there is none. @param {any[]} words @param {{x: number, y: number}} p @param {number} reach @returns {number} */
export function wordAt(words, p, reach = 0) {
  let best = -1, far = Infinity;
  words.forEach((w, i) => {
    const d = Math.hypot(Math.max(w.x - p.x, 0, p.x - w.x - w.w), Math.max(w.y - p.y, 0, p.y - w.y - w.h));
    if (d < far) { far = d; best = i; }
  });
  return far <= reach ? best : -1;
}

/** The words from index a to b, either way round. @param {any[]} words @param {number} a @param {number} b */
export const wordRange = (words, a, b) => (a < 0 || b < 0 ? [] : words.slice(Math.min(a, b), Math.max(a, b) + 1));

/** Words as text: spaces between words, a new line for each row. @param {any[]} words @returns {string} */
export function wordsText(words) {
  let out = '';
  words.forEach((w, i) => { out += (i ? (w.row === words[i - 1].row ? ' ' : '\n') : '') + w.t; });
  return out;
}

/** How much to enlarge a picture before reading it: small crops read badly at their own size. At most 3x and `maxPixels`. @param {{w: number, h: number}} size @param {number} maxPixels @returns {number} */
export function readScale(size, maxPixels = 16e6) {
  const want = Math.min(3, Math.max(1, 1800 / Math.max(size.w, size.h)));
  return Math.min(want, Math.sqrt(maxPixels / (size.w * size.h)));
}
