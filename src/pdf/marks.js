/* Marks drawn on a page (story 2): highlights, ink, text, stamps, notes and
   signature images. Pure helpers, shared by the workbench and the PDF writer.

   A mark lives on its page entry (`page.marks`), so it moves, rotates and is
   deleted with the page, and Undo covers it. Coordinates are PDF points in the
   page's own unrotated space (origin bottom-left, as pdf-lib draws):
     box:  { x, y, w, h }   the axis-aligned area the mark covers
     rot:  0|90|180|270     how the page was shown when the mark was made, so
                            text and signatures stay upright as the person saw them
   Types: hl {color} · ink {points [[x,y]…], color, width} · text {text, size, color}
          stamp {label, date} · note {text} · image {src (PNG data URL), kind}
          markup {style hl|ul|st, color, text, rects} (Select tool, PH-225; see select.js)
          shape {shape rect|oval|line|arrow|callout, color, width, fill, fillOpacity, pts?, tip?, text?, size?} (PH-229, shapes.js)
          field {kind text|checkbox|date|signature, name, required, size?, format?} (PH-230, fields.js; written as AcroForm fields)
   Marks made since PH-229 carry `created` (ms since 1970) for the Comments panel; older ones have none. */

let nextMark = 1;
export const newMarkId = () => `m${nextMark++}`;
/** After restoring kept marks (PH-227): new ids start past `n`. */
export const markIdsPast = (n) => { nextMark = Math.max(nextMark, n + 1); };

export const MARK_COLORS = [
  { value: '#ffd60a', label: 'Yellow' },
  { value: '#34c759', label: 'Green' },
  { value: '#ff6b9a', label: 'Pink' },
  { value: '#0b2a6b', label: 'Blue ink' },
  { value: '#c4161c', label: 'Red' },
];
export const STAMPS = ['SOLD', 'PAID', 'APPROVED', 'VOID', 'RECEIVED'];
export const TEXT_SIZES = [10, 12, 14, 18, 24];

/** "#ffd60a" -> [1, 0.84, 0.04] for pdf-lib's rgb(). */
export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const n = m ? parseInt(m[1], 16) : 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Today as "Nov 29, 2026" (stamps) or "11/29/2026" (the Date tool). */
export const stampDate = (d = new Date()) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const shortDate = (d = new Date()) => d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });

/**
 * Text the standard PDF font (Helvetica, WinAnsi) can't draw: emoji, most
 * non-Latin scripts. Returns the unique characters, or '' when all is fine.
 */
export function unsupportedChars(text) {
  const bad = new Set();
  for (const ch of String(text || '')) {
    const c = ch.codePointAt(0);
    const ok = c === 10 || (c >= 32 && c <= 126) || (c >= 160 && c <= 255) || '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.includes(ch);
    if (!ok) bad.add(ch);
  }
  return [...bad].join('');
}

/** Upright size of a mark's content: its box with width and height swapped when made on a sideways page. */
export function uprightSize(box, rot) {
  return rot === 90 || rot === 270 ? { w: box.h, h: box.w } : { w: box.w, h: box.h };
}

/**
 * Where pdf-lib should anchor content of upright size {w, h} that fills `box`
 * when drawn with `rotate: degrees(rot)` (counter-clockwise about the anchor).
 * Drawing it there makes it read upright when the page is shown at `rot`.
 */
export function anchorFor(box, rot) {
  switch (rot) {
    case 90: return { x: box.x + box.w, y: box.y };
    case 180: return { x: box.x + box.w, y: box.y + box.h };
    case 270: return { x: box.x, y: box.y + box.h };
    default: return { x: box.x, y: box.y };
  }
}

/** The PDF box covering two points (any corners). */
export function boxFrom([x1, y1], [x2, y2]) {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}

/** The box around an ink stroke, padded by half its width. */
export function inkBox(points, width = 2) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const pad = width / 2;
  return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + width, h: Math.max(...ys) - Math.min(...ys) + width };
}

/** Move a mark by (dx, dy) PDF points; ink points, markup bars, a line's ends and a callout's tip move with it. */
export function shiftMark(mark, dx, dy) {
  const box = { ...mark.box, x: mark.box.x + dx, y: mark.box.y + dy };
  const out = { ...mark, box };
  if (mark.points) out.points = mark.points.map(([x, y]) => [x + dx, y + dy]);
  if (mark.rects) out.rects = mark.rects.map((r) => ({ ...r, x: r.x + dx, y: r.y + dy }));
  if (mark.pts) out.pts = mark.pts.map(([x, y]) => [x + dx, y + dy]);
  if (mark.tip) out.tip = [mark.tip[0] + dx, mark.tip[1] + dy];
  return out;
}

const onPage = (pages, key, fn) => pages.map((p) => (p.key === key ? { ...p, marks: fn(p.marks || []) } : p));

/** Add `mark` to the page with `key`. */
export const addMark = (pages, key, mark) => onPage(pages, key, (ms) => [...ms, mark]);
/** Replace fields of one mark (`patch` may be a function of the old mark). */
export const updateMark = (pages, key, id, patch) =>
  onPage(pages, key, (ms) => ms.map((m) => (m.id === id ? (typeof patch === 'function' ? patch(m) : { ...m, ...patch }) : m)));
/** Remove one mark. */
export const removeMark = (pages, key, id) => onPage(pages, key, (ms) => ms.filter((m) => m.id !== id));
/** Remove several marks at once (a box selection). */
export const removeMarks = (pages, key, ids) => { const gone = new Set(ids); return onPage(pages, key, (ms) => ms.filter((m) => !gone.has(m.id))); };

