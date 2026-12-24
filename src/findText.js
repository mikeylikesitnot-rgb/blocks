import { useCallback, useEffect, useRef, useState } from 'react';

/* Never searched: controls, and anything marked data-no-find. */
const SKIP = 'button, input, textarea, select, script, style, [role="toolbar"], [data-no-find]';
const BLOCK = 'address, article, aside, blockquote, dd, div, dt, figcaption, footer, h1, h2, h3, h4, h5, h6, header, li, main, p, pre, section, td, th';
const fold = (s) => {
  const low = s.toLowerCase();
  // A letter whose small form is longer (İ) would shift every place after it.
  return (low.length === s.length ? low : Array.from(s, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('')).replace(/\u00a0/g, ' ');
};

/**
 * Where `query` is written under `root`: DOM Ranges, in reading order. Capitals don't matter. A match may run over
 * bold or a link, never from one paragraph into the next. Reads only. Stops at `max`.
 */
export function findRanges(root, query, max = 1000) {
  const want = fold(String(query ?? '').trim());
  const out = [];
  if (!root || !want) return out;
  let text = '';
  let parts = []; // { node, at }: where each text node starts in `text`
  let block = null;
  const place = (i, end) => {
    let p = parts[0];
    for (const x of parts) { if (end ? x.at < i : x.at <= i) p = x; else break; }
    return [p.node, i - p.at];
  };
  const flush = () => {
    const hay = fold(text);
    for (let i = hay.indexOf(want); i >= 0 && out.length < max; i = hay.indexOf(want, i + want.length)) {
      const r = root.ownerDocument.createRange();
      r.setStart(...place(i, false));
      r.setEnd(...place(i + want.length, true));
      out.push(r);
    }
    text = '';
    parts = [];
  };
  const walk = root.ownerDocument.createTreeWalker(root, 5 /* elements and text */, {
    acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? 2 : 1),
  });
  while (walk.nextNode() && out.length < max) {
    const n = walk.currentNode;
    if (n.nodeType === 1) { if (n.tagName === 'BR') text += '\n'; continue; }
    const b = n.parentElement.closest(BLOCK);
    if (b !== block) { flush(); block = b; }
    if (n.data) { parts.push({ node: n, at: text.length }); text += n.data; }
  }
  flush();
  return out;
}

const ALL = 'mk-find';
const NOW = 'mk-find-now';
const paint = (ranges, index) => {
  const marks = globalThis.CSS?.highlights;
  if (!marks || typeof globalThis.Highlight === 'undefined') return;
  if (!ranges.length) { marks.delete(ALL); marks.delete(NOW); return; }
  marks.set(ALL, new globalThis.Highlight(...ranges));
  const now = new globalThis.Highlight(...(ranges[index] ? [ranges[index]] : []));
  now.priority = 1;
  marks.set(NOW, now);
};

/**
 * Find in part of a page, also in an open editor: matches are drawn by the browser (CSS highlights), so the content is
 * never touched. Follows the content as it changes. For one place at a time.
 *   const find = useFindText(ref, open ? words : '');  →  { count, index, next(), prev() }
 * - index is -1 with no match. next and prev go round, and scroll the match into view; so does a new query.
 * - `ref` must be set when this component mounts: call it in one drawn together with the content, or inside it.
 * - A browser without CSS highlights still counts and scrolls.
 */
export function useFindText(ref, query) {
  const [at, setAt] = useState({ count: 0, index: -1 });
  const found = useRef([]);
  const index = useRef(-1);
  const show = useCallback((i, scroll) => {
    index.current = i;
    paint(found.current, i);
    setAt((was) => (was.count === found.current.length && was.index === i ? was : { count: found.current.length, index: i }));
    if (scroll && i >= 0) found.current[i].startContainer.parentElement?.scrollIntoView?.({ block: 'center' });
  }, []);
  useEffect(() => {
    const root = ref.current;
    index.current = -1;
    if (!root || !query.trim()) { found.current = []; show(-1, false); return undefined; }
    // The first match is shown once, also when the content arrives after the query.
    let shown = false;
    const look = () => {
      found.current = findRanges(root, query);
      const n = found.current.length;
      const first = n > 0 && !shown;
      if (first) shown = true;
      show(n ? Math.min(Math.max(index.current, 0), n - 1) : -1, first);
    };
    look();
    let t;
    const watch = new MutationObserver(() => { clearTimeout(t); t = setTimeout(look, 120); });
    watch.observe(root, { characterData: true, childList: true, subtree: true });
    return () => { clearTimeout(t); watch.disconnect(); paint([], -1); };
  }, [query, ref, show]);
  const step = useCallback((by) => {
    const n = found.current.length;
    if (n) show((index.current + by + n) % n, true);
  }, [show]);
  const next = useCallback(() => step(1), [step]);
  const prev = useCallback(() => step(-1), [step]);
  return { ...at, next, prev };
}
