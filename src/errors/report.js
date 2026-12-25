/*
 * What broke in the page, sent to the app's own server (@mn/blocks/server/errors).
 *   startErrorReports({ build: __BUILD__ });        // once, first thing in main.jsx
 */
const PER_PAGE = 20;
const AGAIN_MS = 60_000;
// Not the app's code, or not a fault: browser extensions, a blocked cross-site script with no detail, a request the page itself stopped.
const NOISE = /ResizeObserver loop|^Script error\.?$|(chrome|moz|safari-web)-extension:\/\//i;

let active = null;

/**
 * Listens for errors nothing caught and sends each to `url`. Returns a function that stops it.
 * The same error goes once a minute, 20 reports a page at most. Only the page's address goes with it, never its
 * ?query or #hash, and nothing the person typed. `ignore(error)` true drops one; `context` is a few words
 * added to `where` (or a function giving them).
 * @param {{url?: string, build?: string | null, context?: string | (() => string) | null, ignore?: ((error: any) => boolean) | null, fetch?: any}} [options]
 */
export function startErrorReports({ url = '/api/errors', build = null, context = null, ignore = null, fetch: fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
  active?.stop();
  const seen = new Map();
  let left = PER_PAGE;

  function send(error, where) {
    const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : String(error?.message || error || 'Unknown error'));
    const stack = String(e.stack || '');
    if (e.name === 'AbortError' || NOISE.test(e.message) || NOISE.test(stack)) return false;
    try { if (ignore?.(error)) return false; } catch { /* a broken filter must not hide errors */ }
    const key = `${e.message}\n${stack.split('\n')[1] || ''}`;
    const now = Date.now();
    if (left <= 0 || now - (seen.get(key) ?? -Infinity) < AGAIN_MS) return false;
    seen.set(key, now);
    left--;
    let more = null;
    try { more = typeof context === 'function' ? context() : context; } catch { /* leave it out */ }
    // keepalive: the page may be on its way out.
    Promise.resolve().then(() => fetchFn(url, {
      method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `${e.name && e.name !== 'Error' && !e.message.startsWith(e.name) ? `${e.name}: ` : ''}${e.message}`.slice(0, 1000),
        stack: stack.slice(0, 8000), url: window.location.origin + window.location.pathname,
        where: [where, more].filter(Boolean).join(' · ') || null, build,
      }),
    })).catch(() => { /* offline, or the server is what broke */ });
    return true;
  }

  const onError = (ev) => { if (ev.error || ev.message) send(ev.error || ev.message, null); };
  const onReject = (ev) => send(ev.reason ?? 'Unhandled rejection', 'promise');
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onReject);
  const me = {
    send,
    stop() {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onReject);
      if (active === me) active = null;
    },
  };
  active = me;
  return me.stop;
}

/** Reports an error the app caught itself. false when it wasn't sent (reports not started, a repeat, noise). */
export function reportError(error, { where = null } = {}) {
  return active ? active.send(error, where) : false;
}

async function ask(fetchFn, url, init) {
  const res = await fetchFn(url, { credentials: 'same-origin', ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

/** fetch wrapper for the list: list({status}) -> { items, counts }, setStatus(id, status). */
export function errorsClient(apiBase = '/api/errors', { fetch: fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
  return {
    list: ({ status = 'open' } = {}) => ask(fetchFn, `${apiBase}?status=${encodeURIComponent(status)}`),
    setStatus: (id, status) => ask(fetchFn, `${apiBase}/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }),
  };
}
