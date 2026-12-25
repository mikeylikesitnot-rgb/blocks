/* Real delete and redact (PH-226): take content out of a page's content stream, so it is gone
   from the file, not just covered.

   The page's content streams are read (pdf-lib objects; Flate and the other stream filters via
   pdf-lib, image pixels via fflate), split into operators, and replayed with the graphics and text
   state (q/Q, cm, BT/ET, Tm, Td, TD, T*, Tf, Tc, Tw, Tz, TL, Ts, Tj, TJ, ', "). Each glyph's place
   comes from its font's widths (simple fonts: Widths/FirstChar or the standard 14 metrics; Type0
   with Identity-H 2-byte codes: W/DW). Then, for each region (PDF points, the page's own space):
     - glyphs whose middle is inside are dropped from their Tj/TJ, and a kerning number of the same
       width put in their place, so the glyphs after them stay exactly where they were;
     - images (Do of an image XObject, inline images) wholly inside are dropped; one partly inside
       gets the covered pixels painted white (delete) or black (redact) in a new copy of the image;
     - vector paths wholly inside are dropped; for a box, paths partly inside are clipped around it;
     - form XObjects are walked the same way (a changed one is copied, never edited in place);
     - an edited line (scope line) loses the letters on its baseline between its ends, and nothing else; when those
       letters are only a scan's hidden text (or there are none), the scan's pixels under the line are painted too;
     - annotations over the region are dropped (not for an edited line); marked-content tags around removed content lose
       their ActualText/Alt (they become plain BMC).
   Anything that can't be placed safely (Type3 or unknown fonts or encodings, vertical text, image
   masks, unusual image formats, form fields over the region, a stream that doesn't parse) makes
   removeFromPage return { ok: false, reason }, and the caller redraws that page as an image. */
import {
  PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, StandardFontEmbedder, decodePDFRawStream,
} from 'pdf-lib';
import { unzlibSync, zlibSync } from 'fflate';

/** Thrown inside the engine when a page has to fall back to an image. */
class Unsafe extends Error {}
const unsafe = (reason) => { throw new Unsafe(reason); };

/* ---------- matrices and boxes ---------- */

/** [a b c d e f] × [a b c d e f]: apply m first, then n. */
const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
const ID = [1, 0, 0, 1, 0, 0];
/** Box {x0, y0, x1, y1} around points. */
function bounds(pts) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}
const quadBox = (m, x0, y0, x1, y1) => bounds([apply(m, x0, y0), apply(m, x1, y0), apply(m, x1, y1), apply(m, x0, y1)]);
const pointIn = (r, [x, y]) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
const boxInside = (b, r, tol = 0) => b.x0 >= r.x0 - tol && b.x1 <= r.x1 + tol && b.y0 >= r.y0 - tol && b.y1 <= r.y1 + tol;
const overlaps = (b, r) => b.x0 < r.x1 && b.x1 > r.x0 && b.y0 < r.y1 && b.y1 > r.y0;

/* ---------- lexer ---------- */

const WS = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
const DL = new Uint8Array(256);
for (const c of '()<>[]{}/%') DL[c.charCodeAt(0)] = 1;
const latin1 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 1) s += String.fromCharCode(b[i]); return s; };
const hexv = (c) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

function literal(b, i) {
  const out = [];
  let depth = 1;
  i += 1;
  while (i < b.length) {
    const c = b[i];
    if (c === 92) { // backslash
      const d = b[i + 1];
      i += 2;
      if (d === 110) out.push(10); else if (d === 114) out.push(13); else if (d === 116) out.push(9);
      else if (d === 98) out.push(8); else if (d === 102) out.push(12);
      else if (d === 13) { if (b[i] === 10) i += 1; } else if (d === 10) { /* line continuation */ }
      else if (d >= 48 && d <= 55) {
        let v = d - 48;
        for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k += 1) { v = v * 8 + (b[i] - 48); i += 1; }
        out.push(v & 255);
      } else if (d !== undefined) out.push(d);
      continue;
    }
    if (c === 40) depth += 1;
    if (c === 41 && (depth -= 1) === 0) return [Uint8Array.from(out), i + 1];
    out.push(c);
    i += 1;
  }
  unsafe('a text string never ends');
  return null;
}

function hexString(b, i) {
  const out = [];
  let hi = -1;
  i += 1;
  while (i < b.length && b[i] !== 62) {
    const v = hexv(b[i]);
    i += 1;
    if (v < 0) continue;
    if (hi < 0) hi = v; else { out.push(hi * 16 + v); hi = -1; }
  }
  if (i >= b.length) unsafe('a hex string never ends');
  if (hi >= 0) out.push(hi * 16);
  return [Uint8Array.from(out), i + 1];
}

function nameAt(b, i) {
  const s = i + 1;
  let j = s;
  while (j < b.length && !WS[b[j]] && !DL[b[j]]) j += 1;
  const raw = latin1(b.subarray(s, j));
  return [{ name: raw.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) }, j];
}

/**
 * A content stream as operators: [{ op, args, start, end }], start/end being byte offsets of the
 * whole operation (operands and operator). Values: numbers, { name }, { str: Uint8Array },
 * arrays, { dict: { key: value } }, booleans, null. Inline images are one { op: 'BI', dict }.
 */
export function lex(b) {
  const ops = [];
  let args = [];
  let argStart = -1;
  const nest = [];
  const put = (v, at) => {
    if (nest.length) { nest[nest.length - 1].items.push(v); return; }
    if (!args.length) argStart = at;
    args.push(v);
  };
  const dictOf = (items) => {
    const d = {};
    for (let k = 0; k + 1 < items.length; k += 2) if (items[k]?.name !== undefined) d[items[k].name] = items[k + 1];
    return { dict: d };
  };
  let i = 0;
  const n = b.length;
  while (i < n) {
    const c = b[i];
    if (WS[c]) { i += 1; continue; }
    if (c === 37) { while (i < n && b[i] !== 10 && b[i] !== 13) i += 1; continue; }
    const at = i;
    if (c === 47) { const [v, j] = nameAt(b, i); i = j; put(v, at); continue; }
    if (c === 40) { const [str, j] = literal(b, i); i = j; put({ str }, at); continue; }
    if (c === 60) {
      if (b[i + 1] === 60) { nest.push({ kind: 'dict', items: [], at }); i += 2; continue; }
      const [str, j] = hexString(b, i); i = j; put({ str, hex: true }, at); continue;
    }
    if (c === 62) {
      if (b[i + 1] !== 62) unsafe('a stray > in the page content');
      const top = nest.pop();
      if (top?.kind !== 'dict') unsafe('a dictionary is not closed properly');
      i += 2; put(dictOf(top.items), top.at); continue;
    }
    if (c === 91) { nest.push({ kind: 'arr', items: [], at }); i += 1; continue; }
    if (c === 93) {
      const top = nest.pop();
      if (top?.kind !== 'arr') unsafe('an array is not closed properly');
      i += 1; put(top.items, top.at); continue;
    }
    if (c === 123 || c === 125 || c === 41) { i += 1; continue; }
    let j = i;
    while (j < n && !WS[b[j]] && !DL[b[j]]) j += 1;
    const tok = latin1(b.subarray(i, j));
    i = j;
    if (/^[+\-.\d]+$/.test(tok)) { const v = parseFloat(tok.replace(/^([+-])[+-]+/, '$1')); put(Number.isFinite(v) ? v : 0, at); continue; }
    if (tok === 'true' || tok === 'false') { put(tok === 'true', at); continue; }
    if (tok === 'null') { put(null, at); continue; }
    if (nest.length) unsafe(`an operator (${tok}) inside an array`);
    if (tok === 'BI') {
      // Inline image: key/value pairs up to ID, one white-space byte, the data, then EI.
      const start = at;
      const items = [];
      for (;;) {
        while (i < n && WS[b[i]]) i += 1;
        if (i >= n) unsafe('an inline image never ends');
        if (b[i] === 73 && b[i + 1] === 68 && (WS[b[i + 2]] || i + 2 >= n)) { i += 3; break; }
        const sub = lex1(b, i);
        items.push(sub.v);
        i = sub.j;
      }
      let k = i;
      for (; k < n - 1; k += 1) {
        if (b[k] === 69 && b[k + 1] === 73 && (k === 0 || WS[b[k - 1]]) && (k + 2 >= n || WS[b[k + 2]] || DL[b[k + 2]])) break;
      }
      if (k >= n - 1) unsafe('an inline image never ends');
      ops.push({ op: 'BI', args: [], dict: dictOf(items).dict, start, end: k + 2 });
      i = k + 2;
      args = [];
      continue;
    }
    ops.push({ op: tok, args, start: args.length ? argStart : at, end: i });
    args = [];
  }
  return ops;
}

