/* Turning a signature into a PNG (browser only: canvas). Drawn, typed and
   uploaded signatures all end up as a trimmed transparent PNG in blue ink. */

export const INK = '#0b2a6b';

/** Load the bundled handwriting fonts (once); returns their list. */
export async function loadSignatureFonts() {
  const { SIGNATURE_FONTS } = await import('./fonts.js');
  for (const f of SIGNATURE_FONTS) {
    if ([...document.fonts].some((face) => face.family === f.family)) continue;
    const face = new FontFace(f.family, `url(${f.url})`, { weight: f.weight });
    await face.load();
    document.fonts.add(face);
  }
  return SIGNATURE_FONTS;
}

/** Crop a canvas to its non-transparent pixels (plus a little room) as { src, w, h }; null when empty. */
export function trimToPng(canvas, pad = 6) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let top = height; let left = width; let right = -1; let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < 0) return null;
  const w = right - left + 1 + pad * 2;
  const h = bottom - top + 1 + pad * 2;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  out.getContext('2d').drawImage(canvas, left - pad, top - pad, w, h, 0, 0, w, h);
  return { src: out.toDataURL('image/png'), w, h };
}

/** A typed name in a handwriting font. */
export function typedToPng(text, font) {
  const size = 120;
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = `${font.weight} ${size}px "${font.family}"`;
  const width = Math.ceil(probe.measureText(text).width) + size;
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(width, 4000);
  canvas.height = size * 2;
  const ctx = canvas.getContext('2d');
  ctx.font = probe.font;
  ctx.fillStyle = INK;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, size);
  return trimToPng(canvas);
}

/** A photo or scan of a signature: near-white becomes transparent, the rest blue ink. */
export async function imageToPng(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const light = (d[i] + d[i + 1] + d[i + 2]) / 3;
    const alpha = light > 215 ? 0 : light > 150 ? Math.round(((215 - light) / 65) * 255) : 255;
    d[i] = 11; d[i + 1] = 42; d[i + 2] = 107; // INK
    d[i + 3] = Math.min(d[i + 3], alpha);
  }
  ctx.putImageData(img, 0, 0);
  bitmap.close?.();
  return trimToPng(canvas);
}
