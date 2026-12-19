import { useEffect, useRef, useSyncExternalStore } from 'react';

/*
 * Where CommandPalette finds an app's pages without being told: every mounted
 * NavMenu adds its items, onChange and searchExtra here. The newest one is
 * used, as NavMenu is one per page.
 */
const sources = [];
const subs = new Set();
let snap = null;
const notify = () => { snap = sources.length ? { ...sources[sources.length - 1].ref.current } : null; subs.forEach((f) => f()); };

/** NavMenu calls this with { items, onChange, searchExtra, label }. */
export function useProvidePages(source) {
  const holder = useRef(null);
  if (!holder.current) holder.current = { ref: { current: source } };
  const prev = holder.current.ref.current;
  holder.current.ref.current = source;
  useEffect(() => {
    sources.push(holder.current);
    notify();
    return () => {
      const i = sources.indexOf(holder.current);
      if (i >= 0) sources.splice(i, 1);
      notify();
    };
  }, []);
  const changed = prev.items !== source.items || prev.searchExtra !== source.searchExtra || prev.value !== source.value;
  useEffect(() => { if (changed && sources.includes(holder.current)) notify(); });
}

/** The newest NavMenu's pages, or null. Its onChange is read fresh at pick time. */
export function usePageSource() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => snap, () => snap);
}

/** The newest NavMenu's current props (onChange included), read when a page is picked. */
export function currentPageSource() {
  return sources.length ? sources[sources.length - 1].ref.current : null;
}
