// What auto-redact must find, must leave alone, and where the boxes go (moved from SnagIt's scripts/redact-test.js).
import assert from 'node:assert';
import { it } from 'vitest';
import { findPrivate, luhn, aba } from '../src/image/index.js';

it('finds private details and leaves the rest alone', () => {

  // Fake OCR: each entry is one observation at (x, y); words are 10 px per character, 20 px tall.
  function ocr(entries) {
    return {
      lines: entries.map(([text, x = 0, y = 0]) => {
        let cx = x; const words = [];
        for (const t of text.split(' ')) { words.push({ t, x: cx, y, w: t.length * 10, h: 20 }); cx += (t.length + 1) * 10; }
        return { text, words };
      }),
    };
  }
  const kinds = (lines) => findPrivate(ocr(lines.map((t, i) => [t, 0, i * 40]))).map((f) => `${f.kind}: ${f.text}`);

  assert.ok(luhn('4242424242424242') && !luhn('4242424242424241'), 'luhn');
  assert.ok(aba('111000025') && !aba('111000026'), 'aba');

  // Finds
  const hits = kinds([
    'Email: dana.r@example.com',
    'Call (512) 555-0147 or 512.555.0148',
    'Card 4242 4242 4242 4242 exp 12/28',
    'SSN 123-45-6789',
    'Routing 111000025',
    'Acct # 0091827364',
    'VIN 3TMCZ5AN4KM212345',
    '1408 Elm St, Austin TX 78702',
    'Name: Dana Rivera',
    'Dear Mr. Smith,',
    'Account number: ****1234',
    'Mail to P.O. Box 1234, Austin, TX 78701',
  ]);
  const want = [
    'Email: dana.r@example.com', 'Phone: (512) 555-0147', 'Phone: 512.555.0148', 'Card number: 4242 4242 4242 4242',
    'SSN: 123-45-6789', 'Routing number: 111000025', 'Account number: 0091827364', 'VIN: 3TMCZ5AN4KM212345',
    'Address: 1408 Elm St, Austin TX 78702', 'Name: Dana Rivera', 'Name: Mr. Smith', 'Account number: ****1234',
    'Address: P.O. Box 1234, Austin, TX 78701',
  ];
  for (const w of want) assert.ok(hits.includes(w), `should find ${w}\n got: ${JSON.stringify(hits, null, 1)}`);

  // Leaves alone
  const misses = kinds([
    'Total $1,234.56 on 12/18/2026 at 09:41',
    'Order 4242424242424241',          // fails Luhn, but 16 digits: an account-number guess is OK, a card is not
    'Version 1.14.0 build 2291',
    'Screenshot_2026-12-18_09-41-07.png',
    'Name: none',
    'Routing 123456789',               // fails the ABA check
    'Model year 2019 Toyota Tacoma TRD',
    'Customer\tStatus\tDate',         // a table header row
    'Address\tCity',
    'Order ID 12345',
    'Created 1734512345678',           // a millisecond timestamp
  ]);
  assert.ok(!misses.some((m) => m.startsWith('Address') || (m.startsWith('Account') && !m.includes('4242424242424241'))), `false hits: ${misses}`);
  {
    const [f] = findPrivate(ocr([['Customer: Dana Ross paid in full', 0, 0]]));
    assert.strictEqual(f && f.text, 'Dana Ross', 'a name stops at lowercase words');
  }
  assert.ok(!misses.some((m) => m.startsWith('Card number')), `no card numbers: ${misses}`);
  assert.ok(!misses.some((m) => m.startsWith('Phone') || m.startsWith('SSN') || m.startsWith('Name') || m.startsWith('VIN') || m.startsWith('Routing')), `false hits: ${misses}`);

  // Label in one observation, value in another on the same row (a form or table).
  {
    const f = findPrivate(ocr([['Customer', 0, 100], ['Dana R.', 200, 102], ['Address', 0, 160], ['1408 Elm St', 200, 160]]));
    assert.deepStrictEqual(f.map((x) => `${x.kind}: ${x.text}`), ['Name: Dana R', 'Address: 1408 Elm St']);
    const name = f[0].box;
    assert.ok(name.x < 200 && name.x >= 195 && name.x + name.w > 255 && name.y < 102, `name box covers the value only: ${JSON.stringify(name)}`);
  }

  // Part of one OCR word: the box is the matching slice.
  {
    const [f] = findPrivate(ocr([['Email:dana@x.com', 0, 0]]), { pad: 0 });
    assert.strictEqual(f.text, 'dana@x.com');
    assert.deepStrictEqual(f.box, { x: 60, y: 0, w: 100, h: 20 });
  }
});
