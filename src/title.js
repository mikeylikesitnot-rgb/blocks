import { createElement, createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';

/** Status words an app can pass; anything else is used as the prefix as-is. */
export const TITLE_STATUS = {
  busy: '⏳',      // building, running, syncing
  attention: '⚠', // failed, needs input, blocked
  done: '✓',       // ready to try, finished
  new: '●',        // something new to look at
};

/** Favicon dot colour per status (useFavicon / PageTitleProvider icon). A symbol status gets no dot. */
export const TITLE_DOT = {
  attention: '#dc2626', // red: failed, needs me
  new: '#2563eb',       // blue: something new
  busy: '#d97706',      // amber: running
  done: '#16a34a',      // green: ready
};

const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/**
 * Tab title, app first so a tab Chrome cuts short still says which app it is
 * (and a page called "Facebook imports" can't pass for a Facebook tab):
 * "⏳ Hub · ImageViewer · IV-015 Fixed-ratio…".
 *   pageTitle(['ImageViewer', 'IV-015 Fixed-ratio and exact-size selection'], { app: 'Hub', status: 'busy' })
 * parts: strings, broad to specific (falsy and blank skipped, whitespace squashed, each cut to `max`).
 * app: short app name, put first. status: a TITLE_STATUS key or any symbol, ahead of everything.
 */
export function pageTitle(parts, { app, status, sep = ' · ', max = 40 } = {}) {
  const list = (Array.isArray(parts) ? parts : [parts])
    .map((p) => (p == null || p === false ? '' : String(p).replace(/\s+/g, ' ').trim()))
    .filter(Boolean)
    .map((p) => clip(p, max));
  if (app) list.unshift(String(app));
  const mark = status ? (TITLE_STATUS[status] ?? String(status)) : '';
  const text = list.join(sep);
  return mark ? `${mark} ${text}` : text;
}

/**
 * The standard tab names for common pages, so every app names the same kind of
 * page the same way. Each returns parts for usePageTitle / pageTitle.
 *   usePageTitle(titleParts.record('Vehicles', '2021 Toyota Camry SE'))  // "Admin · Vehicles · 2021 Toyota Camry SE"
 *   usePageTitle(titleParts.edit('Vehicles', car?.label))               // "Admin · Vehicles · Edit 2021 Toyota Camry SE"
 * section is the sidebar label. A missing name (still loading) drops that part.
 */
export const titleParts = {
  /** A list or board, with an optional saved view / filter: "Vehicles · Sold". */
  list: (section, view) => [section, view],
  /** One record: "Vehicles · 2021 Toyota Camry SE". */
  record: (section, name) => [section, name],
  /** Editing a record: "Vehicles · Edit 2021 Toyota Camry SE". */
  edit: (section, name) => [section, name ? `Edit ${name}` : 'Edit'],
  /** Making a new one (pass what in lower case): "Vehicles · New vehicle". */
  create: (section, what) => [section, what ? `New ${what}` : 'New'],
  /** Search results: "Search · “camry”" or "Vehicles · “camry”". */
  search: (section, query) => [section || 'Search', query ? `“${query}”` : null],
  /** Settings, with an optional area: "Settings · Users". */
  settings: (area) => ['Settings', area],
  /** The sign-in screen. */
  signIn: () => ['Sign in'],
  /** A missing page or record: "Not found" / "Vehicle not found". */
  notFound: (what) => [what ? `${what} not found` : 'Not found'],
  /** A screen that failed to load. */
  error: () => ['Error'],
};

const TitleContext = createContext(null);

/**
 * Names the app once for every page under it: usePageTitle calls inside take `app`
 * (and `icon`) from here, so pages pass only their own parts. While no page sets a
 * title (sign-in, loading) the tab reads just the app name. With `icon`, the tab icon
 * gets a coloured dot from the deepest page's status (TITLE_DOT). Unmounting puts the
 * previous title and icon back.
 *   <PageTitleProvider app="Hub" icon="/icon-192.png"><App /></PageTitleProvider>
 */
export function PageTitleProvider({ app, icon, children }) {
  // The title before this app touched it, read at first render (before any page's effect runs).
  const orig = useRef(null);
  if (orig.current === null && typeof document !== 'undefined') orig.current = document.title;
  const pages = useRef([]); // [{ id, title, status }]; the highest id (deepest / newest page) is showing
  const closed = useRef(false); // the provider is unmounting: pages leaving must not touch the title
  const [status, setStatus] = useState(null);
  const base = app ? String(app) : '';
  const ctx = useMemo(() => {
    const top = () => pages.current.reduce((a, e) => (!a || e.id > a.id ? e : a), null);
    const sync = () => { if (!closed.current) setStatus(top()?.status ?? null); };
    return {
      app: base,
      put(id, title, st) {
        pages.current = [...pages.current.filter((e) => e.id !== id), { id, title, status: st }];
        sync();
        return top().title;
      },
      /** The title to show once page `id` leaves, or null to leave the title alone. */
      drop(id) {
        pages.current = pages.current.filter((e) => e.id !== id);
        sync();
        if (closed.current) return null;
        return top()?.title || base || orig.current;
      },
    };
  }, [base]);
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    closed.current = false;
    if (!pages.current.length && base) document.title = base;
    return () => {
      closed.current = true;
      if (orig.current !== null) document.title = orig.current;
    };
  }, [base]);
  useFavicon(icon, { dot: TITLE_DOT[status] || null });
  return createElement(TitleContext.Provider, { value: ctx }, children);
}

