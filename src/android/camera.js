/*
 * A photo from the phone's camera app without a file input (AppCamera.java). A web view opens a file
 * input only on a tap inside the page; a shortcut or widget that means "take a photo" has none.
 */
import { isNativeApp } from './native.js';
import { readFile } from './share.js';

const cameraPlugin = (capacitor) => (capacitor ?? globalThis.Capacitor)?.Plugins?.AppCamera;

/** The app can open the camera by itself (false in a browser, and in an app built before v0.131.0). */
export const canTakePhoto = (capacitor) => isNativeApp(capacitor) && !!cameraPlugin(capacitor)?.take && (capacitor ?? globalThis.Capacitor)?.isPluginAvailable?.('AppCamera') !== false;

const two = (n) => String(n).padStart(2, '0');
const nameFor = (at) => { const d = new Date(at || Date.now()); return `Photo ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}.jpg`; };

async function hand(plugin, photo, cb, more) {
  if (!photo?.key) return null;
  const file = await readFile(plugin, { key: photo.key, name: nameFor(photo.takenAt), type: 'image/jpeg', size: photo.size });
  // Kept by the app until cb has it: a photo that couldn't be saved is offered again by leftPhoto.
  await cb(file, { key: photo.key, ...more });
  Promise.resolve(plugin.done?.({ key: photo.key })).catch(() => {});
  return file;
}

/**
 * Opens the camera app; cb(file, {key}) gets the photo and should save it before it resolves, because
 * the app's own copy goes then. The key is the same if leftPhoto hands this photo over again, so saving
 * under it never makes two. Resolves with the file, or null when the camera was closed. Throws when
 * there is no camera app, and with code "busy" while the camera is already open or waiting for the lock.
 */
export async function takePhoto(cb, { capacitor } = {}) {
  if (!canTakePhoto(capacitor)) throw new Error('This phone has no camera app.');
  const plugin = cameraPlugin(capacitor);
  return hand(plugin, (await plugin.take())?.photo, cb);
}

/**
 * Once at startup: photos the page never saved (Android closed the app behind the camera, or saving failed)
 * go to cb(file, {key, last}) one by one, oldest first; last marks the newest. One that fails again stays for
 * next time and doesn't hold up the others; the first error is thrown at the end. Resolves with the files.
 */
export async function leftPhoto(cb, { capacitor } = {}) {
  if (!canTakePhoto(capacitor)) return [];
  const plugin = cameraPlugin(capacitor);
  const photos = (await plugin.left())?.photos ?? [], files = [], errors = [];
  for (const [i, photo] of photos.entries()) {
    try { files.push(await hand(plugin, photo, cb, { last: i === photos.length - 1 })); } catch (e) { errors.push(e); }
  }
  if (errors.length) throw errors[0];
  return files;
}
