/* Reading and drawing PDFs with pdf.js (optional peer pdfjs-dist). Browser only:
   it needs a canvas and the pdf.js worker, whose URL the app passes in
   (Vite: import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'). */
import * as pdfjs from 'pdfjs-dist';
import { spreadText } from './select.js';
import { dropHidden, textRuns } from './hiddenText.js';
import { imagePlacements, pathRules } from './pageObjects.js';

let workerSet = '';

/**
 * Where pdf.js finds its decoders, character maps and fonts, from the folder pdfAssets() fills (server/pdf-assets.js).
 * An object ({ wasmUrl, cMapUrl, … }) is passed on as it is. The worker needs whole addresses, not ones relative to the page.
 */
export function assetUrls(assetsUrl) {
  if (!assetsUrl) return {};
  if (typeof assetsUrl === 'object') return assetsUrl;
  const base = new URL(`${String(assetsUrl).replace(/\/+$/, '')}/${pdfjs.version}/`, document.baseURI).href;
  return { cMapUrl: `${base}cmaps/`, iccUrl: `${base}iccs/`, standardFontDataUrl: `${base}standard_fonts/`, wasmUrl: `${base}wasm/` };
}

/** Open bytes with pdf.js. pdf.js takes ownership of the buffer, so it gets a copy. */
export async function openPdf(bytes, workerSrc, assetsUrl) {
  if (!workerSrc) throw new Error('PdfWorkbench needs workerSrc (the pdf.js worker URL).');
  if (workerSet !== workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
    workerSet = workerSrc;
  }
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, ...assetUrls(assetsUrl) });
  try {
    const doc = await task.promise;
    // pdf.js 6 closes a document through its loading task; keep doc.destroy() working for callers.
    if (typeof doc.destroy !== 'function') doc.destroy = () => task.destroy();
    return doc;
  } catch (err) {
    if (err?.name === 'PasswordException') throw new Error('This PDF is password-protected. Remove the password and open it again.');
    throw new Error('This file could not be read as a PDF.');
  }
}

/** The angle a page is shown at: its own /Rotate plus what the person added. */
export const shownAngle = (page, extra) => (((page.rotate + extra) % 360) + 360) % 360;

/**
 * Draw page `index` (0-based) of `doc` into `canvas`, `width` CSS pixels wide.
 * Returns the pdf.js render task so the caller can cancel it.
 */
export async function drawPage(doc, index, rotate, canvas, width, { forms = false, clip = null } = {}) {
  const page = await doc.getPage(index + 1);
  const angle = shownAngle(page, rotate);
  const base = page.getViewport({ scale: 1, rotation: angle });
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  // clip (PH-232, a cropped page): only that part of the page (shown fractions { l, t, r, b }) is drawn, `width` wide,
  // so a small crop at a high zoom doesn't need a canvas the size of the whole page.
  const c = clip || { l: 0, t: 0, r: 1, b: 1 };
  const fw = c.r - c.l || 1;
  const fh = c.b - c.t || 1;
  const viewport = page.getViewport({ scale: (width / (base.width * fw)) * ratio, rotation: angle });
  canvas.width = Math.floor(viewport.width * fw);
  canvas.height = Math.floor(viewport.height * fh);
  canvas.style.aspectRatio = `${base.width * fw} / ${base.height * fh}`;
  // forms: leave form fields out of the drawing; the edit layer shows them as inputs.
  const annotationMode = forms ? pdfjs.AnnotationMode.ENABLE_FORMS : pdfjs.AnnotationMode.ENABLE;
  const transform = clip ? [1, 0, 0, 1, -viewport.width * c.l, -viewport.height * c.t] : undefined;
  return page.render({ canvas, viewport, annotationMode, ...(transform ? { transform } : null) });
}

/** A page's geometry (PH-232): its own crop box in PDF points and its /Rotate, for crop, resize and the scroll's slots. */
export async function pageGeometry(doc, index) {
  const page = await doc.getPage(index + 1);
  return { view: Array.from(page.view), rotate: page.rotate || 0 };
}

/** True when the page has no text layer: a scan or a photo of paper. */
export async function isScanned(doc, index) {
  const page = await doc.getPage(index + 1);
  const text = await page.getTextContent();
  return !text.items.some((item) => String(item.str || '').trim());
}

