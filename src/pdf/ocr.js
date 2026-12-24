/* Reading scanned pages (OCR) with tesseract.js (optional peer), in the browser.
   The app hosts the engine files and passes their URLs:
     { workerPath: '/ocr/worker.min.js', corePath: '/ocr/core', langPath: '/ocr/lang' }
   langPath holds eng.traineddata.gz (the LSTM "best_int" model). Nothing goes to a server. */
import { spreadText } from './select.js';

let engine = null; // Promise<tesseract worker>
let engineKey = '';
let onProgress = null; // the page being read reports here (0..1)

/** The shared OCR worker, started on first use. */
export function ocrEngine(cfg) {
  const key = JSON.stringify(cfg);
  if (!engine || engineKey !== key) {
    engineKey = key;
    engine = (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker('eng', 1, {
        workerPath: cfg.workerPath,
        corePath: cfg.corePath,
        langPath: cfg.langPath,
        workerBlobURL: false,
        logger: (m) => { if (m?.status === 'recognizing text' && onProgress) onProgress(0.1 + 0.9 * (m.progress || 0)); },
      });
    })().catch((err) => { engine = null; throw err; });
  }
  return engine;
}

/** Report reading progress (0..1) to `fn` until the returned function is called. */
export function watchOcr(fn) {
  onProgress = fn || null;
  return () => { onProgress = null; };
}

/** Stop the worker (Cancel); the next read starts a new one. Callers race their read against their own cancel,
    because tesseract.js leaves a job that was running when its worker is terminated pending forever. */
export async function stopOcr() {
  const running = engine;
  engine = null;
  if (running) {
    try { (await running).terminate(); } catch { /* already gone */ }
  }
}

/** Median of a list of numbers. */
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };

/**
 * Turn tesseract's blocks into words and lines in PDF points. `toPdf(x, y)` maps
 * image pixels to page points; `pxPerPt` is the drawing's scale. Pure, so it is tested
 * without a browser. Lines are only returned for upright pages (rotate 0), where
 * Edit text can work with them; words (for the hidden text layer) are always returned.
 */
export function ocrToText(blocks, toPdf, pxPerPt, { rotate = 0, view = [0, 0, 612, 792] } = {}) {
  const words = [];
  const lines = [];
  const textLines = []; // reading order in the drawing (x right, y up), for export on any page
  const confs = [];
  let n = 0;
  for (const block of blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        const ws = (line.words || []).filter((w) => String(w.text || '').trim());
        if (!ws.length) continue;
        const bl = line.baseline && line.baseline.x1 !== line.baseline.x0 ? line.baseline : null;
        const baseAt = (x, w) => (bl ? bl.y0 + ((x - bl.x0) * (bl.y1 - bl.y0)) / (bl.x1 - bl.x0) : w.bbox.y1);
        const lineWords = [];
        for (const w of ws) {
          const by0 = baseAt(w.bbox.x0, w);
          const by1 = baseAt(w.bbox.x1, w);
          const sizePx = Math.max(4, ((by0 + by1) / 2 - w.bbox.y0) / 0.72);
          const a = toPdf(w.bbox.x0, by0);
          const b = toPdf(w.bbox.x1, by1);
          const word = { text: String(w.text).trim(), x0: a[0], y0: a[1], x1: b[0], y1: b[1], size: sizePx / pxPerPt, conf: w.confidence ?? 0 };
          words.push(word);
          lineWords.push(word);
          confs.push(word.conf);
        }
        // One size per line for the hidden text, so short glyphs (digits, x-height words) don't split it.
        const lineSize = median(lineWords.map((w) => w.size));
        for (const w of lineWords) w.size = lineSize;
        if (rotate !== 0) {
          // A turned page: no editable lines, but keep the text in reading order for export and search counts.
          const gapRuns = [[ws[0]]];
          for (let i = 1; i < ws.length; i += 1) {
            if (ws[i].bbox.x0 - ws[i - 1].bbox.x1 > lineSize * pxPerPt * 1.5) gapRuns.push([]);
            gapRuns[gapRuns.length - 1].push(ws[i]);
          }
          for (const run of gapRuns) {
            const conf = median(run.map((w) => w.confidence ?? 0));
            textLines.push({ id: `ocrt${n}`, text: run.map((w) => String(w.text).trim()).join(' '), x: run[0].bbox.x0 / pxPerPt, y: -baseAt(run[0].bbox.x0, run[0]) / pxPerPt, size: lineSize, conf, low: conf < 75 });
            n += 1;
          }
        }
        if (rotate === 0) {
          // Split at wide gaps, so "Price        $27,450.00" gives two lines (and two cells in Excel).
          const size = median(lineWords.map((w) => w.size));
          const runs = [[lineWords[0]]];
          for (let i = 1; i < lineWords.length; i += 1) {
            if (lineWords[i].x0 - lineWords[i - 1].x1 > size * 1.5) runs.push([]);
            runs[runs.length - 1].push(lineWords[i]);
          }
          for (const run of runs) {
            const first = run[0];
            const last = run[run.length - 1];
            const conf = median(run.map((w) => w.conf));
            // Each letter's place, from the word boxes (Select tool): words share their width, spaces fill the gaps.
            const chars = [];
            run.forEach((w, k) => {
              if (k) chars.push({ ch: ' ', x0: run[k - 1].x1, x1: Math.max(run[k - 1].x1, w.x0) });
              chars.push(...spreadText(w.text, w.x0, Math.max(0.5, w.x1 - w.x0)));
            });
            lines.push({
              id: `ocr${n}`,
              text: run.map((w) => w.text).join(' '),
              chars,
              x: first.x0,
              y: first.y0,
              w: Math.max(1, last.x1 - first.x0),
              size: median(run.map((w) => w.size)),
              slope: bl && last.x1 > first.x0 ? Math.max(-0.1, Math.min(0.1, (last.y1 - first.y0) / (last.x1 - first.x0))) : 0, // a crooked scan
              family: 'sans',
              bold: false,
              italic: false,
              ascent: 0.8,
              descent: -0.22,
              conf,
              low: conf < 75,
            });
            n += 1;
          }
        }
      }
    }
  }
  return { words, lines, textLines: rotate === 0 ? lines : textLines, view, rotate, conf: confs.length ? confs.reduce((s, c) => s + c, 0) / confs.length : 0 };
}

/**
 * Read one page: draw it at 300 dpi (less for very large pages), run OCR, and
 * return { words, lines, view, rotate, conf } in the page's own PDF points.
 */
export async function readPage(doc, index, cfg, progress) {
  const page = await doc.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  // 300 dpi, but under ~16 MP: iOS Safari draws nothing on a larger canvas.
  const scale = Math.min(300 / 72, Math.sqrt(16e6 / (base.width * base.height)));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  progress?.(0.1);
  const worker = await ocrEngine(cfg);
  onProgress = progress || null;
  let data;
  try {
    ({ data } = await worker.recognize(canvas, {}, { blocks: true, text: false, hocr: false, tsv: false }));
  } finally {
    onProgress = null;
  }
  canvas.width = 0;
  page.cleanup?.();
  return ocrToText(data.blocks, (x, y) => viewport.convertToPdfPoint(x, y), scale, { rotate: page.rotate || 0, view: page.view });
}
