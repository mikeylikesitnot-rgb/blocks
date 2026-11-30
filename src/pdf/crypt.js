/* Password protection (PH-233): the PDF Standard Security Handler, written here with WebCrypto (no library).
   - encryptPdf: AES-256 (V5/R6, ISO 32000-2) with a password to open and/or owner restrictions; or the opened file's
     own protection again (same passwords, same method) from the state decryptPdf returned.
   - decryptPdf: R6 AES-256, R4 AES-128 (AESV2) and RC4 40/128-bit (R2-R4), to a plain copy pdf-lib can edit.
   MD5 and RC4 are not in WebCrypto, so they are written out below (small, and only used by the old revisions).
   Secrets (passwords, file keys) live only in what these functions return; nothing here stores anything. */
import {
  PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFObjectStreamParser, PDFParser, PDFRawStream, PDFRef,
  PDFString, PDFBool, PDFWriter, PDFStreamWriter, PDFXRefStreamParser,
} from 'pdf-lib';

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('This browser can’t do PDF encryption (no WebCrypto; the page must be on https or localhost).');
  return s;
};
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const equal = (a, b, n = Math.max(a.length, b.length)) => {
  if (a.length < n || b.length < n) return false;
  for (let i = 0; i < n; i += 1) if (a[i] !== b[i]) return false;
  return true;
};
const le32 = (p) => { const u = p >>> 0; return new Uint8Array([u & 255, (u >>> 8) & 255, (u >>> 16) & 255, (u >>> 24) & 255]); };
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** The 32-byte padding string of the Standard Security Handler (ISO 32000 7.6.4.3). */
const PAD = new Uint8Array([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a]);

/* ── MD5 (RFC 1321) ── */
const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
export function md5(data) {
  const len = data.length;
  const padded = new Uint8Array(((len + 72) >>> 6) << 6);
  padded.set(data);
  padded[len] = 0x80;
  const bits = len * 8;
  const at = padded.length - 8;
  for (let i = 0; i < 4; i += 1) padded[at + i] = (bits >>> (8 * i)) & 255;
  padded[at + 4] = Math.floor(len / 2 ** 29) & 255;
  let a0 = 0x67452301; let b0 = 0xefcdab89; let c0 = 0x98badcfe; let d0 = 0x10325476;
  const m = new Uint32Array(16);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i += 1) {
      const j = off + i * 4;
      m[i] = padded[j] | (padded[j + 1] << 8) | (padded[j + 2] << 16) | (padded[j + 3] << 24);
    }
    let a = a0; let b = b0; let c = c0; let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f; let g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; } else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; } else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; } else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const t = d; d = c; c = b;
      const x = (a + f + MD5_K[i] + m[g]) | 0;
      b = (b + ((x << MD5_S[i]) | (x >>> (32 - MD5_S[i])))) | 0;
      a = t;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16);
  [a0, b0, c0, d0].forEach((w, i) => { for (let k = 0; k < 4; k += 1) out[i * 4 + k] = (w >>> (8 * k)) & 255; });
  return out;
}

/* ── RC4 ── */
export function rc4(key, data) {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) s[i] = i;
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + s[i] + key[i % key.length]) & 255;
    const t = s[i]; s[i] = s[j]; s[j] = t;
  }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k += 1) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    const t = s[i]; s[i] = s[j]; s[j] = t;
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

