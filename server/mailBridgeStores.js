/*
 * Stores for the mail bridge (./mailBridge.js). The engine does the rules; a store only reads and
 * writes rows, in the database's own names, with booleans as booleans and times as ISO strings:
 *
 *   destination {id, email, refresh_token (encrypted), created_at, created_by}
 *   account     {id, name, provider, email, host, port, secure, username, password (encrypted), folder, label,
 *                destination_id, add_to_inbox, mark_unread, never_spam, after_import, move_to, initial, initial_days,
 *                enabled, uid_validity, last_uid, last_run_at, last_ok_at, last_error, fail_count, copied_total,
 *                created_at, updated_at}
 *   event       {id, account_id, at, kind (copied|skipped|error|started), message, subject, sender, gmail_id}
 *   seen        (account_id, key, at): Message-ID hashes already copied, so nothing lands twice
 *
 * Methods (all async): destinations() destination(id) addDestination(row) removeDestination(id)
 *   accounts() account(id) addAccount(row) updateAccount(id, patch) removeAccount(id)
 *   hasSeen(accountId, key) addSeen(accountId, key) pruneSeen(beforeIso)
 *   addEvent(row) events({accountId, limit}) pruneEvents(keepPerAccount)
 *
 * Tables: mail_bridge_destinations, mail_bridge_accounts, mail_bridge_events, mail_bridge_seen
 * (prefix configurable).
 */

const IDENT = /^[a-z_][a-z0-9_]*$/i;
const tablesFor = (prefix = 'mail_bridge_') => {
  if (!IDENT.test(prefix)) throw new Error(`Invalid SQL prefix: ${prefix}`);
  return { d: `${prefix}destinations`, a: `${prefix}accounts`, e: `${prefix}events`, s: `${prefix}seen` };
};

const ACCOUNT_COLS = ['name', 'provider', 'email', 'host', 'port', 'secure', 'username', 'password', 'folder', 'label',
  'destination_id', 'add_to_inbox', 'mark_unread', 'never_spam', 'after_import', 'move_to', 'initial', 'initial_days',
  'enabled', 'uid_validity', 'last_uid', 'last_run_at', 'last_ok_at', 'last_error', 'fail_count', 'copied_total'];
const BOOL_COLS = ['secure', 'add_to_inbox', 'mark_unread', 'never_spam', 'enabled'];

const iso = (d) => (d == null ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString());
const num = (v) => (v == null ? null : Number(v));

const shapeAccount = (r) => ({
  id: Number(r.id), name: r.name, provider: r.provider, email: r.email, host: r.host, port: Number(r.port), secure: !!r.secure,
  username: r.username, password: r.password, has_password: !!r.password, folder: r.folder, label: r.label ?? '',
  destination_id: num(r.destination_id), add_to_inbox: !!r.add_to_inbox, mark_unread: !!r.mark_unread, never_spam: !!r.never_spam,
  after_import: r.after_import, move_to: r.move_to ?? null, initial: r.initial, initial_days: Number(r.initial_days ?? 30),
  enabled: !!r.enabled, uid_validity: r.uid_validity == null ? null : String(r.uid_validity), last_uid: Number(r.last_uid ?? 0),
  last_run_at: iso(r.last_run_at), last_ok_at: iso(r.last_ok_at), last_error: r.last_error ?? null,
  fail_count: Number(r.fail_count ?? 0), copied_total: Number(r.copied_total ?? 0),
  created_at: iso(r.created_at), updated_at: iso(r.updated_at),
});
const shapeDestination = (r) => ({ id: Number(r.id), email: r.email, refresh_token: r.refresh_token, created_at: iso(r.created_at), created_by: r.created_by ?? null });
const shapeEvent = (r) => ({
  id: Number(r.id), account_id: Number(r.account_id), at: iso(r.at), kind: r.kind, message: r.message ?? null,
  subject: r.subject ?? null, sender: r.sender ?? null, gmail_id: r.gmail_id ?? null,
});

const ACCOUNT_DEFAULTS = {
  folder: 'INBOX', label: '', add_to_inbox: true, mark_unread: true, never_spam: false, after_import: 'keep', move_to: null,
  initial: 'new', initial_days: 30, enabled: true, uid_validity: null, last_uid: 0, last_run_at: null, last_ok_at: null,
  last_error: null, fail_count: 0, copied_total: 0,
};

