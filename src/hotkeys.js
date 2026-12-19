import { useEffect, useRef, useSyncExternalStore } from 'react';

/*
 * One shortcut table per app. useHotkeys registers keys while a component is
 * mounted; ShortcutSheet lists every labelled one and CommandPalette offers them
 * as commands, so a key is written down once.
 *
 *   useHotkeys([
 *     { keys: 'g i', label: 'Go to inventory', group: 'Go to', run: () => setTab('inventory') },
 *     { keys: 'mod+s', label: 'Save', run: save },
 *     { label: 'Export CSV', group: 'Actions', run: exportCsv },  // no key: a palette command only
 *   ]);
 *   useHotkeys({ 'mod+/': toggleHelp });                          // shorthand, unlabelled
 *
 * Key names: `mod` is ⌘ on a Mac and Ctrl elsewhere; also ctrl, meta, alt, shift,
 * and any key name (k, ?, /, enter, escape, arrowup…). "g i" is a sequence: G,
 * then I within a second. Plain keys and sequences are ignored while typing in
 * a field; keys with ⌘, Ctrl or Alt still work there. `inInputs: true` or
 * `inInputs: false` overrides that. Keys pressed inside an open dialog or menu
 * are left to it unless `anywhere: true`. A key something else already handled
 * (event.defaultPrevented) is left alone. The newest table wins a clash.
 */

export const SEQUENCE_MS = 1000;

let macOverride = null;
/** True on a Mac, iPhone or iPad, where `mod` means ⌘. */
export function isMac() {
  if (macOverride != null) return macOverride;
  if (typeof navigator === 'undefined') return false;
  const p = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(p);
}
/** Tests: force Mac (true) or not (false); null goes back to detecting it. */
export function setMacForTests(v) { macOverride = v; notify(); }

