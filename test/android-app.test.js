import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  capacitorConfig, checkSetupOptions, packageScripts, releaseInfo, renderTemplate, setupAndroid, slugOf,
  templateFiles, withServerUrl, syncForTestServer, OFFLINE_DIR, outputName, toolEnv, CAPACITOR_PACKAGES, withoutShare, ownVersionCode,
} from '../ops/android-app.mjs';
import { appReleaseRouter, appVersionInfo, readAppRelease } from '../server/appRelease.js';

const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'blk-android-')); dirs.push(d); return d; };
afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });

const OPTS = { id: 'com.nextgencarstrucks.staff', name: 'NextGen Staff', url: 'https://nextgencarstrucks.com/admin/' };

describe('android-app setup', () => {
  it('checks its options in plain words', () => {
    expect(checkSetupOptions(OPTS)).toEqual([]);
    expect(checkSetupOptions({ ...OPTS, url: 'http://localhost:5173' })).toEqual([]);
    expect(checkSetupOptions({ id: 'Staff', name: '', url: 'http://example.com' })).toHaveLength(3);
    expect(checkSetupOptions({ ...OPTS, url: 'https://x.com/?a=1' })[0]).toMatch(/--url/);
    expect(checkSetupOptions({ ...OPTS, name: 'A <b>' })[0]).toMatch(/--name/);
  });

  it('names the key folder and APK after the id\'s last part, as Postbox does', () => {
    expect(slugOf('com.dfwtechies.postbox')).toBe('postbox');
    expect(slugOf('com.nextgencarstrucks.staff')).toBe('staff');
  });

  it('writes a config that opens the live site, cleartext only for http', () => {
    const c = capacitorConfig(OPTS);
    expect(c).toMatchObject({ appId: OPTS.id, appName: 'NextGen Staff', webDir: OFFLINE_DIR, server: { url: 'https://nextgencarstrucks.com/admin', cleartext: false } });
    expect(withServerUrl(c, 'http://localhost:5179/').server).toEqual({ url: 'http://localhost:5179', cleartext: true });
    expect(c.server.url).toBe('https://nextgencarstrucks.com/admin');
  });

  it('fills every placeholder and leaves no Postbox names in the template', () => {
    const files = templateFiles(OPTS);
    const targets = files.map(([, t]) => t);
    expect(targets).toContain('android/app/src/main/java/com/nextgencarstrucks/staff/MainActivity.java');
    expect(targets).toContain('android/app/src/main/java/com/nextgencarstrucks/staff/Downloads.java');
    expect(targets).toContain('android/app/src/main/java/com/nextgencarstrucks/staff/FilePicker.java');
    expect(targets).toContain('android/app/build.gradle');
    expect(targets).toContain(`${OFFLINE_DIR}/index.html`);
    for (const [from] of files) {
      const text = renderTemplate(readFileSync(from, 'utf8'), OPTS);
      expect(text, from).not.toMatch(/__APP_|__PACKAGE_PATH__/);
      expect(text, from).not.toMatch(/postbox|dfwtechies/i);
    }
    const gradle = renderTemplate(readFileSync(files.find(([, t]) => t === 'android/app/build.gradle')[0], 'utf8'), OPTS);
    expect(gradle).toContain('".staff-android/keystore.properties"');
    expect(gradle).toContain('applicationId "com.nextgencarstrucks.staff"');
    expect(gradle).toContain('appVersionCode');
  });

  it('keeps downloads to the site and the camera without a camera permission', () => {
    const t = (name) => readFileSync(templateFiles(OPTS).find(([, to]) => to.endsWith(name))[0], 'utf8');
    expect(t('Downloads.java')).toContain('url.startsWith(origin + "/")');
    expect(t('Downloads.java')).toContain('"AppDownloads"');
    expect(t('MainActivity.java')).toContain('Downloads.BRIDGE_NAME, origins, downloads');
    expect(t('AndroidManifest.xml')).not.toContain('android.permission.CAMERA');
    expect(t('file_paths.xml')).not.toContain('external-path');
  });

  it('carries alerts: Firebase receiver, buttons, the page plugin, its own icon (BLK-098)', () => {
    const files = templateFiles(OPTS);
    const t = (name) => renderTemplate(readFileSync(files.find(([, to]) => to.endsWith(name))[0], 'utf8'), OPTS);
    for (const f of ['AppAlerts.java', 'AlertService.java', 'AlertActions.java', 'AlertStore.java']) {
      expect(t(f), f).toContain('package com.nextgencarstrucks.staff;');
    }
    expect(files.map(([, to]) => to)).toContain('android/app/src/main/res/drawable/ic_stat_alert.xml');
    const manifest = t('AndroidManifest.xml');
    expect(manifest).toContain('android:name=".AlertService"');
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
    expect(manifest).toContain('android:exported="false" />');
    expect(t('build.gradle')).toContain('com.google.firebase:firebase-messaging');
    expect(t('MainActivity.java')).toContain('registerPlugin(AppAlerts.class)');
    // The seal the server makes: AES/GCM with a 12-byte nonce in front and a 128-bit tag.
    expect(t('AlertService.java')).toContain('new GCMParameterSpec(128, raw, 0, 12)');
    // A button posts only to a path on the site itself.
    expect(t('AppAlerts.java')).toContain('!path.startsWith("/") || path.startsWith("//")');
    expect(t('AlertActions.java')).toContain('ACTION = "com.nextgencarstrucks.staff.ALERT_ACTION"');
  });

  it('takes Google sign-in back and things shared from other apps (BLK-100)', () => {
    const files = templateFiles(OPTS);
    const t = (name) => renderTemplate(readFileSync(files.find(([, to]) => to.endsWith(name))[0], 'utf8'), OPTS);
    const manifest = t('AndroidManifest.xml');
    expect(manifest).toContain('<data android:scheme="com.nextgencarstrucks.staff" android:host="login" />');
    expect(manifest).toContain('android.intent.action.SEND_MULTIPLE');
    expect(t('MainActivity.java')).toContain('registerPlugin(AppShare.class)');
    const share = t('AppShare.java');
    expect(share).toContain('package com.nextgencarstrucks.staff;');
    // Only content:// from other apps: never file://, never this app's own provider.
    expect(share).toContain('ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())');
    expect(share).toContain('!context.getPackageName().equals(p.packageName)');
    expect(share).toContain('MAX_FILES = 10');
    expect(share).toContain('MAX_BYTES = 25L * 1024 * 1024');
    expect(CAPACITOR_PACKAGES).toContain('@capacitor/browser');
    // Shared copies stay out of the FileProvider (only camera/ is shared out).
    expect(t('file_paths.xml')).not.toMatch(/path="shared/);
    // setup --no-share keeps the app out of the share sheet; sign-in stays.
    const plain = withoutShare(manifest);
    expect(plain).not.toContain('android.intent.action.SEND');
    expect(plain).toContain('android:host="login"');
    expect(plain).toContain('android.intent.category.LAUNCHER');
    // The tab closes because opening the app clears it off the top (Browser.close is iOS/web only).
    expect(manifest).toContain('android:launchMode="singleTask"');
    expect(t('MainActivity.java')).toContain('FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY');
    expect(share).toContain('\\p{Cf}');
    // XML forbids "--" inside a comment; the build fails on it.
    for (const c of manifest.match(/<!--[\s\S]*?-->/g)) expect(c.slice(4, -3), c).not.toContain('--');
  });

  it('sets up an app: config, offline page, kit files over Capacitor\'s project, scripts', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'app', scripts: { build: 'vite build' } }));
    const run = vi.fn((cmd, args, cwd) => {
      // What `npx cap add android` leaves: its own MainActivity and a .gitignore.
      expect(existsSync(join(cwd, OFFLINE_DIR, 'index.html'))).toBe(true);
      mkdirSync(join(cwd, 'android', 'app', 'src', 'main', 'java', 'com', 'nextgencarstrucks', 'staff'), { recursive: true });
      writeFileSync(join(cwd, 'android', 'app', 'src', 'main', 'java', 'com', 'nextgencarstrucks', 'staff', 'MainActivity.java'), 'stock');
      writeFileSync(join(cwd, 'android', 'app', '.gitignore'), '/build');
    });
    const written = setupAndroid({ dir, ...OPTS, cap: false, run: (...a) => run(...a), log: () => {} });
    expect(run).not.toHaveBeenCalled(); // cap: false skips Capacitor
    const dir2 = tmp();
    writeFileSync(join(dir2, 'package.json'), JSON.stringify({ name: 'app', devDependencies: Object.fromEntries(CAPACITOR_PACKAGES.map((p) => [p, '^9.2.0'])) }));
    setupAndroid({ dir: dir2, ...OPTS, run, log: () => {} });
    expect(run).toHaveBeenCalledWith('npx', ['cap', 'add', 'android'], expect.any(String));
    const main = readFileSync(join(dir2, 'android/app/src/main/java/com/nextgencarstrucks/staff/MainActivity.java'), 'utf8');
    expect(main).toContain('package com.nextgencarstrucks.staff;');
    expect(readFileSync(join(dir2, 'android/app/.gitignore'), 'utf8')).toBe('/build\ngoogle-services.json\n');
    expect(JSON.parse(readFileSync(join(dir2, 'capacitor.config.json'), 'utf8')).server.url).toBe('https://nextgencarstrucks.com/admin');
    expect(readFileSync(join(dir2, OFFLINE_DIR, 'index.html'), 'utf8')).toContain("location.replace('https://nextgencarstrucks.com/admin')");
    expect(written).toContain('package.json');
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    expect(pkg.scripts).toEqual({ build: 'vite build', 'build:android': 'node node_modules/@mn/blocks/ops/android-app.mjs build', 'android:install': 'node node_modules/@mn/blocks/ops/android-app.mjs install' });
  });

  it('refuses to overwrite, and asks for Capacitor first', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'package.json'), '{}');
    expect(() => setupAndroid({ dir, ...OPTS, log: () => {} })).toThrow(/npm install -D @capacitor\/cli/);
    mkdirSync(join(dir, 'android'));
    expect(() => setupAndroid({ dir, ...OPTS, cap: false, log: () => {} })).toThrow(/android\/ already exists/);
    rmSync(join(dir, 'android'), { recursive: true });
    writeFileSync(join(dir, 'capacitor.config.ts'), '');
    expect(() => setupAndroid({ dir, ...OPTS, cap: false, log: () => {} })).toThrow(/capacitor.config.ts already exists/);
    expect(() => setupAndroid({ dir, ...OPTS, id: 'bad', log: () => {} })).toThrow(/--id/);
  });

  it('undoes a setup whose cap add failed, so it can run again', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: Object.fromEntries(CAPACITOR_PACKAGES.map((p) => [p, '^9'])) }));
    const fail = () => { mkdirSync(join(dir, 'android')); throw new Error('[error] npx says no'); };
    expect(() => setupAndroid({ dir, ...OPTS, run: fail, log: () => {} })).toThrow(/cap add android failed .*run setup again/);
    for (const p of ['capacitor.config.json', OFFLINE_DIR, 'android']) expect(existsSync(join(dir, p)), p).toBe(false);
    expect(setupAndroid({ dir, ...OPTS, run: () => {}, log: () => {} })).toContain('capacitor.config.json');
  });

  it('syncs a test build with its server already in the config, then puts the config back', () => {
    const dir = tmp();
    const config = JSON.stringify({ appId: OPTS.id, server: { url: 'https://nextgencarstrucks.com/admin', cleartext: false } }, null, 2);
    writeFileSync(join(dir, 'capacitor.config.json'), config);
    const seen = [];
    const read = () => JSON.parse(readFileSync(join(dir, 'capacitor.config.json'), 'utf8')).server;
    syncForTestServer({ root: dir, url: 'http://10.0.2.2:3001', sync: () => seen.push(['sync', read()]), build: () => seen.push(['build', read()]) });
    expect(seen).toEqual([
      ['sync', { url: 'http://10.0.2.2:3001', cleartext: true }],
      ['build', { url: 'http://10.0.2.2:3001', cleartext: true }],
      ['sync', { url: 'https://nextgencarstrucks.com/admin', cleartext: false }],
    ]);
    expect(readFileSync(join(dir, 'capacitor.config.json'), 'utf8')).toBe(config);
    // A failed build still leaves the repo as it was.
    expect(() => syncForTestServer({ root: dir, url: 'http://10.0.2.2:3001', sync: () => {}, build: () => { throw new Error('gradle'); } })).toThrow('gradle');
    expect(readFileSync(join(dir, 'capacitor.config.json'), 'utf8')).toBe(config);
  });

  it('saves cookies when the app goes to the background', () => {
    const main = templateFiles({ id: OPTS.id }).find(([, to]) => to.endsWith('MainActivity.java'));
    const src = readFileSync(main[0], 'utf8');
    expect(src).toMatch(/public void onPause\(\)[\s\S]*CookieManager\.getInstance\(\)\.flush\(\)/);
  });

  it('opens the camera, takes shortcuts and locks, without giving other apps a way in (BLK-136)', () => {
    const t = (name) => renderTemplate(readFileSync(templateFiles(OPTS).find(([, to]) => to.endsWith(name))[0], 'utf8'), OPTS);
    for (const p of ['AppActions', 'AppCamera', 'AppLock']) {
      expect(t(`${p}.java`)).toContain(`@CapacitorPlugin(name = "${p}")`);
      expect(t('MainActivity.java')).toContain(`registerPlugin(${p}.class)`);
    }
    expect(t('AppActions.java')).toContain('[a-z][a-z0-9-]{0,31}');
    // A tap behind the lock waits, both as an event and when the page asks for it.
    expect(t('AppActions.java').match(/AppLock\.whenOpen\(/g)).toHaveLength(2);
    expect(t('AppLock.java')).toContain('FLAG_SECURE');
    expect(t('build.gradle')).toContain('androidx.biometric:biometric');
  });

  it('picks a Google account for the site that asks, never one a page names (BLK-143)', () => {
    const t = (name) => renderTemplate(readFileSync(templateFiles(OPTS).find(([, to]) => to.endsWith(name))[0], 'utf8'), OPTS);
    const java = t('AppGoogle.java');
    expect(java).toContain('clients.get(sourceOrigin.toString())');
    expect(java).toMatch(/!isMainFrame \|\| client == null/);
    expect(java).toContain('clients.keySet()');
    expect(java).not.toMatch(/opt(String|JSONObject)\("client/);
    expect(t('MainActivity.java')).toContain('AppGoogle.attach(');
    // Two sites in one app can't reach each other through Capacitor.
    expect(capacitorConfig(OPTS).plugins).toEqual({ CapacitorHttp: { disabled: true }, CapacitorCookies: { disabled: true } });
    expect(capacitorConfig(OPTS).android.resolveServiceWorkerRequests).toBe(false);
    expect(t('MainActivity.java')).toContain('startsWith("/_capacitor_")');
    expect(t('Downloads.java')).toContain('page.startsWith(origin + "/")');
    expect(t('build.gradle')).toContain('com.google.android.libraries.identity.googleid:googleid');
    expect(t('proguard-rules.pro')).toContain('androidx.credentials.playservices');
  });

  it('counts only an app\'s own commits with --own-version', () => {
    const dir = tmp();
    const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' }).trim();
    const commit = (file) => { mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), String(Math.random())); git('add', '-A'); git('commit', '-qm', file); };
    git('init', '-q');
    mkdirSync(join(dir, 'papers-app'));
    const read = (cmd, a) => execFileSync(cmd, a, { cwd: join(dir, 'papers-app'), encoding: 'utf8' }).trim();
    commit('server.js');
    expect(ownVersionCode(read)).toBe('1');
    commit('papers-app/a'); commit('papers-app/b'); commit('server.js');
    expect(ownVersionCode(read)).toBe('2');
  });

  it('names test builds apart from releases', () => {
    expect(outputName('staff')).toBe('staff.apk');
    expect(outputName('staff', true)).toBe('staff-test.apk');
  });

  it('looks for Java and the SDK where each computer keeps them; the environment wins', () => {
    expect(toolEnv({}, 'darwin')).toMatchObject({ JAVA_HOME: '/opt/homebrew/opt/openjdk@21', ANDROID_HOME: '/opt/homebrew/share/android-commandlinetools' });
    const win = toolEnv({ LOCALAPPDATA: 'C:\\Users\\m\\AppData\\Local' }, 'win32');
    expect(win.JAVA_HOME).toBe('C:\\Program Files\\Android\\Android Studio\\jbr');
    expect(win.ANDROID_HOME).toMatch(/Android.Sdk$/);
    expect(toolEnv({ JAVA_HOME: '/j', ANDROID_HOME: '/a' }, 'win32')).toMatchObject({ JAVA_HOME: '/j', ANDROID_HOME: '/a' });
  });

  it('keeps an app\'s own scripts', () => {
    expect(packageScripts({ 'build:android': 'mine' })['build:android']).toBe('mine');
  });

  it('describes a release with size and sha256', () => {
    const bytes = Buffer.from('apk bytes');
    expect(releaseInfo({ bytes, versionCode: '12', versionName: '1.0.12 (abc)', commit: 'abc', builtAt: 't' })).toEqual({
      versionCode: 12, versionName: '1.0.12 (abc)', commit: 'abc', size: 9, sha256: createHash('sha256').update(bytes).digest('hex'), builtAt: 't',
    });
  });
});