/**
 * The page redrawn as a JPEG at `dpi` (Shrink scans). Width and height are in
 * PDF points, already turned, so the new page needs no rotation.
 */
export async function pageAsJpeg(doc, index, rotate, { dpi = 150, quality = 0.72 } = {}) {
  const page = await doc.getPage(index + 1);
  const angle = shownAngle(page, rotate);
  const points = page.getViewport({ scale: 1, rotation: angle });
  const viewport = page.getViewport({ scale: dpi / 72, rotation: angle });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('The browser could not redraw a page.');
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  canvas.width = 0;
  return { jpeg, width: points.width, height: points.height };
}

/** Hand the person a file to save. */
export function saveFile(name, bytes, type = 'application/pdf') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Geometry for drawing over a page `width` CSS pixels wide: its shown angle, size,
 * and conversions between PDF points and pixels (pdf.js handles rotation and offsets).
 */
export async function pageViewport(doc, index, rotate, width) {
  const page = await doc.getPage(index + 1);
  const angle = shownAngle(page, rotate);
  const base = page.getViewport({ scale: 1, rotation: angle });
  const vp = page.getViewport({ scale: width / base.width, rotation: angle });
  return {
    angle,
    width: vp.width,
    height: vp.height,
    scale: vp.scale,
    toView: ([x, y]) => vp.convertToViewportPoint(x, y),
    toPdf: ([x, y]) => vp.convertToPdfPoint(x, y),
  };
}

/** The fillable form fields on a page (text, checkbox, radio, dropdown), with their current values. */
export async function pageFields(doc, index) {
  const page = await doc.getPage(index + 1);
  const annots = await page.getAnnotations({ intent: 'display' });
  const out = [];
  for (const a of annots) {
    if (a.subtype !== 'Widget' || !a.fieldName || a.hidden) continue;
    let kind = null;
    if (a.fieldType === 'Tx') kind = 'text';
    else if (a.fieldType === 'Ch') kind = 'select';
    else if (a.fieldType === 'Btn' && a.checkBox) kind = 'checkbox';
    else if (a.fieldType === 'Btn' && a.radioButton) kind = 'radio';
    if (!kind) continue;
    const value = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue;
    out.push({
      id: a.id,
      name: a.fieldName,
      kind,
      rect: a.rect,
      readOnly: !!a.readOnly,
      multiline: !!a.multiLine,
      maxLen: a.maxLen || 0,
      exportValue: a.exportValue ?? a.buttonValue ?? 'Yes',
      options: (a.options || []).map((o) => ({ value: o.exportValue, label: o.displayValue ?? o.exportValue })),
      initial: kind === 'checkbox' ? (value !== undefined && value !== 'Off' && value === (a.exportValue ?? value)) : kind === 'radio' ? (value && value !== 'Off' ? value : '') : (value ?? ''),
    });
  }
  return out;
}

/** Family and style of a pdf.js font, from its flags and name ("ABCDEF+Times-Bold"). */
function fontStyle(font, generic) {
  const name = String(font?.name || font?.loadedName || '');
  const family = font?.isMonospace || /courier|mono|consol/i.test(name) || generic === 'monospace' ? 'mono'
    : font?.isSerifFont || /times|serif|garamond|georgia|cambria|minion|roman|book/i.test(name.replace(/sans/i, '')) || generic === 'serif' ? 'serif'
      : 'sans';
  return {
    family,
    bold: !!(font?.bold || font?.black) || /bold|black|heavy|semibold|demi/i.test(name),
    italic: !!font?.italic || /italic|oblique/i.test(name),
  };
}

/** Width of one letter at size 100 (canvas metrics), so a run's width is shared out fairly; null without a canvas. */
function letterWidth() {
  let ctx = null;
  try { ctx = document.createElement('canvas').getContext('2d'); } catch { ctx = null; }
  if (!ctx) return null;
  ctx.font = '100px Helvetica, Arial, sans-serif';
  const seen = new Map();
  return (ch) => {
    if (!seen.has(ch)) seen.set(ch, ctx.measureText(ch).width);
    return seen.get(ch);
  };
}