const ALIAS = { esc: 'escape', return: 'enter', space: ' ', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright', del: 'delete', plus: '+', cmd: 'meta', command: 'meta', control: 'ctrl', option: 'alt', opt: 'alt' };
const MODS = new Set(['mod', 'ctrl', 'meta', 'alt', 'shift']);

/** "mod+shift+p" → { key: 'p', mod, ctrl, meta, alt, shift }. */
export function parseChord(text) {
  const raw = String(text).trim().toLowerCase();
  // "mod++" and a bare "+" mean the plus key.
  const parts = raw === '+' ? ['+'] : raw.endsWith('++') ? [...raw.slice(0, -2).split('+'), '+'] : raw.split('+');
  const c = { key: '', mod: false, ctrl: false, meta: false, alt: false, shift: false };
  for (const p0 of parts) {
    const p = ALIAS[p0] ?? p0;
    if (MODS.has(p)) c[p] = true;
    else c.key = p;
  }
  return c;
}

/** "g i" → [chord, chord]; several bindings may be given as an array. */
export function parseKeys(keys) {
  const list = Array.isArray(keys) ? keys : keys ? [keys] : [];
  return list.map((k) => String(k).trim().split(/\s+/).filter(Boolean).map(parseChord)).filter((s) => s.length);
}

// A typed character like "?" or "/" already carries Shift (and on some layouts
// Alt), so only letters, digits and named keys are strict about Shift.
const loose = (key) => key.length === 1 && !/[a-z0-9]/.test(key);

function eventKey(e) {
  const k = String(e.key || '').toLowerCase();
  // ⌥ on a Mac turns letters into symbols (⌥K → ˚): fall back to the physical key.
  // Non-Latin layouts (Ctrl+K reports "л" on Russian) do the same with ⌘ or Ctrl held.
  if ((e.altKey || e.metaKey || e.ctrlKey) && e.code && /^Key[A-Z]$/.test(e.code) && !/^[a-z]$/.test(k)) return e.code.slice(3).toLowerCase();
  return k === 'spacebar' ? ' ' : k;
}

/** Does this keydown match the chord? */
export function matchChord(e, c, mac = isMac()) {
  if (eventKey(e) !== c.key) return false;
  const wantMeta = c.meta || (c.mod && mac);
  const wantCtrl = c.ctrl || (c.mod && !mac);
  if (!!e.metaKey !== wantMeta || !!e.ctrlKey !== wantCtrl) return false;
  if (!loose(c.key) && !!e.altKey !== c.alt) return false;
  if (loose(c.key) && c.alt && !e.altKey) return false;
  if (!loose(c.key) && !!e.shiftKey !== c.shift) return false;
  return true;
}

const NAMES = { escape: 'Esc', enter: 'Enter', ' ': 'Space', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', backspace: 'Backspace', delete: 'Delete', tab: 'Tab', pageup: 'Page Up', pagedown: 'Page Down', home: 'Home', end: 'End' };
const keyName = (k) => NAMES[k] || (k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1));

/** One chord as the parts to show: ["⌘", "K"] on a Mac, ["Ctrl", "K"] elsewhere. */
export function chordParts(c, mac = isMac()) {
  const out = [];
  if (mac) {
    if (c.ctrl) out.push('⌃');
    if (c.alt) out.push('⌥');
    if (c.shift && !loose(c.key)) out.push('⇧');
    if (c.meta || c.mod) out.push('⌘');
  } else {
    if (c.ctrl || c.mod) out.push('Ctrl');
    if (c.meta) out.push('Win');
    if (c.alt) out.push('Alt');
    if (c.shift && !loose(c.key)) out.push('Shift');
  }
  if (c.key) out.push(keyName(c.key));
  return out;
}

/** "mod+k" → "⌘K" or "Ctrl+K"; "g i" → "G then I". The first binding of several. */
export function formatKeys(keys, mac = isMac()) {
  const seq = parseKeys(keys)[0];
  if (!seq) return '';
  return seq.map((c) => chordParts(c, mac).join(mac ? '' : '+')).join(' then ');
}

/* ───────── The table registry ───────── */

const tables = []; // [{ ref }] oldest first
const subs = new Set();
let snapshot = [];
let sig = '';
const kw = (k) => (Array.isArray(k) ? k.join(' ') : k || '');
function notify() {
  const all = [];
  for (const t of tables) {
    t.entries().forEach((en, i) => {
      // run forwards to the table's latest entry, so a palette row never calls an old closure.
      all.push({ ...en, run: en.run ? (...a) => t.entries()[i]?.run?.(...a) : undefined });
    });
  }
  const next = all.map((en) => [en.keys.join('|'), en.label || '', en.group || '', en.id ?? '', kw(en.keywords), en.hidden ? 1 : 0, en.disabled ? 1 : 0, en.run ? 1 : 0, en.palette === false ? 0 : 1].join('\u0001')).join('\u0002') + (isMac() ? 'm' : 'w');
  if (next === sig) return;
  sig = next;
  snapshot = all;
  subs.forEach((f) => f());
}

/** A table, array or object form, as a list of entries with keys as an array of strings. */
export function normalizeTable(table) {
  if (!table) return [];
  const list = Array.isArray(table)
    ? table
    : Object.entries(table).map(([keys, v]) => (typeof v === 'function' ? { keys, run: v } : { keys, ...v }));
  return list.filter(Boolean).map((en) => {
    const keys = Array.isArray(en.keys) ? en.keys.map(String) : en.keys ? [String(en.keys)] : [];
    return { ...en, keys, parsed: parseKeys(keys) };
  });
}

/** Every registered entry, newest table last; re-renders when a label or key changes. */
export function useHotkeyTable() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => snapshot, () => snapshot);
}