/** One value (for inline image dictionaries). */
function lex1(b, i) {
  const c = b[i];
  if (c === 47) { const [v, j] = nameAt(b, i); return { v, j }; }
  if (c === 40) { const [str, j] = literal(b, i); return { v: { str }, j }; }
  if (c === 60 && b[i + 1] !== 60) { const [str, j] = hexString(b, i); return { v: { str }, j }; }
  if (c === 91) {
    const items = [];
    let j = i + 1;
    for (;;) {
      while (j < b.length && WS[b[j]]) j += 1;
      if (j >= b.length) unsafe('an inline image array never ends');
      if (b[j] === 93) return { v: items, j: j + 1 };
      const sub = lex1(b, j);
      items.push(sub.v);
      j = sub.j;
    }
  }
  if (c === 60) unsafe('a dictionary inside an inline image');
  let j = i;
  while (j < b.length && !WS[b[j]] && !DL[b[j]]) j += 1;
  if (j === i) unsafe('an inline image has a stray character');
  const tok = latin1(b.subarray(i, j));
  const num = parseFloat(tok);
  return { v: /^[+\-.\d]+$/.test(tok) ? num : tok === 'true' ? true : tok === 'false' ? false : { name: tok }, j };
}

/* ---------- writing operands back ---------- */

const num = (v) => {
  if (!Number.isFinite(v)) return '0';
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? '0' : String(r);
};
const hex = (bytes) => `<${Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('')}>`;
const nameOut = (s) => `/${String(s).replace(/[^!-~]|[()<>[\]{}/%#]/g, (ch) => `#${ch.charCodeAt(0).toString(16).padStart(2, '0')}`)}`;
function valueOut(v) {
  if (typeof v === 'number') return num(v);
  if (typeof v === 'boolean') return String(v);
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(valueOut).join(' ')}]`;
  if (v.name !== undefined) return nameOut(v.name);
  if (v.str) return hex(v.str);
  if (v.dict) return `<<${Object.entries(v.dict).map(([k, x]) => `${nameOut(k)} ${valueOut(x)}`).join(' ')}>>`;
  return 'null';
}
const enc = (s) => { const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i) & 255; return out; };

/* ---------- pdf-lib helpers ---------- */

const N = (s) => PDFName.of(s);
const look = (dict, key) => { try { return dict?.lookup?.(N(key)); } catch { return undefined; } };
const numOf = (o) => (o instanceof PDFNumber ? o.asNumber() : undefined);
const nameOf = (o) => (o instanceof PDFName ? o.decodeText() : undefined);
const arrOf = (o) => (o instanceof PDFArray ? o.asArray() : []);

/** The decoded bytes of a stream object. */
export function streamBytes(stream) {
  if (stream instanceof PDFRawStream) {
    try { return decodePDFRawStream(stream).decode(); } catch { unsafe('a stream uses a filter that can’t be read here'); }
  }
  if (stream?.getUnencodedContents) return stream.getUnencodedContents();
  if (stream instanceof PDFStream) return stream.getContents();
  unsafe('a stream could not be read');
  return null;
}
/** A new Flate stream holding `bytes`, with the other entries of `dict` (a plain object of pdf-lib values). */
function flate(context, bytes, entries = {}) {
  const dict = context.obj({});
  for (const [k, v] of Object.entries(entries)) dict.set(N(k), v);
  dict.set(N('Filter'), N('FlateDecode'));
  return PDFRawStream.of(dict, zlibSync(bytes));
}

/* ---------- fonts ---------- */

const STANDARD = new Set([
  'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique', 'Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique',
  'Helvetica-BoldOblique', 'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic', 'Symbol', 'ZapfDingbats',
]);
const metricsCache = new Map();
/** The standard 14 font's code -> glyph name map (its built-in encoding: WinAnsi, Symbol or ZapfDingbats) and widths. */
function standardMetrics(name) {
  if (!metricsCache.has(name)) {
    const e = StandardFontEmbedder.for(name);
    const codes = new Map();
    for (const [code, glyph] of Object.values(e.encoding.unicodeMappings)) if (!codes.has(code)) codes.set(code, glyph);
    metricsCache.set(name, { codes, width: (g) => { try { return e.font.getWidthOfGlyph(g); } catch { return undefined; } }, asc: e.font.Ascender, desc: e.font.Descender });
  }
  return metricsCache.get(name);
}

/**
 * What the engine needs from a font: { twoByte, width(code) -> glyph-space units | undefined,
 * asc, desc } (1000 units per em), or null when its glyphs can't be placed (Type3, unknown
 * encodings, vertical writing, a simple font without widths that isn't one of the standard 14).
 */
function fontInfo(font) {
  if (!(font instanceof PDFDict)) return null;
  const subtype = nameOf(look(font, 'Subtype'));
  const desc = look(font, 'FontDescriptor');
  const asc0 = numOf(look(desc, 'Ascent'));
  const desc0 = numOf(look(desc, 'Descent'));
  const fix = (asc, des) => ({ asc: asc > 0 ? asc : 800, desc: des < 0 ? des : -200 });
  if (subtype === 'Type0') {
    const encName = nameOf(look(font, 'Encoding'));
    if (encName !== 'Identity-H') return null;
    const cid = arrOf(look(font, 'DescendantFonts')).map((r) => (r instanceof PDFRef ? font.context?.lookup(r) : r))[0]
      || look(font, 'DescendantFonts')?.lookup?.(0);
    if (!(cid instanceof PDFDict)) return null;
    const dw = numOf(look(cid, 'DW')) ?? 1000;
    const singles = new Map();
    const ranges = [];
    const w = arrOf(look(cid, 'W')).map((o) => (o instanceof PDFRef ? cid.context?.lookup(o) : o));
    for (let k = 0; k < w.length;) {
      const first = numOf(w[k]);
      if (first === undefined) return null;
      const next = w[k + 1] instanceof PDFRef ? cid.context?.lookup(w[k + 1]) : w[k + 1];
      if (next instanceof PDFArray) {
        next.asArray().forEach((x, j) => singles.set(first + j, numOf(x instanceof PDFRef ? cid.context?.lookup(x) : x) ?? dw));
        k += 2;
      } else {
        const last = numOf(next);
        const width = numOf(w[k + 2] instanceof PDFRef ? cid.context?.lookup(w[k + 2]) : w[k + 2]);
        if (last === undefined || width === undefined) return null;
        ranges.push([first, last, width]);
        k += 3;
      }
    }
    const cdesc = look(cid, 'FontDescriptor');
    return {
      twoByte: true,
      width: (code) => singles.get(code) ?? ranges.find(([a, b]) => code >= a && code <= b)?.[2] ?? dw,
      ...fix(numOf(look(cdesc, 'Ascent')) ?? asc0, numOf(look(cdesc, 'Descent')) ?? desc0),
    };
  }
  if (subtype !== 'Type1' && subtype !== 'TrueType' && subtype !== 'MMType1') return null; // Type3 and anything odd
  const widths = look(font, 'Widths');
  if (widths instanceof PDFArray) {
    const first = numOf(look(font, 'FirstChar')) ?? 0;
    const list = widths.asArray().map((o) => numOf(o instanceof PDFRef ? widths.context?.lookup(o) : o));
    const missing = numOf(look(desc, 'MissingWidth')) ?? 0;
    return { twoByte: false, width: (code) => list[code - first] ?? missing, ...fix(asc0, desc0) };
  }
  // No widths: only the standard 14 can be measured (from their built-in metrics).
  const base = String(nameOf(look(font, 'BaseFont')) || '').replace(/^[A-Z]{6}\+/, '');
  if (!STANDARD.has(base)) return null;
  const m = standardMetrics(base);
  const symbolic = base === 'Symbol' || base === 'ZapfDingbats';
  const enc = look(font, 'Encoding');
  let baseEnc = symbolic ? 'builtin' : 'Standard';
  const diffs = new Map();
  if (enc instanceof PDFName) baseEnc = nameOf(enc);
  else if (enc instanceof PDFDict) {
    baseEnc = nameOf(look(enc, 'BaseEncoding')) || baseEnc;
    let code = 0;
    for (const o of arrOf(look(enc, 'Differences'))) {
      if (o instanceof PDFNumber) code = o.asNumber();
      else if (o instanceof PDFName) { diffs.set(code, o.decodeText()); code += 1; }
    }
  }
  if (!symbolic && !['Standard', 'WinAnsiEncoding', 'MacRomanEncoding'].includes(baseEnc)) return null;
  const glyph = (code) => {
    if (diffs.has(code)) return diffs.get(code);
    if (symbolic || baseEnc === 'WinAnsiEncoding') return m.codes.get(code);
    // StandardEncoding and MacRoman agree with WinAnsi on printable ASCII, except the two quotes in Standard.
    if (code < 32 || code > 126) return undefined;
    if (baseEnc === 'Standard' && code === 39) return 'quoteright';
    if (baseEnc === 'Standard' && code === 96) return 'quoteleft';
    return m.codes.get(code);
  };
  return { twoByte: false, width: (code) => { const g = glyph(code); return g ? m.width(g) : undefined; }, ...fix(m.asc, m.desc) };
}

/* ---------- images ---------- */

const COMPONENTS = { DeviceGray: 1, CalGray: 1, DeviceRGB: 3, CalRGB: 3, DeviceCMYK: 4 };
function components(cs) {
  const name = nameOf(cs);
  if (name) return COMPONENTS[name] || 0;
  if (cs instanceof PDFArray) {
    const kind = nameOf(cs.lookup(0));
    if (kind === 'ICCBased') return numOf(look(cs.lookup(1), 'N')) || 0;
    if (kind === 'CalRGB') return 3;
    if (kind === 'CalGray') return 1;
  }
  return 0; // Indexed, Separation, DeviceN, Lab, patterns: not painted here
}

/** Undo PNG predictors (DecodeParms Predictor 10-15) row by row. */
function unpredict(data, colors, columns) {
  const bpp = colors;
  const row = colors * columns;
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y += 1) {
    const type = data[y * (row + 1)];
    const src = y * (row + 1) + 1;
    const dst = y * row;
    for (let x = 0; x < row; x += 1) {
      const a = x >= bpp ? out[dst + x - bpp] : 0;
      const b = y ? out[dst - row + x] : 0;
      const c = x >= bpp && y ? out[dst - row + x - bpp] : 0;
      let v = data[src + x];
      if (type === 1) v += a;
      else if (type === 2) v += b;
      else if (type === 3) v += (a + b) >> 1;
      else if (type === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; } else if (type !== 0) unsafe('an image uses an unknown predictor');
      out[dst + x] = v & 255;
    }
  }
  return out;
}

/**
 * A copy of image XObject `img` (drawn under matrix `ctm`) with the pixels under `regions`
 * painted white or black. Plain and Flate 8-bit images are done here; JPEGs need `codec`
 * ({ decodeJpeg(bytes) -> { width, height, data RGBA }, encodeJpeg({ width, height, data }) -> bytes }),
 * which the browser supplies. Anything else is Unsafe.
 */
async function paintImage(context, img, ctm, regions, codec) {
  const d = img.dict;
  if (look(d, 'ImageMask')?.asBoolean?.() || d.get(N('Mask')) !== undefined) unsafe('an image mask is partly covered');
  const W = numOf(look(d, 'Width'));
  const H = numOf(look(d, 'Height'));
  const bpc = numOf(look(d, 'BitsPerComponent'));
  const n = components(look(d, 'ColorSpace'));
  if (!W || !H || !n) unsafe('a partly covered image uses a colour space that can’t be edited here');
  if (look(d, 'Decode')) unsafe('a partly covered image uses a Decode array');
  const filterObj = look(d, 'Filter');
  const filters = filterObj instanceof PDFArray ? filterObj.asArray().map(nameOf) : filterObj ? [nameOf(filterObj)] : [];
  const inv = invert(ctm);
  if (!inv) unsafe('an image is drawn flat');
  // Pixel boxes to paint: each region taken into the image's pixel grid, widened by a pixel.
  const boxes = regions.map((r) => {
    const pts = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]].map(([x, y]) => {
      const [u, v] = apply(inv, x, y);
      return [u * W, (1 - v) * H];
    });
    const b = bounds(pts);
    return { x0: Math.max(0, Math.floor(b.x0) - 1), y0: Math.max(0, Math.floor(b.y0) - 1), x1: Math.min(W, Math.ceil(b.x1) + 1), y1: Math.min(H, Math.ceil(b.y1) + 1), fill: r.fill };
  }).filter((b) => b.x1 > b.x0 && b.y1 > b.y0);
  const keep = {};
  for (const key of ['Interpolate', 'Intent', 'Name']) { const v = d.get(N(key)); if (v !== undefined) keep[key] = v; }
  // The soft mask holds the image's shape (a signature is often black pixels shaped by its alpha):
  // paint it too, see-through for a delete and solid for a redaction.
  const smask = look(d, 'SMask');
  if (smask instanceof PDFStream) {
    const flipped = regions.map((r) => ({ ...r, fill: r.fill === 'black' ? 'white' : 'black' }));
    keep.SMask = context.register(await paintImage(context, smask, ctm, flipped, codec));
  } else if (smask !== undefined && nameOf(smask) !== 'None') unsafe('a partly covered image has an odd soft mask');

  if (filters.length === 1 && filters[0] === 'DCTDecode') {
    if (!codec?.decodeJpeg || ![1, 3].includes(n)) unsafe('a partly covered JPEG can’t be edited here');
    const pic = await codec.decodeJpeg(img.getContents());
    if (!pic || pic.width !== W || pic.height !== H) unsafe('a partly covered JPEG decoded at the wrong size');
    for (const b of boxes) {
      const v = b.fill === 'black' ? 0 : 255;
      for (let y = b.y0; y < b.y1; y += 1) for (let x = b.x0; x < b.x1; x += 1) { const k = (y * W + x) * 4; pic.data[k] = v; pic.data[k + 1] = v; pic.data[k + 2] = v; pic.data[k + 3] = 255; }
    }
    const jpeg = await codec.encodeJpeg(pic);
    const dict = context.obj({ Type: 'XObject', Subtype: 'Image', Width: W, Height: H, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' });
    for (const [k, v] of Object.entries(keep)) dict.set(N(k), v);
    return PDFRawStream.of(dict, jpeg);
  }
  if (bpc !== 8) unsafe('a partly covered image isn’t 8 bits per colour');
  let raw;
  if (!filters.length) raw = img.getContents();
  else if (filters.length === 1 && filters[0] === 'FlateDecode') {
    try { raw = unzlibSync(img.getContents()); } catch { unsafe('a partly covered image could not be unpacked'); }
    const parms = look(d, 'DecodeParms');
    const pred = numOf(look(parms, 'Predictor')) || 1;
    if (pred >= 10) raw = unpredict(raw, numOf(look(parms, 'Colors')) || n, numOf(look(parms, 'Columns')) || W);
    else if (pred !== 1) unsafe('a partly covered image uses a TIFF predictor');
  } else unsafe('a partly covered image uses a format that can’t be edited here');
  if (raw.length < W * H * n) unsafe('a partly covered image is shorter than its size says');
  const px = raw.slice(0, W * H * n);
  for (const b of boxes) {
    const black = b.fill === 'black';
    const v = n === 4 ? [0, 0, 0, black ? 255 : 0] : Array(n).fill(black ? 0 : 255);
    for (let y = b.y0; y < b.y1; y += 1) for (let x = b.x0; x < b.x1; x += 1) px.set(v, (y * W + x) * n);
  }
  const entries = { Type: N('XObject'), Subtype: N('Image'), Width: PDFNumber.of(W), Height: PDFNumber.of(H), BitsPerComponent: PDFNumber.of(8), ColorSpace: d.get(N('ColorSpace')), ...keep };
  return flate(context, px, entries);
}

/** The part [t0, t1] of segment a→b (device points) inside box r, or null (Liang–Barsky). */
function lineIn(a, b, r) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, a[0] - r.x0], [dx, r.x1 - a[0]], [-dy, a[1] - r.y0], [dy, r.y1 - a[1]]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return t1 - t0 > 1e-6 ? [t0, t1] : null;
}

/* ---------- the interpreter ---------- */

const PAINT = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n']);
const STROKE = new Set(['S', 's', 'B', 'B*', 'b', 'b*']);
const BUILD = new Set(['m', 'l', 'c', 'v', 'y', 'h', 're']);

/**
 * Resources that are copied the first time something is added, so objects shared with other
 * pages are never changed.
 */
class Res {
  constructor(context, dict) { this.context = context; this.dict = dict instanceof PDFDict ? dict : context.obj({}); this.cloned = false; this.n = 0; }
  sub(key) { return look(this.dict, key); }
  add(stream) {
    if (!this.cloned) { this.dict = this.dict.clone(this.context); this.cloned = true; }
    const old = look(this.dict, 'XObject');
    const xo = old instanceof PDFDict ? old.clone(this.context) : this.context.obj({});
    this.dict.set(N('XObject'), xo);
    let name;
    do { this.n += 1; name = `Rd${this.n}`; } while (xo.has(N(name)));
    xo.set(N(name), this.context.register(stream));
    return name;
  }
  own() { if (!this.cloned) { this.dict = this.dict.clone(this.context); this.cloned = true; } }
  /**
   * Drop the XObjects, patterns, shadings and marked-content properties the (rewritten) content no
   * longer uses, so a deleted image or form isn't still in the file through the resources; and take
   * ActualText/Alt/E out of properties whose tagged content lost something but are still used.
   */
  keepOnly(bytes) {
    const used = usedNames(bytes, this.dict, 0);
    for (const key of ['XObject', 'Pattern', 'Shading', 'Properties']) {
      const sub = look(this.dict, key);
      if (!(sub instanceof PDFDict)) continue;
      const names = sub.keys().map((k) => k.decodeText());
      const unused = names.filter((k) => !used[key].has(k));
      const scrub = key === 'Properties' ? names.filter((k) => used[key].has(k) && this.stripped?.has(k)) : [];
      if (!unused.length && !scrub.length) continue;
      this.own();
      const copy = sub.clone(this.context);
      for (const k of unused) copy.delete(N(k));
      for (const k of scrub) {
        const prop = look(sub, k);
        if (!(prop instanceof PDFDict)) continue;
        // A layer is known by its reference, so it is cleaned where it is: a copy would be another layer, always shown.
        if (sub.get(N(k)) instanceof PDFRef && /^OC(G|MD)$/.test(nameOf(look(prop, 'Type')) || '')) {
          for (const t of ['ActualText', 'Alt', 'E']) prop.delete(N(t));
          continue;
        }
        const clean = prop.clone(this.context);
        for (const t of ['ActualText', 'Alt', 'E']) clean.delete(N(t));
        copy.set(N(k), clean);
      }
      this.dict.set(N(key), copy);
    }
  }
}

/** Resource names a content stream uses (forms that borrow these resources included). */
function usedNames(bytes, dict, depth) {
  const used = { XObject: new Set(), Pattern: new Set(), Shading: new Set(), Properties: new Set() };
  // A pattern counts as used only when something is painted while it is the colour (a removed
  // shape's `/P1 scn` stays behind, but its pattern, which may hold text, need not).
  const PAINTS = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'S', 's', 'Tj', 'TJ', "'", '"', 'Do', 'BI', 'sh']);
  const add = (b, d) => {
    let fill = null;
    let stroke = null;
    const saved = [];
    for (const o of lex(b)) {
      const last = o.args[o.args.length - 1];
      if (o.op === 'q') saved.push([fill, stroke]);
      else if (o.op === 'Q') [fill, stroke] = saved.pop() || [null, null];
      else if (o.op === 'scn') fill = last?.name || null;
      else if (o.op === 'SCN') stroke = last?.name || null;
      else if (['rg', 'g', 'k', 'sc', 'cs'].includes(o.op)) fill = null;
      else if (['RG', 'G', 'K', 'SC', 'CS'].includes(o.op)) stroke = null;
      if (PAINTS.has(o.op)) { if (fill) used.Pattern.add(fill); if (stroke) used.Pattern.add(stroke); }
      if (o.op === 'Do' && o.args[0]?.name) {
        const name = o.args[0].name;
        used.XObject.add(name);
        const x = look(look(d, 'XObject'), name);
        // A form without its own resources draws with these ones.
        if (x instanceof PDFStream && nameOf(look(x.dict, 'Subtype')) === 'Form' && !(look(x.dict, 'Resources') instanceof PDFDict) && depth < 8) {
          depth += 1;
          add(streamBytes(x), d);
          depth -= 1;
        }
      } else if (o.op === 'sh' && o.args[0]?.name) used.Shading.add(o.args[0].name);
      else if ((o.op === 'BDC' || o.op === 'DP') && o.args[1]?.name) used.Properties.add(o.args[1].name);
    }
  };
  add(bytes, dict);
  return used;
}

/**
 * Run one content stream. `regions` are device-space boxes { x0, y0, x1, y1, fill, text,
 * paths ('inside'|'clip'|false), images ('inside'|'pixels') }. Returns { bytes, changed }.
 */
async function runStream(job, bytes, res, start) {
  const ops = lex(bytes);
  const out = new Map(); // op index -> replacement string ('' drops it)
  const before = new Map();
  const after = new Map();
  let changed = false;
  let gs = { ...start, ctm: start.ctm.slice() };
  const stack = [];
  let Tm = ID;
  let Tlm = ID;
  let path = null; // { first, pts, clip }
  const marked = []; // open BDC/BMC: { index, bdc }
  const strip = () => { for (const m of marked) if (m.bdc) m.strip = true; };
  const fonts = res.sub('Font');
  const textRegions = job.regions.filter((r) => r.text);
  const lineRegions = job.regions.filter((r) => r.line);

  const useFont = (f, size) => {
    gs.size = size;
    if (!job.fontCache.has(f)) job.fontCache.set(f, fontInfo(f));
    gs.font = job.fontCache.get(f) || null;
  };
  const setFont = (name, size) => useFont(look(fonts instanceof PDFDict ? fonts : null, name), size);

  /** Show a string (Tj) or an array (TJ). Returns the new TJ array when glyphs go, else null. */
  const show = (items) => {
    const f = gs.font;
    const th = gs.Th;
    // Only text removal needs glyph places; a page with text to remove and glyphs that can't be
    // placed (Type3, unknown fonts or encodings) falls back rather than guessing where they land.
    if (!textRegions.length && !lineRegions.length) return null;
    if (!f) unsafe('text is drawn with a font that can’t be measured (Type3 or an unknown encoding)');
    const scale = gs.size * th;
    const out2 = [];
    let run = [];
    let removedAny = false;
    const flush = () => { if (run.length) { out2.push({ str: Uint8Array.from(run) }); run = []; } };
    const shift = (n2) => {
      if (typeof out2[out2.length - 1] === 'number' && !run.length) out2[out2.length - 1] += n2;
      else { flush(); out2.push(n2); }
    };
    const trmBase = [gs.size * th, 0, 0, gs.size, 0, gs.Ts];
    for (const it of items) {
      if (typeof it === 'number') {
        Tm = mul([1, 0, 0, 1, (-it / 1000) * scale, 0], Tm);
        shift(it);
        continue;
      }
      if (!it?.str) continue;
      const s = it.str;
      const step = f.twoByte ? 2 : 1;
      for (let k = 0; k + step - 1 < s.length; k += step) {
        const code = f.twoByte ? (s[k] << 8) | s[k + 1] : s[k];
        const w = f.width(code);
        if (w === undefined || !Number.isFinite(w)) unsafe('a glyph has no known width');
        const w0 = w / 1000;
        const trm = mul(trmBase, mul(Tm, gs.ctm));
        const mid = apply(trm, w0 / 2, (f.asc + f.desc) / 2000);
        const tx = (w0 * gs.size + gs.Tc + (!f.twoByte && code === 32 ? gs.Tw : 0)) * th;
        // Gone when its middle is in the area, or a good part of it is (the selection's letter
        // boxes are estimates, so an edge letter mostly covered goes too).
        const gb = w0 > 0 ? quadBox(trm, 0, f.desc / 1000, w0, f.asc / 1000) : null;
        const gArea = gb ? (gb.x1 - gb.x0) * (gb.y1 - gb.y0) : 0;
        let gone = false;
        for (const r of lineRegions) {
          const how = onLine(r, trm, w0, mid);
          if (how === 'near') r.near = true;
          if (how !== 'line' && how !== 'script') continue;
          if (gs.Tr >= 4) unsafe('the edited words are also used as a clip');
          gone = true;
          if (how === 'line' && (f.twoByte || code !== 32)) r.hits += 1;
          if (gs.Tr === 3) r.hidden = true; // a scan's hidden text: the words you see are pixels
        }
        gone ||= textRegions.some((r) => {
          if (pointIn(r, mid)) return true;
          if (!gb || !(gArea > 0)) return false;
          const ix = Math.min(gb.x1, r.x1) - Math.max(gb.x0, r.x0);
          const iy = Math.min(gb.y1, r.y1) - Math.max(gb.y0, r.y0);
          return ix > 0 && iy > 0 && (ix * iy) / gArea >= 0.35;
        });
        if (gone) {
          if (!scale) unsafe('text is drawn at size 0');
          removedAny = true;
          shift((-tx * 1000) / scale);
          job.stats.glyphs += 1;
        } else {
          for (let j = 0; j < step; j += 1) run.push(s[k + j]);
        }
        Tm = mul([1, 0, 0, 1, tx, 0], Tm);
      }
    }
    flush();
    return removedAny ? out2 : null;
  };

  const regionHits = (box, want) => job.regions.filter((r) => r[want] && overlaps(box, r));
  /** A clip that keeps everything except the regions (each hole its own clip, so overlaps stay out). */
  const clipAround = (regions, outer) => {
    const inv = invert(gs.ctm);
    if (!inv) unsafe('a shape is drawn flat');
    const poly = (b) => {
      const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => apply(inv, x, y));
      return `${num(pts[0][0])} ${num(pts[0][1])} m ${pts.slice(1).map((p) => `${num(p[0])} ${num(p[1])} l`).join(' ')} h`;
    };
    const big = { x0: outer.x0 - 2, y0: outer.y0 - 2, x1: outer.x1 + 2, y1: outer.y1 + 2 };
    return regions.map((r) => `${poly(big)} ${poly(r)} W* n`).join('\n');
  };

  for (let i = 0; i < ops.length; i += 1) {
    const { op, args } = ops[i];
    const a = (k) => (typeof args[k] === 'number' ? args[k] : 0);
    if (path && !BUILD.has(op) && !PAINT.has(op) && op !== 'W' && op !== 'W*') path = null; // a broken path: leave it
    switch (op) {
      case 'q': stack.push({ ...gs, ctm: gs.ctm.slice() }); break;
      case 'Q': if (stack.length) gs = stack.pop(); break;
      case 'cm': gs.ctm = mul(args.slice(0, 6).map((v) => (typeof v === 'number' ? v : 0)), gs.ctm); break;
      case 'w': gs.lw = a(0); break;
      case 'gs': {
        const ext = look(res.sub('ExtGState'), args[0]?.name);
        const fa = look(ext, 'Font');
        if (fa instanceof PDFArray) useFont(fa.lookup(0), numOf(fa.lookup(1)) ?? 0);
        else if (fa !== undefined) gs.font = null;
        // A soft-mask group can carry shapes of its own that the engine doesn't walk.
        if (look(ext, 'SMask') instanceof PDFDict) unsafe('the page uses a soft mask');
        const lw = numOf(look(ext, 'LW'));
        if (lw !== undefined) gs.lw = lw;
        break;
      }
      case 'BT': Tm = ID; Tlm = ID; break;
      case 'ET': break;
      case 'Tc': gs.Tc = a(0); break;
      case 'Tw': gs.Tw = a(0); break;
      case 'Tz': gs.Th = a(0) / 100; break;
      case 'TL': gs.TL = a(0); break;
      case 'Ts': gs.Ts = a(0); break;
      case 'Tr': gs.Tr = a(0); break;
      case 'Tf': setFont(args[0]?.name, a(1)); break;
      case 'Td': Tlm = mul([1, 0, 0, 1, a(0), a(1)], Tlm); Tm = Tlm; break;
      case 'TD': gs.TL = -a(1); Tlm = mul([1, 0, 0, 1, a(0), a(1)], Tlm); Tm = Tlm; break;
      case 'Tm': Tlm = args.slice(0, 6).map((v) => (typeof v === 'number' ? v : 0)); Tm = Tlm; break;
      case 'T*': Tlm = mul([1, 0, 0, 1, 0, -gs.TL], Tlm); Tm = Tlm; break;
      case 'Tj': case 'TJ': case "'": case '"': {
        let prefix = '';
        let items;
        if (op === '"') { gs.Tw = a(0); gs.Tc = a(1); prefix = `${num(a(0))} Tw ${num(a(1))} Tc T* `; }
        if (op === "'") prefix = 'T* ';
        if (op === "'" || op === '"') { Tlm = mul([1, 0, 0, 1, 0, -gs.TL], Tlm); Tm = Tlm; }
        if (op === 'TJ') items = Array.isArray(args[0]) ? args[0] : [];
        else items = [args[op === '"' ? 2 : 0]];
        const next = show(items);
        if (next) {
          out.set(i, `${prefix}${valueOut(next)} TJ`);
          changed = true;
          strip();
        }
        break;
      }
      case 'BMC': marked.push({ index: i, bdc: false }); break;
      case 'BDC': marked.push({ index: i, bdc: true, tag: args[0]?.name || 'Span', prop: args[1]?.name }); break;
      case 'EMC': {
        const m = marked.pop();
        if (m?.strip) {
          // A layer's tag stays, or what is left would show even when the layer is hidden; keepOnly takes any text out of
          // what it names. One that names nothing (its details written in the page, which PDF doesn't allow) goes.
          if (m.tag !== 'OC' || !m.prop) { out.set(m.index, `${nameOut(m.tag)} BMC`); changed = true; }
          if (m.prop) (res.stripped ||= new Set()).add(m.prop);
        }
        break;
      }
      case 'm': case 'l': case 'c': case 'v': case 'y': case 'h': case 're': {
        if (!path) path = { first: i, ops: [], clip: false };
        const nums = args.filter((v) => typeof v === 'number');
        let upts = [];
        if (op === 're') {
          const [x, y, w, h] = [a(0), a(1), a(2), a(3)];
          upts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
        } else for (let k = 0; k + 1 < nums.length; k += 2) upts.push([nums[k], nums[k + 1]]);
        path.ops.push({ i, op, upts, dpts: upts.map(([x, y]) => apply(gs.ctm, x, y)) });
        break;
      }
      case 'W': case 'W*': if (path) path.clip = true; break;
      case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'n': {
        const p = path;
        path = null;
        const all = p ? p.ops.flatMap((o) => o.dpts) : [];
        if (!p || op === 'n' || !all.length) break;
        const half = STROKE.has(op) ? (Math.max(gs.lw ?? 1, 0.5) * Math.sqrt(Math.abs(gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2]))) / 2 : 0;
        const grow = (b) => ({ x0: b.x0 - half, y0: b.y0 - half, x1: b.x1 + half, y1: b.y1 + half });
        const box = grow(bounds(all));
        const hits = regionHits(box, 'paths');
        if (!hits.length) break;
        if (p.clip) {
          // A clip that also paints (re W f): the paint goes when inside, the clip stays for what follows.
          if (hits.some((r) => boxInside(box, r, 0.5))) { out.set(i, 'n'); changed = true; job.stats.paths += 1; strip(); }
          break;
        }
        if (hits.some((r) => boxInside(box, r, 0.5))) {
          for (let k = p.first; k <= i; k += 1) out.set(k, '');
          changed = true;
          job.stats.paths += 1;
          strip();
          break;
        }
        // Subpaths wholly inside go (outlined text is a subpath per letter shape).
        const subs = [];
        for (const o of p.ops) { if (o.op === 'm' || o.op === 're' || !subs.length) subs.push([]); subs[subs.length - 1].push(o); }
        const kept = [];
        let cut = 0;
        for (const sp of subs) {
          const pts = sp.flatMap((o) => o.dpts);
          if (pts.length && hits.some((r) => boxInside(grow(bounds(pts)), r, 0.5))) { for (const o of sp) out.set(o.i, ''); cut += 1; } else kept.push(sp);
        }
        // Letters drawn as shapes on a scan's edited line that stick out of its box: they would stay under the cover.
        for (const r of hits) {
          if (r.line && op !== 'S' && op !== 's' && kept.some((sp) => {
            if (sp[0].op === 're' || !sp.some((o) => o.dpts.length)) return false;
            const g = bounds(sp.flatMap((o) => o.dpts));
            const tall = g.y1 - g.y0;
            return tall > 0.2 * r.line.size && tall < 2 * r.line.size && r.strips.some((q) => pointIn(q, [(g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2]));
          })) unsafe('words drawn as shapes are partly on an edited line');
        }
        const clip = hits.filter((r) => r.paths === 'clip');
        // A plain stroke (a drawn signature, a line) also loses the segments inside a box, so the
        // path data there is gone, not just hidden; what crosses the edge is clipped below.
        if (op === 'S' && clip.length) {
          for (const sp of kept) {
            if (sp[0].op !== 'm' || !sp[0].upts.length) continue;
            const startU = sp[0].upts[0];
            const startD = sp[0].dpts[0];
            let cur = startU;
            let curD = startD;
            let needMove = false;
            let cutHere = false;
            for (const o of sp.slice(1)) {
              const segU = o.op === 'h' ? [startU] : o.upts;
              const segD = o.op === 'h' ? [startD] : o.dpts;
              if (!segD.length) continue;
              const inBox = clip.some((r) => [curD, ...segD].every((q) => pointIn(r, q)));
              // A straight segment crossing the box is cut at its edge, so no point inside is kept.
              const across = !inBox && (o.op === 'l' || o.op === 'h') ? clip.map((r) => lineIn(curD, segD[0], r)).find(Boolean) : null;
              if (inBox) {
                out.set(o.i, '');
                needMove = true;
                cutHere = true;
              } else if (across) {
                const [t0, t1] = across;
                const end = segU[0];
                const at = (t) => [cur[0] + (end[0] - cur[0]) * t, cur[1] + (end[1] - cur[1]) * t];
                const xy = (q) => `${num(q[0])} ${num(q[1])}`;
                let txt = needMove ? `${xy(cur)} m ` : '';
                if (t0 > 0) txt += `${xy(at(t0))} l `;
                if (t1 < 1) { txt += `${xy(at(t1))} m ${xy(end)} l`; needMove = false; } else needMove = true;
                out.set(o.i, txt.trim());
                cutHere = true;
              } else {
                const pre = needMove ? `${num(cur[0])} ${num(cur[1])} m ` : '';
                if (o.op === 'h' && cutHere) out.set(o.i, `${pre}${num(startU[0])} ${num(startU[1])} l`);
                else if (pre) before.set(o.i, (before.get(o.i) || '') + pre);
                needMove = false;
              }
              cur = segU[segU.length - 1];
              curD = segD[segD.length - 1];
            }
            if (cutHere) cut += 1;
          }
        }
        if (!kept.length) { out.set(i, ''); changed = true; job.stats.paths += cut; strip(); break; }
        if (cut) { changed = true; job.stats.paths += cut; strip(); }
        if (!clip.length) break;
        before.set(p.first, `q\n${clipAround(clip, box)}\n${before.get(p.first) || ''}`);
        after.set(i, '\nQ');
        changed = true;
        job.stats.clipped += 1;
        break;
      }
      case 'sh': {
        const clip = job.regions.filter((r) => r.paths === 'clip');
        if (!clip.length) break;
        before.set(i, `q\n${clipAround(clip, { x0: -1e4, y0: -1e4, x1: 1e4, y1: 1e4 })}\n`);
        after.set(i, '\nQ');
        changed = true;
        break;
      }
      case 'BI': {
        const box = quadBox(gs.ctm, 0, 0, 1, 1);
        for (const r of lineRegions) if (r.hits) r.over += lineShare(r, box);
        const hits = regionHits(box, 'images');
        if (!hits.length) break;
        for (const r of hits) if (r.line) r.painted += lineShare(r, box);
        if (hits.some((r) => !r.line && boxInside(box, r, 1))) { out.set(i, ''); changed = true; job.stats.images += 1; strip(); break; }
        if (hits.some((r) => r.images === 'pixels')) unsafe('an inline image is partly covered');
        break;
      }
      case 'Do': {
        const name = args[0]?.name;
        const xobj = look(res.sub('XObject'), name);
        if (!(xobj instanceof PDFStream)) break;
        const kind = nameOf(look(xobj.dict, 'Subtype'));
        if (kind === 'Image') {
          const box = quadBox(gs.ctm, 0, 0, 1, 1);
          // A picture drawn over the line's letters hides them: the words you see are the picture's.
          for (const r of lineRegions) if (r.hits) r.over += lineShare(r, box);
          const hits = regionHits(box, 'images');
          if (!hits.length) break;
          for (const r of hits) if (r.line) r.painted += lineShare(r, box);
          if (hits.some((r) => !r.line && boxInside(box, r, 1))) { out.set(i, ''); changed = true; job.stats.images += 1; strip(); break; }
          const partial = hits.filter((r) => r.images === 'pixels');
          if (!partial.length) break;
          const copy = await paintImage(job.context, xobj, gs.ctm, partial.flatMap((r) => r.strips || [r]), job.codec);
          out.set(i, `${nameOut(res.add(copy))} Do`);
          changed = true;
          job.stats.pixels += 1;
          strip();
          break;
        }
        if (kind !== 'Form') break;
        if (job.depth >= 12) unsafe('forms nest too deep');
        const fm = arrOf(look(xobj.dict, 'Matrix')).map(numOf);
        const ctm = mul(fm.length === 6 && fm.every(Number.isFinite) ? fm : ID, gs.ctm);
        const bb = arrOf(look(xobj.dict, 'BBox')).map(numOf);
        const box = bb.length === 4 && bb.every(Number.isFinite) ? quadBox(ctm, bb[0], bb[1], bb[2], bb[3]) : { x0: -1e4, y0: -1e4, x1: 1e4, y1: 1e4 };
        const hits = job.regions.filter((r) => overlaps(box, r));
        if (!hits.length) break;
        if (hits.some((r) => r.text && r.paths && boxInside(box, r, 1))) { out.set(i, ''); changed = true; job.stats.forms += 1; strip(); break; }
        const own = look(xobj.dict, 'Resources');
        const sub = new Res(job.context, own instanceof PDFDict ? own : res.dict);
        job.depth += 1;
        let done;
        try { done = await runStream(job, streamBytes(xobj), sub, { ...gs, ctm }); } finally { job.depth -= 1; }
        if (!done.changed) break;
        sub.keepOnly(done.bytes);
        const entries = {};
        for (const [k, v] of xobj.dict.entries()) {
          const key = k.decodeText();
          if (!['Length', 'Filter', 'DecodeParms', 'Resources'].includes(key)) entries[key] = v;
        }
        entries.Resources = sub.dict;
        out.set(i, `${nameOut(res.add(flate(job.context, done.bytes, entries)))} Do`);
        changed = true;
        strip();
        break;
      }
      default:
    }
  }
  if (!changed) return { bytes, changed: false };
  const parts = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (before.has(i)) parts.push(enc(before.get(i)));
    if (out.has(i)) { const s = out.get(i); if (s) parts.push(enc(s)); } else parts.push(bytes.subarray(ops[i].start, ops[i].end));
    if (after.has(i)) parts.push(enc(after.get(i)));
    parts.push(enc('\n'));
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const joined = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { joined.set(p, at); at += p.length; }
  return { bytes: joined, changed: true };
}

/**
 * Is a glyph (text matrix, width, height middle) part of an edited line? 'line': its size, upright, on its baseline (tilt
 * included) and between its ends, by the same rules render.js groups lines with. 'script': a small raised or lowered
 * letter in the line, which the new words cover. 'near': a letter the line's size under the cover but not on the baseline.
 */
function onLine(r, trm, w0, mid) {
  const { line } = r;
  if (!(trm[0] > 0) || Math.abs(trm[1]) > 0.03 * trm[0]) return null; // sideways or upside-down text isn't this line's
  const [ox, oy] = apply(trm, 0, 0);
  const [mx] = apply(trm, w0 / 2, 0);
  const slack = 0.05 * line.size;
  if (mx < line.x - slack || mx > line.x + line.w + slack) return null;
  const size = Math.hypot(trm[2], trm[3]);
  const ratio = size / line.size;
  const covered = r.strips.some((q) => pointIn(q, mid));
  if (Math.abs(oy - (line.y + (ox - line.x) * line.slope)) < 0.36 * Math.min(size, line.size) + 0.05 && ratio >= 0.75 && ratio <= 1.35) return 'line';
  if (!covered || ratio > 1.35) return null;
  return ratio < 0.9 ? 'script' : 'near'; // browsers set raised letters at 83%
}

/** How much of an edited line's letters (their middle band) a picture covers, 0 to 1. */
function lineShare({ line }, box) {
  const y = line.y + (line.slope * line.w) / 2 + 0.1 * line.size;
  const w = Math.min(box.x1, line.x + line.w) - Math.max(box.x0, line.x);
  const h = Math.min(box.y1, y + 0.4 * line.size) - Math.max(box.y0, y);
  return w > 0 && h > 0 && line.w > 0 ? (w * h) / (line.w * 0.4 * line.size) : 0;
}

/** An edited line's old words must really be gone: its letters found, and on a scan the pixels under it painted. */
function checkLines(lines) {
  for (const r of lines) {
    const text = r.line.text.replace(/\s/g, '');
    // A ligature is one glyph for two or three letters.
    const joined = (text.match(/ff[ijlt]|tt[ij]|Th|f[fijltbhk]|t[ti]|[sc]t/g) || []).reduce((n, m) => n + m.length - 1, 0);
    const letters = [...text].length - joined;
    const found = !r.hits || r.hits >= Math.max(1, Math.min(letters - 2, Math.floor(letters * 0.95)));
    const painted = r.painted >= 0.9;
    if (r.near || !found || !(r.hits && !isScan(r)) && !painted) unsafe('the old words of an edited line could not all be found');
  }
}
/** Are the words you see a picture's: hidden text, or a picture drawn over the letters? */
const isScan = (r) => r.hidden || r.over >= 0.5;

/** What a run finds out about an edited line. */
const FRESH = { hits: 0, near: false, hidden: false, over: 0, painted: 0 };

/** The engine's regions from removal rects ({ x, y, w, h, fill, scope }) — see redact.js for scopes. */
function toRegions(rects) {
  return rects.map((r) => {
    const box = { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h, fill: r.fill === 'black' ? 'black' : 'white' };
    if (r.scope === 'line') return { ...box, text: false, paths: false, images: false, line: r.line, ...FRESH,
      strips: r.strips.map((q) => ({ x0: q.x, y0: q.y, x1: q.x + q.w, y1: q.y + q.h, fill: box.fill })) };
    if (r.scope === 'image') return { ...box, text: false, paths: false, images: 'inside' };
    if (r.scope === 'box') return { ...box, text: true, paths: 'clip', images: 'pixels' };
    return { ...box, text: true, paths: 'inside', images: 'pixels' }; // selected words
  });
}

/**
 * Take what lies under `rects` out of `page` (a pdf-lib PDFPage of `doc`). Rects are
 * { x, y, w, h, fill: 'white'|'black', scope: 'text'|'box'|'image'|'line' } in the page's own space (line: see editRects).
 * Returns { ok: true, stats } or { ok: false, reason } (nothing is changed then).
 * `codec` lets partly covered JPEGs be painted (the browser passes one).
 */
export async function removeFromPage(doc, page, rects, { codec } = {}) {
  const context = doc.context;
  const regions = toRegions(rects);
  const job = { context, regions, codec, depth: 0, fontCache: new Map(), stats: { glyphs: 0, images: 0, pixels: 0, paths: 0, clipped: 0, forms: 0, annots: 0 } };
  try {
    // Annotations: a form field over the area can't be cut (its value lives in the form), so the
    // page falls back; any other annotation over it (notes, links, stamps) is dropped.
    const annots = page.node.Annots();
    const dropAnnots = new Set();
    if (annots instanceof PDFArray) {
      for (let k = 0; k < annots.size(); k += 1) {
        const ad = context.lookup(annots.get(k));
        if (!(ad instanceof PDFDict)) continue;
        const rect = arrOf(look(ad, 'Rect')).map(numOf);
        if (rect.length !== 4 || !rect.every(Number.isFinite)) continue;
        const box = { x0: Math.min(rect[0], rect[2]), y0: Math.min(rect[1], rect[3]), x1: Math.max(rect[0], rect[2]), y1: Math.max(rect[1], rect[3]) };
        const hit = regions.some((r) => !r.line && (r.images === 'inside' && !r.text ? boxInside(box, r, 1) : overlaps(box, r)));
        if (!hit) continue;
        if (nameOf(look(ad, 'Subtype')) === 'Widget') unsafe('a form field is in the area');
        dropAnnots.add(k);
      }
    }
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => context.lookup(r)) : contents ? [contents] : [];
    const chunks = streams.map((s) => { if (!(s instanceof PDFStream)) unsafe('the page content is damaged'); return streamBytes(s); });
    const size = chunks.reduce((s, c) => s + c.length + 1, 0);
    const all = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; all[at] = 10; at += 1; }
    let res = new Res(context, page.node.Resources());
    const start = { ctm: ID, font: null, size: 0, Tc: 0, Tw: 0, Th: 1, TL: 0, Ts: 0, Tr: 0, lw: 1 };
    let done = await runStream(job, all, res, start);
    const lines = regions.filter((r) => r.line);
    const onScan = lines.filter((r) => isScan(r) || !r.hits);
    if (onScan.length) {
      // Edited lines of a read scan: go again from the untouched page, painting the scan's pixels under them too.
      for (const r of lines) Object.assign(r, FRESH);
      for (const r of onScan) { r.images = 'pixels'; r.paths = 'inside'; } // and words drawn as shapes
      for (const k of Object.keys(job.stats)) job.stats[k] = 0;
      res = new Res(context, page.node.Resources());
      done = await runStream(job, all, res, start);
    }
    checkLines(lines);
    if (done.changed) {
      res.keepOnly(done.bytes);
      page.node.set(N('Contents'), context.obj([context.register(flate(context, done.bytes))]));
      if (res.cloned) page.node.set(N('Resources'), res.dict);
    }
    if (dropAnnots.size) {
      const dropped = new Set([...dropAnnots].map((k) => annots.get(k)));
      // A note's popup and its replies (IRT) go with it, and their replies in turn.
      let grew = true;
      while (grew) {
        grew = false;
        for (const ref of annots.asArray()) {
          if (dropped.has(ref)) continue;
          const ad = context.lookup(ref);
          const up = [ad?.get?.(N('Parent')), ad?.get?.(N('IRT'))];
          if (up.some((u) => u && dropped.has(u))) { dropped.add(ref); grew = true; }
        }
      }
      const keep = annots.asArray().filter((ref) => !dropped.has(ref));
      page.node.set(N('Annots'), context.obj(keep));
      job.stats.annots = dropped.size;
    }
    return { ok: true, stats: job.stats };
  } catch (err) {
    if (err instanceof Unsafe) return { ok: false, reason: err.message };
    return { ok: false, reason: `the page content could not be read (${err?.message || 'unknown error'})` };
  }
}

/** Close tagged content the page leaves open (damaged files), so what is drawn next isn't part of a hidden layer. */
export function closeTags(doc, page) {
  const context = doc.context;
  let open = 0;
  try {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => context.lookup(r)) : contents ? [contents] : [];
    const text = streams.flatMap((s) => [...lex(streamBytes(s))]);
    for (const { op } of text) { if (op === 'BMC' || op === 'BDC') open += 1; else if (op === 'EMC') open = Math.max(0, open - 1); }
  } catch { return; } // content that can't be read is left alone
  if (open) page.node.addContentStream(context.register(context.stream(Array(open).fill('EMC').join('\n'))));
}

/**
 * Trim a page's resources to what its content uses (pages can share one resources dictionary,
 * so an image deleted from one page would otherwise stay in the file through another).
 */
export function pruneResources(doc, page) {
  try {
    const context = doc.context;
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => context.lookup(r)) : contents ? [contents] : [];
    const chunks = streams.map((st) => streamBytes(st));
    const all = new Uint8Array(chunks.reduce((n2, c) => n2 + c.length + 1, 0));
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; all[at] = 10; at += 1; }
    const res = new Res(context, page.node.Resources());
    res.keepOnly(all);
    if (res.cloned) page.node.set(N('Resources'), res.dict);
  } catch { /* a page whose content can't be read keeps its resources */ }
}

/**
 * Delete every object nothing points at any more (the old content streams, images and form
 * fields that removal replaced), so they aren't written into the file. Call after doc.flush().
 */
export function dropUnreachable(doc) {
  const context = doc.context;
  const seen = new Set();
  const todo = [];
  const visit = (o) => {
    if (o instanceof PDFRef) {
      const key = o.toString();
      if (seen.has(key)) return;
      seen.add(key);
      todo.push(context.lookup(o));
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) visit(v);
    } else if (o instanceof PDFArray) {
      for (const v of o.asArray()) visit(v);
    } else if (o instanceof PDFStream) {
      visit(o.dict);
    }
  };
  const t = context.trailerInfo;
  for (const root of [t.Root, t.Info, t.Encrypt]) if (root) visit(root);
  while (todo.length) visit(todo.pop());
  let dropped = 0;
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!seen.has(ref.toString())) { context.delete(ref); dropped += 1; }
  }
  return dropped;
}
