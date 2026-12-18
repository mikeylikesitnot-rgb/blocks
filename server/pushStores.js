/*
 * Stores for pushRouter and pushSender (./push.js). The router and sender do the rules and the
 * encryption; a store only reads and writes rows. Every store returns the same shapes:
 *
 *   device {id, userId, name, prefs {}, payload (encrypted token + key), createdAt, seenAt}  (ISO dates)
 *
 * Methods (all async):
 *   saveDevice({userId, tokenHash, payload, name, prefs?, replaces?, now}) -> id
 *       One row per Firebase token: a phone signed in by someone else moves to them, with fresh
 *       choices (prefs or {}) and no sent rows. Otherwise prefs undefined keeps the row's choices.
 *       replaces: the id the phone had before (a new token).
 *   listDevices(userId) -> [device]          getDevice(id) -> device | null
 *   updatePrefs(id, prefs)                   removeDevice(id)   (its sent rows go too)
 *   markSent(deviceId, key, now) -> true the first time only (an alert goes once per phone)
 *   unmarkSent(deviceId, key)                (the send failed: a later send may try again)
 *   claimSent(deviceId, key, now) -> 'claimed' once, then 'used'; 'missing' when there's no row
 *       (pruned, or never sent). A typed answer works once.
 *   releaseSent(deviceId, key)               (the answer failed: it can be tried again)
 *   pruneSent(before)                        (rows older than that; call daily)
 *
 * Tables default to push_devices and push_sent (prefix option). The same SQL serves Postgres
 * and SQLite.
 */
import { randomUUID } from 'node:crypto';

