import { describe, it, expect } from 'vitest';
import { docText, pageTextFor, sendsLabel, VEHICLE_FIELDS } from '../src/pdf/index.js';
import { charsLabel, fieldValue, fieldsText, ocrTurnedLines } from '../src/pdf/smart.js';
import { removalMark } from '../src/pdf/redact.js';
import { spreadText } from '../src/pdf/select.js';

// PH-234: the text Smart Tools send. Words waiting to be deleted or redacted never leave.
const line = (id, text, y, x = 10, w = 120) => ({ id, text, x, y, w, size: 10, chars: spreadText(text, x, w) });

describe('Smart Tools text collector (PH-234)', () => {
  it('leaves out redacted and deleted words, keeps the rest in reading order with page markers', () => {
    const ssn = line('l2', 'SSN 123-45-6789 on file', 680);
    const cs = ssn.chars;
    const redact = removalMark('redact', 'text', [{ x: cs[4].x0, y: 677, w: cs[14].x1 - cs[4].x0, h: 10 }]);
    const gone = removalMark('delete', 'box', [{ x: 0, y: 640, w: 300, h: 20 }]);
    const pages = [
      { lines: [line('l1', 'Bill of sale', 700), ssn, line('l3', 'Secret note', 650)], marks: [redact, gone] },
      { lines: [], marks: [] },
      { lines: [line('a', 'VIN 1HGCM82633A004352', 700), line('b', 'Price', 690, 10, 40), line('c', '$9,500', 690, 200, 40)], marks: [] },
    ];
    const out = docText(pages);
    expect(out.text).not.toMatch(/123-45-6789/);
    expect(out.text).not.toMatch(/Secret/);
    expect(out.text).toContain('SSN');
    expect(out.text).toContain('on file');
    expect(out.text).toBe('--- Page 1 ---\nBill of sale\nSSN  on file\n\n--- Page 3 ---\nVIN 1HGCM82633A004352\nPrice\t$9,500');
    expect(out).toMatchObject({ pages: 3, textPages: 2, chars: out.text.length });
  });

  it('reads edited lines as edited, less the new words under a removal, and never the old ones', () => {
    const a = line('a', 'Mileage 120,000', 700);
    const b = line('b', 'Buyer John Smith', 680);
    const edits = [
      { id: 'e1', type: 'edit', lineId: 'a', orig: a.text, text: 'Mileage 139,698', base: [10, 700], size: 10, box: { x: 9, y: 697, w: 122, h: 12 } },
      { id: 'e2', type: 'edit', lineId: 'b', orig: b.text, text: 'Buyer Jane Private', base: [10, 680], size: 10, box: { x: 9, y: 677, w: 122, h: 12 } },
    ];
    const cover = removalMark('redact', 'text', [{ x: 38, y: 677, w: 100, h: 10 }]);
    const lines = pageTextFor([a, b], [...edits, cover]);
    expect(lines.map((l) => l.text)).toEqual(['Mileage 139,698', 'Buyer']);
    // An image-only removal doesn't touch the text.
    expect(pageTextFor([a], [removalMark('delete', 'image', [{ x: 0, y: 0, w: 900, h: 900 }])]).map((l) => l.text)).toEqual(['Mileage 120,000']);
  });

  it('a turned scan (no letter places) drops the words a removal touches, word by word', () => {
    const w = (text, x0, y) => ({ text, x0, y0: y, x1: x0 + 30, y1: y, size: 10 });
    const words = [w('SSN', 100, 500), w('123-45-6789', 140, 500), w('Buyer', 100, 480), w('Jane', 140, 480)];
    const read = { rotate: 90, words, textLines: [{ id: 't1', text: 'SSN 123-45-6789', x: 5, y: -80, size: 10 }, { id: 't2', text: 'Buyer Jane', x: 5, y: -60, size: 10 }] };
    const redact = removalMark('redact', 'box', [{ x: 135, y: 495, w: 40, h: 12 }]);
    expect(ocrTurnedLines(read, [redact]).map((l) => l.text)).toEqual(['SSN', 'Buyer Jane']);
    expect(ocrTurnedLines(read, []).map((l) => l.text)).toEqual(['SSN 123-45-6789', 'Buyer Jane']);
    // Words that don't line up with the lines: with a removal on the page, those lines are left out.
    expect(ocrTurnedLines({ ...read, words: words.slice(1) }, [redact]).map((l) => l.text)).toEqual([]);
    expect(docText([{ lines: ocrTurnedLines(read, [redact]), marks: [redact] }]).text).not.toContain('6789');
  });

  it('says what is sent, in words', () => {
    expect(sendsLabel({ textPages: 300, chars: 250000 }, 'Claude', 200000)).toBe('Sends the text of 300 pages (~250k characters; only the first ~200k are read) to Claude');
    expect(sendsLabel({ textPages: 8, chars: 12345 }, 'Claude')).toBe('Sends the text of 8 pages (~12k characters) to Claude');
    expect(sendsLabel({ textPages: 1, chars: 640 })).toBe('Sends the text of 1 page (640 characters) to AI');
    expect(charsLabel(1500)).toBe('~1.5k characters');
    expect(charsLabel(2000)).toBe('~2k characters');
  });

  it('reads the vehicle form: whole numbers, VIN upper case, empty is nothing', () => {
    const f = Object.fromEntries(VEHICLE_FIELDS.map((d) => [d.key, d]));
    expect(VEHICLE_FIELDS.map((d) => d.key)).toEqual(['vin', 'year', 'make', 'model', 'trim', 'mileage', 'owners', 'accidents', 'serviceRecords', 'titleBrand']);
    expect(fieldValue(f.mileage, '139,698 mi')).toBe(139698);
    expect(fieldValue(f.mileage, 'lots')).toBeNull();
    expect(fieldValue(f.vin, ' 1hg cm82633a004352 ')).toBe('1HGCM82633A004352');
    expect(fieldValue(f.make, '  ')).toBeNull();
    expect(fieldsText({ vin: 'X1', make: 'BMW', model: null })).toBe('VIN: X1\nMake: BMW');
  });
});
