// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { apiTokens, ipinfoLocate, isPrivateIp, mcpSchemaSql, memoryMcpStore, pgMcpStore, sqliteMcpStore } from '../server/mcp.js';
import { createAuth, hashPassword, memorySecondStepStore, memoryUserStore } from '../server/index.js';
import { onEveryStore } from './stores.js';

const DAY = 86400000;
const people = new Map([['1', { id: '1', email: 'ana@x.com', role: 'admin' }], ['2', { id: '2', email: 'ben@x.com', role: 'user' }]]);

/** An app with a fake cookie session (x-user header) and the token routes. */
function setup(store, opts = {}) {
  const clock = { t: 1_800_000_000_000 };
  const events = [];
  const tokens = apiTokens({
    store, loadUser: async (id) => people.get(String(id)) ?? null, isAdmin: (u) => u.role === 'admin',
    now: () => clock.t, onEvent: (kind, row) => events.push([kind, row]), ...opts,
  });
  const session = (req, res, next) => {
    const u = people.get(req.headers['x-user']);
    if (!u) return res.status(401).json({ error: 'Not signed in' });
    req.user = u;
    next();
  };
  const app = express();
  app.set('trust proxy', true);
  app.use('/api/api-tokens', session, tokens.router);
  app.all('/api/thing', tokens.requireToken, (req, res) => res.json({ user: req.user.id, token: req.token }));
  app.all('/api/either', tokens.requireTokenOr(session), (req, res) => res.json({ user: req.user.id, viaToken: Boolean(req.token) }));
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  const mint = async (user = '1', body = { name: 'Claude', scope: 'read' }) => (await request(app).post('/api/api-tokens').set('x-user', user).send(body)).body;
  return { app, tokens, clock, events, mint };
}

const stores = {
  memory: () => memoryMcpStore(),
  sqlite: (db) => sqliteMcpStore(db),
  pg: (pool) => pgMcpStore(pool),
  schema: mcpSchemaSql(),
  tables: ['mcp_tokens', 'mcp_oauth_clients', 'mcp_oauth_codes'],
};

onEveryStore(stores, (make) => {
  it('stores rows without ever returning a hash; revokes once; claims a code once', async () => {
    const s = await make();
    const a = await s.addToken({ userId: 7, name: 'A', tokenHash: 'h1', prefix: 'mk_abc', scope: 'read', expiresAt: null, now: 100 });
    expect(a).toMatchObject({ userId: '7', name: 'A', prefix: 'mk_abc', clientId: null, expiresAt: null, createdAt: 100, revokedAt: null });
    expect(JSON.stringify(a)).not.toMatch(/h1/);
    expect((await s.tokenByHash('h1')).id).toBe(a.id);
    expect(await s.tokenByHash('nope')).toBe(null);
    const b = await s.addToken({ userId: 7, name: 'B', tokenHash: 'h2', prefix: 'mk_def', scope: 'write', expiresAt: 900, clientId: 'c1', refreshHash: 'r1', refreshExpiresAt: 5000, now: 200 });
    expect((await s.listTokens('7')).map((t) => t.name)).toEqual(['B', 'A']);
    expect((await s.listTokens(null)).length).toBe(2);
    expect((await s.tokenByRefresh('r1')).id).toBe(b.id);
    expect(await s.rotateToken(b.id, 'r1', { tokenHash: 'h3', prefix: 'mk_ghi', expiresAt: 1900, refreshHash: 'r2', refreshExpiresAt: 9000 })).toBe(true);
    expect(await s.rotateToken(b.id, 'r1', { tokenHash: 'h4', prefix: 'x', expiresAt: 1, refreshHash: 'r3', refreshExpiresAt: 1 })).toBe(false);
    expect(await s.tokenByHash('h2')).toBe(null);
    expect(await s.tokenByRefresh('r1')).toBe(null);
    expect((await s.tokenByPrevRefresh('r1')).id).toBe(b.id);
    expect(await s.tokenByPrevRefresh('r2')).toBe(null);
    expect((await s.tokenByHash('h3')).refreshExpiresAt).toBe(9000);
    await s.touchToken(a.id, { at: 300, ip: '8.8.8.8' });
    await s.setLocation(a.id, '8.8.8.8', 'Dallas, Texas');
    await s.setLocation(a.id, '1.1.1.1', 'Elsewhere');
    await s.touchToken(a.id, { at: 400 });
    expect(await s.getToken(a.id)).toMatchObject({ lastUsedAt: 400, lastUsedIp: '8.8.8.8', lastUsedLocation: 'Dallas, Texas' });
    expect(await s.revokeToken(a.id, 500)).toBe(true);
    expect(await s.revokeToken(a.id, 600)).toBe(false);
    expect((await s.getToken(a.id)).revokedAt).toBe(500);

    await s.addClient('c1', { client_id: 'c1', redirect_uris: ['http://localhost/cb'] }, 100);
    expect((await s.getClient('c1')).redirect_uris).toEqual(['http://localhost/cb']);
    expect(await s.getClient('c2')).toBe(null);
    await s.addCode({ codeHash: 'k1', clientId: 'c1', userId: 7, scope: 'read', codeChallenge: 'cc', redirectUri: 'http://localhost/cb', expiresAt: 1000 });
    expect(await s.getCode('k1')).toMatchObject({ clientId: 'c1', userId: '7', usedAt: null });
    expect(await s.claimCode('k1', 2000)).toBe(false);
    const claims = await Promise.all([s.claimCode('k1', 500), s.claimCode('k1', 500)]);
    expect(claims.filter(Boolean).length).toBe(1);
    await s.addCode({ codeHash: 'k2', clientId: 'c1', userId: 7, scope: 'read', codeChallenge: 'cc', redirectUri: 'u', expiresAt: 1000 });
    expect(await s.revokeAllFor('7', 700)).toBe(1);
    expect(await s.claimCode('k2', 500)).toBe(false);
    await s.setCodeToken('k1', b.id);
    expect((await s.getCode('k1')).tokenId).toBe(b.id);
    await s.pruneCodes(1500);
    expect(await s.getCode('k1')).toBe(null);
  });
});

