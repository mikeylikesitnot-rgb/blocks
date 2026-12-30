import { useEffect, useRef, useState } from 'react';

/**
 * Pinned tabs for a bottom tab bar (BLK-158): `count` pages someone pins, then one slot for the
 * page they open most that isn't pinned. Pins and visit counts live in this browser's
 * localStorage under `<storageKey>.pins` and `<storageKey>.visits` (default `tabbar`), so each
 * app (its own origin) keeps its own. A private window or a full disk just means nothing is kept.
 *
 *   const { tabs, pins, setPins, reset } = useTabPins({
 *     pages: ['home', 'leads', 'cars', 'tasks'],   // every page value that may be a tab
 *     defaults: ['home', 'leads', 'cars'],         // the pins before anyone picks
 *     fallback: ['tasks'],                         // the picked slot before any visits
 *     current: page,                               // the page on screen; each arrival counts once
 *   });
 *   <BottomTabBar items={tabs.map(toItem)} ... />
 *
 * SidebarLayout's `pinTabs` does this for you from the NavMenu; TabPinSettings is the screen to pick them.
 */

/** Keep only known, distinct pages, topped up from the defaults (then the other pages) to exactly `count`. */
export function cleanPins(raw, { pages = [], defaults = [], count = 3 } = {}) {
  const known = new Set(pages.map(String));
  const list = Array.isArray(raw) ? raw.filter((v) => typeof v === 'string' && known.has(v)) : [];
  const out = [...new Set(list)].slice(0, count);
  for (const d of [...defaults.map(String), ...known]) {
    if (out.length >= count) break;
    if (known.has(d) && !out.includes(d)) out.push(d);
  }
  return out;
}

/** One more visit to `key`; unknown pages leave the counts as they were (the same object). */
export function addVisit(visits, key, now, pages = []) {
  const k = key == null ? '' : String(key);
  if (!pages.map(String).includes(k)) return visits;
  const was = visits[k];
  return { ...visits, [k]: { count: (was?.count ?? 0) + 1, last: now } };
}

/**
 * The picked slot: the most visited page that isn't pinned (the one opened last wins a tie), else
 * the first fallback that isn't pinned, else the first page that isn't pinned. Null when every page is pinned.
 */
export function pickedPage(pins, visits, { pages = [], fallback = [] } = {}) {
  const known = new Set(pages.map(String));
  let best = null;
  for (const [key, v] of Object.entries(visits || {})) {
    if (pins.includes(key) || !known.has(key) || !(v?.count > 0)) continue;
    const b = best ? visits[best] : null;
    if (!b || v.count > b.count || (v.count === b.count && v.last > b.last)) best = key;
  }
  if (best) return best;
  const free = (list) => list.map(String).find((k) => known.has(k) && !pins.includes(k));
  return free(fallback) ?? free(pages) ?? null;
}

/** The tabs in order: the cleaned pins, then the picked page (when there is one). */
export function tabPages(pins, visits, opts = {}) {
  const clean = cleanPins(pins, opts);
  const picked = pickedPage(clean, visits, opts);
  return picked ? [...clean, picked] : clean;
}

/** Event sent when pins are saved, so every bar in this tab picks them up at once (other tabs hear `storage`). */
export const TAB_PINS_EVENT = 'mk-tabpins';

const readJson = (key) => {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
};
const writeJson = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not kept */ }
};

/** The stored pins as saved (not cleaned); null when none are kept. */
export const readTabPins = (storageKey = 'tabbar') => readJson(`${storageKey}.pins`);

/** The stored visit counts: { [page]: { count, last } }. */
export function readTabVisits(storageKey = 'tabbar') {
  const raw = readJson(`${storageKey}.visits`);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

/** Save pins and tell the bars on this page. */
export function saveTabPins(pins, storageKey = 'tabbar') {
  writeJson(`${storageKey}.pins`, pins);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TAB_PINS_EVENT, { detail: { storageKey } }));
}

/**
 * Pins, visits and the resulting tabs for one app. `current` (the page on screen) is counted once
 * per arrival; the picked slot only changes when the page changes. `enabled: false` skips everything
 * (for a Shell without pinTabs) and returns no tabs.
 */
export function useTabPins({ pages = [], defaults = [], fallback = [], count = 3, current, storageKey = 'tabbar', enabled = true } = {}) {
  const [raw, setRaw] = useState(() => (enabled ? readTabPins(storageKey) : null));
  const [visits, setVisits] = useState(() => (enabled ? readTabVisits(storageKey) : {}));

  // New pins from a settings screen (this tab) or from another tab of the app.
  useEffect(() => {
    if (!enabled) return undefined;
    const reload = () => { setRaw(readTabPins(storageKey)); setVisits(readTabVisits(storageKey)); };
    reload();
    const onEvent = (e) => { if (!e.detail || e.detail.storageKey === storageKey) reload(); };
    const onStorage = (e) => { if (e.key === `${storageKey}.pins` || e.key === `${storageKey}.visits`) reload(); };
    window.addEventListener(TAB_PINS_EVENT, onEvent);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(TAB_PINS_EVENT, onEvent); window.removeEventListener('storage', onStorage); };
  }, [enabled, storageKey]);

  // Count each page once per arrival (StrictMode runs effects twice while developing). Every arrival
  // is remembered, pages or not, so coming back from a project or Settings counts again. While the
  // pages are still loading (none yet) the arrival waits for them.
  const pageList = pages.map(String);
  const arrival = current == null ? null : `${storageKey}\u0000${String(current)}`;
  const loading = pageList.length === 0;
  const counted = useRef(null);
  useEffect(() => {
    if (!enabled || counted.current === arrival || (arrival != null && loading)) return;
    counted.current = arrival;
    if (current == null || !pageList.includes(String(current))) return;
    const was = readTabVisits(storageKey);
    const next = addVisit(was, current, Date.now(), pageList);
    if (next !== was) { writeJson(`${storageKey}.visits`, next); setVisits(next); }
  }, [enabled, arrival, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const opts = { pages: pageList, defaults, fallback, count };
  const pins = enabled ? cleanPins(raw, opts) : [];
  const tabs = enabled && pageList.length ? tabPages(pins, visits, opts) : [];
  const setPins = (next) => { const clean = cleanPins(next, opts); setRaw(clean); saveTabPins(clean, storageKey); };
  const reset = () => setPins(defaults);
  return { pins, tabs, visits, setPins, reset };
}