// ---------------------------------------------------------------- memory

export function memoryMailBridgeStore({ now = () => new Date() } = {}) {
  let seq = 0;
  const db = { d: [], a: [], e: [], s: new Map() };
  const stamp = () => now().toISOString();
  const copy = (v) => (v == null ? v : structuredClone(v));
  return {
    db,
    async destinations() { return db.d.map((r) => shapeDestination(r)); },
    async destination(id) { const r = db.d.find((x) => x.id === Number(id)); return r ? shapeDestination(r) : null; },
    async addDestination(row) {
      const existing = db.d.find((x) => x.email === row.email);
      if (existing) { Object.assign(existing, { refresh_token: row.refresh_token }); return shapeDestination(existing); }
      const r = { id: ++seq, created_at: stamp(), created_by: null, ...row };
      db.d.push(r);
      return shapeDestination(r);
    },
    async removeDestination(id) { db.d = db.d.filter((x) => x.id !== Number(id)); },
    async accounts() { return db.a.map((r) => shapeAccount(copy(r))); },
    async account(id) { const r = db.a.find((x) => x.id === Number(id)); return r ? shapeAccount(copy(r)) : null; },
    async addAccount(row) {
      const r = { ...ACCOUNT_DEFAULTS, ...row, id: ++seq, created_at: stamp(), updated_at: stamp() };
      db.a.push(r);
      return shapeAccount(copy(r));
    },
    async updateAccount(id, patch) {
      const r = db.a.find((x) => x.id === Number(id));
      if (!r) return null;
      Object.assign(r, patch, 'updated_at' in patch ? {} : { updated_at: stamp() });
      return shapeAccount(copy(r));
    },
    async removeAccount(id) {
      id = Number(id);
      db.a = db.a.filter((x) => x.id !== id);
      db.e = db.e.filter((x) => x.account_id !== id);
      db.s.delete(id);
    },
    async hasSeen(accountId, key) { return !!db.s.get(Number(accountId))?.has(key); },
    async addSeen(accountId, key) {
      const id = Number(accountId);
      if (!db.s.has(id)) db.s.set(id, new Map());
      db.s.get(id).set(key, stamp());
    },
    async pruneSeen(before) {
      for (const m of db.s.values()) for (const [k, at] of m) if (at < before) m.delete(k);
    },
    async addEvent(row) { const r = { id: ++seq, at: stamp(), message: null, subject: null, sender: null, gmail_id: null, ...row }; db.e.push(r); return shapeEvent(r); },
    async events({ accountId, limit = 50 } = {}) {
      return db.e.filter((x) => accountId == null || x.account_id === Number(accountId))
        .sort((a, b) => b.id - a.id).slice(0, limit).map(shapeEvent);
    },
    async pruneEvents(keep = 500) {
      const byAcc = new Map();
      for (const ev of [...db.e].sort((a, b) => b.id - a.id)) {
        const n = (byAcc.get(ev.account_id) || 0) + 1;
        byAcc.set(ev.account_id, n);
        if (n > keep) db.e = db.e.filter((x) => x !== ev);
      }
    },
  };
}

// ---------------------------------------------------------------- SQL (Postgres and SQLite)

