/*
 * Icon shortcuts and home screen widgets (AppActions.java). The app adds them in its own android/
 * folder; a tap arrives here as a name.
 */
import { isNativeApp } from './native.js';

// The last tap acted on: it can arrive both as an event and from take(), also to a second listener.
let handled;

/**
 * cb(name) for each tap on a shortcut or widget, the one that started the app included (kept until a
 * listener has had it). Listen only once someone is signed in, or the tap acts on the sign-in page. Act only on names you know, and never save, send or delete because of one: any app
 * on the phone can send it. In a browser: never called. Returns stop().
 */
export function onAppAction(cb, { capacitor } = {}) {
  const plugin = (capacitor ?? globalThis.Capacitor)?.Plugins?.AppActions;
  if (!isNativeApp(capacitor) || !plugin?.addListener) return () => {};
  let live = true;
  const take = (a) => {
    if (!live || typeof a?.name !== 'string' || (a.id && a.id === handled)) return;
    handled = a.id;
    Promise.resolve(plugin.done?.({ id: a.id })).catch(() => {});
    cb(a.name);
  };
  const handle = plugin.addListener('action', take);
  Promise.resolve(plugin.take?.()).then((r) => take(r?.action)).catch(() => {});
  return () => { live = false; Promise.resolve(handle).then((h) => h?.remove?.()).catch(() => {}); };
}
