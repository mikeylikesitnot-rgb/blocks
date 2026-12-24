/* Reading the words off a picture in the browser, with the same engine and files as the PDF page (tesseract.js,
   optional peer). Nothing goes to a server. */
import { ocrEngine, watchOcr } from '../pdf/ocr.js';
import { scaleImage } from './draw.js';
import { fromTesseract, readScale } from './text.js';

export { stopOcr } from '../pdf/ocr.js';

/**
 * Words with their boxes, in the canvas's own pixels.
 * @param {HTMLCanvasElement | ImageBitmap} src
 * @param {{ workerPath: string, corePath: string, langPath: string }} cfg
 * @param {(share: number) => void} progress 0..1
 * @returns {Promise<import('./redact.js').OcrResult>}
 */
export async function readImage(src, cfg, progress) {
  const scale = readScale({ w: src.width, h: src.height });
  // Flattened: clear pixels would read as black.
  const canvas = scaleImage(src, Math.max(1, Math.round(src.width * scale)), Math.max(1, Math.round(src.height * scale)), true);
  try {
    const worker = await ocrEngine(cfg);
    const stop = watchOcr(progress);
    try {
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false, hocr: false, tsv: false });
      return fromTesseract(data.blocks, scale);
    } finally { stop(); }
  } finally { canvas.width = canvas.height = 0; }
}
