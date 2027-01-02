/*
 * Stores for apiTokens and mcpOAuth (./mcp.js). The rules live there; a store only reads and writes rows.
 * Every store returns the same shapes, times in ms since 1970 (null = never):
 *
 *   token {id, userId, name, prefix, scope, clientId, expiresAt, refreshExpiresAt, lastUsedAt, lastUsedIp,
 *          lastUsedLocation, revokedAt, createdAt}     clientId set = an OAuth connection (a connected app)
 *   code  {clientId, userId, scope, codeChallenge, redirectUri, expiresAt, usedAt, tokenId}   tokenId: the connection it bought
 *
 * Hashes go in, never out: a token is found by its hash, and no read returns one.
 *
 * Methods (all async):
 *   addToken({userId, name, tokenHash, prefix, scope, expiresAt, clientId?, refreshHash?, refreshExpiresAt?, now}) -> token
 *   tokenByHash(hash) -> token | null          tokenByRefresh(hash) -> token | null       getToken(id) -> token | null
 *   tokenByPrevRefresh(hash) -> token | null   the connection whose refresh token was this one before its last rotation
 *   listTokens(userId | null) -> [token]       newest first; null = everyone's
 *   revokeToken(id, now) -> true when this call revoked it
 *   revokeAllFor(userId, now) -> how many tokens it revoked; also spends that person's unused codes
 *   touchToken(id, {at, ip?})                  ip given: a new address, and its location is cleared
 *   setLocation(id, ip, location)              only while the token's last address is still ip
 *   rotateToken(id, refreshHash, {tokenHash, prefix, expiresAt, refreshHash, refreshExpiresAt}) -> true once per refreshHash;
 *       the old refreshHash is kept as the previous one, so using it again can be caught
 *   addClient(clientId, metadata, now)         getClient(clientId) -> metadata | null
 *   addCode({codeHash, clientId, userId, scope, codeChallenge, redirectUri, expiresAt})
 *   getCode(hash) -> code | null               claimCode(hash, now) -> true once, and only before it expires
 *   setCodeToken(hash, tokenId)                which connection a claimed code bought
 *   pruneCodes(now)                            drops expired codes
 *
 * Tables default to mcp_tokens, mcp_oauth_clients and mcp_oauth_codes (prefix option). One set of SQL serves
 * Postgres and SQLite.
 */
import { randomUUID } from 'node:crypto';
import { ident, pgRunner, sqliteRunner } from './sqlKit.js';

function tablesOf({ prefix = 'mcp_' } = {}) {
  const p = ident(prefix);
  return { tokens: `${p}tokens`, clients: `${p}oauth_clients`, codes: `${p}oauth_codes` };
}

/** CREATE TABLE statements (Postgres and SQLite). Idempotent. */
export function mcpSchemaSql(opts = {}) {
  const t = tablesOf(opts);
  return `
CREATE TABLE IF NOT EXISTS ${t.tokens} (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  scope TEXT NOT NULL,
  client_id TEXT,
  refresh_hash TEXT UNIQUE,
  prev_refresh_hash TEXT UNIQUE,
  refresh_expires_at BIGINT,
  expires_at BIGINT,
  last_used_at BIGINT,
  last_used_ip TEXT,
  last_used_location TEXT,
  revoked_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.tokens}_user ON ${t.tokens} (user_id);
CREATE TABLE IF NOT EXISTS ${t.clients} (
  client_id TEXT PRIMARY KEY,
  metadata TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS ${t.codes} (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  used_at BIGINT,
  token_id TEXT
);
`;
}

const num = (v) => (v == null ? null : Number(v));
const tokenRow = (r) => ({
  id: r.id, userId: r.user_id, name: r.name, prefix: r.prefix, scope: r.scope, clientId: r.client_id ?? null,
  expiresAt: num(r.expires_at), refreshExpiresAt: num(r.refresh_expires_at), lastUsedAt: num(r.last_used_at),
  lastUsedIp: r.last_used_ip ?? null, lastUsedLocation: r.last_used_location ?? null, revokedAt: num(r.revoked_at),
  createdAt: Number(r.created_at),
});
const codeRow = (r) => ({
  clientId: r.client_id, userId: r.user_id, scope: r.scope, codeChallenge: r.code_challenge, redirectUri: r.redirect_uri,
  expiresAt: Number(r.expires_at), usedAt: num(r.used_at), tokenId: r.token_id ?? null,
});