const IDENT = /^[a-z_][a-z0-9_]*$/i;
function tablesOf({ prefix = 'push_' } = {}) {
  const t = { devices: `${prefix}devices`, sent: `${prefix}sent` };
  for (const name of Object.values(t)) if (!IDENT.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return t;
}

const iso = (ms) => new Date(Number(ms)).toISOString();
const parse = (s) => { try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const deviceRow = (r) => ({
  id: r.id, userId: r.user_id, name: r.name, prefs: parse(r.prefs), payload: r.payload,
  createdAt: iso(r.created_at), seenAt: iso(r.seen_at),
});

/** CREATE TABLE statements (Postgres and SQLite). Idempotent. */
export function pushSchemaSql(opts = {}) {
  const t = tablesOf(opts);
  return `
CREATE TABLE IF NOT EXISTS ${t.devices} (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL,
  name TEXT NOT NULL,
  prefs TEXT NOT NULL DEFAULT '{}',
  created_at BIGINT NOT NULL,
  seen_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.devices}_user ON ${t.devices} (user_id);
CREATE TABLE IF NOT EXISTS ${t.sent} (
  device_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  sent_at BIGINT NOT NULL,
  used_at BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (device_id, item_key)
);
`;
}

const upsertSql = (t, p) => `INSERT INTO ${t.devices} (id, user_id, token_hash, payload, name, prefs, created_at, seen_at)
VALUES (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)}, ${p(6)}, ${p(7)}, ${p(7)})
ON CONFLICT (token_hash) DO UPDATE SET user_id = excluded.user_id, payload = excluded.payload, name = excluded.name,
  prefs = CASE WHEN ${p(8)} = 1 OR ${t.devices}.user_id <> excluded.user_id THEN excluded.prefs ELSE ${t.devices}.prefs END,
  seen_at = excluded.seen_at
RETURNING id`;

// ---- Memory ------------------------------------------------------------------------

/** In-memory store, for tests, the demo and prototypes. */
export function memoryPushStore() {
  const devices = new Map(); // id -> row
  const sent = new Map(); // `${device}\n${key}` -> {sentAt, usedAt}
  const k = (d, key) => `${d}\n${key}`;
  return {
    async saveDevice({ userId, tokenHash, payload, name, prefs, replaces, now = Date.now() }) {
      if (replaces) {
        const old = devices.get(replaces);
        if (old && old.user_id === String(userId) && old.token_hash !== tokenHash) await this.removeDevice(replaces);
      }
      const same = [...devices.values()].find((r) => r.token_hash === tokenHash);
      if (same) {
        if (same.user_id !== String(userId)) {
          for (const key of [...sent.keys()]) if (key.startsWith(`${same.id}\n`)) sent.delete(key);
          same.prefs = JSON.stringify(prefs ?? {});
        }
        Object.assign(same, { user_id: String(userId), payload, name, seen_at: now, ...(prefs !== undefined ? { prefs: JSON.stringify(prefs) } : {}) });
        return same.id;
      }
      const id = randomUUID();
      devices.set(id, { id, user_id: String(userId), token_hash: tokenHash, payload, name, prefs: JSON.stringify(prefs ?? {}), created_at: now, seen_at: now });
      return id;
    },
    async listDevices(userId) {
      return [...devices.values()].filter((r) => r.user_id === String(userId)).sort((a, b) => a.created_at - b.created_at).map(deviceRow);
    },
    async getDevice(id) { const r = devices.get(id); return r ? deviceRow(r) : null; },
    async updatePrefs(id, prefs) { const r = devices.get(id); if (r) r.prefs = JSON.stringify(prefs ?? {}); },
    async removeDevice(id) {
      devices.delete(id);
      for (const key of [...sent.keys()]) if (key.startsWith(`${id}\n`)) sent.delete(key);
    },
    async markSent(deviceId, key, now = Date.now()) {
      if (sent.has(k(deviceId, key))) return false;
      sent.set(k(deviceId, key), { sentAt: now, usedAt: 0 });
      return true;
    },
    async unmarkSent(deviceId, key) { sent.delete(k(deviceId, key)); },
    async claimSent(deviceId, key, now = Date.now()) {
      const r = sent.get(k(deviceId, key));
      if (!r) return 'missing';
      if (r.usedAt) return 'used';
      r.usedAt = now;
      return 'claimed';
    },
    async releaseSent(deviceId, key) { const r = sent.get(k(deviceId, key)); if (r) r.usedAt = 0; },
    async pruneSent(before) { for (const [key, r] of sent) if (r.sentAt < before) sent.delete(key); },
  };
}

// ---- Postgres ----------------------------------------------------------------------

/** Postgres store on a pg Pool. Create the tables first with pushSchemaSql(). */
export function pgPushStore(pool, opts = {}) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pgPushStore needs a pg Pool');
  const t = tablesOf(opts);
  const q = (sql, args) => pool.query(sql, args);
  return {
    async saveDevice({ userId, tokenHash, payload, name, prefs, replaces, now = Date.now() }) {
      if (replaces) {
        await q(`DELETE FROM ${t.sent} WHERE device_id = $1 AND EXISTS (SELECT 1 FROM ${t.devices} WHERE id = $1 AND user_id = $2 AND token_hash <> $3)`, [replaces, String(userId), tokenHash]);
        await q(`DELETE FROM ${t.devices} WHERE id = $1 AND user_id = $2 AND token_hash <> $3`, [replaces, String(userId), tokenHash]);
      }
      // Moving to someone else: the old person's sent rows go (their buttons stop working).
      await q(`DELETE FROM ${t.sent} WHERE device_id IN (SELECT id FROM ${t.devices} WHERE token_hash = $1 AND user_id <> $2)`, [tokenHash, String(userId)]);
      const { rows } = await q(upsertSql(t, (n) => (n === 8 ? '$8::int' : `$${n}`)), [
        randomUUID(), String(userId), tokenHash, payload, name, JSON.stringify(prefs ?? {}), now, prefs !== undefined ? 1 : 0,
      ]);
      return rows[0].id;
    },
    async listDevices(userId) {
      return (await q(`SELECT * FROM ${t.devices} WHERE user_id = $1 ORDER BY created_at`, [String(userId)])).rows.map(deviceRow);
    },
    async getDevice(id) { const { rows } = await q(`SELECT * FROM ${t.devices} WHERE id = $1`, [id]); return rows[0] ? deviceRow(rows[0]) : null; },
    async updatePrefs(id, prefs) { await q(`UPDATE ${t.devices} SET prefs = $2 WHERE id = $1`, [id, JSON.stringify(prefs ?? {})]); },
    async removeDevice(id) {
      await q(`DELETE FROM ${t.sent} WHERE device_id = $1`, [id]);
      await q(`DELETE FROM ${t.devices} WHERE id = $1`, [id]);
    },
    async markSent(deviceId, key, now = Date.now()) {
      return (await q(`INSERT INTO ${t.sent} (device_id, item_key, sent_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [deviceId, key, now])).rowCount === 1;
    },
    async unmarkSent(deviceId, key) { await q(`DELETE FROM ${t.sent} WHERE device_id = $1 AND item_key = $2`, [deviceId, key]); },
    async claimSent(deviceId, key, now = Date.now()) {
      if ((await q(`UPDATE ${t.sent} SET used_at = $3 WHERE device_id = $1 AND item_key = $2 AND used_at = 0`, [deviceId, key, now])).rowCount === 1) return 'claimed';
      return (await q(`SELECT 1 FROM ${t.sent} WHERE device_id = $1 AND item_key = $2`, [deviceId, key])).rowCount ? 'used' : 'missing';
    },
    async releaseSent(deviceId, key) { await q(`UPDATE ${t.sent} SET used_at = 0 WHERE device_id = $1 AND item_key = $2`, [deviceId, key]); },
    async pruneSent(before) { await q(`DELETE FROM ${t.sent} WHERE sent_at < $1`, [before]); },
  };
}

// ---- SQLite ------------------------------------------------------------------------

/** SQLite store on a better-sqlite3 Database; makes its tables. */
export function sqlitePushStore(db, opts = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('sqlitePushStore needs a better-sqlite3 Database');
  const t = tablesOf(opts);
  db.exec(pushSchemaSql(opts));
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  return {
    async saveDevice({ userId, tokenHash, payload, name, prefs, replaces, now = Date.now() }) {
      if (replaces) {
        const old = db.prepare(`SELECT id FROM ${t.devices} WHERE id = ? AND user_id = ? AND token_hash <> ?`).get(replaces, String(userId), tokenHash);
        if (old) { run(`DELETE FROM ${t.sent} WHERE device_id = ?`, replaces); run(`DELETE FROM ${t.devices} WHERE id = ?`, replaces); }
      }
      run(`DELETE FROM ${t.sent} WHERE device_id IN (SELECT id FROM ${t.devices} WHERE token_hash = ? AND user_id <> ?)`, tokenHash, String(userId));
      // Positional ?s: created_at and seen_at are two placeholders here, so `now` goes twice.
      return db.prepare(upsertSql(t, () => '?')).get(
        randomUUID(), String(userId), tokenHash, payload, name, JSON.stringify(prefs ?? {}), now, now, prefs !== undefined ? 1 : 0,
      ).id;
    },
    async listDevices(userId) {
      return db.prepare(`SELECT * FROM ${t.devices} WHERE user_id = ? ORDER BY created_at`).all(String(userId)).map(deviceRow);
    },
    async getDevice(id) { const r = db.prepare(`SELECT * FROM ${t.devices} WHERE id = ?`).get(id); return r ? deviceRow(r) : null; },
    async updatePrefs(id, prefs) { run(`UPDATE ${t.devices} SET prefs = ? WHERE id = ?`, JSON.stringify(prefs ?? {}), id); },
    async removeDevice(id) { run(`DELETE FROM ${t.sent} WHERE device_id = ?`, id); run(`DELETE FROM ${t.devices} WHERE id = ?`, id); },
    async markSent(deviceId, key, now = Date.now()) {
      return run(`INSERT INTO ${t.sent} (device_id, item_key, sent_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`, deviceId, key, now).changes === 1;
    },
    async unmarkSent(deviceId, key) { run(`DELETE FROM ${t.sent} WHERE device_id = ? AND item_key = ?`, deviceId, key); },
    async claimSent(deviceId, key, now = Date.now()) {
      if (run(`UPDATE ${t.sent} SET used_at = ? WHERE device_id = ? AND item_key = ? AND used_at = 0`, now, deviceId, key).changes === 1) return 'claimed';
      return db.prepare(`SELECT 1 FROM ${t.sent} WHERE device_id = ? AND item_key = ?`).get(deviceId, key) ? 'used' : 'missing';
    },
    async releaseSent(deviceId, key) { run(`UPDATE ${t.sent} SET used_at = 0 WHERE device_id = ? AND item_key = ?`, deviceId, key); },
    async pruneSent(before) { run(`DELETE FROM ${t.sent} WHERE sent_at < ?`, before); },
  };
}
