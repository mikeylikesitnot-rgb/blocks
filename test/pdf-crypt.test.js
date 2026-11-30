// PH-233: password protection (src/pdf/crypt.js). Fixtures in test/fixtures/protected were made with pypdf 6.21
// (an independent implementation; qpdf is not installed on this Mac): user password "user123", owner "owner456",
// owner-only.pdf has an empty open password and no printing.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  decryptPdf, encryptPdf, md5, newProtection, permissionBits, randomPassword, rc4, readProtection, restrictionsOf, unlock,
} from '../src/pdf/crypt.js';

const fixture = (n) => new Uint8Array(readFileSync(path.resolve('test/fixtures/protected', `${n}.pdf`)));
const hexOf = (b) => Buffer.from(b).toString('hex');

/** All text pdf.js reads from every page, opened with `password`. */
async function textOf(bytes, password) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0, password });
  try {
    const doc = await task.promise;
    const out = [];
    for (let i = 1; i <= doc.numPages; i += 1) out.push((await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(' '));
    return out.join('\n');
  } finally { await task.destroy(); }
}
async function permsOf(bytes, password) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0, password });
  try { return await (await task.promise).getPermissions(); } finally { await task.destroy(); }
}
async function plainPdf() {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([300, 200]).drawText('Hello secret world', { x: 20, y: 150, font: f, size: 12 });
  doc.addPage([300, 200]).drawText('Page two (with parens) and ünïcode-free text', { x: 20, y: 150, font: f, size: 10 });
  doc.setTitle('Secret title');
  return doc.save();
}

