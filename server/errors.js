/*
 * Error reports: what broke in people's browsers and on the server, grouped, in the app's own
 * database, with one message when something new breaks (BLK-145, docs/decisions/errors.md).
 *
 *   import { createErrorReports, pgErrorStore, errorSchemaSql } from '@mn/blocks/server/errors';
 *   await pool.query(errorSchemaSql());
 *   const errors = createErrorReports({ app: 'NextGen', build: version.commit, store: pgErrorStore(pool),
 *     notify: ({ title, text }) => sb.alert({ title, text }) });
 *   app.use('/api/errors', auth.optionalAuth, errors.router({ admin: [auth.requireAuth, auth.requireRole('admin')] }));
 *   app.use(errors.handler());                         // last, after every route
 *   try { … } catch (err) { errors.capture(err, { where: 'nightly sync' }); }
 *
 * In the page: startErrorReports() and <ErrorBoundary> from @mn/blocks/errors; <ErrorReports /> is the list.
 *
 * - The same error is one row with a count. "Same" ignores numbers, ids, line numbers and build hashes.
 * - notify runs once when an error is new, and once when a resolved one comes back; at most
 *   `notifyPerHour` an hour each for pages and the server, so a bad deploy (or a stranger posting junk) can't flood a phone.
 * - Before saving: addresses lose their ?query and #hash, and emails, tokens and long keys are blanked.
 * - POST / takes reports from anyone, signed in or not (the sign-in page can break too), rate limited.
 * - A report that can't be saved is logged and dropped: reporting never breaks the page or the request.
 * Needs express and express-rate-limit.
 */
import express from 'express';
import { createHash } from 'node:crypto';
import { createLimiter } from './rateLimit.js';
import { ident, pgRunner, sqliteRunner } from './sqlKit.js';

export const ERROR_STATUSES = ['open', 'resolved', 'ignored'];
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const SAVE_WAIT_MS = 2000;

