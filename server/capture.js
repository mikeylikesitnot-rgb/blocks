/*
 * Debug captures: keep exactly what an outside source sent (a page an extension
 * read, an API reply, a job's log) on this computer, so a run that went wrong
 * can be replayed in a test instead of re-run by hand. No deps.
 *
 * Each save writes <dir>/<name>-<time>-<seq>.json and keeps only the newest `keep`.
 * Values under secret-looking keys (token, password, cookie, authorization,
 * secret, api key, session) are blanked before writing. Oversized captures are
 * cut to `maxBytes` (string values shortened, largest first). saveCapture never
 * throws: a capture is only a debug copy and must never break the real work.
 */
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CAPTURE_KEEP = 5;
export const CAPTURE_MAX_BYTES = 2 * 1024 * 1024;
export const CAPTURE_REDACTED = '[redacted]';

const SECRET_KEY = /token|passw(or)?d|cookie|authori[sz]ation|secret|api[-_]?key|session/i;
const SAFE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A deep copy with values under secret-looking keys replaced by CAPTURE_REDACTED. */
export function redactCapture(value, depth = 0) {
  if (depth > 40 || value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redactCapture(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) && v != null && v !== '' ? CAPTURE_REDACTED : redactCapture(v, depth + 1)]));
}

const stamp = (d) => d.toISOString().replace(/[:.]/g, '-');

/** Shortens the longest strings until the JSON fits; adds `truncated: true`. */
function fit(record, maxBytes) {
  let json = JSON.stringify(record, null, 2);
  if (Buffer.byteLength(json) <= maxBytes) return json;
  const strings = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      if (typeof o[k] === 'string') strings.push([o, k]);
      else walk(o[k]);
    }
  };
  const copy = { ...record, truncated: true };
  copy.data = JSON.parse(JSON.stringify(record.data ?? null));
  walk(copy);
  strings.sort((a, b) => b[0][b[1]].length - a[0][a[1]].length);
  for (const [o, k] of strings) {
    json = JSON.stringify(copy, null, 2);
    const over = Buffer.byteLength(json) - maxBytes;
    if (over <= 0) break;
    o[k] = o[k].slice(0, Math.max(0, o[k].length - over - 32)) + '…[cut]';
  }
  json = JSON.stringify(copy, null, 2);
  return Buffer.byteLength(json) <= maxBytes ? json : JSON.stringify({ at: record.at, name: record.name, truncated: true, data: null });
}

const filesFor = (dir, name) => {
  try {
    return readdirSync(dir).filter((f) => f.startsWith(`${name}-`) && f.endsWith('.json') && /^\d{4}-/.test(f.slice(name.length + 1))).sort();
  } catch {
    return [];
  }
};

/**
 * Saves `data` as the newest capture called `name` in `dir`; returns the file's path, or null when it couldn't be written.
 * `name` is lowercase letters, digits and dashes (e.g. "fb-sync", "fb-job").
 */
export function saveCapture(dir, name, data, { keep = CAPTURE_KEEP, maxBytes = CAPTURE_MAX_BYTES, now = new Date() } = {}) {
  try {
    if (!dir || !SAFE_NAME.test(String(name))) return null;
    mkdirSync(dir, { recursive: true });
    // A sequence number keeps two saves in one millisecond apart and in order (names sort oldest first).
    const have = new Set(filesFor(dir, name));
    let n = 1;
    while (have.has(`${name}-${stamp(now)}-${String(n).padStart(3, '0')}.json`)) n += 1;
    const file = join(dir, `${name}-${stamp(now)}-${String(n).padStart(3, '0')}.json`);
    writeFileSync(file, fit({ at: now.toISOString(), name, data: redactCapture(data) }, maxBytes));
    const all = filesFor(dir, name);
    for (const old of all.slice(0, Math.max(0, all.length - Math.max(1, keep)))) {
      try { unlinkSync(join(dir, old)); } catch { /* gone already */ }
    }
    return file;
  } catch {
    return null;
  }
}

/** The newest capture called `name` ({ at, name, data, truncated? }), or null. `index` 1 is the one before it, and so on. */
export function readCapture(dir, name, { index = 0 } = {}) {
  const all = filesFor(dir, name);
  const file = all[all.length - 1 - index];
  if (!file) return null;
  try {
    return JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch {
    return null;
  }
}

/** Every capture called `name`, newest first, as file names. */
export function listCaptures(dir, name) {
  return filesFor(dir, name).reverse();
}
