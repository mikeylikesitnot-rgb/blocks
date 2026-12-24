import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addDays, isDay, toDay } from './dates.js';
import { readPref, writePref } from './prefs.js';

/*
 * What a person has already seen of a changelog, as { from: 'YYYY-MM-DD', ids: [...] }.
 * New to them = dated `from` or later and not in ids. `from` is a week before their
 * last visit: two changes on one day both count, a change dated a day or two back
 * still counts, and old entries written up later don't. ids are short hashes, so a
 * busy list stays well inside a saved preference's 16 KB.
 */
const WINDOW_DAYS = 7;
const MAX_IDS = 1200;
const MAX_KEPT = 300; // ids from a newer list than this tab holds
const LEAVE_MS = 3000; // popup → full page is one visit, also when the page has to load first
const RECHECK_MS = 60 * 1000;

/** A short, stable stand-in for an entry id (FNV-1a, base 36). */
export function changelogSeenId(id) {
  let h = 0x811c9dc5;
  const s = String(id);
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

const cleanSeen = (v) => (v && typeof v === 'object' && isDay(v.from) && Array.isArray(v.ids)
  ? { from: v.from, ids: v.ids.filter((x) => typeof x === 'string') } : null);

/** The list as the Changelog reads it: an array or { entries }, ids as text. Entries without an id can't be told apart later, so they never count. */
const listOf = (raw) => (Array.isArray(raw) ? raw : Array.isArray(raw?.entries) ? raw.entries : null);
const idOf = (e) => (typeof e?.id === 'number' ? String(e.id) : typeof e?.id === 'string' ? e.id.trim() : '');
const dayOf = (e) => (typeof e?.date === 'string' ? e.date.slice(0, 10) : '');

/** The ids of `entries` that are new to someone who has `seen` (null = never visited: nothing is new). */
export function unseenChanges(entries, seen) {
  const s = cleanSeen(seen);
  if (!s) return [];
  const known = new Set(s.ids);
  return (listOf(entries) || []).filter((e) => idOf(e) && dayOf(e) >= s.from && !known.has(changelogSeenId(idOf(e)))).map(idOf);
}

/** `seen` after looking at all of `entries` today. */
export function markChangesSeen(entries, seen, today = toDay()) {
  const old = cleanSeen(seen);
  let from = addDays(today, -WINDOW_DAYS);
  if (old && old.from > from) from = old.from;
  let recent = (listOf(entries) || []).filter((e) => idOf(e) && dayOf(e) >= from).sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
  if (recent.length > MAX_IDS) {
    // Too many to remember one by one: start after the day the cut falls on.
    from = addDays(dayOf(recent[MAX_IDS]), 1);
    recent = recent.filter((e) => dayOf(e) >= from);
  }
  const ids = [...new Set(recent.map((e) => changelogSeenId(idOf(e))))];
  const have = new Set(ids);
  const kept = (old?.ids || []).filter((x) => !have.has(x)).slice(0, MAX_KEPT);
  return { from, ids: [...ids, ...kept] };
}

/**
 * Counts the changes that are new to this person, for a menu count, and marks them while they look.
 *   const news = useChangelogUnread(entries, { prefKey: 'whatsNew.seen', load: getUiPref, save: saveUiPref });
 *   menu: count={news.count || undefined}
 *   popup (while open) and page, each: useEffect(() => { news.open(); return news.leave; }, []);
 *   <Changelog entries={entries} newIds={news.newIds} … />
 * entries: the list, or null until it has loaded (a failed load leaves the count alone).
 * open() clears the count, here and (with load/save, the account's saved preferences) on every
 * device; what was new stays in newIds until leave(). Popup → full page counts as one visit; pair every open() with a leave().
 * The first visit ever starts at zero. Without load/save it is kept in this browser.
 */
export function useChangelogUnread(entries, { prefKey = 'changelog.seen', load, save, enabled = true } = {}) {
  const [saved, setSaved] = useState({ ready: false, seen: null });
  const [viewing, setViewing] = useState(false);
  const viewers = useRef(0); // the popup can be open over the full page
  const [fresh, setFresh] = useState(() => new Set());
  const io = useRef({ load, save });
  io.current = { load, save };
  const wrote = useRef(0); // a read that started before our own write must not undo it

  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    let last = 0;
    const read = () => {
      last = Date.now();
      const at = wrote.current;
      if (!io.current.load) { setSaved({ ready: true, seen: cleanSeen(readPref(prefKey)) }); return; }
      Promise.resolve().then(() => io.current.load(prefKey)).then((v) => {
        if (live && at === wrote.current) setSaved({ ready: true, seen: cleanSeen(v) });
      }).catch(() => { /* not known yet: no count, and nothing is overwritten */ });
    };
    setSaved({ ready: false, seen: null });
    setFresh(new Set());
    read();
    // Looked at on another device: this one catches up when it is next brought forward.
    const onShow = () => { if (document.visibilityState === 'visible' && Date.now() - last > RECHECK_MS) read(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { live = false; document.removeEventListener('visibilitychange', onShow); };
  }, [prefKey, enabled]);

  const loaded = enabled && saved.ready && !!listOf(entries);
  const unseen = useMemo(() => (loaded ? unseenChanges(entries, saved.seen) : []), [loaded, entries, saved.seen]);

  useEffect(() => {
    if (!loaded) return;
    const first = !saved.seen;
    if (!first && !(viewing && unseen.length)) return;
    if (!first) setFresh((f) => new Set([...f, ...unseen]));
    const { load: loadFn, save: saveFn } = io.current;
    wrote.current += 1;
    if (!loadFn && !saveFn) {
      // Another tab may have looked since this one read.
      const seen = markChangesSeen(entries, cleanSeen(readPref(prefKey)) || saved.seen);
      setSaved({ ready: true, seen });
      writePref(prefKey, seen);
      return;
    }
    const here = saved.seen;
    setSaved({ ready: true, seen: markChangesSeen(entries, here) });
    if (!saveFn) return;
    // Another device may have looked at newer changes since this one read: add to what is saved now.
    Promise.resolve().then(() => (loadFn ? loadFn(prefKey) : null)).then(cleanSeen, () => null)
      .then((now) => saveFn(prefKey, markChangesSeen(entries, now || here))).catch(() => {});
  }, [loaded, viewing, unseen, entries, saved.seen, prefKey]);

  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const open = useCallback(() => { viewers.current += 1; clearTimeout(timer.current); setViewing(true); }, []);
  const leave = useCallback(() => {
    viewers.current = Math.max(0, viewers.current - 1);
    if (viewers.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setViewing(false); setFresh(new Set()); }, LEAVE_MS);
  }, []);

  const newIds = useMemo(() => new Set([...fresh, ...unseen]), [fresh, unseen]);
  // Opened but not saved yet (one render): already zero, so the count never flashes.
  return { count: viewing ? 0 : unseen.length, newIds, open, leave };
}
