/*
 * Icon shortcuts and home screen widgets (AppActions.java). The app adds them in its own android/
 * folder; a tap arrives here as a name.
 */
import { isNativeApp } from './native.js';

/**
 * cb(name) for each tap on a shortcut or widget, the one that started the app included (kept until a
 * listener asks). Act only on names you know, and never save, send or delete because of one: any app
 * on the phone can send it. In a browser: never called. Returns stop().
 */
export function onAppAction(cb, { capacitor } = {}) {
  const plugin = (capacitor ?? globalThis.Capacitor)?.Plugins?.AppActions;
  if (!isNativeApp(capacitor) || !plugin?.addListener) return () => {};
  let live = true;
  const handle = plugin.addListener('action', (a) => { if (live && typeof a?.name === 'string') cb(a.name); });
  return () => { live = false; Promise.resolve(handle).then((h) => h?.remove?.()).catch(() => {}); };
}