/** Where the page's images land (Select tool; PH-226 builds on it). See pageObjects.js. */
export async function pageImages(doc, index) {
  const page = await doc.getPage(index + 1);
  const list = await page.getOperatorList();
  return imagePlacements(list, pdfjs.OPS);
}

/** The page's thin horizontal lines and outlined boxes, for Detect fields (PH-230). */
export async function pageRules(doc, index) {
  const page = await doc.getPage(index + 1);
  const list = await page.getOperatorList();
  return pathRules(list, pdfjs.OPS);
}

/** Every form field name in a document (pdf.js getFieldObjects), so new fields get names of their own. */
export async function formFieldNames(doc) {
  try {
    const fo = await doc.getFieldObjects(); // a Map in pdf.js 6, a plain object in older builds
    return fo instanceof Map ? [...fo.keys()] : Object.keys(fo || {});
  } catch { return []; }
}

/**
 * A line's tilt (rise over run). Its text's own angle when that is turned; otherwise, when a scan's text layer sets each
 * word level but steps up or down along a crooked line, the slope the words follow (only when they all really do).
 */
export function lineSlope(items, size) {
  const turned = items.find((it) => Math.abs(it.slope) > 1e-4);
  if (turned) return turned.slope;
  if (items.length < 4) return 0;
  const n = items.length;
  const mx = items.reduce((s, i) => s + i.x, 0) / n;
  const my = items.reduce((s, i) => s + i.y, 0) / n;
  const sxx = items.reduce((s, i) => s + (i.x - mx) ** 2, 0);
  if (!sxx) return 0;
  const k = items.reduce((s, i) => s + (i.x - mx) * (i.y - my), 0) / sxx;
  return Math.abs(k) <= 0.03 && items.every((i) => Math.abs(i.y - my - k * (i.x - mx)) < 0.06 * size) ? k : 0;
}

/**
 * The page's text as editable lines: runs of upright text on one baseline, split
 * where a wide gap separates columns ("Buyer      Jordan Reyes" gives two).
 * Returns { lines: [{ id, x, y (baseline), w, size, slope, text, family, bold, italic, ascent, descent }], view }.
 */
