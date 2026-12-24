// The few browser things src/pdf uses (a canvas, image decoding), for Node. Import this before src/pdf/render.js.
// The canvas is @napi-rs/canvas, which pdfjs-dist installs for its own use in Node.
import { registerHooks } from 'node:module';
import { ImageData, createCanvas, loadImage } from '@napi-rs/canvas';

// pdf.js asks for its legacy build in Node: the same code, with the newest JavaScript features filled in.
registerHooks({ resolve: (name, context, next) => next(name === 'pdfjs-dist' ? 'pdfjs-dist/legacy/build/pdf.mjs' : name, context) });

function canvasElement() {
  const canvas = createCanvas(300, 150);
  canvas.style = {};
  canvas.toBlob = (done, type = 'image/png', quality = 0.92) => {
    canvas.encode(type === 'image/jpeg' ? 'jpeg' : 'png', type === 'image/jpeg' ? Math.round(quality * 100) : undefined)
      .then((bytes) => done(new Blob([bytes], { type })), () => done(null));
  };
  return canvas;
}

globalThis.window ??= { devicePixelRatio: 1, requestAnimationFrame: (draw) => setImmediate(draw) };
globalThis.ImageData ??= ImageData;
globalThis.document ??= { createElement: (tag) => { if (tag !== 'canvas') throw new Error(`No <${tag}> here.`); return canvasElement(); } };
globalThis.createImageBitmap ??= async (blob) => loadImage(Buffer.from(await blob.arrayBuffer()));