describe('primitives', () => {
  test('md5 matches RFC 1321 vectors', () => {
    const t = (s) => hexOf(md5(new TextEncoder().encode(s)));
    expect(t('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(t('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(t('12345678901234567890123456789012345678901234567890123456789012345678901234567890')).toBe('57edf4a22be3c955ac49da2e2107b67a');
  });
  test('rc4 matches a known vector and undoes itself', () => {
    const k = new TextEncoder().encode('Key');
    const c = rc4(k, new TextEncoder().encode('Plaintext'));
    expect(hexOf(c)).toBe('bbf316e8d940af0ad3');
    expect(new TextDecoder().decode(rc4(k, c))).toBe('Plaintext');
  });
  test('permission bits for no-print / no-copy / no-edit', () => {
    expect(permissionBits({})).toBe(-4);
    const p = permissionBits({ print: true });
    expect(p & 4).toBe(0); expect(p & 2048).toBe(0); expect(p & 16).toBe(16); expect(p & 8).toBe(8);
    const c = permissionBits({ copy: true });
    expect(c & 16).toBe(0); expect(c & 4).toBe(4);
    const e = permissionBits({ edit: true });
    expect(e & 8).toBe(0); expect(e & 32).toBe(0); expect(e & 1024).toBe(0); expect(e & 256).toBe(0); expect(e & 16).toBe(16);
    expect(restrictionsOf(permissionBits({ print: true, copy: true, edit: true }))).toEqual({ print: true, copy: true, edit: true });
    expect(restrictionsOf(-4)).toEqual({ print: false, copy: false, edit: false });
  });
  test('random owner passwords are long and differ', () => {
    const a = randomPassword();
    expect(a).toHaveLength(24);
    expect(a).not.toBe(randomPassword());
  });
});

describe('encrypt (AES-256, R6)', () => {
  test('round trip: pdf.js opens it with either password, refuses without, text intact', async () => {
    const plain = await plainPdf();
    const enc = await encryptPdf(plain, await newProtection({ userPassword: 'open sesame', ownerPassword: 'boss', restrictions: {} }));
    const head = new TextDecoder('latin1').decode(enc);
    expect(head).toContain('/Encrypt');
    expect(head).toContain('/R 6');
    expect(head).toContain('/AESV3');
    expect(head).not.toContain('Secret title'); // the Info string is encrypted too
    expect(await textOf(enc, 'open sesame')).toContain('Hello secret world');
    expect(await textOf(enc, 'boss')).toContain('Page two (with parens)');
    await expect(textOf(enc)).rejects.toMatchObject({ name: 'PasswordException' });
    await expect(textOf(enc, 'wrong')).rejects.toMatchObject({ name: 'PasswordException' });
  });
  test('a non-ASCII password works in pdf.js', async () => {
    const enc = await encryptPdf(await plainPdf(), await newProtection({ userPassword: 'pässwörd', ownerPassword: 'x' }));
    expect(await textOf(enc, 'pässwörd')).toContain('Hello secret world');
  });
  test('owner restrictions only: opens without a password, pdf.js reports the permissions', async () => {
    const enc = await encryptPdf(await plainPdf(), await newProtection({ ownerPassword: 'boss', restrictions: { print: true, copy: true } }));
    expect(await textOf(enc)).toContain('Hello secret world');
    const perms = await permsOf(enc);
    expect(perms).not.toContain(pdfjs.PermissionFlag.PRINT);
    expect(perms).not.toContain(pdfjs.PermissionFlag.COPY);
    expect(perms).toContain(pdfjs.PermissionFlag.MODIFY_CONTENTS);
  });
  test('no-edit clears modify, annotate, fill and assemble', async () => {
    const enc = await encryptPdf(await plainPdf(), await newProtection({ ownerPassword: 'boss', restrictions: { edit: true } }));
    const perms = await permsOf(enc);
    for (const f of ['MODIFY_CONTENTS', 'MODIFY_ANNOTATIONS', 'FILL_INTERACTIVE_FORMS', 'ASSEMBLE']) expect(perms).not.toContain(pdfjs.PermissionFlag[f]);
    expect(perms).toContain(pdfjs.PermissionFlag.PRINT);
  });
  test('decrypt my own file, then protect it again with the same passwords', async () => {
    const enc = await encryptPdf(await plainPdf(), await newProtection({ userPassword: 'u', ownerPassword: 'o', restrictions: { edit: true } }));
    const got = await decryptPdf(enc, 'u');
    expect(got.lock).toMatchObject({ R: 6, method: 'AES-256', as: 'user', openPassword: true, restrictions: { print: false, copy: false, edit: true } });
    expect(await readProtection(got.bytes)).toBeNull();
    await PDFDocument.load(got.bytes); // pdf-lib can edit the plain copy
    const again = await encryptPdf(got.bytes, got.lock.state);
    expect(await textOf(again, 'o')).toContain('Hello secret world');
    await expect(textOf(again)).rejects.toMatchObject({ name: 'PasswordException' });
    expect((await decryptPdf(enc, 'o')).lock.as).toBe('owner');
  });
  test('an already protected file is refused', async () => {
    const enc = await encryptPdf(await plainPdf(), await newProtection({ userPassword: 'u', ownerPassword: 'o' }));
    await expect(encryptPdf(enc, await newProtection({ userPassword: 'x', ownerPassword: 'y' }))).rejects.toThrow(/already protected/);
  });
});

describe('decrypt fixtures (made by pypdf)', () => {
  const cases = [
    ['rc4-40', 2, 'RC4 40-bit'], ['rc4-128', 3, 'RC4 128-bit'], ['aes-128', 4, 'AES-128'], ['aes-256-r5', 5, 'AES-256'], ['aes-256', 6, 'AES-256'],
  ];
  for (const [name, R, method] of cases) {
    test(`${name}: user and owner passwords open it; wrong ones say so`, async () => {
      const bytes = fixture(name);
      expect((await readProtection(bytes)).R).toBe(R);
      const user = await decryptPdf(bytes, 'user123');
      expect(user.lock).toMatchObject({ R, method, as: 'user', openPassword: true });
      expect(await textOf(user.bytes)).toMatch(/Protect fixture page one[\s\S]*Second page text/);
      const doc = await PDFDocument.load(user.bytes, { updateMetadata: false });
      expect(doc.getTitle()).toBe('Fixture title');
      const owner = await decryptPdf(bytes, 'owner456');
      expect(owner.lock.as).toBe('owner');
      expect(await textOf(owner.bytes)).toContain('Protect fixture page one');
      await expect(decryptPdf(bytes, 'nope')).rejects.toMatchObject({ code: 'PASSWORD', message: 'That password is not right.' });
      await expect(decryptPdf(bytes, '')).rejects.toMatchObject({ code: 'PASSWORD', message: 'This PDF needs a password.' });
      // Keep protection: written again with the file's own settings, pdf.js still needs the same password.
      const again = await encryptPdf(user.bytes, user.lock.state);
      expect(await textOf(again, 'user123')).toContain('Protect fixture page one');
      expect(await textOf(again, 'owner456')).toContain('Second page text');
      await expect(textOf(again)).rejects.toMatchObject({ name: 'PasswordException' });
    });
  }
  test('owner-only file opens with no password and keeps its no-print restriction', async () => {
    const got = await decryptPdf(fixture('owner-only'));
    expect(got.lock).toMatchObject({ openPassword: false, as: 'user', restrictions: { print: true, copy: false, edit: false } });
    expect(await textOf(got.bytes)).toContain('Protect fixture page one');
    expect((await unlock(got.lock.state, 'owner456')).as).toBe('owner');
    expect(await unlock(got.lock.state, 'nope')).toBeNull();
  });
  test('a V4 file whose key length is only in its crypt filter opens (AESV2 is 128-bit)', async () => {
    const text = Buffer.from(fixture('aes-128')).toString('latin1');
    const cut = text.replace('/R 4\n/Length 128', `/R 4\n${' '.repeat(11)}`);
    expect(cut).not.toBe(text);
    const got = await decryptPdf(new Uint8Array(Buffer.from(cut, 'latin1')), 'user123');
    expect(got.lock.method).toBe('AES-128');
    expect(await textOf(got.bytes)).toContain('Protect fixture page one');
  });
  test('protecting again with different stream and string methods writes two crypt filters', async () => {
    const got = await decryptPdf(fixture('aes-128'), 'user123');
    const mixed = { ...got.lock.state, dict: { ...got.lock.state.dict, str: 'rc4' } };
    const out = await encryptPdf(got.bytes, mixed);
    const raw = Buffer.from(out).toString('latin1');
    expect(raw).toContain('/StrF /StrCF');
    expect(raw).toMatch(/\/StrCF <<[^>]*\/CFM \/V2/);
    expect(await textOf(out, 'user123')).toContain('Protect fixture page one');
  });
  test('a plain file passes through', async () => {
    const plain = await plainPdf();
    const got = await decryptPdf(plain, 'anything');
    expect(got.lock).toBeNull();
    expect(got.bytes).toBe(plain);
  });
});