/** How many marks the pages hold, for the header line (my form fields are counted with the form fields instead). */
export const markCount = (pages) => pages.reduce((n, p) => n + (p.marks || []).filter((m) => m.type !== 'field').length, 0);

/* Story 3: edited lines. An `edit` mark covers an existing line of text with its
   background colour and writes new text on its baseline:
   { type: 'edit', lineId, orig, text, box, base: [x, y], size, maxW, family, bold, italic, color, bg, rot: 0 }
   family is 'sans' | 'serif' | 'mono' (drawn as Helvetica, Times or Courier). rot is 0
   because the line sits in the page's own space and turns with the page. */

/**
 * The box an edited line covers, stopping short of the lines above and below (`others`), so a caption tucked under a
 * big heading stays. A scan's lines keep the full box: there it is also what gets painted out.
 */
function coverBox(line, others = []) {
  const { x, y, w, size } = line;
  let lo = y + line.descent * size - 1;
  let hi = y + line.ascent * size + 1;
  if (line.conf === undefined) {
    for (const o of others) {
      if (o.id === line.id || o.x >= x + w || o.x + o.w <= x) continue;
      if (o.y < y - 0.25 * size) lo = Math.max(lo, Math.min(o.y + 0.75 * o.size, y));
      else if (o.y > y + 0.6 * size) hi = Math.min(hi, Math.max(o.y - 0.22 * o.size, y + 0.72 * size));
    }
  }
  return { x: x - 1, y: lo, w: w + 2, h: hi - lo };
}

/** A tilted line's box as short level boxes that climb with it (a level box would miss the far end). */
function tiltStrips(box, slope, size) {
  const n = Math.max(1, Math.ceil(Math.abs(slope * box.w) / (0.12 * size)));
  const w = box.w / n;
  return Array.from({ length: n }, (_, k) => ({ x: box.x + k * w, y: box.y + slope * k * w + Math.min(0, slope * w), w, h: box.h + Math.abs(slope * w) }));
}

/** The boxes an edited line covers: one, or several along a tilted line. */
export const editStrips = (m) => m.strips || [m.box];

/**
 * An edit mark for `line` (from pageTextLines) with new `text`; `view` is the page box [x0, y0, x1, y1] and `others`
 * the page's lines. A tilted line (a scan fed in crooked) also has { slope, strips }, and its box goes round them.
 */
export function editMark(line, text, { color = '#000000', bg = '#ffffff', view = [0, 0, 612, 792], family, bold, italic, others } = {}) {
  let box = coverBox(line, others);
  let tilt = null;
  if (Math.abs((line.slope || 0) * line.w) > 0.05 * line.size) {
    const strips = tiltStrips(box, line.slope, line.size);
    const y = Math.min(...strips.map((r) => r.y));
    box = { ...box, y, h: Math.max(...strips.map((r) => r.y + r.h)) - y };
    tilt = { slope: line.slope, strips };
  }
  return {
    id: newMarkId(),
    type: 'edit',
    lineId: line.id,
    orig: line.text,
    text,
    box,
    ...tilt,
    base: [line.x, line.y],
    size: line.size,
    maxW: Math.max(line.w, view[2] - line.x - 18),
    family: family || line.family,
    bold: bold ?? line.bold,
    italic: italic ?? line.italic,
    color,
    bg,
    rot: 0,
  };
}

/**
 * Font size that fits text `width1` wide at size 1 into maxW: the line's size,
 * or smaller down to 70% of it. `over` is true when even 70% runs past maxW.
 */
export function fitSize(width1, size, maxW) {
  const w = width1 * size;
  if (w <= maxW || !width1) return { size, over: false };
  const scaled = size * Math.max(0.7, maxW / w);
  return { size: scaled, over: width1 * scaled > maxW + 0.5 };
}

/** A RegExp for Find & replace, or null for an empty search. */
export function findRegex(find, { matchCase = false, wholeWord = false } = {}) {
  if (!find) return null;
  const esc = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])` : esc, `gu${matchCase ? '' : 'i'}`);
}

/** Split text into [{ text, hit }] parts around a regex's matches (for highlighting without HTML). */
export function splitHits(text, re) {
  if (!re) return [{ text, hit: false }];
  const out = [];
  let last = 0;
  for (const m of String(text).matchAll(re)) {
    if (!m[0]) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out;
}

/** Standard PDF font for a family and style, as pdf-lib's StandardFonts name. */
export function standardFontName(family, bold, italic) {
  if (family === 'serif') return bold ? (italic ? 'Times-BoldItalic' : 'Times-Bold') : (italic ? 'Times-Italic' : 'Times-Roman');
  if (family === 'mono') return bold ? (italic ? 'Courier-BoldOblique' : 'Courier-Bold') : (italic ? 'Courier-Oblique' : 'Courier');
  return bold ? (italic ? 'Helvetica-BoldOblique' : 'Helvetica-Bold') : (italic ? 'Helvetica-Oblique' : 'Helvetica');
}

/** CSS font for showing an edit the way the PDF will draw it. */
export function cssFont(family, bold, italic, px) {
  const face = family === 'serif' ? '"Times New Roman", Times, serif' : family === 'mono' ? '"Courier New", Courier, monospace' : 'Helvetica, Arial, sans-serif';
  return `${italic ? 'italic ' : ''}${bold ? '700 ' : ''}${px}px ${face}`;
}