/* ── AES through WebCrypto. PDF wants CBC without padding in places; WebCrypto always pads, so: ── */
const keyCache = new Map();
async function aesKey(raw, cache = true) {
  if (!cache) return subtle().importKey('raw', raw, 'AES-CBC', false, ['encrypt', 'decrypt']);
  const k = hex(raw);
  let got = keyCache.get(k);
  if (!got) {
    got = subtle().importKey('raw', raw, 'AES-CBC', false, ['encrypt', 'decrypt']);
    if (keyCache.size > 64) keyCache.clear();
    keyCache.set(k, got);
  }
  return got;
}
/** CBC with PKCS#5 padding (what PDF strings and streams use). */
const cbcEncrypt = async (raw, iv, data, cache = true) => new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv }, await aesKey(raw, cache), data));
/** CBC over whole blocks, no padding: WebCrypto's last (padding) block is dropped. A single block with a zero IV is ECB. */
const cbcEncryptRaw = async (raw, iv, data, cache = true) => (await cbcEncrypt(raw, iv, data, cache)).subarray(0, data.length);
/** CBC decrypt without a padding check: a block that decrypts to a full padding block is added, so WebCrypto's
    check always passes and nothing of the real data is cut; the caller strips the PDF padding itself. */
async function cbcDecryptRaw(raw, iv, data) {
  if (!data.length) return new Uint8Array(0);
  const last = data.subarray(data.length - 16);
  const fake = await cbcEncryptRaw(raw, last, new Uint8Array(16).fill(16));
  return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv }, await aesKey(raw), concat(data, fake)));
}
const digest = async (alg, data) => new Uint8Array(await subtle().digest(alg, data));

/** Decrypt an AES string or stream (16-byte IV first). Bad lengths or padding are tolerated like other readers do. */
async function aesDecrypt(key, data) {
  if (data.length < 32) return new Uint8Array(0); // IV + at least one block
  const body = data.subarray(16, 16 + Math.floor((data.length - 16) / 16) * 16);
  const out = await cbcDecryptRaw(key, data.subarray(0, 16), body);
  const n = out[out.length - 1];
  if (n >= 1 && n <= 16 && out.subarray(out.length - n).every((x) => x === n)) return out.subarray(0, out.length - n);
  return out;
}
async function aesEncrypt(key, data) {
  const iv = random(16);
  return concat(iv, await cbcEncrypt(key, iv, data));
}

/* ── Passwords ── */
/** R6 passwords: SASLprep (NFKC here, which covers what people type) then UTF-8, at most 127 bytes. */
const pw6 = (pw) => new TextEncoder().encode(String(pw || '').normalize('NFKC')).subarray(0, 127);
/** R2-R4 passwords: one byte per character (PDFDocEncoding / Latin-1), padded with PAD to 32 bytes. */
function pwPadded(pw) {
  const s = String(pw || '');
  const out = new Uint8Array(32);
  const n = Math.min(32, s.length);
  for (let i = 0; i < n; i += 1) out[i] = s.charCodeAt(i) & 255;
  out.set(PAD.subarray(0, 32 - n), n);
  return out;
}

/** ISO 32000-2 Algorithm 2.B: the R6 password hash. `u` is the 48-byte U value for owner checks, else empty. */
async function hash6(pw, salt, u = new Uint8Array(0)) {
  let k = await digest('SHA-256', concat(pw, salt, u));
  let e = new Uint8Array(0);
  for (let i = 0; i < 64 || e[e.length - 1] > i - 32; i += 1) {
    const one = concat(pw, k, u);
    const k1 = new Uint8Array(one.length * 64);
    for (let j = 0; j < 64; j += 1) k1.set(one, j * one.length);
    e = await cbcEncryptRaw(k.subarray(0, 16), k.subarray(16, 32), k1, false); // one-off keys: not cached
    let sum = 0;
    for (let j = 0; j < 16; j += 1) sum += e[j];
    k = await digest(['SHA-256', 'SHA-384', 'SHA-512'][sum % 3], e);
  }
  return k.subarray(0, 32);
}

