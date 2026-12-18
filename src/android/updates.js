/*
 * Which update, if any, to offer (BLK-097, promoted from Postbox WM-111). The server answers
 * { build, android } (appReleaseRouter's GET /version); the page compares it with the build it
 * was served with and, inside the Android app, the installed version code.
 */

/** Opening the app always checks; coming back to it checks at most this often. */
export const CHECK_EVERY = 60 * 60 * 1000;

export const UPDATE_LATER_KEY = 'mk-app-update-later';

export function dueForCheck(last, now, force = false, every = CHECK_EVERY) {
  return force || last == null || now - last >= every;
}

/**
 * A newer Android app comes first: installing it also loads the newest site. The website offer
 * needs both builds known, so dev servers never show it. "Later" hides that one version.
 * -> { kind: 'app', release, installed } | { kind: 'web', build } | null
 */
export function pickUpdate(info, installedCode, pageBuild, dismissed = {}) {
  if (!info || typeof info !== 'object') return null;
  const app = info.android;
  if (installedCode != null && app && Number.isInteger(app.versionCode)
    && app.versionCode > installedCode && dismissed.app !== app.versionCode) {
    return { kind: 'app', release: app, installed: installedCode };
  }
  if (pageBuild && info.build && info.build !== pageBuild && dismissed.web !== info.build) {
    return { kind: 'web', build: info.build };
  }
  return null;
}

export function readDismissed(key = UPDATE_LATER_KEY, storage = globalThis.localStorage) {
  try {
    const v = JSON.parse(storage?.getItem(key) ?? '{}');
    if (!v || typeof v !== 'object') return {};
    return {
      app: typeof v.app === 'number' ? v.app : undefined,
      web: typeof v.web === 'string' ? v.web : undefined,
    };
  } catch {
    return {};
  }
}

export function saveDismissed(d, key = UPDATE_LATER_KEY, storage = globalThis.localStorage) {
  try { storage?.setItem(key, JSON.stringify(d)); } catch { /* private mode: Later lasts until reload */ }
}

/** "6.1 MB · Dec 16" for a Settings row about the app. */
export function releaseLine(r) {
  if (!r) return '';
  const mb = `${(r.size / 1e6).toFixed(1)} MB`;
  const date = r.builtAt ? new Date(r.builtAt) : null;
  return date && !Number.isNaN(date.getTime())
    ? `${mb} · ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}`
    : mb;
}
