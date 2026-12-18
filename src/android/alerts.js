/*
 * Alerts on this phone (BLK-098, from Postbox WM-079). Talks to the app's AppAlerts plugin through
 * the bridge Capacitor injects (no @capacitor packages), and to pushRouter through pushClient.
 * Everything is a no-op in a browser.
 */
import { isNativeApp } from './native.js';

const pluginOf = (capacitor) => (capacitor ?? globalThis.Capacitor)?.Plugins?.AppAlerts ?? null;

/**
 * Talks to pushRouter (@mn/blocks/server/push). enableAlerts and PhoneAlerts take any object with
 * these methods, so a test or the demo can pass a fake. A failed call throws an Error with .status.
 */
export function pushClient(apiBase = '/api/push', { fetch: fetchFn, headers = {} } = {}) {
  const base = String(apiBase).replace(/\/$/, '');
  const call = async (method, path, body) => {
    const res = await (fetchFn || globalThis.fetch)(`${base}${path}`, {
      method,
      credentials: 'include',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status });
    return data;
  };
  let actionPath = `${base}/action`;
  try { actionPath = new URL(actionPath, 'http://x').pathname; } catch { /* keep */ }
  return {
    actionPath,
    register: (body) => call('POST', '/devices', body),
    list: () => call('GET', '/devices'),
    update: (id, prefs) => call('PATCH', `/devices/${encodeURIComponent(id)}`, { prefs }),
    remove: (id) => call('DELETE', `/devices/${encodeURIComponent(id)}`),
  };
}

/**
 * This phone's alerts. In a browser: {native: false}. In the app: {native, available (this build
 * has Firebase), allowed (Android lets it show alerts), on, device, user, tokenChanged}.
 */
export async function alertsStatus({ capacitor } = {}) {
  if (!isNativeApp(capacitor)) return { native: false, available: false, on: false };
  const plugin = pluginOf(capacitor);
  if (!plugin) return { native: true, available: false, on: false };
  try {
    const s = await plugin.status();
    return { native: true, ...s, on: !!s.device };
  } catch {
    return { native: true, available: false, on: false };
  }
}

/** Tells the app its notification types: [{id, name, description}]; each gets its own sound. */
export async function setAlertChannels(channels = [], { capacitor } = {}) {
  const plugin = pluginOf(capacitor);
  if (!isNativeApp(capacitor) || !plugin) return;
  await plugin.setChannels({ channels: channels.map(({ id, name, description }) => ({ id, name: name || id, description: description || '' })) });
}

/**
 * Switches alerts on for this phone: asks Android's permission once (prompt), signs the phone up
 * with the server and remembers who it is for. Throws with .code 'blocked' (notifications off in
 * Android) or 'unavailable' (this build has no Firebase). Returns the phone's id.
 */
export async function enableAlerts({ client, user, channels, prefs, actionPath, prompt = true, capacitor } = {}) {
  const plugin = pluginOf(capacitor);
  if (!isNativeApp(capacitor) || !plugin) throw Object.assign(new Error('Alerts work in the Android app.'), { code: 'unavailable' });
  if (!client) throw new Error('enableAlerts needs a client (pushClient)');
  if (channels) await setAlertChannels(channels, { capacitor });
  const before = await plugin.status().catch(() => ({}));
  let phone;
  try {
    phone = await plugin.enable({ prompt });
  } catch (e) {
    throw Object.assign(new Error(e?.message || 'Alerts could not be switched on.'), { code: e?.code });
  }
  const { id } = await client.register({ token: phone.token, key: phone.key, name: phone.name, replaces: before.device || undefined, ...(prefs !== undefined ? { prefs } : {}) });
  await plugin.saveDevice({ id, user: user == null ? null : String(user), actionPath: actionPath || client.actionPath });
  return id;
}

/**
 * Switches alerts off for this phone. The server forgets it when it can be reached.
 * On sign-out, call this BEFORE the app's logout request: afterwards the server can't be told,
 * and it keeps sending that person's alerts to the phone (which then hides them).
 */
export async function disableAlerts({ client, capacitor } = {}) {
  const plugin = pluginOf(capacitor);
  if (!isNativeApp(capacitor) || !plugin) return;
  const s = await plugin.status().catch(() => ({}));
  if (s.device && client) { try { await client.remove(s.device); } catch { /* offline: the server drops it when Firebase says gone */ } }
  await plugin.saveDevice({ id: null });
}

/**
 * Call when the app opens and after sign-in or sign-out. Signed out: alerts off. A new Firebase
 * token, or someone else signed in: signs the phone up again (no permission prompt).
 * -> 'off' | 'on' | 'browser' | 'error'
 */
export async function refreshAlerts({ client, user, channels, actionPath, capacitor } = {}) {
  if (!isNativeApp(capacitor)) return 'browser';
  try {
    const s = await alertsStatus({ capacitor });
    if (channels && s.available) await setAlertChannels(channels, { capacitor });
    if (!s.on) return 'off';
    // Signed out already: the server can't be reached as them, so only the phone is cleared.
    if (user == null || user === '') { await disableAlerts({ client: null, capacitor }); return 'off'; }
    if (s.tokenChanged || s.user !== String(user)) await enableAlerts({ client, user, actionPath, prompt: false, capacitor });
    return 'on';
  } catch {
    return 'error';
  }
}

/**
 * Calls cb(open, alert) when an alert is tapped; open is what the server put in alert.open (e.g.
 * {path: '/leads/42'}). A tap that started the app is kept until this listens. Returns stop().
 */
export function onAlertOpened(cb, { capacitor } = {}) {
  const plugin = pluginOf(capacitor);
  if (!isNativeApp(capacitor) || !plugin?.addListener) return () => {};
  const handle = plugin.addListener('open', (e) => cb(e?.open || {}, e || {}));
  return () => { Promise.resolve(handle).then((h) => h?.remove?.()).catch(() => {}); };
}

/** Opens Android's notification settings for the app (sounds per type). */
export async function openAlertSettings({ capacitor } = {}) {
  const plugin = pluginOf(capacitor);
  if (isNativeApp(capacitor) && plugin) await plugin.openSettings();
}