/** Algorithm 2 (R2-R4): the file key from a (user) password. */
function key4(pw, s) {
  const parts = [pwPadded(pw), s.O.subarray(0, 32), le32(s.P), s.id0];
  if (s.R >= 4 && !s.encryptMetadata) parts.push(new Uint8Array([255, 255, 255, 255]));
  const n = s.R === 2 ? 5 : s.length / 8;
  let h = md5(concat(...parts));
  if (s.R >= 3) for (let i = 0; i < 50; i += 1) h = md5(h.subarray(0, n));
  return h.slice(0, n);
}
/** Algorithms 4 and 5: the U value for a file key. */
function u4(key, s) {
  if (s.R === 2) return rc4(key, PAD);
  let x = rc4(key, md5(concat(PAD, s.id0)));
  for (let i = 1; i <= 19; i += 1) x = rc4(key.map((b) => b ^ i), x);
  return concat(x, new Uint8Array(16));
}
/** Algorithm 3's RC4 key from the owner password. */
function ownerKey4(pw, s) {
  const n = s.R === 2 ? 5 : s.length / 8;
  let h = md5(pwPadded(pw));
  if (s.R >= 3) for (let i = 0; i < 50; i += 1) h = md5(h);
  return h.slice(0, n);
}
function checkUser4(pw, s) {
  const key = key4(pw, s);
  return equal(u4(key, s), s.U, s.R === 2 ? 32 : 16) ? key : null;
}
/** Algorithm 7: the owner password unlocks the user password stored (encrypted) in O. */
function checkOwner4(pw, s) {
  const k = ownerKey4(pw, s);
  let x = s.O.subarray(0, 32);
  if (s.R === 2) x = rc4(k, x);
  else for (let i = 19; i >= 0; i -= 1) x = rc4(k.map((b) => b ^ i), x);
  const user = Array.from(x, (c) => String.fromCharCode(c)).join('');
  // x is the padded user password: hand it back whole (padding included), which key4 takes as-is.
  return checkUser4(user, s);
}

/** R5 (Adobe's deprecated AES-256 extension) hashes with one SHA-256; R6 with Algorithm 2.B. */
const hashR = async (r, pw, salt, u) => (r === 5 ? (await digest('SHA-256', concat(pw, salt, u || new Uint8Array(0)))) : hash6(pw, salt, u));
async function checkUser6(pw, s) {
  const p = pw6(pw);
  if (!equal(await hashR(s.R, p, s.U.subarray(32, 40)), s.U, 32)) return null;
  return cbcDecryptRaw(await hashR(s.R, p, s.U.subarray(40, 48)), new Uint8Array(16), s.UE.subarray(0, 32));
}
async function checkOwner6(pw, s) {
  const p = pw6(pw);
  const u = s.U.subarray(0, 48);
  if (!equal(await hashR(s.R, p, s.O.subarray(32, 40), u), s.O, 32)) return null;
  return cbcDecryptRaw(await hashR(s.R, p, s.O.subarray(40, 48), u), new Uint8Array(16), s.OE.subarray(0, 32));
}

/**
 * Which password `pw` is for a protected file: { key, as: 'user' | 'owner' } or null when it is neither.
 * An empty user password (a file with only owner restrictions) opens with ''.
 */
export async function unlock(state, pw) {
  const s = state.dict || state;
  if (s.R >= 5) {
    const user = await checkUser6(pw, s);
    if (user) return { key: user, as: 'user' };
    if (!pw) return null;
    const owner = await checkOwner6(pw, s);
    return owner ? { key: owner, as: 'owner' } : null;
  }
  const user = checkUser4(pw, s);
  if (user) return { key: user, as: 'user' };
  if (!pw) return null;
  const owner = checkOwner4(pw, s);
  return owner ? { key: owner, as: 'owner' } : null;
}

