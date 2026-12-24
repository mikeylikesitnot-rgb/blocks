// What a page's text and picture should look like after an edit or a redaction. Pure functions, tested in
// test/pdf-corpus.test.js.

const squash = (s) => String(s).replace(/\s+/g, '');
const area = (b) => ({ x0: Math.min(b.x0, b.x1), y0: Math.min(b.y0, b.y1), x1: Math.max(b.x0, b.x1), y1: Math.max(b.y0, b.y1) });

/** pdf.js text items with the box each one covers, in PDF points. */
export function placed(items) {
  return items.filter((it) => typeof it.str === 'string' && it.str.trim() && it.transform).map((it) => {
    const [a, b, c, d, x, y] = it.transform;
    const size = Math.hypot(c, d) || Math.hypot(a, b) || 1;
    const len = Math.hypot(a, b) || 1;
    const along = [(a / len) * it.width, (b / len) * it.width];
    const xs = [];
    const ys = [];
    for (const s of [0, 1]) for (const t of [-0.25, 0.9]) { xs.push(x + s * along[0] + t * c); ys.push(y + s * along[1] + t * d); }
    return { str: it.str, x, y, size, upright: a > 0 && Math.abs(b) <= a * 0.02, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
}

/** Letters of `a` that `b` doesn't have, spaces ignored: "Total 10" against "Total" gives "10". */
export function missingLetters(a, b) {
  const have = new Map();
  for (const ch of squash(b)) have.set(ch, (have.get(ch) || 0) + 1);
  let out = '';
  for (const ch of squash(a)) {
    const n = have.get(ch) || 0;
    if (n) have.set(ch, n - 1); else out += ch;
  }
  return out;
}

const midIn = (item, z) => (item.y0 + item.y1) / 2 >= z.y0 && (item.y0 + item.y1) / 2 <= z.y1;

/** Items that run past a box zone's side, where letters inside it are still there: about how many should have gone is known. */
function stillThere(before, after, zone) {
  if (zone.line) return '';
  const z = area(zone);
  for (const it of before) {
    if (!it.upright || !midIn(it, z) || where(it, zone) !== 'edge') continue;
    const expected = squash(it.str).length * ((Math.min(it.x1, z.x1) - Math.max(it.x0, z.x0)) / (it.x1 - it.x0));
    if (expected < 3) continue;
    const row = after.filter((r) => Math.abs(r.y - it.y) < 1 && r.x1 > it.x0 && r.x0 < it.x1);
    if (missingLetters(it.str, row.map((r) => r.str).join('')).length < expected / 2) return it.str;
  }
  return '';
}

/**
 * Where an item stands against the changed area: 'in' (must go), 'out' (must stay) or 'edge' (either is fair).
 * A line zone is { line: { x, y, w, size, slope } }: only letters on its baseline count, so a tight next line is 'out'.
 * A box zone is { x0, y0, x1, y1 }.
 */
export function where(item, zone) {
  if (zone.line) {
    const l = zone.line;
    const mid = (item.x0 + item.x1) / 2;
    const off = Math.abs(item.y - (l.y + (item.x - l.x) * (l.slope || 0)));
    if (item.x1 <= l.x + 0.5 || item.x0 >= l.x + l.w - 0.5) return 'out';
    if (off > 0.6 * Math.max(l.size, item.size)) return 'out';
    return item.upright && off < 0.1 * l.size && mid > l.x && mid < l.x + l.w && item.x0 >= l.x - 1 && item.x1 <= l.x + l.w + 1 ? 'in' : 'edge';
  }
  const z = area(zone);
  if (item.x1 <= z.x0 || item.x0 >= z.x1 || item.y1 <= z.y0 || item.y0 >= z.y1) return 'out';
  // A level line counts by its middle: its box is a little taller than what the Select tool marks.
  const tall = item.upright ? midIn(item, z) : item.y0 >= z.y0 && item.y1 <= z.y1;
  return tall && item.x0 >= z.x0 - 1 && item.x1 <= z.x1 + 1 ? 'in' : 'edge';
}

/**
 * Compare a page's text before and after a change: { left, lost }. left: old words still inside the changed area
 * (`added` is what was typed there). lost: letters from outside it that are no longer on the page.
 */
export function textChange(before, after, zone, added = '') {
  const same = (p, q) => p.str === q.str && Math.abs(p.x - q.x) < 1 && Math.abs(p.y - q.y) < 1;
  const rest = after.slice();
  const missing = [];
  for (const it of before) {
    const side = where(it, zone);
    if (side === 'in') continue;
    const k = rest.findIndex((r) => same(it, r));
    if (k >= 0) rest.splice(k, 1); else if (side === 'out') missing.push(it.str);
  }
  const isIn = (r) => where(r, zone) === 'in';
  // pdf.js can group the same letters differently afterwards, so what is unmatched is compared letter by letter.
  const lost = missingLetters(missing.join(''), rest.filter((r) => !isIn(r)).map((r) => r.str).join(''));
  const inside = rest.filter(isIn).map((r) => r.str).join(' ');
  const old = before.filter(isIn).map((r) => r.str).join('');
  const extra = missingLetters(inside, added);
  return { left: (extra && !missingLetters(extra, old) ? inside.trim() : '') || stillThere(before, after, zone), lost };
}

/**
 * Where the page may look different after a change, as boxes in PDF points: the area itself; the letters it touches (one
 * on the edge goes whole, and accents reach above the line); and, for a redaction, notes and links it touches.
 */
export function mayChange(zone, box, items, notes = []) {
  const z = area({ x0: box.x, y0: box.y, x1: box.x + box.w, y1: box.y + box.h });
  const out = [z];
  for (const it of items) {
    if (where(it, zone) === 'out') continue;
    const reach = 1.2 * it.size;
    out.push({ x0: Math.max(it.x0, z.x0 - reach) - 0.3 * it.size, x1: Math.min(it.x1, z.x1 + reach) + 0.3 * it.size, y0: it.y0 - 0.1 * it.size, y1: it.y1 + 0.35 * it.size });
  }
  if (!zone.line) for (const n of notes) { const a = area(n); if (a.x0 < z.x1 && a.x1 > z.x0 && a.y0 < z.y1 && a.y1 > z.y0) out.push(a); }
  return out;
}

/** Pixels that differ clearly between two drawings of the same size, leaving out `skip` ([{ l, t, r, b }] in pixels). */
export function pixelChange(a, b, skip = []) {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  const { width, height, data: p } = a; // read once: in Node each `.data` is slow
  const q = b.data;
  let n = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) <= 120) continue;
      if (!skip.some((s) => x >= s.l && x <= s.r && y >= s.t && y <= s.b)) n += 1;
    }
  }
  return n;
}

