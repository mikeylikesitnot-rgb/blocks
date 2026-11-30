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

/* Detect fields (PH-230): the page's thin horizontal lines and outlined boxes. pdf.js 5+ hands each path over as one
   constructPath op: [paintOp, [data], minMax], where data is a flat list of DrawOPS (moveTo 0, lineTo 1, curveTo 2,
   quadraticCurveTo 3, closePath 4) each followed by its coordinates, in the space of the current matrix. */
const DRAW = { moveTo: 0, lineTo: 1, curveTo: 2, quadraticCurveTo: 3, closePath: 4 };

/** Split a DrawOPS list into subpaths: [{ pts: [[x, y]…], curved, closed }] (points in user space). */
export function subpaths(data) {
  const out = [];
  let cur = null;
  const d = data || [];
  for (let i = 0; i < d.length;) {
    const op = d[i];
    if (op === DRAW.moveTo) { cur = { pts: [[d[i + 1], d[i + 2]]], curved: false, closed: false }; out.push(cur); i += 3; continue; }
    if (!cur) { cur = { pts: [], curved: false, closed: false }; out.push(cur); }
    if (op === DRAW.lineTo) { cur.pts.push([d[i + 1], d[i + 2]]); i += 3; } else if (op === DRAW.curveTo) { cur.curved = true; cur.pts.push([d[i + 5], d[i + 6]]); i += 7; } else if (op === DRAW.quadraticCurveTo) { cur.curved = true; cur.pts.push([d[i + 3], d[i + 4]]); i += 5; } else if (op === DRAW.closePath) { cur.closed = true; i += 1; } else break; // unknown: stop rather than misread
  }
  return out;
}

/** An axis-aligned rectangle's box from its 4 (or 5, back at the start) corners, else null. */
function rectOf(pts) {
  const p = pts.length === 5 && Math.hypot(pts[4][0] - pts[0][0], pts[4][1] - pts[0][1]) < 0.5 ? pts.slice(0, 4) : pts;
  if (p.length !== 4) return null;
  for (let k = 0; k < 4; k += 1) {
    const [a, b] = [p[k], p[(k + 1) % 4]];
    if (Math.abs(a[0] - b[0]) > 0.5 && Math.abs(a[1] - b[1]) > 0.5) return null;
  }
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * The page's rules and boxes: { hlines: [{ x0, x1, y }], rects: [{ x, y, w, h }] } in PDF points. hlines are stroked
 * level lines up to 3pt thick and thin filled bars (rules drawn as rectangles); rects are stroked rectangles.
 * Annotation appearances (form fields, stamps) are skipped: only what the page itself draws.
 */
export function pathRules({ fnArray = [], argsArray = [] } = {}, OPS) {
  const hlines = [];
  const rects = [];
  const stack = [];
  let gs = { ctm: [1, 0, 0, 1, 0, 0], lw: 1 };
  let annot = 0;
  const STROKE = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const FILL = new Set([OPS.fill, OPS.eoFill]);
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = argsArray[i] || [];
    switch (fn) {
      case OPS.save: case OPS.beginGroup: stack.push(gs); gs = { ...gs }; break;
      case OPS.restore: case OPS.endGroup: case OPS.paintFormXObjectEnd: if (stack.length) gs = stack.pop(); break;
      case OPS.transform: gs = { ...gs, ctm: multiply(args, gs.ctm) }; break;
      case OPS.setLineWidth: gs = { ...gs, lw: Number(args[0]) || 0 }; break;
      case OPS.paintFormXObjectBegin:
        stack.push(gs);
        gs = Array.isArray(args[0]) && args[0].length === 6 ? { ...gs, ctm: multiply(args[0], gs.ctm) } : { ...gs };
        break;
      case OPS.beginAnnotation: stack.push(gs); gs = { ...gs }; annot += 1; break;
      case OPS.endAnnotation: if (stack.length) gs = stack.pop(); annot = Math.max(0, annot - 1); break;
      case OPS.constructPath: {
        if (annot) break;
        const [paint, data] = args;
        const stroke = STROKE.has(paint);
        if (!stroke && !FILL.has(paint)) break; // clip-only or no paint
        const m = gs.ctm;
        const lw = (gs.lw || 1) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
        for (const sp of subpaths(Array.isArray(data) ? data[0] : data)) {
          if (sp.curved || sp.pts.length < 2) continue;
          const pts = sp.pts.map(([x, y]) => apply(m, x, y));
          // A stroked line, or a zero-height `re` (pdf.js gives moveTo, lineTo, closePath).
          if (stroke && pts.length === 2) {
            const [[x0, y0], [x1, y1]] = pts;
            if (Math.abs(y1 - y0) < 0.75 && lw <= 3) hlines.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y: (y0 + y1) / 2 });
            continue;
          }
          const r = rectOf(pts);
          if (!r) continue;
          if (!stroke) { if (r.h <= 2.5 && r.w >= 20) hlines.push({ x0: r.x, x1: r.x + r.w, y: r.y + r.h / 2 }); continue; }
          if (r.h <= 2.5 && r.w >= 20) hlines.push({ x0: r.x, x1: r.x + r.w, y: r.y + r.h / 2 }); else rects.push(r);
        }
        break;
      }
      default:
    }
  }
  return { hlines, rects };
}
