// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { cleanCodes, codeLink, findPrivate, fromTesseract, IMAGE_SIZES, maskFind, readingOrder, readScale, resizeTo, shrinkSteps, straightenSize, turnedSize, wordAt, wordRange, wordsText } from '../src/image/index.js';
import { readCodes } from '../src/image/codes-reader.js';

const w = (t, x, y, conf = 90) => ({ text: t, confidence: conf, bbox: { x0: x, y0: y, x1: x + t.length * 10, y1: y + 20 } });
const blocks = (...lines) => [{ paragraphs: [{ lines: lines.map((words) => ({ words })) }] }];

describe('image: words', () => {
  // Two columns on one row, and the lower line read first.
  const ocr = fromTesseract(blocks([w('Second', 0, 60), w('line', 80, 60)], [w('Code:', 0, 0)], [w('AB12-9', 200, 2, 50)]));
  const words = readingOrder(ocr);
  it('come in reading order with their row', () => {
    expect(words.map((x) => x.t)).toEqual(['Code:', 'AB12-9', 'Second', 'line']);
    expect(words.map((x) => x.row)).toEqual([0, 0, 1, 1]);
    expect(words[1].conf).toBe(50);
  });
  it('copy with a new line per row', () => expect(wordsText(words)).toBe('Code: AB12-9\nSecond line'));
  it('select from either end', () => {
    expect(wordsText(wordRange(words, 2, 1))).toBe('AB12-9\nSecond');
    expect(wordRange(words, -1, 2)).toEqual([]);
  });
  it('are found under a point, or within reach', () => {
    expect(wordAt(words, { x: 210, y: 10 })).toBe(1);
    expect(wordAt(words, { x: 270, y: 10 })).toBe(-1);
    expect(wordAt(words, { x: 270, y: 10 }, 15)).toBe(1);
    expect(wordAt([], { x: 0, y: 0 }, 99)).toBe(-1);
  });
  it('come back in the picture’s own pixels when it was enlarged', () => expect(fromTesseract(blocks([w('A', 30, 60)]), 3).lines[0].words[0]).toMatchObject({ x: 10, y: 20 }));
  it('enlarge small crops only', () => {
    expect(readScale({ w: 578, h: 122 })).toBe(3);
    expect(readScale({ w: 4000, h: 3000 })).toBe(1);
    expect(readScale({ w: 8000, h: 8000 })).toBeLessThan(1);
  });
  it('mask what a find shows', () => { expect(maskFind('4242424242424242', 'Card number')).toBe('••••42'); expect(maskFind('Dana Rivera', 'Name')).toBe(''); });
  it('find names whatever the label’s case, not lowercase names', () => {
    const f = (t) => findPrivate({ lines: [{ words: t.split(' ').map((x, i) => ({ t: x, x: i * 90, y: 0, w: 80, h: 20 })) }] }).map((x) => x.text);
    expect(f('CUSTOMER: Dana Rivera')).toEqual(['Dana Rivera']);
    expect(f('customer: paid today')).toEqual([]);
  });
});

describe('image: sizes', () => {
  it('turns', () => {
    expect(turnedSize({ w: 40, h: 30 }, { t: 'rot', dir: 'l' })).toEqual({ w: 30, h: 40 });
    expect(turnedSize({ w: 40, h: 30 }, { t: 'flip', axis: 'h' })).toEqual({ w: 40, h: 30 });
    expect(turnedSize({ w: 400, h: 300 }, { t: 'straighten', deg: 10 })).toEqual(straightenSize({ w: 400, h: 300 }, 10));
  });
  it('ready-made sizes fit inside, and only Double enlarges', () => {
    const by = Object.fromEntries(IMAGE_SIZES.map((s) => [s.id, resizeTo({ w: 1000, h: 500 }, s.spec)]));
    expect(by).toEqual({ hd: { w: 1000, h: 500 }, fhd: { w: 1000, h: 500 }, '4k': { w: 1000, h: 500 }, half: { w: 500, h: 250 }, double: { w: 2000, h: 1000 } });
    expect(resizeTo({ w: 4000, h: 3000 }, IMAGE_SIZES[0].spec)).toEqual({ w: 960, h: 720 });
  });
  it('shrinks by halves', () => expect(shrinkSteps({ w: 4000, h: 2000 }, { w: 500, h: 250 })).toEqual([{ w: 2000, h: 1000 }, { w: 1000, h: 500 }, { w: 500, h: 250 }]));
});

describe('image: codes', () => {
  it('only web addresses are links', () => {
    expect(codeLink(' https://example.com/a?b=1 ')).toBe('https://example.com/a?b=1');
    for (const t of ['javascript:alert(1)', 'snagit://x', 'example.com', 'https://user:pw@example.com', 'https://', '1HGCM82633A004352']) expect(codeLink(t)).toBeNull();
  });
  it('drops repeats and unreadable ones', () => {
    const position = { topLeft: { x: 1, y: 2 }, topRight: { x: 11, y: 2 }, bottomRight: { x: 11, y: 7 }, bottomLeft: { x: 1, y: 7 } };
    expect(cleanCodes([{ text: 'A', format: 'QRCode', position }, { text: 'A', format: 'QRCode', position }, { text: '', format: 'EAN13' }, { text: 'B', isValid: false }])).toEqual([{ text: 'A', format: 'QRCode', box: { x: 1, y: 2, w: 10, h: 5 } }]);
  });
  it('reads real codes from a PNG', async () => {
    const require = createRequire(import.meta.url);
    const bytes = (f) => { const b = readFileSync(require.resolve(f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
    const { prepareZXingModule, writeBarcode } = await import('zxing-wasm/writer');
    await prepareZXingModule({ overrides: { wasmBinary: bytes('zxing-wasm/writer/zxing_writer.wasm') }, fireImmediately: true });
    const wasmBinary = bytes('zxing-wasm/reader/zxing_reader.wasm');
    for (const [format, text] of [['QRCode', 'https://example.com/x'], ['Code128', '1HGCM82633A004352']]) {
      const made = await writeBarcode(text, { format, scale: 4 });
      const got = await readCodes(await made.image.arrayBuffer(), { wasmBinary });
      expect(got.map((c) => c.text)).toEqual([text]);
      expect(got[0].box.w).toBeGreaterThan(20);
    }
  });
});
