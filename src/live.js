import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Live updates from the server (openSse in @mn/blocks/server/live).
 *   const { status, last } = useEventStream('/api/tasks/stream', { onMessage: (task) => merge(task), events: ['task'] });
 * status: 'connecting' | 'open' | 'waiting' (lost; trying again) | 'off'. `events` are the named events to hear besides
 * unnamed ones; onMessage(data, { event, id }) gets JSON already read. onOpen({ again }) runs on every connection:
 * reload the list when `again` is true, since anything sent while it was away was missed.
 * The browser reconnects by itself after a dropped line; after a refusal (server restarting, signed out) this tries
 * again after 2 s, then longer, up to a minute. A null url or enabled: false closes it.
 * Browsers allow only 6 open requests per site over HTTP/1.1, so open one stream per app, not one per list.
 */
export function useEventStream(url, { onMessage, onOpen, events = [], enabled = true, withCredentials = false } = {}) {
  const [status, setStatus] = useState('off');
  const [last, setLast] = useState(null);
  const cb = useRef({});
  cb.current = { onMessage, onOpen };
  const names = events.join('\n');

  useEffect(() => {
    if (!url || !enabled || typeof EventSource === 'undefined') { setStatus('off'); return undefined; }
    let es = null; let timer = null; let wait = 2000; let opened = false; let live = true;
    const hear = (e) => {
      let data = e.data;
      try { data = JSON.parse(e.data); } catch { /* plain text stays text */ }
      setLast(data);
      cb.current.onMessage?.(data, { event: e.type, id: e.lastEventId || null });
    };
    const connect = () => {
      setStatus(opened ? 'waiting' : 'connecting');
      es = new EventSource(url, { withCredentials });
      es.onopen = () => { wait = 2000; setStatus('open'); cb.current.onOpen?.({ again: opened }); opened = true; };
      es.onmessage = hear;
      for (const n of names ? names.split('\n') : []) es.addEventListener(n, hear);
      es.onerror = () => {
        if (!live) return;
        setStatus('waiting');
        // 2 = closed for good: the browser won't try again, so do it here.
        if (es.readyState === 2) { es.close(); timer = setTimeout(connect, wait); wait = Math.min(wait * 2, 60_000); }
      };
    };
    connect();
    return () => { live = false; clearTimeout(timer); es?.close(); };
  }, [url, enabled, names, withCredentials]);

  return { status, last };
}

/**
 * Runs fn every ms while the page is showing, and at once on mount and when the person comes back to the tab.
 *   const { refresh, error } = usePoll(({ signal, headers }) => load({ signal, headers }), 30_000);
 * Never two at a time: a slow answer pushes the next one back. `signal` aborts on unmount. Pass `headers` on
 * (X-Background-Request): createAuth then doesn't count it as activity, so an unattended tab still signs out.
 * Options: enabled, immediate (true), pauseHidden (true). A failed run sets `error` and the next still comes.
 */
export function usePoll(fn, ms, { enabled = true, immediate = true, pauseHidden = true } = {}) {
  const [error, setError] = useState(null);
  const [running, setRunning] = useState(false);
  const run = useRef(fn);
  run.current = fn;
  const api = useRef(null);

  useEffect(() => {
    if (!enabled || !(ms > 0)) return undefined;
    const abort = new AbortController();
    let timer = null; let busy = null; let due = 0;
    const hidden = () => pauseHidden && document.hidden;
    const plan = (delay) => { clearTimeout(timer); due = Date.now() + delay; timer = setTimeout(() => { if (!hidden()) go(true); }, delay); };
    const go = (background) => {
      if (busy) return busy;
      clearTimeout(timer);
      setRunning(true);
      busy = (async () => {
        try {
          await run.current({ signal: abort.signal, headers: background ? { 'X-Background-Request': '1' } : {} });
          if (!abort.signal.aborted) setError(null);
        } catch (e) {
          if (!abort.signal.aborted) setError(e);
        } finally {
          busy = null;
          if (!abort.signal.aborted) { setRunning(false); plan(ms); }
        }
      })();
      return busy;
    };
    const back = () => { if (!hidden() && Date.now() >= due) go(true); };
    api.current = go;
    if (immediate && !hidden()) go(true); else plan(immediate ? 0 : ms);
    document.addEventListener('visibilitychange', back);
    return () => { abort.abort(); clearTimeout(timer); api.current = null; document.removeEventListener('visibilitychange', back); };
  }, [enabled, ms, pauseHidden, immediate]);

  /** Run now (a Refresh button): counts as the person's own activity. */
  const refresh = useCallback(() => api.current?.(false) ?? Promise.resolve(), []);
  return { refresh, error, running };
}
