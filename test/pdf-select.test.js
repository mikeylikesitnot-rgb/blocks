import { describe, it, expect } from 'vitest';
import { imagePlacements, imageAt, inQuad, multiply } from '../src/pdf/pageObjects.js';
import {
  boxContents, charAt, charsOf, hitText, markupMark, selRects, selText, spreadText, textOffsets, wordAt,
} from '../src/pdf/select.js';
import { shiftMark } from '../src/pdf/marks.js';
import { ocrToText } from '../src/pdf/ocr.js';

// The numbers pdfjs-dist 6 uses; the module takes the table as an argument.
const OPS = {
  save: 10, restore: 11, transform: 12, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, beginGroup: 76, endGroup: 77,
  paintImageMaskXObject: 83, paintImageMaskXObjectGroup: 84, paintImageXObject: 85, paintInlineImageXObject: 86,
  paintInlineImageXObjectGroup: 87, paintImageXObjectRepeat: 88, paintImageMaskXObjectRepeat: 89, beginAnnotation: 80, endAnnotation: 81,
};
const list = (...ops) => ({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1] || null) });

describe('image placements (pageObjects.js)', () => {
  it('follows cm, save/restore and form matrices to each image draw', () => {
    const got = imagePlacements(list(
      [OPS.save], [OPS.transform, [200, 0, 0, 100, 50, 600]], [OPS.paintImageXObject, ['img_1']], [OPS.restore],
      [OPS.paintFormXObjectBegin, [[1, 0, 0, 1, 300, 0], [0, 0, 100, 100]]],
      [OPS.transform, [50, 0, 0, 50, 10, 20]], [OPS.paintInlineImageXObject, [{}]],
      [OPS.paintFormXObjectEnd],
      [OPS.transform, [0.5, 0, 0, 0.5, 0, 0]], [OPS.paintImageMaskXObject, [{}]], // 0.5pt: too small, left out
    ), OPS);
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ kind: 'image', ref: 'img_1', op: 2, box: { x: 50, y: 600, w: 200, h: 100 } });
    expect(got[1]).toMatchObject({ kind: 'inline', op: 6, box: { x: 310, y: 20, w: 50, h: 50 } });
  });

  it('turned images give a quad; repeats give one placement each', () => {
    const [img] = imagePlacements(list([OPS.transform, [0, 100, -50, 0, 200, 100]], [OPS.paintImageXObject, ['r']]), OPS);
    expect(img.box).toEqual({ x: 150, y: 100, w: 50, h: 100 });
    expect(inQuad(img.quad, [175, 150])).toBe(true);
    expect(inQuad(img.quad, [210, 150])).toBe(false);
    const reps = imagePlacements(list([OPS.paintImageXObjectRepeat, ['t', 20, 10, [0, 0, 30, 0]]]), OPS);
    expect(reps.map((r) => r.box.x)).toEqual([0, 30]);
    expect(multiply([1, 0, 0, 1, 5, 5], [2, 0, 0, 2, 0, 0])).toEqual([2, 0, 0, 2, 10, 10]);
  });

  it('images in an annotation appearance sit under its transform and matrix, and are tagged', () => {
    const [img, after] = imagePlacements(list(
      [OPS.beginAnnotation, ['a1', [100, 100, 200, 150], [1, 0, 0, 1, 100, 100], [2, 0, 0, 2, 0, 0], false]],
      [OPS.transform, [50, 0, 0, 25, 0, 0]], [OPS.paintImageXObject, ['stamp']],
      [OPS.endAnnotation],
      [OPS.transform, [10, 0, 0, 10, 0, 0]], [OPS.paintImageXObject, ['page']],
    ), OPS);
    expect(img).toMatchObject({ ref: 'stamp', annot: true, box: { x: 100, y: 100, w: 100, h: 50 } });
    expect(after).toMatchObject({ ref: 'page', annot: false, box: { x: 0, y: 0, w: 10, h: 10 } });
  });

  it('the smallest image under a point wins (a logo over a scan)', () => {
    const imgs = imagePlacements(list(
      [OPS.save], [OPS.transform, [612, 0, 0, 792, 0, 0]], [OPS.paintImageXObject, ['scan']], [OPS.restore],
      [OPS.transform, [40, 0, 0, 40, 100, 100]], [OPS.paintImageXObject, ['logo']],
    ), OPS);
    expect(imageAt(imgs, [120, 120]).ref).toBe('logo');
    expect(imageAt(imgs, [300, 300]).ref).toBe('scan');
  });
});