describe.each([['memory', () => memoryMcpStore()], ['sqlite', async () => sqliteMcpStore(new (await import('better-sqlite3')).default(':memory:'))]])('apiTokens on %s', (_n, makeStore) => {
  it('returns the plain token once and stores only its hash and a short prefix', async () => {
    const store = await makeStore();
    const { app, mint, events } = setup(store);
    const made = await mint();
    expect(made.token).toMatch(/^mk_[A-Za-z0-9_-]{43}$/);
    expect(made.prefix).toBe(made.token.slice(0, 9));
    expect(made.expiresAt).toBe(new Date(1_800_000_000_000 + 90 * DAY).toISOString());
    expect(events.map((e) => e[0])).toEqual(['create']);
    const list = await request(app).get('/api/api-tokens').set('x-user', '1');
    expect(list.body.tokens.length).toBe(1);
    expect(JSON.stringify(list.body)).not.toContain(made.token);
    expect(JSON.stringify(list.body)).not.toMatch(/[0-9a-f]{64}/);
    expect(list.body).toMatchObject({ scopes: ['read', 'write'], lifetimes: [30, 90, 365, null], defaultDays: 90 });
  });

  it('validates the body: name, scope and lifetime', async () => {
    const { app } = setup(await makeStore());
    const post = (body) => request(app).post('/api/api-tokens').set('x-user', '1').send(body);
    expect((await post({ name: ' ' })).status).toBe(400);
    expect((await post({ name: 'x'.repeat(101) })).status).toBe(400);
    expect((await post({ name: 'a', scope: 'admin' })).body.error).toMatch(/Access must be/);
    expect((await post({ name: 'a', days: 7 })).status).toBe(400);
    const never = await post({ name: 'a', days: null });
    expect(never.status).toBe(201);
    expect(never.body.expiresAt).toBe(null);
  });

  it('read tokens only read; write tokens write; the owner is reloaded every request', async () => {
    const { app, mint } = setup(await makeStore());
    const read = (await mint('2', { name: 'r', scope: 'read' })).token;
    const write = (await mint('2', { name: 'w', scope: 'write' })).token;
    const ok = await request(app).get('/api/thing').set('Authorization', `Bearer ${read}`);
    expect(ok.body).toMatchObject({ user: '2', token: { name: 'r', scope: 'read', clientId: null } });
    expect((await request(app).head('/api/thing').set('Authorization', `Bearer ${read}`)).status).toBe(200);
    const refused = await request(app).post('/api/thing').set('Authorization', `Bearer ${read}`);
    expect([refused.status, refused.body.error]).toEqual([403, 'This API token is read-only.']);
    expect((await request(app).delete('/api/thing').set('Authorization', `Bearer ${write}`)).status).toBe(200);
    const ben = people.get('2');
    people.delete('2');
    expect((await request(app).get('/api/thing').set('Authorization', `Bearer ${write}`)).status).toBe(401);
    people.set('2', ben);
  });

  it('a bad Bearer is a 401 even beside a good session; no header falls back to the session', async () => {
    const { app } = setup(await makeStore());
    const bad = await request(app).get('/api/either').set('x-user', '1').set('Authorization', 'Bearer mk_nope');
    expect(bad.status).toBe(401);
    expect(bad.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
    expect((await request(app).get('/api/either').set('x-user', '1').set('Authorization', 'Basic abc')).status).toBe(401);
    expect((await request(app).get('/api/either').set('x-user', '1')).body).toEqual({ user: '1', viaToken: false });
    const none = await request(app).get('/api/thing');
    expect([none.status, none.headers['www-authenticate']]).toEqual([401, 'Bearer']);
  });

  it('expired and revoked tokens stop working', async () => {
    const { app, mint, clock } = setup(await makeStore());
    const t = await mint('1', { name: 'short', scope: 'read', days: 30 });
    const call = () => request(app).get('/api/thing').set('Authorization', `Bearer ${t.token}`);
    expect((await call()).status).toBe(200);
    clock.t += 31 * DAY;
    expect((await call()).status).toBe(401);
    clock.t -= 31 * DAY;
    expect((await request(app).delete(`/api/api-tokens/${t.id}`).set('x-user', '1')).body.revokedAt).toBeTruthy();
    expect((await call()).status).toBe(401);
  });

  it('managing tokens needs a browser session; each person sees their own, an admin sees all', async () => {
    const { app, mint, events } = setup(await makeStore());
    const anas = await mint('1');
    const bens = await mint('2');
    expect((await request(app).get('/api/api-tokens').set('x-user', '2')).body.tokens.map((t) => t.id)).toEqual([bens.id]);
    const all = (await request(app).get('/api/api-tokens').set('x-user', '1')).body.tokens;
    expect(all.map((t) => t.owner).sort()).toEqual(['ana@x.com', 'ben@x.com']);
    expect((await request(app).delete(`/api/api-tokens/${anas.id}`).set('x-user', '2')).status).toBe(404);
    expect((await request(app).delete(`/api/api-tokens/${bens.id}`).set('x-user', '1')).status).toBe(200);
    expect(events.filter((e) => e[0] === 'revoke').length).toBe(1);
    // A token can't mint, list or revoke, even alongside a session.
    const asToken = (r) => r.set('x-user', '1').set('Authorization', `Bearer ${anas.token}`);
    expect((await asToken(request(app).get('/api/api-tokens'))).status).toBe(403);
    expect((await asToken(request(app).post('/api/api-tokens')).send({ name: 'x' })).status).toBe(403);
    expect((await request(app).get('/api/api-tokens')).status).toBe(401);
  });

  it('last use: at most once a minute, at once on a new public IP; private IPs never replace a real one; place looked up', async () => {
    const store = await makeStore();
    const locate = vi.fn(async (ip) => (ip === '8.8.8.8' ? 'Mountain View, California' : null));
    const { app, mint, clock, tokens } = setup(store, { locate });
    const t = await mint();
    const call = (ip) => request(app).get('/api/thing').set('Authorization', `Bearer ${t.token}`).set('X-Forwarded-For', ip);
    const row = () => store.getToken(t.id);
    await call('10.0.0.5');
    expect(await row()).toMatchObject({ lastUsedAt: clock.t, lastUsedIp: null });
    const first = clock.t;
    clock.t += 30_000;
    await call('10.0.0.5');
    expect((await row()).lastUsedAt).toBe(first);
    await call('8.8.8.8');
    await vi.waitFor(async () => expect((await row()).lastUsedLocation).toBe('Mountain View, California'));
    expect(await row()).toMatchObject({ lastUsedAt: clock.t, lastUsedIp: '8.8.8.8' });
    clock.t += 61_000;
    await call('192.168.1.2');
    expect(await row()).toMatchObject({ lastUsedAt: clock.t, lastUsedIp: '8.8.8.8' });
    expect(locate).toHaveBeenCalledTimes(1);
    expect(await tokens.findLive(t.token)).toMatchObject({ id: t.id });
    expect(await tokens.findLive('xx_other')).toBe(null);
  });

  it('a failed place lookup is an event, never a log line, and the request still works', async () => {
    const store = await makeStore();
    const logger = { warn: vi.fn(), error: vi.fn() };
    const { app, mint, events } = setup(store, { locate: async () => { throw new Error('ipinfo down'); }, logger });
    const t = await mint();
    const res = await request(app).get('/api/thing').set('Authorization', `Bearer ${t.token}`).set('X-Forwarded-For', '8.8.8.8');
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(events.map((e) => e[0])).toContain('locate-failed'));
    expect(events.find((e) => e[0] === 'locate-failed')[1]).toEqual({ tokenId: t.id, ip: '8.8.8.8', error: 'ipinfo down' });
    expect(logger.warn).not.toHaveBeenCalled();
    expect((await store.getToken(t.id)).lastUsedIp).toBe('8.8.8.8');
  });

  it('revokeAllFor ends every token a person holds; createAuth calls onSignOutEverywhere on a password change and a code reset', async () => {
    const store = await makeStore();
    const { tokens, mint, app: tokenApp } = setup(store);
    const a = await mint('1');
    const b = await mint('2');
    const users = memoryUserStore([{ id: '1', email: 'ana@x.com', passwordHash: await hashPassword('correct horse'), role: 'admin' }]);
    const changed = [];
    const auth = createAuth({ secret: 'y'.repeat(40), users, rateLimits: false, onSignOutEverywhere: async (u, { why }) => { changed.push(`${u.email} ${why}`); await tokens.revokeAllFor(u.id); } });
    const app = express().use('/api/auth', auth.router);
    const login = await request(app).post('/api/auth/login').send({ email: 'ana@x.com', password: 'correct horse' });
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    const wrong = await request(app).post('/api/auth/password').set('Cookie', cookie).send({ currentPassword: 'nope', password: 'a new long one' });
    expect(wrong.status).toBe(401);
    expect(changed).toEqual([]);
    const ok = await request(app).post('/api/auth/password').set('Cookie', cookie).send({ currentPassword: 'correct horse', password: 'a new long one' });
    expect(ok.status).toBe(200);
    expect(changed).toEqual(['ana@x.com password']);
    expect((await request(tokenApp).get('/api/thing').set('Authorization', `Bearer ${a.token}`)).status).toBe(401);
    expect((await request(tokenApp).get('/api/thing').set('Authorization', `Bearer ${b.token}`)).status).toBe(200);
  });

  it('an admin\'s Reset code signs the person out everywhere, tokens included', async () => {
    const store = await makeStore();
    const { tokens, mint, app: tokenApp } = setup(store);
    const a = await mint('1');
    const users = memoryUserStore([{ id: '1', email: 'ana@x.com', passwordHash: await hashPassword('correct horse'), role: 'admin' }]);
    const changed = [];
    const auth = createAuth({
      secret: 'y'.repeat(40), users, rateLimits: false, secondStep: { store: memorySecondStepStore() },
      onSignOutEverywhere: async (u, { why }) => { changed.push(`${u.email} ${why}`); await tokens.revokeAllFor(u.id); },
    });
    expect(await auth.resetSecondStep('nobody@x.com')).toBe(false);
    expect(changed).toEqual([]);
    expect(await auth.resetSecondStep('ana@x.com', { by: 'Boss' })).toBe(true);
    expect(changed).toEqual(['ana@x.com reset-code']);
    expect((await request(tokenApp).get('/api/thing').set('Authorization', `Bearer ${a.token}`)).status).toBe(401);
  });
});