/** Text safe to keep: no query strings, emails, tokens or keys. Every repeat is bounded: anyone may post here, so none may be slow. */
export function scrubError(text, max = 8000) {
  return String(text ?? '')
    .slice(0, max * 2)
    .replace(/(\b[a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/@]{1,200}@/gi, '$1')
    .replace(/(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s?#"'()]{0,500})[?#][^\s"')]*/gi, '$1')
    .replace(/\?[\w.%[\]-]{1,100}=[^\s"')]*/g, '')
    .replace(/[^\s@"'<>(),;:]{1,64}@[^\s@"'<>(),;:]{1,200}\.[a-z]{2,24}/gi, '[email]')
    .replace(/\b(bearer|basic)\s+[^\s"',]+/gi, '$1 [hidden]')
    .replace(/((?:token|passw(?:or)?d|secret|api[-_]?key|authorization|session|cookie)["']?\s{0,5}[=:]\s{0,5}["']?)(?!\[hidden\]|bearer |basic )[^\s"',;&)]+/gi, '$1[hidden]')
    .replace(/[A-Za-z0-9_-]{32,}/g, (s) => (/\d/.test(s) ? '[hidden]' : s))
    .slice(0, max);
}

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
// "/assets/index-Ab12Cd34.js:10:523" -> "/assets/index.js": a new build is the same error.
const frameOf = (stack) => {
  const line = String(stack || '').split('\n').find((l) => /(^\s*at\s)|@/.test(l) && !/node_modules|node:internal/.test(l)) || '';
  return line.replace(/:\d+(:\d+)?\)?\s*$/, '').replace(/[-.][A-Za-z0-9_-]{8,40}(?=\.m?jsx?)/g, '').replace(/https?:\/\/[^/\s]+/g, '').trim();
};
const shapeOf = (message) => oneLine(message).toLowerCase()
  .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '#').replace(/\b[0-9a-f]{12,}\b/g, '#').replace(/\d+/g, '#').slice(0, 300);

/** The id an error is grouped under. */
export function errorId({ app = '', kind = 'server', message = '', stack = '' }) {
  return createHash('sha256').update([app, kind, shapeOf(message), frameOf(stack)].join('\n')).digest('hex').slice(0, 24);
}

/**
 * @param {{store?: any, app?: string, build?: string | null, notify?: (e: {event: 'new' | 'back', title: string, text: string, item: any}) => any, notifyPerHour?: number, keepDays?: number, maxRows?: number, now?: () => number, logger?: any}} [options]
 */
export function createErrorReports({
  store, app = 'app', build = null, notify = null, notifyPerHour = 10, keepDays = 90, maxRows = 1000,
  now = () => Date.now(), logger = console,
} = {}) {
  if (!store?.record) throw new Error('createErrorReports needs a store (pgErrorStore, sqliteErrorStore or memoryErrorStore)');
  // Counted apart: anyone can post a page error, and that must not use up the server's alerts.
  const told = { server: [], browser: [] };
  const held = new Set(); // errors whose alert didn't fit; they alert the next time they happen
  let prunedAt = 0;

  async function tell(event, item) {
    if (!notify) return;
    const at = now();
    const sent = told[item.kind];
    while (sent.length && at - sent[0] >= HOUR) sent.shift();
    if (sent.length >= notifyPerHour) { if (held.size < 1000) held.add(item.id); return; }
    held.delete(item.id);
    sent.push(at);
    const last = sent.length === notifyPerHour ? '\nNo more alerts for up to an hour; the rest are in the list.' : '';
    try {
      await notify({
        event, item,
        title: `${app}: ${event === 'back' ? 'an error came back' : 'new error'}`,
        text: `${item.message.slice(0, 300)}${item.url ? `\n${item.url}` : ''}${last}`,
      });
    } catch (err) { logger.warn?.(`[errors] could not send the alert: ${err?.message || err}`); }
  }

  /** Saves one report. -> {id, event: 'new' | 'back' | 'again'} or null when it couldn't. Never throws. */
  async function save({ kind, message, stack, url, where, agent, userId, fromBuild }) {
    try {
      const at = now();
      const item = {
        app, kind,
        message: oneLine(scrubError(message, 500)) || 'Unknown error',
        stack: scrubError(stack, 8000) || null,
        url: url ? scrubError(url, 500) : null,
        place: where ? oneLine(scrubError(where, 200)) : null,
        build: fromBuild ? String(fromBuild).slice(0, 80) : build,
        agent: agent ? String(agent).slice(0, 300) : null,
        userId: userId == null ? null : String(userId).slice(0, 100),
        at,
      };
      item.id = errorId(item);
      const { event, status } = await store.record(item);
      // Not waited for: a slow alert service must not hold up the request that failed.
      if (status === 'open' && (event !== 'again' || held.has(item.id))) tell(event === 'back' ? 'back' : 'new', item);
      if (at - prunedAt > HOUR) {
        prunedAt = at;
        await store.prune({ before: at - keepDays * DAY, maxRows });
      }
      return { id: item.id, event };
    } catch (err) {
      logger.error?.(`[errors] could not save a report: ${err?.message || err}`);
      return null;
    }
  }

  // The person's request waits for the report this long, no more: the database may be what broke.
  const briefly = (work) => {
    let timer;
    return Promise.race([work, new Promise((done) => { timer = setTimeout(done, SAVE_WAIT_MS, null); })]).finally(() => clearTimeout(timer));
  };

  /** Reports an error the server caught. `req` fills in the address and the person. */
  function capture(error, { where, req, url, userId } = {}) {
    const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : (error?.message || 'Unknown error'));
    return save({
      kind: 'server', message: e.message || e.name, stack: e.stack, where,
      url: url ?? (req ? `${req.method} ${String(req.originalUrl || req.url || '').split('?')[0]}` : null),
      agent: req?.get?.('user-agent'), userId: userId ?? req?.user?.id,
    });
  }

  /**
   * Express error middleware; mount it last. Reports what would be a 500 and answers { error, id }
   * with no detail. { respond: false } reports and passes the error on to the app's own handler.
   */
  function handler({ respond = true, message = 'Something went wrong. Please try again.' } = {}) {
    // Four arguments: that is how Express knows it is an error handler.
    return async (err, req, res, next) => {
      const status = Number(err?.status || err?.statusCode) || 500;
      const saved = status >= 500 ? await briefly(capture(err, { req })) : null;
      if (!respond || res.headersSent) return next(err);
      if (status >= 500) logger.error?.(err);
      const safe = status < 500 && err?.expose !== false && err?.message;
      return res.status(status).json({ error: safe || message, ...(saved ? { id: saved.id } : {}) });
    };
  }

  /**
   * POST /        a report from a page (startErrorReports sends these) -> 204
   * GET /         ?status=open|resolved|ignored|all -> { items, counts }   only with `admin`
   * PATCH /:id    { status }                                               only with `admin`
   * admin: middleware (or a list) that lets only the right people through. Without it the list answers 404.
   */
  function router({ admin = null, limiter = undefined } = {}) {
    const r = express.Router();
    const limit = limiter === false ? (_q, _s, n) => n() : limiter || createLimiter({ minutes: 15, limit: 60, message: 'Too many reports' });
    r.post('/', limit, express.json({ limit: '32kb' }), async (req, res) => {
      const b = req.body;
      if (!b || typeof b.message !== 'string' || !b.message.trim()) return res.status(400).json({ error: 'Send { message }' });
      const str = (v) => (typeof v === 'string' ? v : null);
      await briefly(save({
        kind: 'browser', message: b.message, stack: str(b.stack), url: str(b.url), where: str(b.where),
        fromBuild: str(b.build), agent: req.get('user-agent'), userId: req.user?.id,
      }));
      return res.status(204).end();
    });
    if (admin) {
      const gate = [].concat(admin);
      const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
      r.get('/', ...gate, wrap(async (req, res) => {
        const status = req.query.status === 'all' ? null : ERROR_STATUSES.includes(req.query.status) ? req.query.status : 'open';
        res.json({ items: await store.list({ status, limit: 200 }), counts: await store.counts() });
      }));
      r.patch('/:id', ...gate, express.json({ limit: '2kb' }), wrap(async (req, res) => {
        if (!ERROR_STATUSES.includes(req.body?.status)) return res.status(400).json({ error: `status is one of ${ERROR_STATUSES.join(', ')}` });
        if (!(await store.setStatus(req.params.id, req.body.status))) return res.status(404).json({ error: 'That error is no longer in the list' });
        return res.json({ ok: true });
      }));
    }
    return r;
  }

  return { capture, handler, router };
}

// ---- stores: record(item) -> {event, status}, list({status, limit}), counts(), setStatus(id, status), prune({before, maxRows})

/** CREATE TABLE for Postgres and SQLite. Idempotent. */
export function errorSchemaSql({ table = 'error_reports' } = {}) {
  const t = ident(table);
  return `
CREATE TABLE IF NOT EXISTS ${t} (
  id TEXT PRIMARY KEY,
  app TEXT NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT,
  url TEXT,
  place TEXT,
  build TEXT,
  agent TEXT,
  user_id TEXT,
  count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  first_seen BIGINT NOT NULL,
  last_seen BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t}_status_seen ON ${t} (status, last_seen);
`;
}

const toItem = (r) => ({
  id: r.id, app: r.app, kind: r.kind, message: r.message, stack: r.stack, url: r.url, where: r.place, build: r.build,
  agent: r.agent, userId: r.user_id, count: Number(r.count), status: r.status,
  firstSeen: Number(r.first_seen), lastSeen: Number(r.last_seen),
});

function sqlErrorStore(q, { table = 'error_reports' } = {}) {
  const t = ident(table);
  return {
    async record(i) {
      const back = await q(`UPDATE ${t} SET status = 'open' WHERE id = $1 AND status = 'resolved' RETURNING id`, [i.id]);
      const [row] = await q(
        `INSERT INTO ${t} (id, app, kind, message, stack, url, place, build, agent, user_id, first_seen, last_seen)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
         ON CONFLICT (id) DO UPDATE SET count = ${t}.count + 1, message = excluded.message, stack = excluded.stack,
           url = excluded.url, place = excluded.place, build = excluded.build, agent = excluded.agent,
           user_id = excluded.user_id, last_seen = excluded.last_seen
         RETURNING count, status`,
        [i.id, i.app, i.kind, i.message, i.stack, i.url, i.place, i.build, i.agent, i.userId, i.at]);
      return { event: Number(row.count) === 1 ? 'new' : back.length ? 'back' : 'again', status: row.status };
    },
    async list({ status = null, limit = 200 } = {}) {
      const rows = status
        ? await q(`SELECT * FROM ${t} WHERE status = $1 ORDER BY last_seen DESC LIMIT $2`, [status, limit])
        : await q(`SELECT * FROM ${t} ORDER BY last_seen DESC LIMIT $1`, [limit]);
      return rows.map(toItem);
    },
    async counts() {
      const out = { open: 0, resolved: 0, ignored: 0 };
      for (const r of await q(`SELECT status, COUNT(*) AS n FROM ${t} GROUP BY status`)) out[r.status] = Number(r.n);
      return out;
    },
    async setStatus(id, status) { return (await q(`UPDATE ${t} SET status = $2 WHERE id = $1 RETURNING id`, [id, status])).length === 1; },
    // Over the limit, page errors seen once go first, so junk can't push out one that keeps happening.
    async prune({ before, maxRows }) {
      await q(`DELETE FROM ${t} WHERE last_seen < $1`, [before]);
      await q(`DELETE FROM ${t} WHERE id IN (SELECT id FROM ${t} ORDER BY CASE WHEN count > 1 OR kind = 'server' THEN 0 ELSE 1 END, last_seen DESC LIMIT 1000000 OFFSET $1)`, [maxRows]);
    },
  };
}

/** Postgres store on a pg Pool. Create the table first with errorSchemaSql(). */
export const pgErrorStore = (pool, options) => sqlErrorStore(pgRunner(pool), options);

/** SQLite store on a better-sqlite3 Database; makes its table. */
export function sqliteErrorStore(db, options) {
  db.exec(errorSchemaSql(options));
  return sqlErrorStore(sqliteRunner(db), options);
}

/** In-memory store, for tests and demos. */
export function memoryErrorStore() {
  const rows = new Map();
  const sorted = () => [...rows.values()].sort((a, b) => b.lastSeen - a.lastSeen);
  return {
    rows,
    async record({ at, place, ...i }) {
      const old = rows.get(i.id);
      const status = !old || old.status === 'resolved' ? 'open' : old.status;
      rows.set(i.id, { ...i, where: place, status, count: (old?.count || 0) + 1, firstSeen: old?.firstSeen ?? at, lastSeen: at });
      return { event: !old ? 'new' : old.status === 'resolved' ? 'back' : 'again', status };
    },
    async list({ status = null, limit = 200 } = {}) { return sorted().filter((r) => !status || r.status === status).slice(0, limit).map((r) => ({ ...r })); },
    async counts() { const out = { open: 0, resolved: 0, ignored: 0 }; for (const r of rows.values()) out[r.status]++; return out; },
    async setStatus(id, status) { const r = rows.get(id); if (r) r.status = status; return !!r; },
    async prune({ before, maxRows }) {
      for (const r of [...rows.values()]) if (r.lastSeen < before) rows.delete(r.id);
      for (const r of sorted().sort((a, b) => Number(b.count > 1 || b.kind === 'server') - Number(a.count > 1 || a.kind === 'server')).slice(maxRows)) rows.delete(r.id);
    },
  };
}
