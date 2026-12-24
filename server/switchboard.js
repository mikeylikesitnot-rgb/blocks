/*
 * Client for Switchboard, the app that holds the email, Slack, alert, text and push logins for every
 * other app (BLK-127, docs/decisions/switchboard.md). An app keeps only Switchboard's address and its own token.
 *
 *   import { createSwitchboard, pgOutboxStore, outboxSchemaSql } from '@mn/blocks/server/switchboard';
 *   await pool.query(outboxSchemaSql());
 *   const sb = createSwitchboard({ url: process.env.SWITCHBOARD_URL, token: process.env.SWITCHBOARD_TOKEN,
 *                                  secret: process.env.SESSION_SECRET, store: pgOutboxStore(pool) });
 *   sb.start();                                                   // retries what is waiting, every 30 s
 *   await sb.email({ to, subject, text, html });
 *   await sb.slack({ text: 'New lead' });
 *   await sb.alert({ title: 'Backup failed', text: '…' });        // ntfy
 *   await sb.sms({ to: '+12145550123', body: 'See you at 3' });
 *   createAuth({ …, mailer: sb.mailer() });                       // same shape as createMailer
 *
 * - A message Switchboard can't take right now waits in the app's own database, encrypted with `secret`,
 *   and retries for 24 hours. The same key goes with every try, so it is never sent twice.
 * - { queue: false } is for something a person is waiting on (a sign-in code): it is sent now or it throws.
 * - { sensitive: true } keeps the subject out of Switchboard's log. Such a message is never queued.
 * Needs nothing but node (the stores take a pg Pool or a better-sqlite3 Database).
 */
import { randomUUID } from 'node:crypto';
import { decrypt, encrypt } from './crypto.js';

const OUTBOX_SALT = 'mn-switchboard-outbox';
/** How long a waiting message keeps being retried. */
export const OUTBOX_MAX_AGE = 24 * 60 * 60 * 1000;
const LEASE = 2 * 60 * 1000;
const BACKOFF = [30, 60, 5 * 60, 15 * 60, 30 * 60, 60 * 60].map((s) => s * 1000);
const PATHS = { email: 'email', slack: 'slack', alert: 'alert', sms: 'sms', webPush: 'push/web', androidPush: 'push/android' };

/** What Switchboard (or the connection to it) said. `retry` is true when trying later can work. */
export class SwitchboardError extends Error {
  constructor(message, { status = 0, code = 'unreachable', retry = false } = {}) {
    super(message);
    this.name = 'SwitchboardError';
    this.status = status;
    this.code = code;
    this.retry = retry;
  }
}

// 401 is retried too: while a token is being replaced, messages wait instead of being lost.
const canRetry = (status) => status === 401 || status === 408 || status === 429 || status >= 500;

const wire = (kind, message) => {
  if (kind !== 'email' || !message.attachments?.length) return message;
  return {
    ...message,
    attachments: message.attachments.map(({ filename, content, contentType }) => {
      if (content == null) throw new Error('Switchboard attachments need `content` (a Buffer or string).');
      return { filename, contentType, content: Buffer.from(content).toString('base64') };
    }),
  };
};

