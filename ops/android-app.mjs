#!/usr/bin/env node
/*
 * Android app for a web app (BLK-097): a sideloaded Capacitor app that opens the live site,
 * with downloads, the camera in file pickers, the back button and update offers.
 * Promoted from Postbox (webmail WM-078, WM-111). Why it works this way: docs/decisions/android.md.
 *
 *   node node_modules/@mn/blocks/ops/android-app.mjs setup --id com.example.app --name "Example" --url https://app.example.com
 *   node node_modules/@mn/blocks/ops/android-app.mjs build [--if-available] [--url http://localhost:5173]
 *   node node_modules/@mn/blocks/ops/android-app.mjs install
 *   A second app in one repo: give it a folder with its own package.json (the Capacitor packages listed, installed at the
 *   repo's root) and run setup and build with --dir <folder> --out dist/app/<name> --own-version.
 *
 * setup (once, in the app's folder): writes capacitor.config.json and android-offline/, runs
 *   `npx cap add android`, lays the kit's files over Capacitor's project and adds the
 *   build:android and android:install scripts. Refuses when android/ or a Capacitor config exists.
 * build: signed release APK in dist/app/<name>.apk plus dist/app/version.json (what
 *   appReleaseRouter serves). The version code is the commit count. The signing key lives in
 *   ~/.<name>-android/ (made on the first build; back it up). --if-available exits 0 with a note
 *   when Java, the Android SDK or the key is missing, so `npm run build` works anywhere.
 *   --url points a test build at another server (the config and the Android project are put back
 *   after it; http:// gets the cleartext permission only in that APK); it is written as
 *   dist/app/<name>-test.apk with no version.json, so a deploy never offers it.
 *   --out puts the APK and version.json in another folder (from where you run it).
 *   --own-version counts only commits that touched the app's own folder, so a deploy that didn't
 *   change the app offers no update. Never switch an installed app to it: its number would go down.
 * install: `adb install -r` the built APK on the phone plugged in over USB.
 *
 * <name> is the last part of the app id (com.dfwtechies.postbox -> postbox).
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const TEMPLATE_DIR = join(HERE, 'android', 'template');
export const CONFIG_FILE = 'capacitor.config.json';
export const OFFLINE_DIR = 'android-offline';
/** The Capacitor packages the app needs to build the APK (dev dependencies: the site never imports them). */
// browser: the Chrome tab Google sign-in runs in (BLK-100).
export const CAPACITOR_PACKAGES = ['@capacitor/cli', '@capacitor/android', '@capacitor/core', '@capacitor/app', '@capacitor/browser'];

// ---- pure helpers (tested) ---------------------------------------------------

/** The short name used for the key folder, the APK file and the key alias: the id's last part. */
export function slugOf(appId) {
  return String(appId).split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Problems with setup's options, as plain sentences; empty when they are fine. */
export function checkSetupOptions({ id, name, url } = {}) {
  const problems = [];
  if (!id || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(id)) {
    problems.push('--id must be a lowercase app id like com.example.app (letters, digits, _ and dots).');
  }
  if (!name || !String(name).trim() || /[<>&"\\]/.test(name) || String(name).length > 40) {
    problems.push('--name must be the app\'s name as it shows under the icon (1-40 characters, no < > & " or \\).');
  }
  let u = null;
  try { u = new URL(url); } catch { /* reported below */ }
  const local = u && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if (!u || !(u.protocol === 'https:' || local) || u.username || u.password || u.search || u.hash) {
    problems.push('--url must be the live site\'s https:// address (http:// only for localhost), with no query or #.');
  }
  return problems;
}

/** The site's origin plus path, without a trailing slash: what Capacitor's server.url wants. */
export function normalUrl(url) {
  const u = new URL(url);
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

/** The Capacitor config setup writes. */
export function capacitorConfig({ id, name, url }) {
  const server = normalUrl(url);
  return {
    appId: id,
    appName: name,
    webDir: OFFLINE_DIR,
    server: { url: server, cleartext: server.startsWith('http://') },
    // Capacitor keeps only this server in the app; links to other sites open in Chrome.
    // resolveServiceWorkerRequests: a service worker's requests would skip MainActivity's guard on Capacitor's file routes.
    android: { allowMixedContent: false, resolveServiceWorkerRequests: false },
    // They'd let any page of the app send the web view's cookies anywhere (docs/decisions/android.md).
    plugins: { CapacitorHttp: { disabled: true }, CapacitorCookies: { disabled: true } },
  };
}

/** Replaces the template's placeholders. */
export function renderTemplate(text, { id, name, url }) {
  return String(text)
    .replaceAll('__APP_ID__', id)
    .replaceAll('__APP_SLUG__', slugOf(id))
    .replaceAll('__APP_NAME__', name)
    .replaceAll('__APP_URL__', normalUrl(url));
}

/** Every template file as [path in template, path in the app], the package folder filled in. */
export function templateFiles({ id }, dir = TEMPLATE_DIR) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const rel = relative(dir, p).split('\\').join('/');
        const target = rel.startsWith('offline/')
          ? `${OFFLINE_DIR}/${rel.slice('offline/'.length)}`
          : `android/${rel.replace('__PACKAGE_PATH__', id.split('.').join('/'))}`;
        out.push([p, target]);
      }
    }
  };
  walk(dir);
  return out.sort((a, b) => a[1].localeCompare(b[1]));
}