/* ── Permissions (the P value; bits counted from 1 as in the spec) ── */
const BIT = { print: 1 << 2, modify: 1 << 3, copy: 1 << 4, annotate: 1 << 5, fill: 1 << 8, assemble: 1 << 10, printHigh: 1 << 11 };
/** P for restrictions { print, copy, edit } (true = not allowed). Reserved bits 7-8 and 13-32 are 1, bits 1-2 are 0. */
export function permissionBits({ print = false, copy = false, edit = false } = {}) {
  let p = 0xfffff0c0 | 0b1111_0011_1100; // all allowed (bits 3-6, 9-12)
  if (print) p &= ~(BIT.print | BIT.printHigh);
  if (copy) p &= ~BIT.copy;
  if (edit) p &= ~(BIT.modify | BIT.annotate | BIT.fill | BIT.assemble);
  return p | 0; // a signed 32-bit number, as PDFs write it
}
/** The restrictions a P value sets: { print, copy, edit } (true = not allowed). */
export const restrictionsOf = (p) => ({ print: !(p & BIT.print), copy: !(p & BIT.copy), edit: !(p & BIT.modify) });

/* ── Reading the Encrypt dictionary ── */
const N = (s) => PDFName.of(s);
const bytesOf = (o) => (o instanceof PDFString || o instanceof PDFHexString ? new Uint8Array(o.asBytes()) : new Uint8Array(0));
const num = (o, d) => (o instanceof PDFNumber ? o.asNumber() : d);
/** 'none' | 'rc4' | 'aes128' | 'aes256' for a crypt filter name (StmF / StrF). */
function filterMethod(dict, name, v) {
  if (v < 4) return 'rc4';
  if (!name || name === N('Identity')) return 'none';
  const cf = dict.lookupMaybe(N('CF'), PDFDict)?.lookupMaybe(name, PDFDict);
  const cfm = cf?.lookupMaybe(N('CFM'), PDFName)?.asString?.() || '/None';
  if (cfm === '/AESV3') return 'aes256';
  if (cfm === '/AESV2') return 'aes128';
  if (cfm === '/V2') return 'rc4';
  return 'none';
}

/** Key length in bits. V4 files often give it only in the crypt filter (in bytes, or bits when 40+); AESV2 is 128. */
function keyBits(enc, V, stmf) {
  if (V === 1) return 40;
  if (V === 5) return 256;
  const top = enc.lookup(N('Length'));
  if (top instanceof PDFNumber) return top.asNumber();
  if (V === 4) {
    const cf = enc.lookupMaybe(N('CF'), PDFDict)?.lookupMaybe(stmf || N('StdCF'), PDFDict);
    const n = cf?.lookup(N('Length'));
    if (n instanceof PDFNumber) return n.asNumber() < 40 ? n.asNumber() * 8 : n.asNumber();
    return 128;
  }
  return 40;
}

/** The security settings in an Encrypt dictionary, as plain values (kept with the open document to protect it again). */
function readDict(enc, idArr) {
  const filter = enc.lookupMaybe(N('Filter'), PDFName);
  if (filter !== N('Standard')) throw codeError('UNSUPPORTED', 'This PDF uses certificate or other protection this page can’t open.');
  const V = num(enc.lookup(N('V')), 0);
  const R = num(enc.lookup(N('R')), 0);
  if (![1, 2, 4, 5].includes(V) || ![2, 3, 4, 5, 6].includes(R)) throw codeError('UNSUPPORTED', `This PDF uses a kind of protection this page can’t open (V${V} R${R}).`);
  const em = enc.lookup(N('EncryptMetadata'));
  const stmf = enc.lookupMaybe(N('StmF'), PDFName);
  const strf = enc.lookupMaybe(N('StrF'), PDFName);
  const id0 = idArr ? bytesOf(idArr.lookup(0)) : new Uint8Array(0);
  return {
    V, R,
    length: keyBits(enc, V, stmf),
    P: num(enc.lookup(N('P')), -4) | 0,
    O: bytesOf(enc.lookup(N('O'))),
    U: bytesOf(enc.lookup(N('U'))),
    OE: bytesOf(enc.lookup(N('OE'))),
    UE: bytesOf(enc.lookup(N('UE'))),
    Perms: bytesOf(enc.lookup(N('Perms'))),
    encryptMetadata: !(em instanceof PDFBool) || em.asBoolean(),
    stm: filterMethod(enc, stmf, V),
    str: filterMethod(enc, strf, V),
    id0,
    id1: idArr ? bytesOf(idArr.lookup(1)) : id0,
  };
}
function codeError(code, message) { const e = new Error(message); e.code = code; return e; }

