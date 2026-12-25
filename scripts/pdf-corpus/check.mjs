// Put one PDF through what the PDF page does with it: open, draw, save, Edit text, Redact. Runs the real src/pdf files.
import './browser.mjs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decryptPdf, readProtection } from '../../src/pdf/crypt.js';
import { buildPdf, formFieldCount } from '../../src/pdf/ops.js';
import { pagesFor } from '../../src/pdf/model.js';
import { editMark } from '../../src/pdf/marks.js';
import { removalMark } from '../../src/pdf/redact.js';
import { lineBand } from '../../src/pdf/select.js';
import { blockChange, isPainted, mayChange, missingLetters, pixelChange, placed, textChange } from './compare.mjs';

// After browser.mjs has set up its hook (static imports are resolved before any of them runs).
const { drawPage, jpegCodec, openPdf, pageTextLines, pageWithout, samplePage } = await import('../../src/pdf/render.js');
const pdfjsDir = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
// What pdfAssets() serves to the browser, read from disk here.
const assets = { cMapUrl: `${pdfjsDir}/cmaps/`, iccUrl: `${pdfjsDir}/iccs/`, standardFontDataUrl: `${pdfjsDir}/standard_fonts/`, wasmUrl: `${pdfjsDir}/wasm/` };
const workerSrc = pathToFileURL(createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
const NEW = 'Zq 7';
const WIDTH = 500; // pixels a page is drawn wide when two drawings are compared
const TINY = 25; // pixels: less than a short word
const SLOW = 3000; // ms: a page that takes longer to draw (huge photos) is drawn once, not again after every change
const short = (s, n = 60) => (s.length > n ? `${s.slice(0, n)}…` : s);

async function textOf(doc, index) {
  return placed((await (await doc.getPage(index + 1)).getTextContent()).items);
}
async function picture(doc, index) {
  const canvas = document.createElement('canvas');
  await (await drawPage(doc, index, 0, canvas, WIDTH)).promise;
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
}
/** Is every rect a flat colour in the picture a page became ({ jpeg, view }, from pageWithout)? */
async function paintedOver({ jpeg, view }, rects) {
  const pixels = await jpegCodec.decodeJpeg(jpeg);
  const [x0, y0, x1, y1] = view;
  const [sx, sy] = [pixels.width / Math.abs(x1 - x0), pixels.height / Math.abs(y1 - y0)];
  const [left, top] = [Math.min(x0, x1), Math.max(y0, y1)];
  return rects.every((r) => isPainted(pixels, { l: (r.x - left) * sx, r: (r.x + r.w - left) * sx, t: (top - r.y - r.h) * sy, b: (top - r.y) * sy }, r.fill === 'black'));
}

/** Boxes in PDF points as drawn pixels, a little wider than they are. */
async function onScreen(doc, index, boxes) {
  const page = await doc.getPage(index + 1);
  const vp = page.getViewport({ scale: WIDTH / page.getViewport({ scale: 1 }).width });
  return boxes.map((box) => {
    const [ax, ay] = vp.convertToViewportPoint(box.x0, box.y0);
    const [bx, by] = vp.convertToViewportPoint(box.x1, box.y1);
    return { l: Math.min(ax, bx) - 3, t: Math.min(ay, by) - 3, r: Math.max(ax, bx) + 3, b: Math.max(ay, by) + 3 };
  });
}

/**
 * { pages, problems: [{ stage, kind, page?, detail }], images: [{ stage, page, reason }], edits, redactions }.
 * problems are things to look at; images are pages the engine chose to turn into a picture, which is allowed.
 * skipped: why the file could not be tried at all. slowPages: pages whose text was checked but whose picture was not compared.
 * `onStage` hears each step's name and what was found so far, so a file that hangs or crashes keeps its findings.
 */
export async function checkPdf(input, { password = '', maxPages = 3, onStage: tell = () => {} } = {}) {
  const out = { pages: 0, problems: [], images: [], edits: 0, redactions: 0, slowPages: 0 };
  const onStage = (stage) => tell(stage, out);
  const problem = (stage, kind, detail, page) => out.problems.push({ stage, kind, detail: short(String(detail || ''), 200), ...(page ? { page } : null) });

  onStage('open');
  let data = input;
  let doc;
  try {
    let info = null;
    try { info = await readProtection(data); } catch (err) { if (err.code === 'UNSUPPORTED') throw err; }
    if (info) data = (await decryptPdf(data, '', info).catch((err) => { if (err.code !== 'PASSWORD' || !password) throw err; return decryptPdf(data, password, info); })).bytes;
    doc = await openPdf(data, workerSrc, assets);
  } catch (err) {
    if (err.code === 'PASSWORD' && !password) out.skipped = 'needs a password';
    else problem('open', 'does not open', err.message);
    return out;
  }
  const opened = [doc];
  const reopen = async (bytes) => { const d = await openPdf(bytes, workerSrc, assets); opened.push(d); return d; };
  const closeLast = async () => { await opened.pop().destroy(); };
  try {
    out.pages = doc.numPages;
    const count = Math.min(doc.numPages, maxPages);
    const texts = [];
    const pictures = [];
    const slow = [];
    for (let i = 0; i < count; i += 1) {
      onStage(`draw, page ${i + 1}`);
      try { texts[i] = await textOf(doc, i); } catch (err) { problem('draw', 'text could not be read', err.message, i + 1); }
      const at = Date.now();
      try { pictures[i] = await picture(doc, i); } catch (err) { problem('draw', 'does not draw', err.message, i + 1); }
      slow[i] = Date.now() - at > SLOW;
      if (slow[i]) out.slowPages += 1;
    }

    onStage('save');
    const sources = new Map([['a', data]]);
    const pages = pagesFor('a', doc.numPages);
    const asPicture = (p, rects) => pageWithout(doc, p.index, rects);
    try {
      await formFieldCount(data); // the PDF page counts them while opening
      const report = {};
      const saved = await reopen(await buildPdf(sources, pages, { report, renderPage: asPicture, shownDoc: () => doc }));
      const asImage = new Set(report.damaged);
      if (saved.numPages !== doc.numPages) problem('save', 'pages lost', `${saved.numPages} of ${doc.numPages}`);
      for (let i = 0; i < Math.min(count, saved.numPages); i += 1) {
        if (asImage.has(i + 1)) {
          out.images.push({ stage: 'save', page: i + 1, reason: 'part of the page is damaged' });
          const n = pictures[i] && !slow[i] ? blockChange(pictures[i], await picture(saved, i), []) : 0;
          if (n) problem('save', 'looks different', `${Number.isFinite(n) ? `${n} squares` : 'another page size'} (page became an image)`, i + 1);
          continue;
        }
        if (texts[i]) {
          const gone = missingLetters(texts[i].map((t) => t.str).join(''), (await textOf(saved, i)).map((t) => t.str).join(''));
          if (gone) problem('save', 'text lost', gone, i + 1);
        }
        if (pictures[i] && !slow[i]) {
          const n = pixelChange(pictures[i], await picture(saved, i));
          if (n > TINY) problem('save', 'looks different', Number.isFinite(n) ? `${n} pixels` : 'another page size', i + 1);
        }
      }
      await closeLast();
    } catch (err) {
      problem('save', 'does not save', err.message);
      return out;
    }

    for (let i = 0; i < count; i += 1) {
      if (!texts[i] || !pictures[i]) continue;
      onStage(`edit, page ${i + 1}`);
      let lines;
      let view;
      try { ({ lines, view } = await pageTextLines(doc, i)); } catch (err) { problem('edit', 'lines could not be read', err.message, i + 1); continue; }
      // One page at a time from here on; the unchanged copy is what each change is compared with.
      const plain = await reopen(await buildPdf(sources, [pages[i]], { renderPage: asPicture, shownDoc: () => doc }));
      const before = await textOf(plain, 0);
      const notes = (await (await plain.getPage(1)).getAnnotations()).filter((n) => n.rect).map(({ rect: [x0, y0, x1, y1] }) => ({ x0, y0, x1, y1 }));
      const drawn = slow[i] ? null : await picture(plain, 0);
      await closeLast();
      const attempt = async (stage, what, mark, zone, box, added) => {
        const marked = [{ ...pages[i], marks: [mark] }];
        const opts = { codec: jpegCodec, shownDoc: () => doc };
        let bytes;
        let image = '';
        try {
          bytes = await buildPdf(sources, marked, opts);
        } catch (err) {
          image = /safely here \((.*)\)\.$/s.exec(err.message)?.[1] || '';
          if (!image) { problem(stage, 'fails', `${what}: ${err.message}`, i + 1); return; }
        }
        try {
          if (image) {
            out.images.push({ stage, page: i + 1, reason: image });
            bytes = await buildPdf(sources, marked, { ...opts, renderPage: async (p, rects) => {
              // Looked at here, not on the finished page: there a cover drawn on top would hide words left in the picture.
              const img = await pageWithout(doc, p.index, rects);
              if (!await paintedOver(img, rects)) problem(stage, 'old words left', `${what}: still in the picture the page became`, i + 1);
              return img;
            } });
          }
          const changed = await reopen(bytes);
          const after = await textOf(changed, 0);
          if (image) {
            // Only what was typed is still text; everything else is in the picture.
            const more = missingLetters(after.map((t) => t.str).join(''), added);
            if (more) problem(stage, 'old words left', `${what}: ${more} (page became an image)`, i + 1);
            if (drawn) {
              const pic = await picture(changed, 0);
              const n = blockChange(drawn, pic, await onScreen(changed, 0, mayChange(zone, box, before, notes)));
              if (n) problem(stage, 'rest of the page changed', `${what}: ${Number.isFinite(n) ? `${n} squares` : 'another page size'} (page became an image)`, i + 1);
            }
          } else {
            const { left, lost } = textChange(before, after, zone, added);
            if (left) problem(stage, 'old words left', `${what}: ${left}`, i + 1);
            if (lost) problem(stage, 'other text lost', `${what}: ${lost}`, i + 1);
            const n = drawn ? pixelChange(drawn, await picture(changed, 0), await onScreen(changed, 0, mayChange(zone, box, before, notes))) : 0;
            if (n > TINY) problem(stage, 'rest of the page changed', `${what}: ${Number.isFinite(n) ? `${n} pixels` : 'another page size'}`, i + 1);
          }
          if (added && missingLetters(added, after.map((t) => t.str).join(''))) problem(stage, 'new words missing', what, i + 1);
          await closeLast();
        } catch (err) { problem(stage, 'result fails', `${what}: ${err.message}`, i + 1); }
      };

      const usable = lines.filter((l) => l.text.replace(/\s/g, '').length >= 3 && l.w > 0);
      const picks = [...new Set([usable[0], usable[usable.length >> 1], usable[usable.length - 1]])].filter(Boolean);
      const marks = picks.map((l) => editMark(l, NEW, { view, others: lines }));
      if (marks.length) {
        try {
          const colors = await samplePage(doc, i, marks.map((m) => m.box));
          marks.forEach((m, k) => Object.assign(m, colors[k]));
        } catch (err) { problem('edit', 'colours could not be read', err.message, i + 1); }
      }
      for (const [k, mark] of marks.entries()) {
        out.edits += 1;
        onStage(`edit ${k + 1}, page ${i + 1}`);
        await attempt('edit', `“${short(picks[k].text, 40)}”`, mark, { line: picks[k] }, mark.box, NEW);
      }

      onStage(`redact, page ${i + 1}`);
      const line = picks[picks.length >> 1];
      if (line) {
        const band = lineBand(line);
        const box = { x: line.x - 0.5, y: Math.min(band.top, band.bottom), w: line.w + 1, h: Math.abs(band.top - band.bottom) };
        out.redactions += 1;
        await attempt('redact', `“${short(line.text, 40)}”`, removalMark('redact', 'text', [box]), { x0: box.x, y0: box.y, x1: box.x + box.w, y1: box.y + box.h }, box, '');
      }
      onStage(`redact a box, page ${i + 1}`);
      const [x0, y0, x1, y1] = view;
      const mid = { x: x0 + (x1 - x0) * 0.25, y: y0 + (y1 - y0) * 0.4, w: (x1 - x0) * 0.5, h: (y1 - y0) * 0.2 };
      out.redactions += 1;
      await attempt('redact', 'box in the middle', removalMark('redact', 'box', [mid]), { x0: mid.x, y0: mid.y, x1: mid.x + mid.w, y1: mid.y + mid.h }, mid, '');
    }
  } finally {
    while (opened.length) await closeLast().catch(() => {});
  }
  return out;
}