/** What a test build changes in the synced config: another server, cleartext only for http://. */
export function withServerUrl(config, url) {
  const server = normalUrl(url);
  return { ...config, server: { ...(config.server || {}), url: server, cleartext: server.startsWith('http://') } };
}

/**
 * Syncs and builds with the config pointed at a test server, then puts the config and the
 * Android project back. Capacitor writes the cleartext permission into the project during sync,
 * so a server set after sync opens as ERR_CLEARTEXT_NOT_PERMITTED over http://.
 */
export function syncForTestServer({ root, url, sync, build }) {
  const configPath = join(root, CONFIG_FILE);
  const original = readFileSync(configPath, 'utf8');
  writeFileSync(configPath, JSON.stringify(withServerUrl(JSON.parse(original), url), null, 2) + '\n');
  try {
    sync();
    build();
  } finally {
    writeFileSync(configPath, original);
    sync();
  }
}

/** dist/app/version.json: what appReleaseRouter offers and the app compares with. */
export function releaseInfo({ bytes, versionCode, versionName, commit, builtAt = new Date().toISOString() }) {
  return {
    versionCode: Number(versionCode),
    versionName,
    commit,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    builtAt,
  };
}

/**
 * The version code of an app that shares its repo: commits that touched its folder (`read` runs git
 * there). --full-history keeps the count from ever going down when a branch is merged. At least 1.
 */
export function ownVersionCode(read) {
  return String(Math.max(1, Number(read('git', ['rev-list', '--count', '--full-history', 'HEAD', '--', '.'])) || 0));
}

/** The scripts setup adds to package.json (existing ones are kept). */
export function packageScripts(scripts = {}) {
  const kit = 'node node_modules/@mn/blocks/ops/android-app.mjs';
  return {
    ...scripts,
    'build:android': scripts['build:android'] || `${kit} build`,
    'android:install': scripts['android:install'] || `${kit} install`,
  };
}

// ---- setup -------------------------------------------------------------------

const WIN = process.platform === 'win32';
/** Windows runs npx.cmd and gradlew.bat only through a shell (Node refuses .cmd/.bat without one). */
const exec = (cmd, args, opts) => execFileSync(WIN && cmd === 'npx' ? 'npx.cmd' : cmd, args, { ...opts, shell: WIN && /^(npx|gradlew\.bat)$/.test(cmd) });
const defaultRun = (cmd, args, cwd, env) => exec(cmd, args, { cwd, env: env || process.env, stdio: 'inherit' });

/**
 * Makes android/ in an app. `cap: false` skips the dependency check and `npx cap add android`
 * (tests); `run` replaces the command runner. Returns the files written, relative to dir.
 */
/** The manifest without the share targets (setup --no-share): the app stays out of Android's share sheet. */
export const withoutShare = (manifest) => String(manifest).replace(/\n[ \t]*<!-- share:start[\s\S]*?<!-- share:end -->\n/, '\n');

