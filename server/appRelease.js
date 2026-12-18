/*
 * The newest Android app and the running website's build (BLK-097), for <AppUpdateBar> from
 * @mn/blocks/android. Promoted from Postbox (WM-111, AppRelease.php: same files, same answer).
 *
 *   import { appReleaseRouter } from '@mn/blocks/server/app-release';
 *   app.use('/api/app', requireAuth, appReleaseRouter({ dir: '/srv/app/release', build: process.env.APP_BUILD }));
 *
 *   GET /version   -> { build, android: { versionCode, versionName, size, sha256, builtAt } | null }
 *   GET /download  -> the APK, as <name>-<versionCode>.apk
 *
 * dir holds what `ops/android-app.mjs build` writes to dist/app: <name>.apk and version.json.
 * The deploy copies both there; a missing, half-copied or mismatched pair offers nothing rather
 * than a broken installer. Only signed-in people get either answer: signedIn(req) defaults to
 * req.user, so a router mounted without requireAuth still refuses. Needs express only.
 */
import express from 'express';
import { existsSync, fstatSync, openSync, closeSync, createReadStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream';

const SHA256 = /^[0-9a-f]{64}$/;

/** The published APK's details, or null when there is none or its files don't match. */
export function readAppRelease(dir, { name } = {}) {
  if (!dir) return null;
  let v;
  try { v = JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8')); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  if (!Number.isInteger(v.versionCode) || v.versionCode < 1 || typeof v.versionName !== 'string'
    || !Number.isInteger(v.size) || v.size < 1 || typeof v.sha256 !== 'string' || !SHA256.test(v.sha256)) return null;
  const file = name ? `${name}.apk` : apkIn(dir);
  if (!file || !/^[a-z0-9]+\.apk$/.test(file)) return null;
  const path = join(dir, file);
  let size;
  try { size = statSync(path).size; } catch { return null; }
  // A half-copied or swapped file: offer nothing rather than a broken installer.
  if (size !== v.size) return null;
  return {
    versionCode: v.versionCode,
    versionName: v.versionName.slice(0, 64),
    size: v.size,
    sha256: v.sha256,
    builtAt: typeof v.builtAt === 'string' ? v.builtAt : null,
    file,
    path,
  };
}

/** The one .apk in dir (the build writes exactly one); null for none or several. */
function apkIn(dir) {
  if (!existsSync(dir)) return null;
  const apks = readdirSync(dir).filter((f) => f.endsWith('.apk'));
  return apks.length === 1 ? apks[0] : null;
}

/** What the page asks for: the running website's build and the newest Android app (no file path). */
export function appVersionInfo({ dir, build = '', name } = {}) {
  const r = readAppRelease(dir, { name });
  const b = typeof build === 'string' && /^[0-9a-f]{7,40}$/.test(build) ? build : '';
  return { build: b, android: r && { versionCode: r.versionCode, versionName: r.versionName, size: r.size, sha256: r.sha256, builtAt: r.builtAt } };
}

/**
 * Express router with GET /version and GET /download.
 * dir: where <name>.apk and version.json are; build: the commit the running site was built
 * from ('' in dev, so the page never offers a reload there); name: the APK's base name when
 * dir could hold others; signedIn(req): who may ask (default req.user).
 */
export function appReleaseRouter({ dir, build = '', name, signedIn = (req) => !!req.user } = {}) {
  if (!dir) throw new Error('appReleaseRouter needs dir (where the APK and version.json are)');
  const router = express.Router();
  router.use((req, res, next) => {
    if (!signedIn(req)) return res.status(401).json({ error: 'Sign in first.' });
    next();
  });
  router.get('/version', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(appVersionInfo({ dir, build, name }));
  });
  router.get('/download', (req, res) => {
    const r = readAppRelease(dir, { name });
    if (!r) return res.status(404).json({ error: 'There is no Android app to download yet.' });
    // Opened once and its size checked on that handle, so a deploy swapping the file mid-request
    // can't send one file under the other's length.
    let fd;
    try { fd = openSync(r.path, 'r'); } catch { return res.status(503).json({ error: 'The Android app is being updated. Try again in a minute.' }); }
    if (fstatSync(fd).size !== r.size) {
      closeSync(fd);
      return res.status(503).json({ error: 'The Android app is being updated. Try again in a minute.' });
    }
    res.set({
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="${r.file.replace(/\.apk$/, '')}-${r.versionCode}.apk"`,
      'Content-Length': String(r.size),
      'Cache-Control': 'no-store',
    });
    // pipeline closes the file when the phone drops the download, and a read error ends the reply
    // instead of crashing the server.
    pipeline(createReadStream(null, { fd }), res, () => {});
  });
  return router;
}
