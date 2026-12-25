/*
 * Sharing into the Android app (BLK-100): photos, files or text another app shares with this one
 * arrive as one event. The app's AppShare plugin (template AppShare.java) copies what was shared
 * into its cache within SHARE_LIMITS; this turns it into File objects. Nothing is uploaded or sent:
 * the app decides what to do (Postbox opens a new compose with them).
 */
import { isNativeApp } from './native.js';

/** What AppShare.java accepts per share; the rest is counted in `left`. */
export const SHARE_LIMITS = Object.freeze({ files: 10, bytes: 25 * 1024 * 1024, text: 100000 });

const sharePlugin = (capacitor) => (capacitor ?? globalThis.Capacitor)?.Plugins?.AppShare;
/** Bytes per read: big files come in pieces, so a 25 MB share never crosses the bridge at once. */
export const SHARE_CHUNK = 512 * 1024;

const bytesOf = (data) => {
  const bin = atob(data || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

/** One file from the app's cache, piece by piece (AppShare and AppCamera). */
export async function readFile(plugin, { key, name, type, size }) {
  const parts = [];
  let offset = 0;
  const total = Number(size) || 0;
  do {
    const { data } = await plugin.read({ key, offset, length: SHARE_CHUNK });
    const bytes = bytesOf(data);
    parts.push(bytes);
    offset += bytes.length;
    if (!bytes.length) break;
  } while (offset < total);
  if (offset !== total) throw new Error('short read');
  return new File(parts, name || 'shared-file', { type: type || 'application/octet-stream' });
}

/**
 * cb({ text, subject, files: File[], left }) each time something is shared with the app, including
 * the share that started it (kept until a listener asks). left: items not taken (too many, too big,
 * or unreadable). A file that can't be read is counted in left. In a browser: never called.
 * Returns stop().
 */
export function onShared(cb, { capacitor } = {}) {
  const plugin = sharePlugin(capacitor);
  if (!isNativeApp(capacitor) || !plugin?.addListener) return () => {};
  const seen = new Set();
  let live = true;
  const take = async (share) => {
    if (!share?.id || seen.has(share.id) || !live) return;
    seen.add(share.id);
    const files = [];
    let left = Number(share.left) || 0;
    for (const f of share.files || []) {
      if (!live) break;
      try { files.push(await readFile(plugin, f)); } catch { left++; }
    }
    // Stopped meanwhile (a screen that unmounted): leave the share for the next listener.
    if (!live) { seen.delete(share.id); return; }
    try { cb({ text: share.text || '', subject: share.subject || '', files, left }); } finally {
      // Its copies go only once someone had it.
      Promise.resolve(plugin.done?.({ id: share.id })).catch(() => {});
    }
  };
  const handle = plugin.addListener('shared', (share) => { void take(share); });
  Promise.resolve(plugin.take?.()).then((r) => take(r?.share)).catch(() => {});
  return () => { live = false; Promise.resolve(handle).then((h) => h?.remove?.()).catch(() => {}); };
}