export async function pageTextLines(doc, index) {
  const page = await doc.getPage(index + 1);
  const steps = await page.getOperatorList(); // loads the fonts too, so their names and styles are known
  const content = await page.getTextContent();
  const measure = letterWidth();
  let items = [];
  for (const it of content.items) {
    if (typeof it.str !== 'string' || !it.transform) continue;
    const [a, b, c, d, e, f] = it.transform;
    if (a <= 0 || Math.abs(b) > a * 0.02 || Math.abs(c) > Math.abs(d) * 0.02) continue; // only upright, left-to-right text (a slight tilt is fine)
    if (!it.str.trim()) continue; // pdf.js fills gaps with space items; the gap check below decides spaces and splits
    items.push({ str: it.str, x: e, y: f, w: it.width, size: Math.abs(d) || a, slope: b / a, fontName: it.fontName });
  }
  // Words in a layer the PDF hides are not lines: nobody can see them, and edited they would show.
  const layers = await doc.getOptionalContentConfig?.();
  if (layers && [...layers].some(([id]) => !layers.isVisible({ type: 'OCG', id }))) {
    const unitOf = (name) => { try { return page.commonObjs.get(name)?.fontMatrix?.[0] || 0.001; } catch { return 0.001; } };
    items = dropHidden(items, textRuns(steps, pdfjs.OPS, { isVisible: (group) => layers.isVisible(group), unitOf }));
  }
  // Group by baseline first (top to bottom), then order each line left to right.
  items.sort((p, q) => q.y - p.y);
  const rows = [];
  for (const it of items) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(it.y - row.y) < Math.min(it.size, row.size) * 0.35) row.items.push(it);
    else rows.push({ y: it.y, size: it.size, items: [it] });
  }
  const ordered = rows.flatMap((r) => r.items.sort((p, q) => p.x - q.x));
  const runs = [];
  for (const it of ordered) {
    const last = runs[runs.length - 1];
    const sameLine = last && Math.abs(it.y - last.y) < Math.min(it.size, last.size) * 0.35
      && it.size / last.size > 0.8 && it.size / last.size < 1.25;
    const gap = last ? it.x - (last.x + last.w) : 0;
    const chars = spreadText(it.str, it.x, it.w, measure);
    if (sameLine && gap > -last.size * 0.5 && gap < last.size * 1.5) {
      const space = gap > last.size * 0.2 && !/\s$/.test(last.text) && !/^\s/.test(it.str) ? ' ' : '';
      if (space) last.chars.push({ ch: ' ', x0: last.x + last.w, x1: Math.max(it.x, last.x + last.w) });
      last.chars.push(...chars);
      last.text += space + it.str;
      last.w = Math.max(last.w, it.x + it.w - last.x);
      last.items.push(it);
    } else {
      runs.push({ x: it.x, y: it.y, w: it.w, size: it.size, text: it.str, fontName: it.fontName, chars, items: [it] });
    }
  }
  const lines = [];
  runs.forEach((r, i) => {
    // Trim the ends the way text.trim() would, keeping each letter's place (Select tool).
    const chars = r.chars;
    while (chars.length && /\s/.test(chars[0].ch)) chars.shift();
    while (chars.length && /\s/.test(chars[chars.length - 1].ch)) chars.pop();
    const text = chars.map((c) => c.ch).join('');
    if (!text) return;
    const st = content.styles?.[r.fontName] || {};
    let font = null;
    try { if (page.commonObjs.has(r.fontName)) font = page.commonObjs.get(r.fontName); } catch { font = null; }
    lines.push({
      id: `l${i}-${Math.round(r.x)}-${Math.round(r.y)}`,
      x: r.x, y: r.y, w: r.w, size: r.size, slope: lineSlope(r.items, r.size), text, chars,
      ...fontStyle(font, st.fontFamily),
      ascent: Number.isFinite(st.ascent) && st.ascent > 0 ? st.ascent : 0.8,
      descent: Number.isFinite(st.descent) && st.descent < 0 ? st.descent : -0.22,
    });
  });
  return { lines, view: page.view };
}

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
const toHex = ([r, g, b]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/**
 * Colours under some of a page's lines, read from one drawing of the page: the background
 * just outside each box (so the cover matches) and the ink inside it (so new text matches).
 * Returns [{ color, bg }] in the order of `boxes`; the drawing is dropped afterwards.
 */
export async function samplePage(doc, index, boxes) {
  const page = await doc.getPage(index + 1);
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  const W = canvas.width;
  const H = canvas.height;
  const data = ctx.getImageData(0, 0, W, H).data;
  canvas.width = 0;
  page.cleanup?.();
  const px = (x, y) => {
    const i = (Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const rect = (box) => {
    const [ax, ay] = viewport.convertToViewportPoint(box.x, box.y);
    const [bx, by] = viewport.convertToViewportPoint(box.x + box.w, box.y + box.h);
    return { l: Math.floor(Math.min(ax, bx)), t: Math.floor(Math.min(ay, by)), r: Math.ceil(Math.max(ax, bx)), b: Math.ceil(Math.max(ay, by)) };
  };
  const median = (list) => {
    const pick = (k) => list.map((c) => c[k]).sort((p, q) => p - q)[Math.floor(list.length / 2)];
    return [pick(0), pick(1), pick(2)];
  };
  return boxes.map((box) => {
    const r = rect(box);
    const ring = [];
    for (let x = r.l - 3; x <= r.r + 3; x += 2) { ring.push(px(x, r.t - 3), px(x, r.b + 3)); }
    for (let y = r.t - 3; y <= r.b + 3; y += 2) { ring.push(px(r.l - 3, y), px(r.r + 3, y)); }
    const bg = ring.length ? median(ring) : [255, 255, 255];
    let ink = [0, 0, 0];
    let far = -1;
    for (let y = r.t; y <= r.b; y += 1) {
      for (let x = r.l; x <= r.r; x += 1) {
        const c = px(x, y);
        const d = (c[0] - bg[0]) ** 2 + (c[1] - bg[1]) ** 2 + (c[2] - bg[2]) ** 2;
        if (d > far) { far = d; ink = c; }
      }
    }
    return { bg: toHex(bg), color: far > 900 ? toHex(ink) : '#000000' };
  });
}

/** A page as a PNG at `dpi` (Export → Page images). */
export async function pageAsPng(doc, index, rotate, dpi = 150) {
  const page = await doc.getPage(index + 1);
  const viewport = page.getViewport({ scale: dpi / 72, rotation: shownAngle(page, rotate) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  canvas.width = 0;
  page.cleanup?.();
  if (!blob) throw new Error('The browser could not draw a page.');
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * A photo (JPG or PNG) as a one-page PDF: turned upright from the camera's
 * orientation, scaled to fit a Letter page the same way round as the photo.
 */
export async function imageToPdfBytes(file) {
  const { PDFDocument } = await import('pdf-lib');
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error(`${file.name} could not be read as an image.`); }
  const max = 2400;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  const [pw, ph] = canvas.width > canvas.height ? [792, 612] : [612, 792];
  canvas.width = 0;
  const doc = await PDFDocument.create();
  const img = await doc.embedJpg(jpeg);
  const fit = Math.min((pw - 36) / img.width, (ph - 36) / img.height);
  const w = img.width * fit;
  const h = img.height * fit;
  doc.addPage([pw, ph]).drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  return doc.save();
}

/**
 * A page the removal engine couldn't clean (PH-226): the source page drawn unturned at `dpi`
 * with each rect painted white (delete) or black (redact), as { jpeg, view, rotate, userUnit } for buildPdf's
 * renderPage. Annotations are drawn in; form fields show their saved values.
 */
export async function pageWithout(doc, index, rects, { dpi = 200, quality = 0.85, values } = {}) {
  const page = await doc.getPage(index + 1);
  // Fields show what was typed in the workbench, not the file's old values (the page's fields go).
  let annotationMode = pdfjs.AnnotationMode.ENABLE;
  if (values && Object.keys(values).length && doc.annotationStorage) {
    try {
      for (const a of await page.getAnnotations({ intent: 'display' })) {
        if (a.subtype !== 'Widget' || !a.fieldName || !(a.fieldName in values)) continue;
        const v = values[a.fieldName];
        const value = a.checkBox ? !!v : a.radioButton ? v === (a.buttonValue ?? a.exportValue) : String(v ?? '');
        doc.annotationStorage.setValue(a.id, { value });
      }
      annotationMode = pdfjs.AnnotationMode.ENABLE_STORAGE;
    } catch { /* draw the saved values */ }
  }
  const base = page.getViewport({ scale: 1, rotation: 0 });
  // 200 dpi, but under ~16 MP: iOS Safari draws nothing on a larger canvas.
  const scale = Math.min(dpi / 72, Math.sqrt(16e6 / (base.width * base.height)));
  const viewport = page.getViewport({ scale, rotation: 0 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport, annotationMode }).promise;
  for (const r of rects) {
    const [ax, ay] = viewport.convertToViewportPoint(r.x, r.y);
    const [bx, by] = viewport.convertToViewportPoint(r.x + r.w, r.y + r.h);
    ctx.fillStyle = r.fill === 'black' ? '#000' : '#fff';
    // A pixel more on each side, so anti-aliased edges of the removed content don't show.
    ctx.fillRect(Math.floor(Math.min(ax, bx)) - 1, Math.floor(Math.min(ay, by)) - 1, Math.ceil(Math.abs(bx - ax)) + 3, Math.ceil(Math.abs(by - ay)) + 3);
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  canvas.width = 0;
  page.cleanup?.();
  if (!blob) throw new Error('The browser could not redraw a page.');
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), view: page.view, rotate: page.rotate || 0, userUnit: page.userUnit || 1 };
}

/**
 * JPEG pixels for the removal engine (a partly covered photo or scan gets the covered pixels
 * painted). Decoded without the browser turning it by EXIF or converting colour spaces, so the
 * pixel grid matches the PDF image's.
 */
export const jpegCodec = {
  async decodeJpeg(bytes) {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), { imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const out = { width: canvas.width, height: canvas.height, data };
    canvas.width = 0;
    return out;
  },
  async encodeJpeg({ width, height, data }) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height), 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    canvas.width = 0;
    if (!blob) throw new Error('The browser could not save an image.');
    return new Uint8Array(await blob.arrayBuffer());
  },
};
