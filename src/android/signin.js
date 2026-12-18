/*
 * Google sign-in in the Android app (BLK-100, from Postbox WM-078). Google refuses sign-in inside
 * an app's web view, so it runs in a Chrome tab (Capacitor's Browser plugin) and comes back to
 * <app id>://login with a ticket that only this web view can use (createAuth's google.app).
 */
import { isNativeApp } from './native.js';

/** The event LoginPage listens for: detail {user} or {error}. Unhandled success reloads the page. */
export const APP_SIGNIN_EVENT = 'mk:app-signin';

/**
 * The fixed words for each way the return can fail. Text from the link is never shown: any page
 * can open <scheme>://login.
 */
export const APP_SIGNIN_ERRORS = {
  access: 'This Google account doesn’t have access.',
  cancelled: 'Google sign-in was cancelled.',
  expired: 'Google sign-in took too long. Please try again.',
  failed: 'Google sign-in didn’t finish. Please try again.',
};

const plugins = (capacitor) => (capacitor ?? globalThis.Capacitor)?.Plugins ?? {};

// True from opening the tab until a return link arrives: closing the tab without one is a cancel.
let waiting = false;
/** How long after the tab closes a return link may still arrive (it closes the tab too). */
export const CANCEL_GRACE_MS = 1500;
const LAUNCH_KEY = 'mk-app-signin-launch';

function announce(detail, win) {
  const ev = new CustomEvent(APP_SIGNIN_EVENT, { detail, cancelable: true });
  return win?.dispatchEvent(ev);
}

/** {ticket} | {error: message} for a <scheme>://login link; null for any other link. */
export function parseAppReturn(url) {
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  if (/^https?:$/.test(u.protocol) || u.host !== 'login') return null;
  const ticket = u.searchParams.get('ticket');
  if (ticket) return { ticket };
  return { error: APP_SIGNIN_ERRORS[u.searchParams.get('error')] || APP_SIGNIN_ERRORS.failed };
}

async function post(url, body, fetchFn) {
  const res = await fetchFn(url, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/**
 * Opens Google's sign-in in a Chrome tab. Throws when the app or server can't. Closing the tab
 * without finishing announces APP_SIGNIN_ERRORS.cancelled.
 */
export async function startAppGoogleSignIn({ apiBase = '/api/auth', capacitor, fetch: fetchFn = globalThis.fetch, win = globalThis.window } = {}) {
  const browser = plugins(capacitor).Browser;
  if (!isNativeApp(capacitor) || !browser) throw new Error('Google sign-in in the app needs a newer copy of the app.');
  const { url } = await post(`${apiBase}/google/app/start`, {}, fetchFn);
  waiting = true;
  let handle = null;
  if (browser.addListener) {
    handle = browser.addListener('browserFinished', () => {
      Promise.resolve(handle).then((h) => h?.remove?.()).catch(() => {});
      setTimeout(() => {
        if (!waiting) return;
        waiting = false;
        announce({ error: APP_SIGNIN_ERRORS.cancelled }, win);
      }, CANCEL_GRACE_MS);
    });
  }
  await browser.open({ url });
}

/**
 * Finishes a sign-in from the link Chrome opened the app with: closes the tab, redeems the ticket and
 * announces {user} or {error} with APP_SIGNIN_EVENT. Other links are ignored. -> the detail | null
 */
export async function finishAppSignIn(url, { apiBase = '/api/auth', capacitor, fetch: fetchFn = globalThis.fetch, win = globalThis.window } = {}) {
  const r = parseAppReturn(url);
  if (!r) return null;
  waiting = false;
  // On Android the tab is already gone: the app is singleTask, so opening it clears the tab off the
  // top (Browser.close is iOS/web only). Kept for safety; a refusal is fine.
  try { await plugins(capacitor).Browser?.close?.(); } catch { /* Chrome already closed the tab */ }
  let detail;
  if (r.error) detail = { error: r.error };
  else {
    try { detail = { user: (await post(`${apiBase}/google/app/redeem`, { ticket: r.ticket }, fetchFn)).user }; } catch (e) { detail = { error: e.message }; }
  }
  // No login page handled it (e.g. the app restarted on another screen): reload signed in.
  if (announce(detail, win) && detail.user) win.location?.reload?.();
  return detail;
}

/** Listens for the return link, including the one that started the app. Returns stop(). */
export function initAppSignIn({ apiBase = '/api/auth', capacitor, fetch: fetchFn, win } = {}) {
  const app = plugins(capacitor).App;
  if (!isNativeApp(capacitor) || !app?.addListener) return () => {};
  const opts = { apiBase, capacitor, fetch: fetchFn, win };
  // The link that started the app comes back when Android relaunches it from Recents: use it once.
  Promise.resolve(app.getLaunchUrl?.()).then((l) => {
    if (!l?.url || !parseAppReturn(l.url)) return;
    let store = null;
    try { store = (win ?? globalThis.window)?.localStorage ?? null; } catch { store = null; }
    if (store?.getItem(LAUNCH_KEY) === l.url) return;
    try { store?.setItem(LAUNCH_KEY, l.url); } catch { /* private mode: handle it anyway */ }
    void finishAppSignIn(l.url, opts);
  }).catch(() => {});
  const handle = app.addListener('appUrlOpen', ({ url }) => { void finishAppSignIn(url, opts); });
  return () => { Promise.resolve(handle).then((h) => h?.remove?.()).catch(() => {}); };
}

/** Sign-in may use the Chrome tab: inside the app, and the server offers it. */
export const canAppGoogleSignIn = (config, capacitor) => !!config?.googleApp && isNativeApp(capacitor) && !!plugins(capacitor).Browser;