/** CREATE TABLE IF NOT EXISTS for Postgres. Run once at start-up. */
export function mailBridgeSchemaSql({ prefix } = {}) {
  const t = tablesFor(prefix);
  return `
CREATE TABLE IF NOT EXISTS ${t.d} (
  id SERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, refresh_token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_by TEXT NULL);
CREATE TABLE IF NOT EXISTS ${t.a} (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, email TEXT NOT NULL, host TEXT NOT NULL,
  port INT NOT NULL, secure BOOLEAN NOT NULL DEFAULT true, username TEXT NOT NULL, password TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT 'INBOX', label TEXT NOT NULL DEFAULT '',
  destination_id INT NULL REFERENCES ${t.d}(id) ON DELETE SET NULL,
  add_to_inbox BOOLEAN NOT NULL DEFAULT true, mark_unread BOOLEAN NOT NULL DEFAULT true, never_spam BOOLEAN NOT NULL DEFAULT false,
  after_import TEXT NOT NULL DEFAULT 'keep', move_to TEXT NULL, initial TEXT NOT NULL DEFAULT 'new', initial_days INT NOT NULL DEFAULT 30,
  enabled BOOLEAN NOT NULL DEFAULT true, uid_validity TEXT NULL, last_uid BIGINT NOT NULL DEFAULT 0,
  last_run_at TIMESTAMPTZ NULL, last_ok_at TIMESTAMPTZ NULL, last_error TEXT NULL, fail_count INT NOT NULL DEFAULT 0,
  copied_total INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS ${t.e} (
  id SERIAL PRIMARY KEY, account_id INT NOT NULL REFERENCES ${t.a}(id) ON DELETE CASCADE, at TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind TEXT NOT NULL, message TEXT NULL, subject TEXT NULL, sender TEXT NULL, gmail_id TEXT NULL);
CREATE INDEX IF NOT EXISTS ${t.e}_account_idx ON ${t.e} (account_id, id DESC);
CREATE TABLE IF NOT EXISTS ${t.s} (
  account_id INT NOT NULL REFERENCES ${t.a}(id) ON DELETE CASCADE, key TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, key));
`;
}

/** The same tables for SQLite (sqliteMailBridgeStore runs this itself). */
export function mailBridgeSqliteSchemaSql({ prefix } = {}) {
  const t = tablesFor(prefix);
  return `
CREATE TABLE IF NOT EXISTS ${t.d} (
  id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, refresh_token TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT NULL);
CREATE TABLE IF NOT EXISTS ${t.a} (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, provider TEXT NOT NULL, email TEXT NOT NULL, host TEXT NOT NULL,
  port INTEGER NOT NULL, secure INTEGER NOT NULL DEFAULT 1, username TEXT NOT NULL, password TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT 'INBOX', label TEXT NOT NULL DEFAULT '',
  destination_id INTEGER NULL REFERENCES ${t.d}(id) ON DELETE SET NULL,
  add_to_inbox INTEGER NOT NULL DEFAULT 1, mark_unread INTEGER NOT NULL DEFAULT 1, never_spam INTEGER NOT NULL DEFAULT 0,
  after_import TEXT NOT NULL DEFAULT 'keep', move_to TEXT NULL, initial TEXT NOT NULL DEFAULT 'new', initial_days INTEGER NOT NULL DEFAULT 30,
  enabled INTEGER NOT NULL DEFAULT 1, uid_validity TEXT NULL, last_uid INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT NULL, last_ok_at TEXT NULL, last_error TEXT NULL, fail_count INTEGER NOT NULL DEFAULT 0,
  copied_total INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ${t.e} (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES ${t.a}(id) ON DELETE CASCADE, at TEXT NOT NULL,
  kind TEXT NOT NULL, message TEXT NULL, subject TEXT NULL, sender TEXT NULL, gmail_id TEXT NULL);
CREATE INDEX IF NOT EXISTS ${t.e}_account_idx ON ${t.e} (account_id, id DESC);
CREATE TABLE IF NOT EXISTS ${t.s} (
  account_id INTEGER NOT NULL REFERENCES ${t.a}(id) ON DELETE CASCADE, key TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (account_id, key));
`;
}

/**
 * One implementation over a tiny query function, so Postgres and SQLite behave the same.
 * q(sql with ? placeholders, params) -> rows; `returning` adds RETURNING * (both support it).
 */
