import { useEffect, useRef, useState } from 'react';
import { cx } from './cx.js';
import { Modal } from './Overlay.jsx';
import { chordParts, isMac, parseKeys, useHotkeys, useHotkeyTable } from './hotkeys.js';

export const SHORTCUTS_OPEN_EVENT = 'mk:shortcuts-open';
/** Opens the ShortcutSheet on the page (from a Help menu, a footer link…). */
export function openShortcutSheet() { window.dispatchEvent(new Event(SHORTCUTS_OPEN_EVENT)); }

/** The keys of one binding as <kbd> pieces: ⌘ K, or G then I. */
export function Keys({ keys, className = '' }) {
  const mac = isMac();
  const seq = parseKeys(keys)[0];
  if (!seq) return null;
  return (
    <span className={cx('mk-keys', className)}>
      {seq.map((c, i) => (
        <span key={i} className="mk-keys-chord">
          {i > 0 && <span className="mk-keys-then">then</span>}
          {chordParts(c, mac).map((p, j) => <kbd key={j}>{p}</kbd>)}
        </span>
      ))}
    </span>
  );
}

/**
 * "?" opens a list of every key in the app's useHotkeys tables, grouped, with
 * ⌘ or Ctrl to suit the computer. Only entries with a label and a key show;
 * `hidden: true` leaves one out. `extra` adds keys handled elsewhere:
 *   <ShortcutSheet extra={[{ keys: 'escape', label: 'Close a dialog', group: 'General' }]} />
 * Opens on `hotkey` ('?'; false for none), on openShortcutSheet(), or `open` with `onOpenChange`.
 */
export function ShortcutSheet({ open: openProp, onOpenChange, extra = [], hotkey = '?', title = 'Keyboard shortcuts', className = '' }) {
  const [openOwn, setOpenOwn] = useState(false);
  const open = openProp ?? openOwn;
  const openRef = useRef(open);
  openRef.current = open;
  const setOpen = (v) => { if (openProp === undefined) setOpenOwn(v); onOpenChange?.(v); };
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;

  useHotkeys(hotkey ? [{ keys: hotkey, label: 'Keyboard shortcuts', group: 'General', repeat: false, run: () => setOpenRef.current(!openRef.current) }] : []);
  useEffect(() => {
    const on = () => setOpenRef.current(true);
    window.addEventListener(SHORTCUTS_OPEN_EVENT, on);
    return () => window.removeEventListener(SHORTCUTS_OPEN_EVENT, on);
  }, []);

  const table = useHotkeyTable();
  const groups = new Map();
  const seen = new Set();
  for (const en of [...table, ...extra.map((x) => ({ ...x, keys: Array.isArray(x.keys) ? x.keys : [x.keys] }))]) {
    if (!en.label || !en.keys?.length || !en.keys[0] || en.hidden) continue;
    const g = en.group || 'General';
    const sig = `${g}\u0001${en.label}\u0001${en.keys.join('|')}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(en);
  }

  return (
    <Modal open={open} onClose={() => setOpen(false)} title={title} size="md" className={cx('mk-shortcuts', className)}>
      {groups.size ? [...groups].sort((a, b) => (a[0] === 'General') - (b[0] === 'General')).map(([g, list]) => (
        <section key={g} className="mk-shortcuts-group">
          <h3 className="mk-shortcuts-heading">{g}</h3>
          <dl className="mk-shortcuts-list">
            {list.map((en, i) => (
              <div key={`${en.label}-${i}`} className="mk-shortcuts-row">
                <dt>{en.label}</dt>
                <dd>{en.keys.map((k, j) => <Fragmentish key={k} first={j === 0}><Keys keys={k} /></Fragmentish>)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )) : <p className="mk-shortcuts-empty">No shortcuts on this page.</p>}
    </Modal>
  );
}

function Fragmentish({ first, children }) {
  return <>{!first && <span className="mk-keys-or">or</span>}{children}</>;
}