describe('helpers', () => {
  it('isPrivateIp', () => {
    for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '192.168.0.1', '172.20.1.1', '100.79.215.95', '::ffff:10.0.0.1', 'fe80::1', 'fd12::1', '']) expect(isPrivateIp(ip)).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '2001:4860::8888', '::ffff:8.8.4.4']) expect(isPrivateIp(ip)).toBe(false);
  });
  it('ipinfoLocate formats, caches, and throws on a failed answer', async () => {
    const fetch = vi.fn(async (url) => {
      if (String(url).includes('9.9.9.9')) return { ok: false, status: 429 };
      return { ok: true, json: async () => (String(url).includes('1.2.3.4') ? { city: 'Toronto', region: 'Ontario', country: 'CA' } : { city: 'Dallas', region: 'Texas', country: 'US' }) };
    });
    const locate = ipinfoLocate({ fetch, token: 'k' });
    expect(await locate('8.8.8.8')).toBe('Dallas, Texas');
    expect(await locate('8.8.8.8')).toBe('Dallas, Texas');
    expect(await locate('1.2.3.4')).toBe('Toronto, Ontario, CA');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(fetch.mock.calls[0][0])).toBe('https://ipinfo.io/8.8.8.8/json?token=k');
    await expect(locate('9.9.9.9')).rejects.toThrow(/429/);
  });
  it('ipinfoLocate keeps at most `cacheSize` places, dropping the least recently used', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ city: 'Dallas', region: 'Texas', country: 'US' }) }));
    const locate = ipinfoLocate({ fetch, cacheSize: 2 });
    await locate('1.1.1.1'); await locate('2.2.2.2');
    await locate('1.1.1.1');
    await locate('3.3.3.3');
    expect(fetch).toHaveBeenCalledTimes(3);
    await locate('1.1.1.1');
    expect(fetch).toHaveBeenCalledTimes(3);
    await locate('2.2.2.2');
    expect(fetch).toHaveBeenCalledTimes(4);
  });
  it('refuses bad options', () => {
    expect(() => apiTokens({})).toThrow(/store/);
    expect(() => apiTokens({ store: memoryMcpStore() })).toThrow(/loadUser/);
    expect(() => apiTokens({ store: memoryMcpStore(), loadUser: () => null, prefix: 'BAD' })).toThrow(/prefix/);
  });
});
