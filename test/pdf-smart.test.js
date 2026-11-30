import { describe, it, expect } from 'vitest';
import { docText, pageTextFor, sendsLabel, VEHICLE_FIELDS } from '../src/pdf/index.js';
import { charsLabel, fieldValue, fieldsText } from '../src/pdf/smart.js';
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

  it('reads edited lines as edited, but never an edit sitting under a removal', () => {
    const a = line('a', 'Mileage 120,000', 700);
    const b = line('b', 'Buyer John Smith', 680);
    const edits = [
      { id: 'e1', type: 'edit', lineId: 'a', orig: a.text, text: 'Mileage 139,698', box: { x: 9, y: 697, w: 122, h: 12 } },
      { id: 'e2', type: 'edit', lineId: 'b', orig: b.text, text: 'Buyer Jane Private', box: { x: 9, y: 677, w: 122, h: 12 } },
    ];
    const cover = removalMark('redact', 'text', [{ x: b.chars[6].x0, y: 677, w: b.chars[15].x1 - b.chars[6].x0, h: 10 }]);
    const lines = pageTextFor([a, b], [...edits, cover]);
    expect(lines.map((l) => l.text)).toEqual(['Mileage 139,698', 'Buyer']);
    // An image-only removal doesn't touch the text.
    expect(pageTextFor([a], [removalMark('delete', 'image', [{ x: 0, y: 0, w: 900, h: 900 }])]).map((l) => l.text)).toEqual(['Mileage 120,000']);
  });

  it('says what is sent, in words', () => {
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
