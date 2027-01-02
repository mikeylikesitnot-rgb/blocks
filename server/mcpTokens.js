/*
 * API tokens: a person's own key for scripts and Claude, promoted from AutoDealer (lib/apiTokens.js).
 * Why it works this way: docs/decisions/mcp.md.
 *
 * - A token is 32 random bytes behind a prefix (mk_…). Only its SHA-256 and a short display prefix are stored;
 *   the plain token is in the create response and nowhere else.
 * - A token acts as its owner, reloaded with loadUser on every request, so a demotion or a deleted account
 *   applies at once.
 * - read tokens get GET/HEAD/OPTIONS only. Other scopes an app adds reach only what `reaches` allows.
 * - A request with an Authorization header is judged on it alone: a bad token is a 401 even beside a good cookie.
 * - Making, listing and revoking tokens needs a browser session, never a token: a token that could mint tokens
 *   could outlive its own revocation.
 */
import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

const DAY = 24 * 60 * 60 * 1000;
const MAX_NAME = 100;
// last_used_at answers "is this still in use?"; it is not an audit trail, so one write a minute is plenty.
const TOUCH_INTERVAL = 60 * 1000;
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const PREFIX = /^[a-z][a-z0-9]{0,9}_$/;

export const ACCESS_TTL = 60 * 60 * 1000;
// Sliding: each refresh starts it again, so a connection in use never lapses and one left alone has to be approved again.
export const REFRESH_TTL = 30 * DAY;

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

/** The token in `Authorization: Bearer …`, or null. */
export function bearerFrom(req) {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers?.authorization || '');
  return m ? m[1] : null;
}

const normalizeIp = (ip) => String(ip || '').trim().replace(/^::ffff:/i, '') || null;

/** Loopback, private, link-local and carrier-grade NAT addresses: never stored over a real one. */
export function isPrivateIp(ip) {
  const a = normalizeIp(ip);
  if (!a || a === '::1' || a === 'localhost') return true;
  return /^(127|10)\./.test(a) || /^192\.168\./.test(a) || /^169\.254\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a)
    || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a);
}

const IpInfo = z.object({ bogon: z.boolean().optional(), city: z.string().optional(), region: z.string().optional(), country: z.string().optional() });

/**
 * Where an address roughly is ("Dallas, Texas"; outside the US the country is added), from ipinfo.io.
 * Sends the address only, never the token. A hint for spotting a token used somewhere odd, never a security
 * decision: a VPN or a phone carrier can put Dallas anywhere.
 */
export function ipinfoLocate({ token = null, timeoutMs = 3000, cacheSize = 500, fetch: fetchFn = globalThis.fetch } = {}) {
  const cache = new Map(); // insertion order = least recently used first
  const remember = (ip, place) => {
    cache.delete(ip);
    cache.set(ip, place);
    if (cache.size > cacheSize) cache.delete(cache.keys().next().value);
  };
  return async (ip) => {
    if (cache.has(ip)) { const place = cache.get(ip); remember(ip, place); return place; }
    const url = new URL(`https://ipinfo.io/${encodeURIComponent(ip)}/json`);
    if (token) url.searchParams.set('token', token);
    const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`ipinfo.io answered ${res.status} for ${ip}`);
    const info = IpInfo.parse(await res.json());
    const parts = info.bogon ? [] : [info.city, info.region, info.country && info.country !== 'US' ? info.country : null].filter(Boolean);
    const place = parts.length ? parts.join(', ').slice(0, 120) : null;
    remember(ip, place);
    return place;
  };
}

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());

/** What the browser sees: never a hash. A connected app's access token turns over hourly, so its end is the refresh's. */
function publicToken(row, owner) {
  const oauth = row.clientId != null;
  return {
    id: row.id, name: row.name, prefix: row.prefix, scope: row.scope, userId: row.userId, owner, oauth,
    expiresAt: iso(oauth ? row.refreshExpiresAt : row.expiresAt), lastUsedAt: iso(row.lastUsedAt),
    lastUsedIp: row.lastUsedIp, lastUsedLocation: row.lastUsedLocation, revokedAt: iso(row.revokedAt), createdAt: iso(row.createdAt),
  };
}

const fail = (res, status, error) => res.status(status).json({ error });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * API tokens for an Express app.
 *
 *   const tokens = apiTokens({ store, loadUser: (id) => users.findById(id), isAdmin: (u) => u.role === 'admin' });
 *   app.use('/api/api-tokens', auth.requireAuth, tokens.router);     // the card's API; a browser session only
 *   app.get('/api/things', tokens.requireTokenOr(auth.requireAuth), handler);   // a token or a cookie
 *
 * loadUser(userId) -> the person, or null when they're gone (their tokens stop working). The person needs `id`;
 * `email` or `name` labels their tokens in an admin's list. isAdmin(user): sees and revokes everyone's.
 * scopes: what the card offers; 'read' and 'write' are built in, any other is held to reaches(scope, req).
 * lifetimes: days offered (null = never). locate(ip) -> place | null, e.g. ipinfoLocate(); off by default.
 * onEvent(kind, data): 'create' | 'revoke' | 'connect' (a token row), 'revoke-all' {userId, count}, 'refresh-reused' and
 * 'code-reused' (the connection row, now revoked), 'locate-failed' {tokenId, ip, error}: for an app's audit log.
 */
