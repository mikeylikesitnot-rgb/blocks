/*
 * The site inside its Android app (BLK-097, promoted from Postbox WM-078). Everything here is a
 * no-op in a normal browser. It talks to the bridge Capacitor injects into the page
 * (window.Capacitor), so the site needs no @capacitor packages in its bundle; tests pass a fake.
 */

import { initAppSignIn } from './signin.js';

const cap = (capacitor) => capacitor ?? globalThis.Capacitor;
const appPlugin = (capacitor) => cap(capacitor)?.Plugins?.App;

/** True inside the Android app, false in a browser. */
export function isNativeApp(capacitor) {
  try { return !!cap(capacitor)?.isNativePlatform?.(); } catch { return false; }
}

/** The installed app's version: code to compare, name to show. Null in a browser or on failure. */
export async function installedApp(capacitor) {
  if (!isNativeApp(capacitor)) return null;
  try {
    const info = await appPlugin(capacitor).getInfo();
    const code = Number.parseInt(info.build, 10);
    return Number.isFinite(code) ? { code, name: String(info.version ?? '') } : null;
  } catch {
    return null;
  }
}

/**
 * What the Android back button does next, most specific first:
 *   1. an open menu ([role=menu]) gets Escape;
 *   2. the top modal ([role=dialog][aria-modal=true], Blocks' Modal) gets Escape;
 *   3. the app's own steps, in order: { selector, action: 'click' | 'escape' } (a drawer's
 *      scrim, a "Back to list" button);
 *   4. canGoBack(history.state) true: history.back();
 *   5. otherwise the app goes to the background and keeps its place.
 * Returns { kind: 'click' | 'escape', target } | { kind: 'history' } | { kind: 'leave' }.
 */
export function backStep({ root = globalThis.document, steps = [], canGoBack = () => false, state = globalThis.history?.state } = {}) {
  const one = (selector) => root?.querySelector?.(selector) ?? null;
  const menu = one('[role=menu]');
  if (menu) return { kind: 'escape', target: menu };
  const dialogs = root?.querySelectorAll?.('[role=dialog][aria-modal=true]') ?? [];
  if (dialogs.length) return { kind: 'escape', target: dialogs[dialogs.length - 1] };
  for (const s of steps) {
    const target = s && s.selector ? one(s.selector) : null;
    if (target) return { kind: s.action === 'escape' ? 'escape' : 'click', target };
  }
  let back = false;
  try { back = !!canGoBack(state); } catch { back = false; }
  return back ? { kind: 'history' } : { kind: 'leave' };
}

/** Carries out a backStep. */
export function runBackStep(step, { capacitor, history = globalThis.history } = {}) {
  switch (step?.kind) {
    case 'click': step.target.click(); return;
    case 'escape': step.target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); return;
    case 'history': history.back(); return;
    case 'leave': Promise.resolve(appPlugin(capacitor)?.minimizeApp?.()).catch(() => {}); return;
    default:
  }
}

/** Reads a blob: or data: link and hands its bytes to the app's download port (Downloads.java). */
export async function saveBlobLink(link, port, { fetch = globalThis.fetch } = {}) {
  try {
    const blob = await (await fetch(link.href)).blob();
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    port.postMessage(JSON.stringify({ data, name: link.download || 'download', type: blob.type }));
  } catch (e) {
    port.postMessage(JSON.stringify({ error: e?.message || String(e) }));
  }
}

/**
 * Call once at startup. In the app: marks <html data-native-app="android">, wires the back button
 * (backStep with your steps and canGoBack) and sends <a download> blob:/data: links to the app's
 * Downloads folder with their real names (a web view can't save them), and finishes Google sign-in
 * when Chrome hands it back (authBase: createAuth's router; signIn false to leave it out). In a
 * browser: does nothing. Returns stop().
 */
export function initAndroidApp({ steps = [], canGoBack, capacitor, authBase = '/api/auth', signIn = true, doc = globalThis.document, win = globalThis.window } = {}) {
  if (!isNativeApp(capacitor) || !doc) return () => {};
  doc.documentElement.dataset.nativeApp = 'android';
  const stops = [];
  const port = win?.AppDownloads;
  if (port) {
    const onClick = (e) => {
      const link = e.target?.closest?.('a[download]');
      if (!link || !/^(blob|data):/.test(link.href)) return;
      e.preventDefault();
      void saveBlobLink(link, port);
    };
    doc.addEventListener('click', onClick, true);
    stops.push(() => doc.removeEventListener('click', onClick, true));
  }
  if (signIn) stops.push(initAppSignIn({ apiBase: authBase, capacitor, win }));
  const app = appPlugin(capacitor);
  if (app?.addListener) {
    const handle = app.addListener('backButton', () => {
      runBackStep(backStep({ root: doc, steps, canGoBack, state: win?.history?.state }), { capacitor, history: win?.history });
    });
    stops.push(() => { Promise.resolve(handle).then((h) => h?.remove?.()).catch(() => {}); });
  }
  return () => stops.forEach((s) => s());
}