/* ── Walking a parsed file ── */
const ENDOBJ = Array.from('endobj', (c) => c.charCodeAt(0));
const XREF = N('XRef');
const OBJSTM = N('ObjStm');
const METADATA = N('Metadata');

/** Parse a PDF with pdf-lib's parser, running `each(ref, object)` on every top-level object before it is stored
    (it may return a replacement), and opening object streams only when `objStreams` is on. */
async function parse(bytes, { each, objStreams = true } = {}) {
  const parser = PDFParser.forBytesWithOptions(bytes, Infinity, false, false);
  parser.parseIndirectObject = async function parseOne() {
    const ref = this.parseIndirectObjectHeader();
    this.skipWhitespaceAndComments();
    let object = this.parseObject();
    this.skipWhitespaceAndComments();
    this.matchKeyword(ENDOBJ);
    const type = object instanceof PDFRawStream ? object.dict.lookup(N('Type')) : null;
    if (type === XREF) { PDFXRefStreamParser.forStream(object).parseIntoContext(); return ref; }
    if (each) object = await each(ref, object, type);
    if (type === OBJSTM) {
      if (objStreams) await PDFObjectStreamParser.forStream(object, this.shouldWaitForTick).parseIntoContext();
      return ref;
    }
    this.context.assign(ref, object);
    return ref;
  };
  return parser.parseDocument();
}

/** A quick look for an Encrypt entry before the full parse (most files don't have one). */
function mentionsEncrypt(bytes) {
  const pat = [47, 69, 110, 99, 114, 121, 112, 116]; // "/Encrypt"
  outer: for (let i = bytes.indexOf(47); i !== -1 && i <= bytes.length - pat.length; i = bytes.indexOf(47, i + 1)) {
    for (let k = 1; k < pat.length; k += 1) if (bytes[i + k] !== pat[k]) continue outer;
    return true;
  }
  return false;
}

/** The file's security settings (without any key), or null when it isn't protected. */
export async function readProtection(bytes) {
  if (!mentionsEncrypt(bytes)) return null;
  const ctx = await parse(bytes, { objStreams: false });
  const encRef = ctx.trailerInfo.Encrypt;
  const enc = encRef && ctx.lookup(encRef);
  if (!(enc instanceof PDFDict)) return null;
  const idArr = ctx.trailerInfo.ID && ctx.lookup(ctx.trailerInfo.ID);
  const s = readDict(enc, idArr instanceof PDFArray ? idArr : null);
  // Where the Encrypt dictionary is (not data to keep: hidden from JSON and copies).
  Object.defineProperty(s, 'encRef', { value: encRef instanceof PDFRef ? encRef : null, enumerable: false });
  return s;
}

/** Apply `fn(bytes) -> bytes` to every string in an object (recursively; streams are the caller's), in place. */
async function eachString(obj, fn) {
  if (obj instanceof PDFDict) {
    const sig = obj.has(N('ByteRange')); // a signature's Contents is never encrypted
    for (const [k, v] of obj.entries()) {
      if (sig && k === N('Contents')) continue;
      const next = await mapValue(v, fn);
      if (next !== v) obj.set(k, next);
    }
  } else if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i += 1) {
      const v = obj.get(i);
      const next = await mapValue(v, fn);
      if (next !== v) obj.set(i, next);
    }
  }
}
async function mapValue(v, fn) {
  if (v instanceof PDFString || v instanceof PDFHexString) return PDFHexString.of(hex(await fn(new Uint8Array(v.asBytes()))));
  if (v instanceof PDFDict || v instanceof PDFArray) await eachString(v, fn);
  return v;
}

