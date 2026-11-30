/* Keep work (PH-227): where PdfWorkbench keeps the open document between reloads, and its Recent files.
   Everything stays in this browser. A store is any object with these async methods:
     list()                    -> [{ id, name, pages, size, files, opened }] newest first
     load(id)                  -> { state, bytes: Map(src -> Uint8Array) } or null
     save(id, recent, state)   writes the Recent row and the work state (pages, marks, form values, OCR, stamps, view)
     saveView(id, view)        writes the small view record (page, tool, view, zoom, panel, options)
     saveBytes(id, src, bytes) writes one source file's original bytes (once, when it is opened or added)
     remove(id), clear()       forget one document / all of them (Recent rows, state and bytes)
     last(), setLast(id|null)  the document that was open when the page went away
   pdfStore() keeps them in IndexedDB (no library); memoryPdfStore() keeps them in memory (tests, demos).
   Nothing expires: a document stays until it is removed from Recent. */

const DB_VERSION = 1;
const STORES = ['recent', 'work', 'bytes', 'meta'];

/** IndexedDB store under a Blocks-namespaced database: `mn-blocks-pdf`, or `mn-blocks-pdf:<key>` for a storageKey. */
export function pdfStore(storageKey) {
  const name = storageKey ? `mn-blocks-pdf:${storageKey}` : 'mn-blocks-pdf';
  let opening = null;
  const db = () => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const idb = typeof indexedDB !== 'undefined' ? indexedDB : null;
        if (!idb) { reject(new Error('This browser has no storage for pages (IndexedDB).')); return; }
        let req;
        try { req = idb.open(name, DB_VERSION); } catch (err) { reject(err); return; }
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('recent')) d.createObjectStore('recent', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('work')) d.createObjectStore('work', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('bytes')) d.createObjectStore('bytes');
          if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
        };
        req.onsuccess = () => {
          const d = req.result;
          d.onversionchange = () => { d.close(); opening = null; };
          resolve(d);
        };
        req.onerror = () => reject(req.error || new Error('Storage could not be opened.'));
        // onblocked: another tab holds an older version open; the open carries on once it lets go.
      });
      opening.catch(() => { opening = null; }); // try again next time
    }
    return opening;
  };
  /** Run fn(stores) in one transaction; resolves with fn's result once the transaction commits. */
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      let t;
      try { t = d.transaction(STORES, mode); } catch (err) { reject(err); return; }
      const s = Object.fromEntries(STORES.map((n) => [n, t.objectStore(n)]));
      let out;
      try { out = fn(s); } catch (err) { try { t.abort(); } catch { /* already done */ } reject(err); return; }
      t.oncomplete = () => resolve(out && typeof out === 'object' && 'value' in out ? out.value : undefined);
      t.onabort = () => reject(t.error || new Error('Storage write was stopped.'));
      t.onerror = () => reject(t.error || new Error('Storage write failed.'));
    });
  };
  const req = (r) => { const box = { value: undefined }; r.onsuccess = () => { box.value = r.result; }; return box; };
  const range = (id) => IDBKeyRange.bound(`${id}:`, `${id}:￿`);
  const last = async () => (await tx('readonly', (s) => req(s.meta.get('last')))) ?? null;
  return {
    async list() {
      const rows = await tx('readonly', (s) => req(s.recent.getAll()));
      return (rows || []).sort((a, b) => b.opened - a.opened);
    },
    async load(id) {
      const got = await tx('readonly', (s) => {
        const work = req(s.work.get(id));
        const view = req(s.meta.get(`view:${id}`));
        const keys = req(s.bytes.getAllKeys(range(id)));
        const vals = req(s.bytes.getAll(range(id)));
        return { get value() { return { work: work.value, view: view.value, keys: keys.value, vals: vals.value }; } };
      });
      if (!got.work) return null;
      const bytes = new Map((got.keys || []).map((k, i) => [String(k).slice(id.length + 1), got.vals[i]]));
      return { state: { ...got.work.state, ...(got.view || {}) }, bytes };
    },
    save: (id, recent, state) => tx('readwrite', (s) => { s.recent.put({ ...recent, id }); s.work.put({ id, state }); }),
    saveView: (id, view) => tx('readwrite', (s) => { s.meta.put(view, `view:${id}`); }),
    saveBytes: (id, src, bytes) => tx('readwrite', (s) => { s.bytes.put(bytes, `${id}:${src}`); }),
    async remove(id) {
      const was = await last();
      await tx('readwrite', (s) => {
        s.recent.delete(id); s.work.delete(id); s.bytes.delete(range(id)); s.meta.delete(`view:${id}`);
        if (was === id) s.meta.delete('last');
      });
    },
    clear: () => tx('readwrite', (s) => { for (const n of STORES) s[n].clear(); }),
    last,
    setLast: (id) => tx('readwrite', (s) => { if (id) s.meta.put(id, 'last'); else s.meta.delete('last'); }),
  };
}

