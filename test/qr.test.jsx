import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QrCode, qrPath } from '../src/index.js';
import { qrGrid } from '../src/qr.js';
import { readCodes } from '../src/image/codes-reader.js';

afterEach(cleanup);
const wasmBinary = readFileSync('node_modules/zxing-wasm/dist/reader/zxing_reader.wasm');

/** Draws the grid as pixels and reads it with zxing, the decoder phones' apps are built on. */
async function scan(text) {
  const grid = qrGrid(text); const px = 4; const quiet = 4;
  const size = (grid.length + quiet * 2) * px;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  grid.forEach((row, y) => row.forEach((on, x) => {
    if (on) for (let a = 0; a < px; a++) for (let b = 0; b < px; b++) data.fill(0, ((y + quiet) * px + a) * size * 4 + ((x + quiet) * px + b) * 4, ((y + quiet) * px + a) * size * 4 + ((x + quiet) * px + b) * 4 + 3);
  }));
  const found = await readCodes({ data, width: size, height: size, colorSpace: 'srgb' }, { wasmBinary });
  return { size: grid.length, text: found[0]?.text };
}

describe('QR codes', () => {
  it('every size reads back', async () => {
    const seen = new Set();
    for (let n = 1; n <= 666; n += 9) {
      const text = Array.from({ length: n }, (_, i) => 'https://Example.com/7?q=ab&z'[(i * 7 + n) % 27]).join('');
      const out = await scan(text);
      expect(out.text, `${n} characters`).toBe(text);
      seen.add((out.size - 17) / 4);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  }, 60_000);
  it('reads an authenticator secret and accents', async () => {
    const uri = 'otpauth://totp/NextGen%3Aana%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=NextGen';
    expect((await scan(uri)).text).toBe(uri);
    expect((await scan('Señor Muñoz')).text).toBe('Señor Muñoz');
  });
  it('says when the text is too long', () => { expect(() => qrPath('x'.repeat(667))).toThrow(/too long/); });
  it('draws an image with a name and a clear edge', () => {
    render(<QrCode text="hi" label="Scan me" />);
    const svg = screen.getByRole('img', { name: 'Scan me' });
    expect(svg.getAttribute('viewBox')).toBe('-4 -4 29 29');
    expect(svg.querySelector('path').getAttribute('d')).toBe(qrPath('hi').d);
  });
});
