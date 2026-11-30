/* What a page draws, read from pdf.js's operator list (page.getOperatorList()):
   for now where each image lands. Pure: it takes the list and pdf.js's OPS table, so it
   is tested without a browser. PH-226 (real delete / redact) builds its content-stream
   engine next to this; `op` is the operator's index, so a later pass can find the draw.

   pdf.js runs the operators from PDF user space (origin bottom-left, points), the same space
   marks use (see marks.js). An image is drawn into the unit square under the current matrix. */

/** [a b c d e f] · [a b c d e f]: apply m first, then n (PDF order: m is the newer cm). */
export const multiply = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** The unit square under matrix m: its four corners and the box around them. */
export function unitQuad(m) {
  const quad = [apply(m, 0, 0), apply(m, 1, 0), apply(m, 1, 1), apply(m, 0, 1)];
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { quad, box: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y } };
}

/**
 * Every image the page paints: [{ id, kind: 'image'|'inline'|'mask', ref, op, matrix, quad, box, annot }]
 * (annot: drawn by an annotation's appearance, e.g. a stamp, not by the page's content stream).
 * `ops` is { fnArray, argsArray } from getOperatorList(); `OPS` is pdfjs-dist's OPS.
 * Images smaller than `min` points either way (dots, rules drawn as images) are left out.
 */
export function imagePlacements({ fnArray = [], argsArray = [] } = {}, OPS, { min = 2 } = {}) {
  const out = [];
  const stack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let annot = 0; // inside an annotation's appearance (not page content: PH-226 can't cut it from the stream)
  const push = (kind, ref, op, m) => {
    const { quad, box } = unitQuad(m);
    if (box.w < min || box.h < min) return;
    out.push({ id: `img${out.length}`, kind, ref: ref ?? null, op, matrix: m, quad, box, annot: annot > 0 });
  };
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = argsArray[i] || [];
    switch (fn) {
      case OPS.save: case OPS.beginGroup: stack.push(ctm); break;
      case OPS.restore: case OPS.endGroup: case OPS.paintFormXObjectEnd: if (stack.length) ctm = stack.pop(); break;
      case OPS.transform: ctm = multiply(args, ctm); break;
      case OPS.paintFormXObjectBegin:
        stack.push(ctm);
        if (Array.isArray(args[0]) && args[0].length === 6) ctm = multiply(args[0], ctm);
        break;
      case OPS.beginAnnotation: {
        // (id, rect, transform, matrix, …): the appearance is drawn under transform, then its own matrix.
        stack.push(ctm);
        annot += 1;
        const [, , t, m] = args;
        if (Array.isArray(t) && t.length === 6) ctm = multiply(t, ctm);
        if (Array.isArray(m) && m.length === 6) ctm = multiply(m, ctm);
        break;
      }
      case OPS.endAnnotation: if (stack.length) ctm = stack.pop(); annot = Math.max(0, annot - 1); break;
      case OPS.paintImageXObject: push('image', args[0], i, ctm); break;
      case OPS.paintInlineImageXObject: push('inline', null, i, ctm); break;
      case OPS.paintImageMaskXObject: push('mask', null, i, ctm); break;
      case OPS.paintImageXObjectRepeat: {
        // (objId, scaleX, scaleY, positions [x0, y0, x1, y1, …]): one image drawn at many places.
        const [ref, sx, sy, pos = []] = args;
        for (let k = 0; k + 1 < pos.length; k += 2) push('image', ref, i, multiply([sx, 0, 0, sy, pos[k], pos[k + 1]], ctm));
        break;
      }
      case OPS.paintImageMaskXObjectRepeat: {
        const [, sx, kx = 0, ky = 0, sy, pos = []] = args;
        for (let k = 0; k + 1 < pos.length; k += 2) push('mask', null, i, multiply([sx, kx, ky, sy, pos[k], pos[k + 1]], ctm));
        break;
      }
      case OPS.paintInlineImageXObjectGroup: {
        // (imgData, map [{ transform }]): pieces of one strip drawn at their own matrices.
        const map = args[1] || [];
        for (const piece of map) if (piece?.transform) push('inline', null, i, multiply(piece.transform, ctm));
        break;
      }
      case OPS.paintImageMaskXObjectGroup: {
        for (const img of args[0] || []) if (img?.transform) push('mask', null, i, multiply(img.transform, ctm));
        break;
      }
      default:
    }
  }
  return out;
}

/** True when point [x, y] lies inside the quad (any winding). */
export function inQuad(quad, [x, y]) {
  let inside = false;
  for (let i = 0, j = quad.length - 1; i < quad.length; j = i, i += 1) {
    const [xi, yi] = quad[i];
    const [xj, yj] = quad[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The image under a point: the smallest one containing it (a logo over a full-page scan wins). */
export function imageAt(images, pt) {
  let best = null;
  for (const img of images || []) {
    if (!inQuad(img.quad, pt)) continue;
    if (!best || img.box.w * img.box.h < best.box.w * best.box.h) best = img;
  }
  return best;
}
