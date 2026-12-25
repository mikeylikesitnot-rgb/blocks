/*
 * Live updates from the server over one open request (server-sent events), for useEventStream (BLK-104).
 *
 *   import { openSse } from '@mn/blocks/server/live';
 *   app.get('/api/tasks/stream', auth.requireAuth, (req, res) => {
 *     const live = openSse(res);
 *     const off = tasks.onChange((t) => live.send(t, { event: 'task', id: t.version }));
 *     live.onClose(off);
 *   });
 *
 * - A comment every `pingMs` keeps proxies from closing a quiet stream.
 * - The stream ends after `maxMinutes` and the browser opens a new one. That new request goes through the
 *   sign-in check again, so someone signed out or removed stops getting updates.
 * - An open stream doesn't count as someone being there: requireAuth doesn't renew the session for it.
 * - Behind compression(), leave these routes out of it, or events wait in its buffer.
 * Only node.
 */

/** @returns {{send: (data: any, options?: {event?: string, id?: string | number}) => boolean, close: () => void, onClose: (fn: () => void) => void, readonly closed: boolean}} */
export function openSse(res, { pingMs = 20_000, maxMinutes = 30, retryMs = 2000 } = {}) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: ${Math.round(retryMs)}\n\n`);
  const closers = [];
  let closed = false;
  const write = (text) => {
    if (closed || res.writableEnded || res.destroyed) return false;
    res.write(text);
    return true;
  };
  const ping = setInterval(() => write(': ping\n\n'), pingMs);
  const end = maxMinutes > 0 ? setTimeout(() => close(), Math.min(maxMinutes, 1440) * 60_000) : null;
  ping.unref?.();
  end?.unref?.();
  const done = () => {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    clearTimeout(end);
    for (const fn of closers.splice(0)) { try { fn(); } catch { /* the others still run */ } }
  };
  function close() { if (!closed) res.end(); done(); }
  res.on('close', done);
  // One line only: a line break would start a new field.
  const field = (v) => String(v).replace(/[\r\n]+/g, ' ');
  return {
    /** Sends JSON. -> false when the page has gone. */
    send(data, { event, id } = {}) {
      return write(`${event ? `event: ${field(event)}\n` : ''}${id != null ? `id: ${field(id)}\n` : ''}data: ${JSON.stringify(data ?? null)}\n\n`);
    },
    close,
    onClose(fn) { if (closed) fn(); else closers.push(fn); },
    get closed() { return closed; },
  };
}