function sqlMcpStore(q, opts) {
  const t = tablesOf(opts);
  const one = async (sql, args) => { const [r] = await q(sql, args); return r ? tokenRow(r) : null; };
  return {
    async addToken({ userId, name, tokenHash, prefix, scope, expiresAt, clientId = null, refreshHash = null, refreshExpiresAt = null, now }) {
      const [r] = await q(
        `INSERT INTO ${t.tokens} (id, user_id, name, token_hash, prefix, scope, client_id, refresh_hash, refresh_expires_at, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
        [randomUUID(), String(userId), name, tokenHash, prefix, scope, clientId, refreshHash, refreshExpiresAt, expiresAt, now]);
      return tokenRow(r);
    },
    tokenByHash: (hash) => one(`SELECT * FROM ${t.tokens} WHERE token_hash = $1`, [hash]),
    tokenByRefresh: (hash) => one(`SELECT * FROM ${t.tokens} WHERE refresh_hash = $1`, [hash]),
    tokenByPrevRefresh: (hash) => one(`SELECT * FROM ${t.tokens} WHERE prev_refresh_hash = $1`, [hash]),
    getToken: (id) => one(`SELECT * FROM ${t.tokens} WHERE id = $1`, [String(id)]),
    async listTokens(userId) {
      const rows = userId == null
        ? await q(`SELECT * FROM ${t.tokens} ORDER BY created_at DESC`)
        : await q(`SELECT * FROM ${t.tokens} WHERE user_id = $1 ORDER BY created_at DESC`, [String(userId)]);
      return rows.map(tokenRow);
    },
    async revokeToken(id, now) {
      return (await q(`UPDATE ${t.tokens} SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [String(id), now])).length === 1;
    },
    async revokeAllFor(userId, now) {
      const rows = await q(`UPDATE ${t.tokens} SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL RETURNING id`, [String(userId), now]);
      await q(`UPDATE ${t.codes} SET used_at = $2 WHERE user_id = $1 AND used_at IS NULL`, [String(userId), now]);
      return rows.length;
    },
    async touchToken(id, { at, ip }) {
      if (ip === undefined) await q(`UPDATE ${t.tokens} SET last_used_at = $2 WHERE id = $1`, [id, at]);
      else await q(`UPDATE ${t.tokens} SET last_used_at = $2, last_used_ip = $3, last_used_location = NULL WHERE id = $1`, [id, at, ip]);
    },
    async setLocation(id, ip, location) {
      await q(`UPDATE ${t.tokens} SET last_used_location = $3 WHERE id = $1 AND last_used_ip = $2`, [id, ip, location]);
    },
    async rotateToken(id, refreshHash, next) {
      const rows = await q(
        `UPDATE ${t.tokens} SET token_hash = $3, prefix = $4, expires_at = $5, refresh_hash = $6, refresh_expires_at = $7, prev_refresh_hash = $2
         WHERE id = $1 AND refresh_hash = $2 AND revoked_at IS NULL RETURNING id`,
        [id, refreshHash, next.tokenHash, next.prefix, next.expiresAt, next.refreshHash, next.refreshExpiresAt]);
      return rows.length === 1;
    },
    async addClient(clientId, metadata, now) {
      await q(`INSERT INTO ${t.clients} (client_id, metadata, created_at) VALUES ($1, $2, $3)`, [clientId, JSON.stringify(metadata), now]);
    },
    async getClient(clientId) {
      const [r] = await q(`SELECT metadata FROM ${t.clients} WHERE client_id = $1`, [String(clientId)]);
      return r ? JSON.parse(r.metadata) : null;
    },
    async addCode(c) {
      await q(
        `INSERT INTO ${t.codes} (code_hash, client_id, user_id, scope, code_challenge, redirect_uri, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [c.codeHash, c.clientId, String(c.userId), c.scope, c.codeChallenge, c.redirectUri, c.expiresAt]);
    },
    async getCode(hash) {
      const [r] = await q(`SELECT * FROM ${t.codes} WHERE code_hash = $1`, [hash]);
      return r ? codeRow(r) : null;
    },
    async claimCode(hash, now) {
      return (await q(`UPDATE ${t.codes} SET used_at = $2 WHERE code_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING code_hash`, [hash, now])).length === 1;
    },
    async setCodeToken(hash, tokenId) { await q(`UPDATE ${t.codes} SET token_id = $2 WHERE code_hash = $1`, [hash, tokenId]); },
    async pruneCodes(now) { await q(`DELETE FROM ${t.codes} WHERE expires_at < $1`, [now]); },
  };
}

/** Postgres store on a pg Pool. Create the tables first with mcpSchemaSql(). */
export const pgMcpStore = (pool, opts) => sqlMcpStore(pgRunner(pool), opts);

/** SQLite store on a better-sqlite3 Database; makes its tables. */
export function sqliteMcpStore(db, opts) {
  db.exec(mcpSchemaSql(opts));
  return sqlMcpStore(sqliteRunner(db), opts);
}

/** In-memory store, for tests, the demo and `npm run example`. */
export function memoryMcpStore() {
  const tokens = new Map(); // id -> row with its hashes
  const clients = new Map();
  const codes = new Map(); // hash -> code
  const out = (r) => {
    if (!r) return null;
    const { tokenHash: _t, refreshHash: _r, prevRefreshHash: _p, ...row } = r;
    return { ...row };
  };
  const find = (pred) => out([...tokens.values()].find(pred));
  return {
    async addToken({ userId, name, tokenHash, prefix, scope, expiresAt, clientId = null, refreshHash = null, refreshExpiresAt = null, now }) {
      if (find((r) => r.tokenHash === tokenHash || (refreshHash && r.refreshHash === refreshHash))) throw new Error('addToken: that hash is already stored');
      const row = {
        id: randomUUID(), userId: String(userId), name, tokenHash, prefix, scope, clientId, refreshHash, prevRefreshHash: null, refreshExpiresAt, expiresAt,
        lastUsedAt: null, lastUsedIp: null, lastUsedLocation: null, revokedAt: null, createdAt: now,
      };
      tokens.set(row.id, row);
      return out(row);
    },
    tokenByHash: async (hash) => find((r) => r.tokenHash === hash),
    tokenByRefresh: async (hash) => find((r) => r.refreshHash === hash),
    tokenByPrevRefresh: async (hash) => find((r) => r.prevRefreshHash === hash),
    getToken: async (id) => out(tokens.get(String(id))),
    async listTokens(userId) {
      return [...tokens.values()].filter((r) => userId == null || r.userId === String(userId))
        .sort((a, b) => b.createdAt - a.createdAt).map(out);
    },
    async revokeToken(id, now) {
      const r = tokens.get(String(id));
      if (!r || r.revokedAt != null) return false;
      r.revokedAt = now;
      return true;
    },
    async revokeAllFor(userId, now) {
      let n = 0;
      for (const r of tokens.values()) if (r.userId === String(userId) && r.revokedAt == null) { r.revokedAt = now; n++; }
      for (const c of codes.values()) if (c.userId === String(userId) && c.usedAt == null) c.usedAt = now;
      return n;
    },
    async touchToken(id, { at, ip }) {
      const r = tokens.get(id);
      if (!r) return;
      r.lastUsedAt = at;
      if (ip !== undefined) { r.lastUsedIp = ip; r.lastUsedLocation = null; }
    },
    async setLocation(id, ip, location) { const r = tokens.get(id); if (r && r.lastUsedIp === ip) r.lastUsedLocation = location; },
    async rotateToken(id, refreshHash, next) {
      const r = tokens.get(id);
      if (!r || r.refreshHash !== refreshHash || r.revokedAt != null) return false;
      Object.assign(r, next, { prevRefreshHash: refreshHash });
      return true;
    },
    async addClient(clientId, metadata, now) {
      if (clients.has(clientId)) throw new Error(`addClient: ${clientId} is already registered`);
      clients.set(clientId, { metadata: JSON.stringify(metadata), createdAt: now });
    },
    async getClient(clientId) { const c = clients.get(String(clientId)); return c ? JSON.parse(c.metadata) : null; },
    async addCode({ codeHash, ...c }) { codes.set(codeHash, { ...c, userId: String(c.userId), usedAt: null, tokenId: null }); },
    async getCode(hash) { const c = codes.get(hash); return c ? { ...c } : null; },
    async claimCode(hash, now) {
      const c = codes.get(hash);
      if (!c || c.usedAt != null || c.expiresAt <= now) return false;
      c.usedAt = now;
      return true;
    },
    async setCodeToken(hash, tokenId) { const c = codes.get(hash); if (c) c.tokenId = tokenId; },
    async pruneCodes(now) { for (const [h, c] of codes) if (c.expiresAt < now) codes.delete(h); },
  };
}