export function apiTokens({
  store, loadUser, isAdmin = () => false, prefix = 'mk_', refreshPrefix = 'mkr_', scopes = ['read', 'write'],
  lifetimes = [30, 90, 365, null], defaultDays = 90, reaches = () => false, locate = null, onEvent = () => {},
  now = () => Date.now(),
} = {}) {
  if (!store?.tokenByHash) throw new Error('apiTokens: `store` is required (memoryMcpStore, pgMcpStore or sqliteMcpStore)');
  if (typeof loadUser !== 'function') throw new Error('apiTokens: `loadUser(userId)` is required');
  if (!PREFIX.test(prefix) || !PREFIX.test(refreshPrefix) || prefix === refreshPrefix) {
    throw new Error('apiTokens: `prefix` and `refreshPrefix` are different short lowercase words ending in _, e.g. mk_ and mkr_');
  }
  if (!scopes.includes('read')) throw new Error('apiTokens: `scopes` must include read');
  if (!lifetimes.includes(defaultDays)) throw new Error('apiTokens: `defaultDays` must be one of `lifetimes`');

  const mint = (p) => { const token = p + randomBytes(32).toString('base64url'); return { token, hash: hashToken(token), prefix: token.slice(0, p.length + 6) }; };
  const isLive = (row, at = now()) => row.revokedAt == null && (row.expiresAt == null || row.expiresAt > at);

  /** The live row for a presented token, or null (unknown, revoked or expired). */
  async function findLive(token) {
    if (!token || !String(token).startsWith(prefix)) return null;
    const row = await store.tokenByHash(hashToken(token));
    return row && isLive(row) ? row : null;
  }

  // A new address is written at once, even inside the minute: a token turning up somewhere new is what's worth seeing.
  // Its place follows in the background, so the request never waits on ipinfo.
  async function touch(row, rawIp) {
    const ip = normalizeIp(rawIp);
    const at = now();
    const moved = ip && !isPrivateIp(ip) && ip !== row.lastUsedIp;
    if (!moved) {
      if (at - (row.lastUsedAt ?? 0) >= TOUCH_INTERVAL) await store.touchToken(row.id, { at });
      return;
    }
    await store.touchToken(row.id, { at, ip });
    if (!locate) return;
    // A place is a hint: a failed lookup leaves the address showing alone, must not fail or slow a request, and is the
    // app's to record (onEvent), not a log line.
    Promise.resolve().then(() => locate(ip))
      .then((place) => (place ? store.setLocation(row.id, ip, place) : null))
      .catch((err) => onEvent('locate-failed', { tokenId: row.id, ip, error: String(err?.message || err) }));
  }

  /** {user, token} for a request's Bearer token, or null. Touches its last use. */
  async function authenticate(req) {
    const row = await findLive(bearerFrom(req));
    if (!row) return null;
    const user = await loadUser(row.userId);
    if (!user) return null;
    await touch(row, req.ip);
    return { user, token: { id: row.id, name: row.name, scope: row.scope, clientId: row.clientId } };
  }

  const allowed = (scope, req) => (scope === 'write' ? true : scope === 'read' ? READ_METHODS.has(req.method) : reaches(scope, req));

  /** Bearer only. Sets req.user and req.token ({id, name, scope, clientId}). */
  const requireToken = wrap(async (req, res, next) => {
    const sent = req.headers.authorization !== undefined;
    const who = await authenticate(req);
    if (!who) {
      res.set('WWW-Authenticate', `Bearer${sent ? ' error="invalid_token"' : ''}`);
      return fail(res, 401, sent ? 'That API token is not valid (revoked, expired or mistyped).' : 'An API token is required.');
    }
    if (!allowed(who.token.scope, req)) return fail(res, 403, who.token.scope === 'read' ? 'This API token is read-only.' : 'Not available to this API token.');
    req.user = who.user;
    req.token = who.token;
    next();
  });

  /** A token when the request has an Authorization header (judged on it alone), else the session middleware. */
  const requireTokenOr = (session) => (req, res, next) => (req.headers.authorization !== undefined ? requireToken(req, res, next) : session(req, res, next));

  /** Revokes every token and connection a person holds, and spends their unused sign-in codes. Call on a password change. */
  async function revokeAllFor(userId) {
    const n = await store.revokeAllFor(String(userId), now());
    onEvent('revoke-all', { userId: String(userId), count: n });
    return n;
  }

  const CreateBody = z.object({
    name: z.string().trim().min(1, 'Give the token a name, e.g. "Claude on my laptop".').max(MAX_NAME, `Keep the name to ${MAX_NAME} characters.`),
    scope: z.string().refine((s) => scopes.includes(s), `Access must be one of ${scopes.join(', ')}.`).default('read'),
    days: z.number().nullable().refine((d) => lifetimes.includes(d), 'Pick one of the lifetimes offered.').default(defaultDays),
  });

  const browserOnly = (req, res, next) => {
    if (req.token || req.headers.authorization !== undefined) return fail(res, 403, 'Not available to API tokens.');
    if (req.user?.id == null) return fail(res, 401, 'Sign in first.');
    next();
  };
  const mayManage = (req, row) => row.userId === String(req.user.id) || isAdmin(req.user);
  const ownerOf = async (userId, cache) => {
    if (!cache.has(userId)) { const u = await loadUser(userId); cache.set(userId, u ? (u.email ?? u.name ?? String(u.id)) : null); }
    return cache.get(userId);
  };

  const router = express.Router();
  router.use(browserOnly, express.json({ limit: '4kb' }));
  // Mine, or everyone's for an admin. Revoked ones stay listed (greyed out) so their last use stays visible.
  router.get('/', wrap(async (req, res) => {
    const rows = await store.listTokens(isAdmin(req.user) ? null : String(req.user.id));
    const owners = new Map();
    const list = [];
    for (const row of rows) list.push(publicToken(row, await ownerOf(row.userId, owners)));
    res.json({ tokens: list, scopes, lifetimes, defaultDays });
  }));
  // Always for the signed-in person: a token acts as its owner, so making one for someone else is acting as them.
  router.post('/', wrap(async (req, res) => {
    const parsed = CreateBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0].message);
    const { name, scope, days } = parsed.data;
    const at = now();
    const t = mint(prefix);
    const row = await store.addToken({
      userId: String(req.user.id), name, tokenHash: t.hash, prefix: t.prefix, scope, expiresAt: days == null ? null : at + days * DAY, now: at,
    });
    onEvent('create', row);
    res.status(201).json({ ...publicToken(row, req.user.email ?? req.user.name ?? String(req.user.id)), token: t.token });
  }));
  // Revoke: the row stays, stamped. Someone else's token is "not found", so ids can't be probed.
  router.delete('/:id', wrap(async (req, res) => {
    const row = await store.getToken(req.params.id);
    if (!row || !mayManage(req, row)) return fail(res, 404, 'Token not found.');
    if (await store.revokeToken(row.id, now())) onEvent('revoke', row);
    res.json(publicToken(await store.getToken(row.id), await ownerOf(row.userId, new Map())));
  }));

  // The token side of OAuth (./mcpOAuth.js): a connection is a token row, so every rule above applies to it unchanged.
  const pair = () => ({ access: mint(prefix), refresh: mint(refreshPrefix), at: now() });
  const grant = (p, scope) => ({ access_token: p.access.token, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: p.refresh.token, scope });
  const connections = {
    async create({ userId, clientId, name, scope }) {
      const p = pair();
      const row = await store.addToken({
        userId: String(userId), name, tokenHash: p.access.hash, prefix: p.access.prefix, scope, expiresAt: p.at + ACCESS_TTL,
        clientId, refreshHash: p.refresh.hash, refreshExpiresAt: p.at + REFRESH_TTL, now: p.at,
      });
      onEvent('connect', row);
      return { grant: grant(p, scope), tokenId: row.id };
    },
    /**
     * New access and refresh tokens in place of the old pair, or null (unknown, replayed, revoked, lapsed, another app's).
     * A refresh token used again after it was rotated means a copy is out there: the connection ends (RFC 9700 4.14.2).
     */
    async rotate(refreshToken, clientId) {
      if (!String(refreshToken || '').startsWith(refreshPrefix)) return null;
      const oldHash = hashToken(refreshToken);
      const row = await store.tokenByRefresh(oldHash);
      if (!row) {
        const rotated = await store.tokenByPrevRefresh(oldHash);
        if (rotated && rotated.clientId === clientId) await connections.end(rotated, 'refresh-reused');
        return null;
      }
      if (row.revokedAt != null || row.clientId !== clientId || !(row.refreshExpiresAt > now())) return null;
      const p = pair();
      const ok = await store.rotateToken(row.id, oldHash, {
        tokenHash: p.access.hash, prefix: p.access.prefix, expiresAt: p.at + ACCESS_TTL, refreshHash: p.refresh.hash, refreshExpiresAt: p.at + REFRESH_TTL,
      });
      return ok ? grant(p, row.scope) : null;
    },
    /** RFC 7009: either token of a pair ends the connection. Unknown tokens, and another app's, change nothing. */
    async revoke(token, clientId) {
      const s = String(token || '');
      const row = s.startsWith(refreshPrefix) ? await store.tokenByRefresh(hashToken(s)) : await store.tokenByHash(hashToken(s));
      if (row && row.clientId === clientId) await connections.end(row, 'revoke');
    },
    /** Revokes a connection (a token row) and tells onEvent why. */
    async end(row, kind) {
      if (await store.revokeToken(row.id, now())) onEvent(kind, row);
    },
  };

  return { authenticate, connections, findLive, requireToken, requireTokenOr, revokeAllFor, router, store, now };
}