/** The per-object cipher: (bytes, decrypt?) -> bytes for one object's strings or streams. */
function cipherFor(s, key, method, ref) {
  if (method === 'none') return null;
  if (method === 'aes256') return (b, dec) => (dec ? aesDecrypt(key, b) : aesEncrypt(key, b));
  const n = ref.objectNumber;
  const g = ref.generationNumber;
  const extra = [n & 255, (n >> 8) & 255, (n >> 16) & 255, g & 255, (g >> 8) & 255];
  const aes = method === 'aes128';
  const objKey = md5(concat(key, new Uint8Array(extra), aes ? new Uint8Array([0x73, 0x41, 0x6c, 0x54]) : new Uint8Array(0)))
    .slice(0, Math.min(key.length + 5, 16));
  if (aes) return (b, dec) => (dec ? aesDecrypt(objKey, b) : aesEncrypt(objKey, b));
  return async (b) => rc4(objKey, b);
}

/** Decrypt (dec = true) or encrypt one top-level object's strings and stream data. */
async function cryptObject(s, key, ref, object, dec) {
  const strC = cipherFor(s, key, s.str, ref);
  const stmC = cipherFor(s, key, s.stm, ref);
  if (object instanceof PDFRawStream) {
    if (strC) await eachString(object.dict, (b) => strC(b, dec));
    const type = object.dict.lookup(N('Type'));
    const filters = object.dict.lookup(N('Filter'));
    const crypt = filters === N('Crypt') || (filters instanceof PDFArray && filters.asArray().includes(N('Crypt')));
    if (!stmC || crypt || (type === METADATA && !s.encryptMetadata)) return object;
    return PDFRawStream.of(object.dict, await stmC(object.contents, dec));
  }
  if (strC && (object instanceof PDFDict || object instanceof PDFArray)) await eachString(object, (b) => strC(b, dec));
  if (strC && (object instanceof PDFString || object instanceof PDFHexString)) return mapValue(object, (b) => strC(b, dec));
  return object;
}

/**
 * Open a protected PDF with `password` ('' tries the empty user password). Returns
 * { bytes, lock } where bytes is a plain copy pdf-lib and pdf.js read without a password, and lock is
 * { R, method, restrictions, openPassword, as, state } (state holds the file key: keep it in memory only, never store it).
 * Throws an error with code 'PASSWORD' when the password is wrong, 'UNSUPPORTED' for other protection.
 */
export async function decryptPdf(bytes, password = '', settings = undefined) {
  // `settings`: readProtection(bytes) already read (so a wrong password costs no parse); null = not protected.
  const s = settings === undefined ? await readProtection(bytes) : settings;
  if (!s) return { bytes, lock: null };
  const got = await unlock(s, password);
  if (!got) throw codeError('PASSWORD', password ? 'That password is not right.' : 'This PDF needs a password.');
  const encRef = s.encRef ?? (await readProtection(bytes))?.encRef ?? null;
  const ctx = await parse(bytes, {
    each: (ref, object) => (ref === encRef ? object : cryptObject(s, got.key, ref, object, true)),
  });
  if (encRef) ctx.delete(encRef);
  ctx.trailerInfo.Encrypt = undefined;
  const plain = await PDFStreamWriter.forContext(ctx, Infinity, true).serializeToBuffer();
  // Does the file need a password to open? (An empty user password opens it.)
  const openPassword = got.as === 'owner' ? !(await unlock(s, '')) : !!password;
  return {
    bytes: plain,
    lock: {
      R: s.R,
      method: s.stm === 'aes256' ? 'AES-256' : s.stm === 'aes128' ? 'AES-128' : s.stm === 'rc4' ? `RC4 ${s.length}-bit` : 'none',
      restrictions: restrictionsOf(s.P),
      openPassword,
      as: got.as,
      state: { dict: s, key: got.key },
    },
  };
}