function sqlStore(q, { prefix, now, sqlite }) {
  const t = tablesFor(prefix);
  const stamp = () => now().toISOString();
  const val = (k, v) => {
    if (!sqlite) return v;
    if (BOOL_COLS.includes(k)) return v ? 1 : 0;
    return v;
  };
  const insert = async (table, row) => {
    const keys = Object.keys(row);
    const rows = await q(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING *`, keys.map((k) => val(k, row[k])));
    return rows[0];
  };
  return {
    async destinations() { return (await q(`SELECT * FROM ${t.d} ORDER BY id`)).map(shapeDestination); },
    async destination(id) { const [r] = await q(`SELECT * FROM ${t.d} WHERE id = ?`, [Number(id)]); return r ? shapeDestination(r) : null; },
    async addDestination(row) {
      const [r] = await q(`INSERT INTO ${t.d} (email, refresh_token, created_at, created_by) VALUES (?, ?, ?, ?)
        ON CONFLICT (email) DO UPDATE SET refresh_token = excluded.refresh_token RETURNING *`,
      [row.email, row.refresh_token, stamp(), row.created_by ?? null]);
      return shapeDestination(r);
    },
    async removeDestination(id) { await q(`DELETE FROM ${t.d} WHERE id = ?`, [Number(id)]); },
    async accounts() { return (await q(`SELECT * FROM ${t.a} ORDER BY id`)).map(shapeAccount); },
    async account(id) { const [r] = await q(`SELECT * FROM ${t.a} WHERE id = ?`, [Number(id)]); return r ? shapeAccount(r) : null; },
    async addAccount(row) {
      const clean = { ...ACCOUNT_DEFAULTS };
      for (const k of ACCOUNT_COLS) if (k in row) clean[k] = row[k];
      return shapeAccount(await insert(t.a, { ...clean, created_at: stamp(), updated_at: stamp() }));
    },
    async updateAccount(id, patch) {
      const keys = Object.keys(patch).filter((k) => ACCOUNT_COLS.includes(k));
      const all = [...keys, 'updated_at'];
      const vals = [...keys.map((k) => val(k, patch[k])), stamp()];
      const [r] = await q(`UPDATE ${t.a} SET ${all.map((k) => `${k} = ?`).join(', ')} WHERE id = ? RETURNING *`, [...vals, Number(id)]);
      return r ? shapeAccount(r) : null;
    },
    async removeAccount(id) {
      // Explicit, so SQLite without foreign_keys on still cleans up.
      await q(`DELETE FROM ${t.s} WHERE account_id = ?`, [Number(id)]);
      await q(`DELETE FROM ${t.e} WHERE account_id = ?`, [Number(id)]);
      await q(`DELETE FROM ${t.a} WHERE id = ?`, [Number(id)]);
    },
    async hasSeen(accountId, key) { return (await q(`SELECT 1 AS x FROM ${t.s} WHERE account_id = ? AND key = ?`, [Number(accountId), key])).length > 0; },
    async addSeen(accountId, key) {
      await q(`INSERT INTO ${t.s} (account_id, key, at) VALUES (?, ?, ?) ON CONFLICT (account_id, key) DO NOTHING`, [Number(accountId), key, stamp()]);
    },
    async pruneSeen(before) { await q(`DELETE FROM ${t.s} WHERE at < ?`, [before]); },
    async addEvent(row) {
      return shapeEvent(await insert(t.e, { at: stamp(), message: null, subject: null, sender: null, gmail_id: null, ...row }));
    },
    async events({ accountId, limit = 50 } = {}) {
      const lim = Math.max(1, Math.min(500, Number(limit) || 50));
      const rows = accountId == null
        ? await q(`SELECT * FROM ${t.e} ORDER BY id DESC LIMIT ${lim}`)
        : await q(`SELECT * FROM ${t.e} WHERE account_id = ? ORDER BY id DESC LIMIT ${lim}`, [Number(accountId)]);
      return rows.map(shapeEvent);
    },
    async pruneEvents(keep = 500) {
      const k = Math.max(1, Number(keep) || 500);
      await q(`DELETE FROM ${t.e} WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY id DESC) AS n FROM ${t.e}) x WHERE n > ${k})`);
    },
  };
}

/** Postgres store over a pg Pool. Run mailBridgeSchemaSql() once first. */
export function pgMailBridgeStore(pool, { prefix, now = () => new Date() } = {}) {
  const q = async (sql, params = []) => {
    let i = 0;
    const res = await pool.query(sql.replace(/\?/g, () => `$${++i}`), params);
    return res.rows;
  };
  return sqlStore(q, { prefix, now, sqlite: false });
}

/** SQLite store over a better-sqlite3 Database; creates its tables. */
export function sqliteMailBridgeStore(db, { prefix, now = () => new Date() } = {}) {
  db.exec(mailBridgeSqliteSchemaSql({ prefix }));
  const q = async (sql, params = []) => {
    const st = db.prepare(sql);
    return st.reader ? st.all(...params) : (st.run(...params), []);
  };
  return sqlStore(q, { prefix, now, sqlite: true });
}