/** Is any mounted table bound to this key, for a press on `target`? NavMenu asks before taking ⌘K. */
export function hotkeyBound(keys, target) {
  const want = parseKeys(keys)[0];
  if (!want) return false;
  const same = (a, b) => a.length === b.length && a.every((c, i) => ['key', 'mod', 'ctrl', 'meta', 'alt', 'shift'].every((f) => c[f] === b[i][f]));
  const blocked = (en) => !!target && ((!en.anywhere && inside(target)) || (en.inInputs === false && typing(target)));
  return tables.some((t) => t.entries().some((en) => !en.disabled && en.run && !blocked(en) && en.parsed.some((s) => same(s, want))));
}

const NOT_TEXT = /^(checkbox|radio|range|button|submit|reset|color|file|image)$/i;
const typing = (el) => !!el && ((el.tagName === 'INPUT' && !NOT_TEXT.test(el.type)) || /^(TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
const inside = (el) => !!el?.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"], .mk-popover');

let pending = null; // { at, tails: [{ rest, en }] }
function onKeyDown(e) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  if (['shift', 'control', 'alt', 'meta'].includes(String(e.key).toLowerCase())) return;
  const mac = isMac();
  const target = e.target instanceof Element ? e.target : document.activeElement;
  const all = [];
  for (let i = tables.length - 1; i >= 0; i--) all.push(...tables[i].entries());
  const usable = (en, seq) => {
    if (en.disabled || !en.run) return false;
    const first = seq[0];
    const hasMod = first.mod || first.ctrl || first.meta || first.alt;
    const inInputs = en.inInputs ?? (hasMod && seq.length === 1);
    if (!inInputs && typing(target)) return false;
    if (!en.anywhere && inside(target)) return false;
    return true;
  };
  const fire = (en) => {
    e.preventDefault();
    pending = null;
    en.run(e);
  };

  // Finish a sequence ("g" then "i").
  const now = Date.now();
  if (pending && now - pending.at <= SEQUENCE_MS && !e.repeat) {
    const ok = (t) => matchChord(e, t.rest[0], mac) && (t.en.inInputs || !typing(target)) && (t.en.anywhere || !inside(target));
    const hit = pending.tails.find(ok);
    if (hit) {
      if (hit.rest.length === 1) { fire(hit.en); return; }
      pending = { at: now, tails: pending.tails.filter(ok).map((t) => ({ rest: t.rest.slice(1), en: t.en })) };
      e.preventDefault();
      return;
    }
  }
  pending = null;

  for (const en of all) {
    for (const seq of en.parsed) {
      if (seq.length === 1 && matchChord(e, seq[0], mac) && usable(en, seq)) { if (e.repeat && en.repeat === false) { e.preventDefault(); return; } fire(en); return; }
    }
  }
  if (e.repeat) return;
  const tails = [];
  for (const en of all) {
    for (const seq of en.parsed) {
      if (seq.length > 1 && matchChord(e, seq[0], mac) && usable(en, seq)) tails.push({ rest: seq.slice(1), en });
    }
  }
  if (tails.length) pending = { at: now, tails };
}

let listening = false;
function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  // Bubble phase on window: a Modal, menu or field that handles the key first
  // (and calls preventDefault) keeps it.
  window.addEventListener('keydown', onKeyDown);
}
function unlisten() {
  if (!listening || tables.length) return;
  listening = false;
  pending = null;
  window.removeEventListener('keydown', onKeyDown);
}

/**
 * Registers `table` while the component is mounted. The table may change on
 * every render (new functions each time); the latest one is always used.
 */
export function useHotkeys(table) {
  const ref = useRef(table);
  ref.current = table;
  const holder = useRef(null);
  if (!holder.current) {
    let last = null;
    let cache = [];
    holder.current = { entries: () => { if (ref.current !== last) { last = ref.current; cache = normalizeTable(last); } return cache; } };
  }
  useEffect(() => {
    tables.push(holder.current);
    listen();
    notify();
    return () => {
      const i = tables.indexOf(holder.current);
      if (i >= 0) tables.splice(i, 1);
      notify();
      unlisten();
    };
  }, []);
  // A changed label or key reaches the sheet and palette after the render that made it.
  useEffect(() => { notify(); });
}
