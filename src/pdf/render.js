/* Reading and drawing PDFs with pdf.js (optional peer pdfjs-dist). Browser only:
   it needs a canvas and the pdf.js worker, whose URL the app passes in
   (Vite: import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'). */
import * as pdfjs from 'pdfjs-dist';

let workerSet = '';

/** Open bytes with pdf.js. pdf.js takes ownership of the buffer, so it gets a copy. */
export async function openPdf(bytes, workerSrc) {
  if (!workerSrc) throw new Error('PdfWorkbench needs workerSrc (the pdf.js worker URL).');
  if (workerSet !== workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
    workerSet = workerSrc;
  }
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
  try {
    return await task.promise;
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
export async function drawPage(doc, index, rotate, canvas, width) {
  const page = await doc.getPage(index + 1);
  const angle = shownAngle(page, rotate);
  const base = page.getViewport({ scale: 1, rotation: angle });
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale: (width / base.width) * ratio, rotation: angle });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.aspectRatio = `${base.width} / ${base.height}`;
  return page.render({ canvas, viewport });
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
