/* Reads barcodes and QR codes with zxing-wasm (optional peer), in a browser or in Node. The app hosts the wasm file and
   passes its URL, or its bytes; nothing is fetched from a CDN. */
import { cleanCodes } from './codes.js';

let ready = '';

/**
 * @param {Blob | ArrayBuffer | Uint8Array | ImageData} image a PNG or JPEG file, or pixels
 * @param {{ wasmUrl?: string, wasmBinary?: ArrayBuffer }} options
 * @returns {Promise<{ text: string, format: string, box: { x: number, y: number, w: number, h: number } }[]>}
 */
export async function readCodes(image, { wasmUrl, wasmBinary } = {}) {
  if (!wasmUrl && !wasmBinary) throw new Error('readCodes needs wasmUrl or wasmBinary');
  const { prepareZXingModule, readBarcodes } = await import('zxing-wasm/reader');
  const key = wasmUrl || 'bytes';
  if (ready !== key) {
    try { await prepareZXingModule({ overrides: wasmBinary ? { wasmBinary } : { locateFile: () => wasmUrl }, fireImmediately: true }); } catch (e) { ready = ''; throw e; }
    ready = key;
  }
  return cleanCodes(await readBarcodes(image, { tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 20 }));
}