export function createSwitchboard({
  url, token, secret, store = null, fetch: fetchFn = (...a) => globalThis.fetch(...a),
  now = () => Date.now(), logger = console, timeoutMs = 25_000, everyMs = 30_000,
} = {}) {
  const base = String(url || '').replace(/\/+$/, '');
  const configured = Boolean(base && token);
  if (configured && store && !secret) throw new Error('createSwitchboard: a store needs `secret` (waiting messages are encrypted with it)');

  async function post(kind, body, key) {
    if (!configured) throw new SwitchboardError('Switchboard is not set up: SWITCHBOARD_URL and SWITCHBOARD_TOKEN are needed.', { code: 'not_configured' });
    let res;
    try {
      res = await fetchFn(`${base}/v1/${PATHS[kind]}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': key },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new SwitchboardError(`Switchboard can't be reached (${err?.name === 'TimeoutError' ? 'no answer in time' : err?.message || err}).`, { retry: true });
    }
    const out = await res.json().catch(() => null);
    if (res.ok && out) return out;
    throw new SwitchboardError(out?.error || `Switchboard answered ${res.status}.`, {
      status: res.status, code: out?.code || 'error',
      // `final`: Switchboard took the message and has given up on it, so the same key can only fail again.
      retry: !out?.final && canRetry(res.status),
    });
  }

  /** -> {status: 'sent' | 'queued' (Switchboard retries it) | 'waiting' (this app does), id, …} or throws SwitchboardError. */
  async function send(kind, message, { queue = true, sensitive = false, key = randomUUID() } = {}) {
    if (!PATHS[kind]) throw new Error(`Switchboard has no "${kind}" service.`);
    const mayWait = queue && !sensitive;
    const body = { ...wire(kind, message), queue: mayWait, sensitive };
    try {
      return await post(kind, body, key);
    } catch (err) {
      if (!mayWait || !store || !err.retry) throw err;
      const at = now();
      await store.add({ id: key, kind, body: encrypt(JSON.stringify(body), secret, OUTBOX_SALT), createdAt: at, nextAt: at + BACKOFF[0] });
      logger.warn?.(`[switchboard] ${kind} is waiting: ${err.message}`);
      return { status: 'waiting', id: key };
    }
  }

  let running = null;
  /** Sends what is due. -> {sent, dropped, waiting}. One run at a time. */
  function flush() {
    running ??= run().finally(() => { running = null; });
    return running;
  }
  async function run() {
    const out = { sent: 0, dropped: 0, waiting: 0 };
    if (!store || !configured) return out;
    for (let i = 0; i < 200; i++) {
      const row = await store.claim(now(), now() + LEASE);
      if (!row) break;
      let body;
      try { body = JSON.parse(decrypt(row.body, secret, OUTBOX_SALT)); } catch {
        logger.error?.(`[switchboard] dropped a waiting ${row.kind}: it can't be read (was the app's secret changed?)`);
        await store.remove(row.id); out.dropped++;
        continue;
      }
      try {
        await post(row.kind, body, row.id);
        await store.remove(row.id); out.sent++;
      } catch (err) {
        if (!err.retry || now() - row.createdAt >= OUTBOX_MAX_AGE) {
          logger.error?.(`[switchboard] gave up on a waiting ${row.kind}: ${err.message}`);
          await store.remove(row.id); out.dropped++;
          continue;
        }
        await store.later(row.id, now() + BACKOFF[Math.min(row.attempts, BACKOFF.length - 1)]);
        out.waiting++;
        // Switchboard itself is away: the rest would fail the same way.
        if (!err.status) break;
      }
    }
    return out;
  }

  let timer = null;
  const quietly = (p) => p.catch((err) => logger.warn?.(`[switchboard] ${err?.message || err}`));

  return {
    configured,
    send,
    email: (m, o) => send('email', m, o),
    slack: (m, o) => send('slack', m, o),
    alert: (m, o) => send('alert', m, o),
    sms: (m, o) => send('sms', m, o),
    /** {subscription, payload, ttl} -> 'ok' | 'gone' (that browser unsubscribed). */
    webPush: async (m) => ((await send('webPush', m, { queue: false })).status === 'gone' ? 'gone' : 'ok'),
    /** pushSender's `deliver`: {token, sealed, ttl} -> 'ok' | 'gone'. */
    androidPush: async (m) => ((await send('androidPush', m, { queue: false })).status === 'gone' ? 'gone' : 'ok'),
    /** Same shape as createMailer: send() now or throw (subject kept out of the log), sendQuietly() may wait. */
    mailer: (defaults = {}) => ({
      send: ({ sensitive = true, ...m }) => send('email', { ...defaults, ...m }, { queue: false, sensitive }),
      sendQuietly: ({ sensitive: _s, ...m }) => { quietly(send('email', { ...defaults, ...m })); },
      verify: async () => { if (!configured) throw new Error('Switchboard is not set up.'); return true; },
    }),
    flush,
    start() {
      if (!timer && store && configured) {
        timer = setInterval(() => quietly(flush()), everyMs);
        timer.unref?.();
        quietly(flush());
      }
      return this;
    },
    stop() { clearInterval(timer); timer = null; },
  };
}

// ---- stores: add, claim(now, leaseUntil), later(id, nextAt), remove(id) -------------------

const IDENT = /^[a-z_][a-z0-9_]*$/i;
const ident = (name) => { if (!IDENT.test(name)) throw new Error(`Invalid SQL identifier: ${name}`); return name; };
const toRow = (r) => ({ id: r.id, kind: r.kind, body: r.body, attempts: Number(r.attempts), createdAt: Number(r.created_at) });

/** CREATE TABLE for Postgres and SQLite. Idempotent. */
export function outboxSchemaSql({ table = 'switchboard_outbox' } = {}) {
  const t = ident(table);
  return `
CREATE TABLE IF NOT EXISTS ${t} (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  next_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t}_next ON ${t} (next_at);
`;
}

/** In-memory outbox, for tests and demos: what waits is lost on a restart. */
export function memoryOutboxStore() {
  const rows = new Map();
  return {
    rows,
    async add({ id, kind, body, createdAt, nextAt }) { if (!rows.has(id)) rows.set(id, { id, kind, body, attempts: 0, createdAt, nextAt }); },
    async claim(now, leaseUntil) {
      const r = [...rows.values()].filter((x) => x.nextAt <= now).sort((a, b) => a.nextAt - b.nextAt)[0];
      if (!r) return null;
      r.nextAt = leaseUntil; r.attempts += 1;
      return { id: r.id, kind: r.kind, body: r.body, attempts: r.attempts, createdAt: r.createdAt };
    },
    async later(id, nextAt) { const r = rows.get(id); if (r) r.nextAt = nextAt; },
    async remove(id) { rows.delete(id); },
  };
}

/** Postgres outbox on a pg Pool. Create the table first with outboxSchemaSql(). */
export function pgOutboxStore(pool, { table = 'switchboard_outbox' } = {}) {
  const t = ident(table);
  return {
    async add({ id, kind, body, createdAt, nextAt }) {
      await pool.query(`INSERT INTO ${t} (id, kind, body, created_at, next_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`, [id, kind, body, createdAt, nextAt]);
    },
    // One statement, so two processes never take the same message.
    async claim(now, leaseUntil) {
      const { rows } = await pool.query(
        `UPDATE ${t} SET next_at = $2, attempts = attempts + 1
         WHERE id = (SELECT id FROM ${t} WHERE next_at <= $1 ORDER BY next_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, [now, leaseUntil]);
      return rows[0] ? toRow(rows[0]) : null;
    },
    async later(id, nextAt) { await pool.query(`UPDATE ${t} SET next_at = $2 WHERE id = $1`, [id, nextAt]); },
    async remove(id) { await pool.query(`DELETE FROM ${t} WHERE id = $1`, [id]); },
  };
}

/** SQLite outbox on a better-sqlite3 Database; makes its table. */
export function sqliteOutboxStore(db, { table = 'switchboard_outbox' } = {}) {
  const t = ident(table);
  db.exec(outboxSchemaSql({ table }));
  return {
    async add({ id, kind, body, createdAt, nextAt }) {
      db.prepare(`INSERT INTO ${t} (id, kind, body, created_at, next_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`).run(id, kind, body, createdAt, nextAt);
    },
    async claim(now, leaseUntil) {
      const r = db.prepare(`UPDATE ${t} SET next_at = ?, attempts = attempts + 1
        WHERE id = (SELECT id FROM ${t} WHERE next_at <= ? ORDER BY next_at LIMIT 1) RETURNING *`).get(leaseUntil, now);
      return r ? toRow(r) : null;
    },
    async later(id, nextAt) { db.prepare(`UPDATE ${t} SET next_at = ? WHERE id = ?`).run(nextAt, id); },
    async remove(id) { db.prepare(`DELETE FROM ${t} WHERE id = ?`).run(id); },
  };
}