describe('appReleaseRouter', () => {
  const publish = (dir, { name = 'staff', bytes = Buffer.from('fake apk'), size } = {}) => {
    writeFileSync(join(dir, `${name}.apk`), bytes);
    writeFileSync(join(dir, 'version.json'), JSON.stringify({ ...releaseInfo({ bytes, versionCode: 7, versionName: '1.0.7 (abc1234)', commit: 'x', builtAt: '2026-12-18T00:00:00Z' }), ...(size ? { size } : {}) }));
  };
  const app = (opts, user = { id: 1 }) => {
    const a = express();
    a.use((req, res, next) => { req.user = user; next(); });
    a.use('/api/app', appReleaseRouter(opts));
    return a;
  };

  it('answers the build and the newest app', async () => {
    const dir = tmp(); publish(dir);
    const res = await request(app({ dir, build: 'abc1234' })).get('/api/app/version');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ build: 'abc1234', android: { versionCode: 7, versionName: '1.0.7 (abc1234)', size: 8, sha256: expect.stringMatching(/^[0-9a-f]{64}$/), builtAt: '2026-12-18T00:00:00Z' } });
    expect(res.body.android.path).toBeUndefined();
  });

  it('sends the APK with its version in the name', async () => {
    const dir = tmp(); publish(dir);
    const res = await request(app({ dir })).get('/api/app/download').buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(res.headers['content-disposition']).toBe('attachment; filename="staff-7.apk"');
    expect(res.body.toString()).toBe('fake apk');
  });

  it('offers nothing for a missing, half-copied or ambiguous APK', async () => {
    const empty = tmp();
    expect((await request(app({ dir: empty })).get('/api/app/version')).body).toEqual({ build: '', android: null });
    expect((await request(app({ dir: empty })).get('/api/app/download')).status).toBe(404);
    const half = tmp(); publish(half, { size: 999 });
    expect(readAppRelease(half)).toBeNull();
    const two = tmp(); publish(two); writeFileSync(join(two, 'other.apk'), 'x');
    expect(readAppRelease(two)).toBeNull();
    expect(readAppRelease(two, { name: 'staff' })?.versionCode).toBe(7);
    writeFileSync(join(two, 'version.json'), '{"versionCode":"7"}');
    expect(readAppRelease(two, { name: 'staff' })).toBeNull();
  });

  it('never shows a build that is not a commit id', () => {
    const dir = tmp(); publish(dir);
    expect(appVersionInfo({ dir, build: 'dev; rm' }).build).toBe('');
  });

  it('refuses people who are not signed in, even mounted without requireAuth', async () => {
    const dir = tmp(); publish(dir);
    expect((await request(app({ dir }, null)).get('/api/app/version')).status).toBe(401);
    expect((await request(app({ dir }, null)).get('/api/app/download')).status).toBe(401);
    expect(() => appReleaseRouter({})).toThrow(/needs dir/);
  });
});