/** The Encrypt dictionary for settings `s` (as readDict returns them), in `ctx`. */
function encryptDict(ctx, s) {
  const entries = {
    Filter: 'Standard', V: s.V, R: s.R, P: s.P,
    O: PDFHexString.of(hex(s.O)), U: PDFHexString.of(hex(s.U)),
  };
  if (s.V >= 2) entries.Length = s.length;
  if (s.R >= 5) { entries.OE = PDFHexString.of(hex(s.OE)); entries.UE = PDFHexString.of(hex(s.UE)); entries.Perms = PDFHexString.of(hex(s.Perms)); }
  if (s.V >= 4) {
    const cfm = { aes256: 'AESV3', aes128: 'AESV2', rc4: 'V2' };
    const filter = (m) => ({ AuthEvent: 'DocOpen', CFM: cfm[m], Length: m === 'aes256' ? 32 : m === 'aes128' ? 16 : s.length / 8 });
    // One crypt filter, or two when streams and strings use different methods.
    const strName = s.str !== 'none' && s.stm !== 'none' && s.str !== s.stm ? 'StrCF' : 'StdCF';
    entries.CF = {};
    if (s.stm !== 'none') entries.CF.StdCF = filter(s.stm);
    if (s.str !== 'none') entries.CF[strName] = filter(s.str);
    entries.StmF = s.stm === 'none' ? 'Identity' : 'StdCF';
    entries.StrF = s.str === 'none' ? 'Identity' : strName;
    if (!s.encryptMetadata) entries.EncryptMetadata = false;
  }
  return ctx.obj(entries);
}

/** New AES-256 (R6) settings: { state, dict } for a password to open (may be empty) and an owner password. */
export async function newProtection({ userPassword = '', ownerPassword = '', restrictions = {} } = {}) {
  const key = random(32);
  const up = pw6(userPassword);
  const op = pw6(ownerPassword || userPassword);
  const uvs = random(8); const uks = random(8);
  const U = concat(await hash6(up, uvs), uvs, uks);
  const UE = await cbcEncryptRaw(await hash6(up, uks), new Uint8Array(16), key);
  const ovs = random(8); const oks = random(8);
  const O = concat(await hash6(op, ovs, U), ovs, oks);
  const OE = await cbcEncryptRaw(await hash6(op, oks, U), new Uint8Array(16), key);
  const P = permissionBits(restrictions);
  const perms = concat(le32(P), new Uint8Array([255, 255, 255, 255, 0x54, 0x61, 0x64, 0x62]), random(4));
  const Perms = await cbcEncryptRaw(key, new Uint8Array(16), perms);
  const id = random(16);
  return {
    dict: { V: 5, R: 6, length: 256, P, O, U, OE, UE, Perms, encryptMetadata: true, stm: 'aes256', str: 'aes256', id0: id, id1: id },
    key,
  };
}

/** A random owner password (when restrictions are set with only a password to open, or none). */
export function randomPassword() {
  return Array.from(random(24), (b) => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('');
}

/**
 * Encrypt a plain PDF. `protection` is a state from newProtection() or decryptPdf().lock.state (the file's own
 * protection again: same passwords, same method). Every string and stream is encrypted; the file is written with
 * a classic cross-reference table and a new /ID (the first part kept for R2-R4, whose key depends on it).
 */
export async function encryptPdf(bytes, protection) {
  const { dict: s, key } = protection;
  const ctx = await parse(bytes);
  if (ctx.trailerInfo.Encrypt) throw new Error('This PDF is already protected.');
  for (const [ref, object] of ctx.enumerateIndirectObjects()) {
    const next = await cryptObject(s, key, ref, object, false);
    if (next !== object) ctx.assign(ref, next);
  }
  ctx.trailerInfo.Encrypt = ctx.register(encryptDict(ctx, s));
  const id1 = s.R >= 5 ? random(16) : (s.id1?.length ? s.id1 : s.id0);
  ctx.trailerInfo.ID = ctx.obj([PDFHexString.of(hex(s.id0)), PDFHexString.of(hex(id1))]);
  return PDFWriter.forContext(ctx, Infinity).serializeToBuffer();
}