export function setupAndroid({ dir = process.cwd(), id, name, url, cap = true, share = true, run = defaultRun, log = console.log } = {}) {
  const problems = checkSetupOptions({ id, name, url });
  if (problems.length) throw new Error(problems.join('\n'));
  const root = resolve(dir);
  const pkgFile = join(root, 'package.json');
  if (!existsSync(pkgFile)) throw new Error(`No package.json in ${root}: run setup in the app's folder.`);
  if (existsSync(join(root, 'android'))) throw new Error('android/ already exists. setup only makes a new one; change that project by hand.');
  const configs = ['capacitor.config.json', 'capacitor.config.ts', 'capacitor.config.js'].filter((f) => existsSync(join(root, f)));
  if (configs.length) throw new Error(`${configs[0]} already exists. Remove it, or change that project by hand.`);
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  if (cap) {
    const have = { ...pkg.dependencies, ...pkg.devDependencies };
    const missing = CAPACITOR_PACKAGES.filter((p) => !have[p]);
    if (missing.length) throw new Error(`Install Capacitor first: npm install -D ${missing.join(' ')}`);
  }

  const vars = { id, name, url };
  const written = [];
  const put = (rel, text) => {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
    written.push(rel);
  };
  put(CONFIG_FILE, JSON.stringify(capacitorConfig(vars), null, 2) + '\n');
  const files = templateFiles(vars);
  // Capacitor needs a page to bundle before `cap add`; the kit's offline page is it.
  for (const [from, to] of files.filter(([, t]) => t.startsWith(`${OFFLINE_DIR}/`))) put(to, renderTemplate(readFileSync(from, 'utf8'), vars));
  if (cap) {
    try {
      run('npx', ['cap', 'add', 'android'], root);
    } catch (e) {
      // Undo what setup wrote, so it can simply be run again.
      for (const p of [CONFIG_FILE, OFFLINE_DIR, 'android']) rmSync(join(root, p), { recursive: true, force: true });
      throw new Error(`npx cap add android failed (${e.message.split('\n')[0]}). Nothing was kept; fix that and run setup again.`);
    }
  }
  for (const [from, to] of files.filter(([, t]) => t.startsWith('android/'))) {
    const text = renderTemplate(readFileSync(from, 'utf8'), vars);
    put(to, !share && to.endsWith('AndroidManifest.xml') ? withoutShare(text) : text);
  }
  // Firebase's app config (alerts) is copied in by build from the key folder; never commit it.
  const ignore = join(root, 'android', 'app', '.gitignore');
  const ignored = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  if (!ignored.split('\n').includes('google-services.json')) {
    put('android/app/.gitignore', `${ignored}${ignored && !ignored.endsWith('\n') ? '\n' : ''}google-services.json\n`);
  }
  pkg.scripts = packageScripts(pkg.scripts);
  put('package.json', JSON.stringify(pkg, null, 2) + '\n');

  const slug = slugOf(id);
  log(`\n${name} for Android is set up (${id}, opens ${normalUrl(url)}).`);
  log('Next:');
  log(`  1. npm run build:android   -> dist/app/${slug}.apk (first build makes the signing key in ~/.${slug}-android/; back it up)`);
  log('  2. Add `&& npm run build:android -- --if-available` to the end of your build script.');
  log('  3. Serve dist/app with appReleaseRouter from @mn/blocks/server/app-release, and show <AppUpdateBar> from @mn/blocks/android.');
  log('  4. Call initAndroidApp() once at startup (back button, blob downloads).');
  return written;
}

// ---- build -------------------------------------------------------------------

/** Where Java and the SDK usually are: Homebrew on the Mac, Android Studio on Windows; the environment wins. */
export function toolEnv(env = process.env, platform = process.platform) {
  const win = platform === 'win32';
  return {
    ...env,
    ANDROID_HOME: env.ANDROID_HOME || (win ? join(env.LOCALAPPDATA || '', 'Android', 'Sdk') : '/opt/homebrew/share/android-commandlinetools'),
    JAVA_HOME: env.JAVA_HOME || (win ? 'C:\\Program Files\\Android\\Android Studio\\jbr' : '/opt/homebrew/opt/openjdk@21'),
  };
}

/** A release is <name>.apk with version.json; a --url test build is <name>-test.apk with none, so it can't be published by mistake. */
export function outputName(slug, test = false) {
  return test ? `${slug}-test.apk` : `${slug}.apk`;
}

export function readConfig(root) {
  const file = join(root, CONFIG_FILE);
  if (!existsSync(file)) throw new Error(`No ${CONFIG_FILE} in ${root}: run setup first.`);
  const config = JSON.parse(readFileSync(file, 'utf8'));
  if (!config.appId || !config.server?.url) throw new Error(`${CONFIG_FILE} needs appId and server.url.`);
  return config;
}

