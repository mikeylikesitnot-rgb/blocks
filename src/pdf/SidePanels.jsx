import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { SearchInput } from '../Inputs.jsx';
import { findRegex, splitHits } from './marks.js';
import { outlineItems } from './outline.js';

const SHOW = 200;

/*
 * Search panel: finds words on every page (text pages, and scans that were read), as edited.
 * Clicking a result jumps to its page.
 */
export function SearchPanel({ q, setQ, pages, getLines, onJump, unread = 0, onReadScans }) {
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const re = findRegex(q.trim());
  // Search again only when the page order or an edited line changes, not on every mark drag.
  const latest = useRef(pages);
  latest.current = pages;
  const searchKey = useMemo(() => pages.map((p) => `${p.key}:${(p.marks || []).filter((m) => m.type === 'edit').map((m) => `${m.lineId}=${m.text}`).join(',')}`).join('|'), [pages]);

  useEffect(() => {
    const pages = latest.current;
    let gone = false;
    const rx = findRegex(q.trim());
    if (!rx) { setHits([]); setBusy(false); return undefined; }
    setBusy(true);
    const t = setTimeout(async () => {
      const out = [];
      let failed = false;
      for (let i = 0; i < pages.length && !gone; i += 1) {
        const page = pages[i];
        try {
          const { lines } = await getLines(page);
          const edits = new Map((page.marks || []).filter((m) => m.type === 'edit').map((m) => [m.lineId, m.text]));
          for (const line of lines) {
            const text = edits.get(line.id) ?? line.text;
            rx.lastIndex = 0;
            if (text && rx.test(text)) out.push({ pageIndex: i, key: `${page.key}-${line.id}`, text });
          }
        } catch { failed = true; }
      }
      if (gone) return;
      setHits(out);
      setError(failed ? 'Some pages could not be searched.' : '');
      setBusy(false);
    }, 200);
    return () => { gone = true; clearTimeout(t); };
  }, [q, searchKey, getLines]);

  const pageCount = new Set(hits.map((h) => h.pageIndex)).size;
  return (
    <div className="mk-pdf-search">
      <SearchInput value={q} onChange={setQ} placeholder="Search this PDF" aria-label="Search this PDF" />
      <p className="mk-pdf-hint" aria-live="polite">
        {!re ? 'Finds words on every page.' : busy ? 'Searching…' : `${hits.length} match${hits.length === 1 ? '' : 'es'} on ${pageCount} page${pageCount === 1 ? '' : 's'}`}
      </p>
      {error && <p className="mk-pdf-err" role="alert">{error}</p>}
      {unread > 0 && (
        <p className="mk-pdf-hint">
          {unread} scanned page{unread === 1 ? ' is' : 's are'} not read yet, so {unread === 1 ? 'it isn’t' : 'they aren’t'} searched.
          {onReadScans && <> <Button variant="ghost" size="xs" onClick={onReadScans}>Read scans</Button></>}
        </p>
      )}
      {hits.length > 0 && (
        <ul className="mk-pdf-hits">
          {hits.slice(0, SHOW).map((h) => (
            <li key={h.key}>
              <Button variant="ghost" size="sm" className="mk-pdf-hit" disabled={busy} onClick={() => onJump(h.pageIndex)}>
                <span className="mk-pdf-hit-text">{splitHits(h.text, re).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</span>
                <span className="mk-pdf-hit-page">p{h.pageIndex + 1}</span>
              </Button>
            </li>
          ))}
          {hits.length > SHOW && <li className="mk-pdf-hint">and {hits.length - SHOW} more</li>}
        </ul>
      )}
    </div>
  );
}

/*
 * Bookmarks panel: each open file's outline (pdf.js getOutline). A bookmark jumps to where its page is now
 * (pages can have moved); one whose page was deleted is shown but can't be clicked.
 */
export function BookmarksPanel({ files, docFor, pages, onJump }) {
  const [lists, setLists] = useState(null); // [{ file, items }] once loaded
  const ids = files.map((f) => f.id).join('|');

  useEffect(() => {
    let gone = false;
    setLists(null);
    (async () => {
      const out = [];
      for (const f of files) {
        let items = [];
        try { const d = docFor(f.id); if (d) items = await outlineItems(d); } catch { items = []; }
        if (items.length) out.push({ file: f, items });
      }
      if (!gone) setLists(out);
    })();
    return () => { gone = true; };
  }, [ids]);

  if (!lists) return <p className="mk-pdf-panel-empty">Loading bookmarks…</p>;
  if (!lists.length) return <p className="mk-pdf-panel-empty">This PDF has no bookmarks.</p>;
  const where = (src, index) => (index == null ? -1 : pages.findIndex((p) => p.src === src && p.index === index));
  return (
    <div className="mk-pdf-bookmarks">
      {lists.map(({ file, items }) => (
        <div key={file.id}>
          {lists.length > 1 && <p className="mk-pdf-bm-file">{file.name}</p>}
          <ul className="mk-pdf-hits">
            {items.map((it, i) => {
              const at = where(file.id, it.index);
              return (
                <li key={i}>
                  <Button variant="ghost" size="sm" className="mk-pdf-hit mk-pdf-bm" style={{ '--mk-pdf-depth': Math.min(it.depth, 6) }}
                    disabled={at < 0} title={at < 0 ? (it.index == null ? 'This bookmark has no page' : 'That page was deleted') : undefined}
                    onClick={() => onJump(at)}>
                    <span className="mk-pdf-hit-text">{it.title}</span>
                    {at >= 0 && <span className="mk-pdf-hit-page">p{at + 1}</span>}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
