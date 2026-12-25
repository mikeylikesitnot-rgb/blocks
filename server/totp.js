/*
 * The 6-digit codes an authenticator app shows (TOTP, RFC 6238): SHA-1, 30 seconds, 6 digits, which is
 * what every app supports. Pure; who needs a code and what a wrong one costs is secondStep.js.
 * From AutoDealer's lib/totp.js.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SEC = 30;

export function newTotpSecret() {
  let bits = '';
  for (const byte of randomBytes(20)) bits += byte.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g).map((b) => ALPHABET[parseInt(b, 2)]).join('');
}

function decode(secret) {
  const bits = [...secret].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
}

export const totpStepAt = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SEC);

export function totpCodeAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', decode(secret)).update(counter).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to, or null. One either side is allowed: a phone's clock a little off, a code typed as it changed. */
export function matchTotp(secret, code, ms = Date.now()) {
  const given = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return null;
  const now = totpStepAt(ms);
  return [now, now - 1, now + 1].find((s) => timingSafeEqual(Buffer.from(totpCodeAt(secret, s)), Buffer.from(given))) ?? null;
}

/** What the QR code holds. */
export function totpUri(secret, account, issuer = 'App') {
  // A colon separates issuer and account, so neither may hold one.
  const clean = (s) => String(s).replace(/:/g, ' ').trim();
  return `otpauth://totp/${encodeURIComponent(`${clean(issuer)}:${clean(account)}`)}?secret=${secret}&issuer=${encodeURIComponent(clean(issuer))}`;
}