/**
 * For a page that became a picture: is the area really painted over? `box` ({ l, t, r, b } in pixels) must be one colour,
 * and black when `black`. Its outer 2 pixels are left out (they are blended).
 */
export function isPainted(a, box, black) {
  const { width, height, data } = a;
  const seen = new Map();
  let all = 0;
  for (let y = Math.max(0, Math.ceil(box.t) + 2); y <= Math.min(height - 1, Math.floor(box.b) - 2); y += 1) {
    for (let x = Math.max(0, Math.ceil(box.l) + 2); x <= Math.min(width - 1, Math.floor(box.r) - 2); x += 1) {
      const i = (y * width + x) * 4;
      const light = Math.round((data[i] + data[i + 1] + data[i + 2]) / 3 / 64); // JPEG shades a flat colour a little
      seen.set(light, (seen.get(light) || 0) + 1);
      all += 1;
    }
  }
  if (all < 20) return true; // too small to tell
  const main = black ? seen.get(0) || 0 : Math.max(...seen.values());
  return main >= 0.98 * all;
}

/** Like pixelChange, for a page that became a picture: 10 px squares whose average colour moved a lot (JPEG blurs edges). */
export function blockChange(a, b, skip = []) {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  const { width, height, data: p } = a;
  const q = b.data;
  const N = 10;
  let n = 0;
  for (let y = 0; y + N <= height; y += N) {
    for (let x = 0; x + N <= width; x += N) {
      if (skip.some((s) => x <= s.r && x + N >= s.l && y <= s.b && y + N >= s.t)) continue;
      const sum = [0, 0, 0];
      for (let v = y; v < y + N; v += 1) for (let u = x; u < x + N; u += 1) for (let c = 0; c < 3; c += 1) { const i = (v * width + u) * 4 + c; sum[c] += p[i] - q[i]; }
      if (sum.some((d) => Math.abs(d) / (N * N) > 40)) n += 1;
    }
  }
  return n;
}

/** pdf.js draws what it can and only warns about the rest, so a blank scan is not an error: these warnings are problems. */
export function warningProblems(warnings) {
  const kinds = [[/Unable to decode image|ignoring XObject: "(Jbig2|Jpx)Error/, 'a picture is left out'], [/Error during font loading|translateFont failed/, 'a font does not load']];
  return kinds.flatMap(([re, kind]) => { const hit = warnings.find((w) => re.test(w)); return hit ? [{ stage: 'draw', kind, detail: hit }] : []; });
}
