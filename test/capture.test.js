import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CAPTURE_REDACTED, listCaptures, readCapture, redactCapture, saveCapture } from '../server/capture.js';

const dir = () => mkdtempSync(join(tmpdir(), 'capture-'));
const at = (s) => ({ now: new Date(`2026-12-05T10:00:${String(s).padStart(2, '0')}Z`) });

describe('saveCapture', () => {
  it('writes the data with its time and name, and readCapture gets the newest back', () => {
    const d = dir();
    const file = saveCapture(d, 'fb-sync', { text: 'a', links: [1] }, at(1));
    expect(file).toMatch(/fb-sync-2026-12-05T10-00-01-000Z-001\.json$/);
    saveCapture(d, 'fb-sync', { text: 'b' }, at(2));
    expect(readCapture(d, 'fb-sync')).toEqual({ at: '2026-12-05T10:00:02.000Z', name: 'fb-sync', data: { text: 'b' } });
    expect(readCapture(d, 'fb-sync', { index: 1 }).data).toEqual({ text: 'a', links: [1] });
    expect(readCapture(d, 'nothing')).toBeNull();
  });

  it('keeps only the newest `keep` per name, and leaves other names alone', () => {
    const d = dir();
    for (let s = 1; s <= 7; s += 1) saveCapture(d, 'job', { s }, { ...at(s), keep: 3 });
    saveCapture(d, 'job-other', { x: 1 }, at(9));
    expect(listCaptures(d, 'job')).toHaveLength(3);
    expect(readCapture(d, 'job').data).toEqual({ s: 7 });
    expect(readCapture(d, 'job', { index: 2 }).data).toEqual({ s: 5 });
    expect(readCapture(d, 'job-other').data).toEqual({ x: 1 });
  });

  it('two saves in the same millisecond both land', () => {
    const d = dir();
    saveCapture(d, 'x', { n: 1 }, at(1));
    saveCapture(d, 'x', { n: 2 }, at(1));
    expect(listCaptures(d, 'x')).toHaveLength(2);
    expect(readCapture(d, 'x').data).toEqual({ n: 2 });
  });

  it('blanks secret-looking keys at any depth', () => {
    const r = redactCapture({ token: 'abc', nested: [{ Authorization: 'Bearer x', apiKey: 'k', ok: 'fine' }], headers: { cookie: 'c' }, password: '' });
    expect(r).toEqual({ token: CAPTURE_REDACTED, nested: [{ Authorization: CAPTURE_REDACTED, apiKey: CAPTURE_REDACTED, ok: 'fine' }], headers: { cookie: CAPTURE_REDACTED }, password: '' });
    const d = dir();
    saveCapture(d, 'r', { session: 's', text: 't' });
    expect(readCapture(d, 'r').data).toEqual({ session: CAPTURE_REDACTED, text: 't' });
  });

  it('cuts an oversized capture down to maxBytes and says so', () => {
    const d = dir();
    saveCapture(d, 'big', { text: 'x'.repeat(50_000), small: 'keep' }, { maxBytes: 5_000 });
    const c = readCapture(d, 'big');
    expect(c.truncated).toBe(true);
    expect(c.data.small).toBe('keep');
    expect(c.data.text.length).toBeLessThan(5_000);
    expect(c.data.text.endsWith('…[cut]')).toBe(true);
  });

  it('never throws: a bad name, no dir or an unwritable dir give null', () => {
    const d = dir();
    expect(saveCapture(d, '../escape', {})).toBeNull();
    expect(saveCapture(d, 'Bad Name', {})).toBeNull();
    expect(saveCapture('', 'x', {})).toBeNull();
    const file = join(d, 'a-file');
    writeFileSync(file, '');
    expect(saveCapture(join(file, 'sub'), 'x', {})).toBeNull();
    expect(readdirSync(d)).toEqual(['a-file']);
  });

  it('reads a broken capture file as null instead of throwing', () => {
    const d = dir();
    writeFileSync(join(d, 'x-2026-12-05T10-00-00-000Z-001.json'), '{nope');
    expect(readCapture(d, 'x')).toBeNull();
  });
});