/** The same store kept in memory: for tests, demos, or a host that wants nothing written to disk. */
export function memoryPdfStore() {
  const recent = new Map();
  const work = new Map();
  const bytes = new Map(); // id -> Map(src -> bytes)
  const views = new Map();
  let last = null;
  return {
    async list() { return [...recent.values()].map((r) => ({ ...r })).sort((a, b) => b.opened - a.opened); },
    async load(id) {
      if (!work.has(id)) return null;
      return { state: structuredClone({ ...work.get(id), ...(views.get(id) || {}) }), bytes: new Map(bytes.get(id) || []) };
    },
    async save(id, r, state) { recent.set(id, { ...r, id }); work.set(id, structuredClone(state)); },
    async saveView(id, view) { views.set(id, structuredClone(view)); },
    async saveBytes(id, src, b) { if (!bytes.has(id)) bytes.set(id, new Map()); bytes.get(id).set(src, b); },
    async remove(id) { recent.delete(id); work.delete(id); bytes.delete(id); views.delete(id); if (last === id) last = null; },
    async clear() { recent.clear(); work.clear(); bytes.clear(); views.clear(); last = null; },
    async last() { return last; },
    async setLast(id) { last = id || null; },
  };
}

/** A new id for a kept document. */
export const newWorkId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** The highest number used after `prefix` in `ids` ("p12" -> 12), so new ids can start past it. */
export function highestId(ids, prefix) {
  let n = 0;
  for (const id of ids) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(String(id));
    if (m) n = Math.max(n, Number(m[1]));
  }
  return n;
}

/** The work state written for a document: what a reload needs to put it back exactly. Undo history is left out. */
export function workState({ files, pages, formValues, lockForms, ocr, stamps = [], protect = null, current, tool, view, zoom, panel, opts }) {
  return { v: 1, files, pages, formValues, lockForms, ocr: [...ocr], stamps, protect: keptProtection(protect), current, tool, view, zoom, panel, opts };
}

/** The document part (written when pages, marks, form values or read text change) and the small view part
   (written when the page, tool, view, zoom or panel changes), so turning a page doesn't rewrite every mark. */
export const docState = ({ files, pages, formValues, lockForms, ocr, stamps = [], protect = null }) => ({ v: 1, files, pages, formValues, lockForms, ocr: [...ocr], stamps, protect: keptProtection(protect) });

/** PH-233: only that the download is protected, and how (never a password or key). A protected file's bytes are kept
    as they came (encrypted), so a reload asks for its password; new protection asks for its passwords again. */
export function keptProtection(p) {
  if (!p) return null;
  if (p.kind === 'file') return { kind: 'file', src: String(p.src) };
  const r = p.restrictions || {};
  return { kind: 'new', open: !!p.open, restrictions: { print: !!r.print, copy: !!r.copy, edit: !!r.edit } };
}
export const viewState = ({ current, tool, view, zoom, panel, opts }) => ({ current, tool, view, zoom, panel, opts });

/** The Recent row for a document. */
export function recentRow(files, pages, opened) {
  return {
    name: files[0]?.name || 'document.pdf',
    files: files.length,
    pages: pages.length,
    size: files.reduce((n, f) => n + (f.size || 0), 0),
    opened,
  };
}
