/* Which of a page's text sits in a layer the PDF hides. pdf.js leaves such text out of the picture but still lists it in
   getTextContent, without saying it is hidden, so Edit text, Search and the exports would offer words nobody can see.
   This walks the page's drawing steps the way pdf.js draws them and notes where hidden text would have gone. */
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const START = { ctm: [1, 0, 0, 1, 0, 0], size: 0, unit: 0.001, cs: 0, ws: 0, hs: 1, lead: 0, rise: 0 };

/** Runs of text in drawing order: [{ x0, y0, x1, y1, size, hidden }], start and end of the baseline in PDF points. */
export function textRuns({ fnArray, argsArray }, OPS, { isVisible, unitOf = () => 0.001 }) {
  const runs = [];
  const layers = [];
  const saved = [];
  let g = { ...START };
  let tm = [1, 0, 0, 1, 0, 0];
  let [x, y, lx, ly] = [0, 0, 0, 0];
  const move = (dx, dy) => { lx += dx; ly += dy; x = lx; y = ly; };
  fnArray.forEach((fn, i) => {
    const a = argsArray[i] || [];
    switch (fn) {
      case OPS.save: saved.push(g); g = { ...g }; break;
      case OPS.restore: g = saved.pop() || g; break;
      case OPS.transform: g.ctm = mul(g.ctm, a); break;
      case OPS.paintFormXObjectBegin: saved.push(g); g = { ...g, ctm: a[0] ? mul(g.ctm, a[0]) : g.ctm }; break;
      case OPS.paintFormXObjectEnd: g = saved.pop() || g; break;
      case OPS.beginMarkedContent: layers.push(true); break;
      case OPS.beginMarkedContentProps: layers.push(a[0] !== 'OC' || isVisible(a[1])); break;
      case OPS.endMarkedContent: layers.pop(); break;
      case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; [x, y, lx, ly] = [0, 0, 0, 0]; break;
      case OPS.setTextMatrix: tm = Array.from(a.length === 6 ? a : a[0]); [x, y, lx, ly] = [0, 0, 0, 0]; break;
      case OPS.moveText: move(a[0], a[1]); break;
      case OPS.setLeadingMoveText: g.lead = -a[1]; move(a[0], a[1]); break;
      case OPS.nextLine: move(0, -g.lead); break;
      case OPS.setLeading: [g.lead] = a; break;
      case OPS.setCharSpacing: [g.cs] = a; break;
      case OPS.setWordSpacing: [g.ws] = a; break;
      case OPS.setHScale: g.hs = a[0] / 100; break;
      case OPS.setTextRise: [g.rise] = a; break;
      case OPS.setFont: [, g.size] = a; g.unit = unitOf(a[0]); break;
      case OPS.showText: {
        const m = mul(g.ctm, tm);
        const from = at(m, x, y + g.rise);
        for (const glyph of a[0] || []) {
          if (typeof glyph === 'number') x -= (glyph / 1000) * g.size * g.hs;
          else if (glyph) x += ((glyph.width || 0) * g.unit * g.size + g.cs + (glyph.isSpace ? g.ws : 0)) * g.hs;
        }
        const to = at(m, x, y + g.rise);
        runs.push({ x0: from[0], y0: from[1], x1: to[0], y1: to[1], size: Math.abs(g.size) * Math.hypot(m[2], m[3]), hidden: layers.includes(false) });
        break;
      }
      default:
    }
  });
  return runs;
}

/** Text items ({ x, y, w, size }) without the ones that lie on a hidden run. An item a shown run also covers stays. */
export function dropHidden(items, runs) {
  const hidden = runs.filter((r) => r.hidden);
  if (!hidden.length) return items;
  const shown = runs.filter((r) => !r.hidden);
  const covers = (r, it) => {
    const mid = it.x + it.w / 2;
    const slack = 0.15 * it.size;
    return mid >= Math.min(r.x0, r.x1) - slack && mid <= Math.max(r.x0, r.x1) + slack && Math.abs(it.y - (r.y0 + r.y1) / 2) < 0.2 * it.size && r.size < 1.25 * it.size && r.size > 0.8 * it.size;
  };
  return items.filter((it) => !hidden.some((r) => covers(r, it)) || shown.some((r) => covers(r, it)));
}