const L = (id, text, x, y, w) => ({ id, text, x, y, w, size: 10, ascent: 0.8, descent: -0.2 });
const lines = [L('a', 'Price $27,450', 50, 700, 130), L('b', 'Paid', 300, 700, 40), L('c', 'Mileage 139,698 mi', 50, 680, 180)];

describe('text selection (select.js)', () => {
  it('spreads letters over a width, by measure or evenly', () => {
    expect(spreadText('ab', 0, 10).map((c) => [c.x0, c.x1])).toEqual([[0, 5], [5, 10]]);
    expect(spreadText('ab', 0, 9, (ch) => (ch === 'a' ? 2 : 1)).map((c) => c.x1)).toEqual([6, 9]);
    expect(charsOf(lines[0])).toHaveLength(13);
  });

  it('hits letters, words and lines; copies lines with newlines and a row with a space', () => {
    expect(hitText(lines, [76, 703])).toEqual({ line: 0, i: 3 }); // between "Pri" and "ce"
    expect(hitText(lines, [76, 720])).toBeNull(); // above the line
    expect(hitText(lines, [76, 720], false).line).toBe(0); // a drag snaps to the nearest line
    expect(wordAt(lines[0], charAt(lines[0], 115))).toEqual([6, 13]);
    expect(selText(lines, { line: 0, i: 6 }, { line: 2, i: 7 })).toBe('$27,450 Paid\nMileage');
    expect(selText(lines, { line: 2, i: 7 }, { line: 0, i: 6 })).toBe('$27,450 Paid\nMileage'); // either direction
    expect(selRects(lines, { line: 0, i: 0 }, { line: 0, i: 5 })).toEqual([{ x: 50, y: 698, w: 50, h: 10 }]);
    expect(textOffsets(lines[0], 6, 13)).toEqual([6, 13]);
  });

  it('markup marks: highlight covers the words; underline and strike are thin bars', () => {
    const a = { line: 2, i: 8 };
    const b = { line: 2, i: 15 };
    const hl = markupMark(lines, a, b, 'hl', '#34c759');
    expect(hl).toMatchObject({ type: 'markup', style: 'hl', color: '#34c759', text: '139,698', rot: 0 });
    expect(hl.rects).toEqual([{ x: 130, y: 678, w: 70, h: 10 }]);
    const ul = markupMark(lines, a, b, 'ul');
    expect(ul.rects[0].y + ul.rects[0].h).toBeLessThan(680); // under the baseline
    const st = markupMark(lines, a, b, 'st');
    expect(st.rects[0].y).toBeGreaterThan(680); // through the letters
    expect(st.color).toBe('#c4161c');
    const moved = shiftMark(st, 10, -5);
    expect(moved.rects[0].x).toBe(st.rects[0].x + 10);
    expect(moved.box.y).toBe(st.box.y - 5);
    expect(markupMark(lines, a, a, 'hl')).toBeNull();
  });

  it('a box holds the words, images and marks whose middles are inside', () => {
    const got = boxContents({ x: 120, y: 670, w: 230, h: 40 }, {
      lines,
      images: [{ id: 'img0', box: { x: 330, y: 680, w: 10, h: 10 } }, { id: 'img1', box: { x: 0, y: 0, w: 612, h: 792 } }],
      marks: [{ id: 'm1', box: { x: 300, y: 695, w: 40, h: 10 } }],
    });
    expect(got.text).toBe('27,450 Paid\n139,698 mi');
    expect(got.imageIds).toEqual(['img0']);
    expect(got.markIds).toEqual(['m1']);
  });

  it('OCR lines carry letter places from the word boxes', () => {
    const word = (text, x0, x1) => ({ text, confidence: 90, bbox: { x0, x1, y0: 100, y1: 130 } });
    const { lines: got } = ocrToText([{ paragraphs: [{ lines: [{ words: [word('Paid', 100, 180), word('cash', 200, 280)] }] }] }], (x, y) => [x / 2, 792 - y / 2], 2);
    const cs = got[0].chars;
    expect(got[0].text).toBe('Paid cash');
    expect(cs).toHaveLength(9);
    expect(cs[4]).toMatchObject({ ch: ' ', x0: 90, x1: 100 });
    expect(cs[5].x0).toBe(100);
    expect(selText(got, { line: 0, i: 5 }, { line: 0, i: 9 })).toBe('cash');
  });
});