let nextId = 0;

/**
 * Sets document.title from pageTitle() while the component is mounted and puts
 * the previous title back when it unmounts. Call it once per screen with that
 * screen's parts. Under a PageTitleProvider `app` comes from it, the deepest (or
 * newest) page shows even when a parent page also calls it, and leaving a page
 * goes back to the page underneath (or just the app name). Without a provider
 * the last effect to run wins, as before.
 *   usePageTitle([project?.name, story && `${story.id} ${story.title}`], { status: building ? 'busy' : null });
 *   // "⏳ Hub · ImageViewer · IV-015 Fixed-ratio…"
 */
export function usePageTitle(parts, opts = {}) {
  const ctx = useContext(TitleContext);
  // Taken at first render: parents render before their children, so a deeper page gets a higher id.
  const idRef = useRef(null);
  if (idRef.current == null) idRef.current = ++nextId;
  const app = opts.app ?? ctx?.app;
  const hasParts = (Array.isArray(parts) ? parts : [parts]).some((p) => p != null && p !== false && String(p).trim());
  // Under a provider, a page with no parts yet (still loading) leaves the title alone.
  const title = hasParts || !ctx ? pageTitle(parts, { ...opts, app }) : '';
  const status = opts.status ?? null;
  useEffect(() => {
    if (typeof document === 'undefined' || !title) return undefined;
    if (ctx) {
      const id = idRef.current;
      document.title = ctx.put(id, title, status);
      return () => {
        const back = ctx.drop(id);
        if (back != null) document.title = back;
      };
    }
    const before = document.title;
    document.title = title;
    return () => { if (document.title === title) document.title = before; };
  }, [title, status, ctx]);
  return title;
}

function iconLink() {
  return document.querySelector('link[rel~="icon"]');
}

/**
 * Sets the tab icon to `href`, with a coloured dot in the corner when `dot` is a
 * CSS colour (e.g. TITLE_DOT.attention), so a tab too narrow for text still shows
 * it needs you. Same-origin icons only (it draws on a canvas); where a canvas
 * can't be used the plain icon is shown. Puts the old icon back on unmount.
 *   useFavicon('/icon-192.png', { dot: failed ? TITLE_DOT.attention : null });
 */
export function useFavicon(href, { dot = null, size = 64 } = {}) {
  useEffect(() => {
    if (typeof document === 'undefined' || !href) return undefined;
    let link = iconLink();
    const made = !link;
    if (made) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    const before = link.getAttribute('href');
    const beforeType = link.getAttribute('type');
    let live = true;
    const show = (url, type) => {
      if (!live) return;
      link.href = url;
      if (type) link.type = type; else link.removeAttribute('type');
    };
    show(href, null); // the browser sniffs png/svg/ico; a dot swaps in a png data URL
    if (dot) {
      let canvas = null;
      let g = null;
      try { canvas = document.createElement('canvas'); g = canvas.getContext && canvas.getContext('2d'); } catch { g = null; }
      if (g && typeof Image !== 'undefined') {
        const img = new Image();
        img.onload = () => {
          try {
            canvas.width = size; canvas.height = size;
            g.drawImage(img, 0, 0, size, size);
            const r = size * 0.22;
            const c = size - r - size * 0.04;
            g.beginPath(); g.arc(c, c, r + size * 0.05, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
            g.beginPath(); g.arc(c, c, r, 0, Math.PI * 2); g.fillStyle = dot; g.fill();
            show(canvas.toDataURL('image/png'), 'image/png');
          } catch { /* tainted or unsupported canvas: keep the plain icon */ }
        };
        img.src = href;
      }
    }
    return () => {
      live = false;
      if (made) { link.remove(); return; }
      if (before == null) link.removeAttribute('href'); else link.setAttribute('href', before);
      if (beforeType == null) link.removeAttribute('type'); else link.setAttribute('type', beforeType);
    };
  }, [href, dot, size]);
}