function buildAndroid({ dir = process.cwd(), ifAvailable = false, url = null, out = null, ownVersion = false, log = console.log } = {}) {
  const root = resolve(dir);
  const config = readConfig(root);
  const slug = slugOf(config.appId);
  const keyDir = join(homedir(), `.${slug}-android`);
  const keyProperties = join(keyDir, 'keystore.properties');
  const env = toolEnv();
  const run = (cmd, args, cwd = root) => exec(cmd, args, { cwd, env, stdio: 'inherit' });
  const read = (cmd, args) => exec(cmd, args, { cwd: root, env, encoding: 'utf8' }).trim();
  const skip = (why) => {
    if (ifAvailable) { log(`Skipping the Android app: ${why}`); return true; }
    throw new Error(why);
  };

  for (const [k, p] of [['JAVA_HOME', env.JAVA_HOME], ['ANDROID_HOME', env.ANDROID_HOME]]) {
    if (!existsSync(p)) return skip(`${k} not found at ${p} (Homebrew: openjdk@21 and android-commandlinetools; see docs/decisions/android.md in Blocks).`);
  }
  if (!existsSync(join(root, 'android'))) return skip('no android/ folder: run setup first.');
  if (ifAvailable && !existsSync(keyProperties)) {
    return skip(`no signing key in ${keyDir}. Copy that folder from the computer that has it, or run npm run build:android to make the first one.`);
  }

  if (!existsSync(keyProperties)) {
    mkdirSync(keyDir, { mode: 0o700, recursive: true });
    const password = randomBytes(24).toString('base64url');
    run(join(env.JAVA_HOME, 'bin', 'keytool'), [
      '-genkeypair', '-noprompt', '-keystore', join(keyDir, `${slug}.jks`), '-alias', slug,
      '-keyalg', 'RSA', '-keysize', '4096', '-validity', '10000',
      '-storepass', password, '-keypass', password, '-dname', `CN=${config.appName || slug}`,
    ]);
    writeFileSync(keyProperties, `storeFile=${slug}.jks\nstorePassword=${password}\nkeyAlias=${slug}\nkeyPassword=${password}\n`, { mode: 0o600 });
    chmodSync(join(keyDir, `${slug}.jks`), 0o600);
    log(`\nMade a signing key in ${keyDir}. Back that folder up: without it a new APK can't update installed copies.\n`);
  }
  writeFileSync(join(root, 'android', 'local.properties'), `sdk.dir=${env.ANDROID_HOME}\n`);

  // Firebase's app config for alerts, kept with the signing key, never in git.
  const services = join(keyDir, 'google-services.json');
  const servicesInApp = join(root, 'android', 'app', 'google-services.json');
  if (existsSync(services)) copyFileSync(services, servicesInApp);
  else if (existsSync(servicesInApp)) rmSync(servicesInApp);

  const versionCode = ownVersion ? ownVersionCode(read) : read('git', ['rev-list', '--count', 'HEAD']);
  const versionName = `1.0.${versionCode} (${read('git', ['rev-parse', '--short', 'HEAD'])})`;
  const assemble = () => run(WIN ? 'gradlew.bat' : './gradlew', [
    'assembleRelease', '--quiet', `-PappVersionCode=${versionCode}`, `-PappVersionName=${versionName}`,
  ], join(root, 'android'));

  const sync = () => run('npx', ['cap', 'sync', 'android']);
  if (url) {
    syncForTestServer({ root, url, sync, build: assemble });
    log(`Test build: opens ${normalUrl(url)}.`);
  } else {
    sync();
    assemble();
  }

  const outDir = out ? resolve(out) : join(root, 'dist', 'app');
  const apk = join(outDir, outputName(slug, !!url));
  mkdirSync(outDir, { recursive: true });
  copyFileSync(join(root, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), apk);
  if (!url) {
    const info = releaseInfo({ bytes: readFileSync(apk), versionCode, versionName, commit: read('git', ['rev-parse', 'HEAD']) });
    writeFileSync(join(outDir, 'version.json'), JSON.stringify(info, null, 2) + '\n');
  }
  log(`\n${config.appName || slug} ${versionName}: ${apk} (${(statSync(apk).size / 1e6).toFixed(1)} MB)`);
  return true;
}

function installAndroid({ dir = process.cwd(), out = null } = {}) {
  const root = resolve(dir);
  const apk = join(out ? resolve(out) : join(root, 'dist', 'app'), `${slugOf(readConfig(root).appId)}.apk`);
  if (!existsSync(apk)) throw new Error(`No ${relative(root, apk)}: run npm run build:android first.`);
  exec('adb', ['install', '-r', apk], { stdio: 'inherit' });
}

// ---- command line ------------------------------------------------------------

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    if (['if-available', 'no-cap', 'no-share', 'own-version'].includes(key)) out[key] = true;
    else out[key] = argv[++i];
  }
  return out;
}

const USAGE = `Usage:
  android-app.mjs setup --id com.example.app --name "Example" --url https://app.example.com [--no-share] [--dir .]
  android-app.mjs build [--if-available] [--url http://localhost:5173] [--dir .] [--out dist/app] [--own-version]
  android-app.mjs install [--dir .] [--out dist/app]`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const a = args(process.argv.slice(2));
  try {
    const cmd = a._[0];
    if (cmd === 'setup') setupAndroid({ dir: a.dir, id: a.id, name: a.name, url: a.url, cap: !a['no-cap'], share: !a['no-share'] });
    else if (cmd === 'build') buildAndroid({ dir: a.dir, ifAvailable: !!a['if-available'], url: a.url || null, out: a.out || null, ownVersion: !!a['own-version'] });
    else if (cmd === 'install') installAndroid({ dir: a.dir, out: a.out || null });
    else { console.log(USAGE); process.exit(cmd ? 1 : 0); }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
