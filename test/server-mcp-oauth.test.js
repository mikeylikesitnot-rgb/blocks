// @vitest-environment node
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHash, randomBytes } from 'node:crypto';
import { apiTokens, CLAUDE_CALLBACKS, mcpOAuth, memoryMcpStore } from '../server/mcp.js';

const people = new Map([['1', { id: '1', email: 'ana@x.com', name: 'Ana' }]]);
const REDIRECT = 'http://localhost:7777/callback';
const ORIGIN = 'https://app.example.com';

function setup(opts = {}) {
  const clock = { t: 1_800_000_000_000 };
  const store = memoryMcpStore();
  const tokens = apiTokens({ store, loadUser: async (id) => people.get(String(id)) ?? null, now: () => clock.t });
  const oauth = mcpOAuth({ tokens, secret: 's'.repeat(40), publicOrigin: ORIGIN, ...opts });
  const session = (req, res, next) => {
    const u = people.get(req.headers['x-user']);
    if (!u) return res.status(401).json({ error: 'Not signed in' });
    req.user = u;
    next();
  };
  const app = express();
  app.use(oauth.router);
  app.get('/connect', (_req, res) => res.send('consent page'));
  app.use('/api/oauth/consent', session, oauth.consentRouter);
  app.use('/api/api-tokens', session, tokens.router);
  app.get('/api/thing', tokens.requireToken, (req, res) => res.json({ user: req.user.id, scope: req.token.scope }));
  return { app, clock, store };
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

const register = (app, redirect_uris = [REDIRECT]) => request(app).post('/oauth/register')
  .send({ client_name: 'Claude', redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });

/** Registers, authorizes and approves: the code and what's needed to exchange it. */
async function approved(app, { scope = 'write', state = 'st8' } = {}) {
  const client = (await register(app)).body;
  const { verifier, challenge } = pkce();
  const auth = await request(app).get('/oauth/authorize').query({
    response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state, scope,
  });
  expect(auth.status).toBe(302);
  const to = new URL(auth.headers.location, ORIGIN);
  expect(to.pathname).toBe('/connect');
  const requestToken = to.searchParams.get('request');
  const answer = await request(app).post('/api/oauth/consent').set('x-user', '1').send({ request: requestToken, approve: true });
  expect(answer.status).toBe(200);
  const back = new URL(answer.body.redirect);
  expect(back.searchParams.get('state')).toBe(state);
  return { client, verifier, code: back.searchParams.get('code'), requestToken };
}

const exchange = (app, { client, verifier, code }, extra = {}) => request(app).post('/oauth/token').type('form')
  .send({ grant_type: 'authorization_code', client_id: client.client_id, code, code_verifier: verifier, redirect_uri: REDIRECT, ...extra });
const refresh = (app, client, refresh_token) => request(app).post('/oauth/token').type('form')
  .send({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token });
const use = (app, token) => request(app).get('/api/thing').set('Authorization', `Bearer ${token}`);

describe('mcpOAuth', () => {
  it('discovery documents, both resource forms, CORS and a 5-minute cache', async () => {
    const { app } = setup();
    const as = await request(app).get('/.well-known/oauth-authorization-server');
    expect(as.body).toMatchObject({ issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/oauth/authorize`, token_endpoint: `${ORIGIN}/oauth/token`, code_challenge_methods_supported: ['S256'] });
    expect(as.headers['access-control-allow-origin']).toBe('*');
    expect(as.headers['cache-control']).toBe('public, max-age=300');
    for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
      expect((await request(app).get(path)).body).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
    }
    expect((await request(app).options('/.well-known/oauth-authorization-server')).status).toBe(204);
  });

  it('refuses to register a foreign redirect and stores nothing; Claude, localhost and allowRedirects pass', async () => {
    const { app, store } = setup({ allowRedirects: ['https://other.example/cb'] });
    for (const bad of [['https://evil.example/cb'], [REDIRECT, 'https://evil.example/cb'], ['http://user:pw@localhost/cb'], ['https://localhost/cb'], []]) {
      const res = await register(app, bad);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_client_metadata');
    }
    expect((await store.listTokens(null)).length).toBe(0);
    for (const good of [[CLAUDE_CALLBACKS[0]], [CLAUDE_CALLBACKS[1]], ['http://127.0.0.1:5000/cb'], ['https://other.example/cb']]) {
      const res = await register(app, good);
      expect(res.status).toBe(201);
      expect(await store.getClient(res.body.client_id)).toMatchObject({ redirect_uris: good });
    }
  });

  it('the full PKCE flow: consent, code, token, refresh that rotates, revoke ends the pair', async () => {
    const { app, clock } = setup();
    const page = await request(app).get('/connect');
    expect(page.headers['x-frame-options']).toBe('DENY');
    expect(page.headers['content-security-policy']).toBe("frame-ancestors 'none'");
    const flow = await approved(app);
    const info = await request(app).get('/api/oauth/consent').set('x-user', '1').query({ request: flow.requestToken });
    expect(info.body).toEqual({ clientName: 'Claude', redirectHost: 'localhost:7777', scope: 'write', account: { email: 'ana@x.com', name: 'Ana' } });
    expect(info.headers['x-frame-options']).toBe('DENY');

    expect((await exchange(app, { ...flow, verifier: pkce().verifier })).status).toBe(400);
    expect((await exchange(app, flow, { redirect_uri: 'http://localhost:7777/other' })).status).toBe(400);
    const grant = (await exchange(app, flow)).body;
    expect(grant).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'write' });
    expect(grant.access_token).toMatch(/^mk_/);
    expect(grant.refresh_token).toMatch(/^mkr_/);
    expect((await use(app, grant.access_token)).body).toEqual({ user: '1', scope: 'write' });
    expect((await use(app, grant.refresh_token)).status).toBe(401);

    const list = (await request(app).get('/api/api-tokens').set('x-user', '1')).body.tokens;
    expect(list).toMatchObject([{ name: 'Claude', oauth: true, expiresAt: new Date(clock.t + 30 * 86400000).toISOString() }]);

    clock.t += 61 * 60 * 1000;
    expect((await use(app, grant.access_token)).status).toBe(401);
    const next = (await refresh(app, flow.client, grant.refresh_token)).body;
    expect(next.access_token).toBeTruthy();
    expect((await use(app, next.access_token)).status).toBe(200);
    expect((await request(app).get('/api/api-tokens').set('x-user', '1')).body.tokens.length).toBe(1);

    const other = (await register(app)).body;
    expect((await refresh(app, other, next.refresh_token)).status).toBe(400);
    expect((await request(app).post('/oauth/revoke').type('form').send({ client_id: other.client_id, token: next.refresh_token })).status).toBe(200);
    expect((await use(app, next.access_token)).status).toBe(200);
    expect((await request(app).post('/oauth/revoke').type('form').send({ client_id: flow.client.client_id, token: next.refresh_token })).status).toBe(200);
    expect((await use(app, next.access_token)).status).toBe(401);
    expect((await refresh(app, flow.client, next.refresh_token)).status).toBe(400);
  });

  it('a refresh token used again after it was rotated ends the connection (RFC 9700 4.14.2)', async () => {
    const { app, store } = setup();
    const flow = await approved(app);
    const grant = (await exchange(app, flow)).body;
    const next = (await refresh(app, flow.client, grant.refresh_token)).body;
    expect((await use(app, next.access_token)).status).toBe(200);
    const replay = await refresh(app, flow.client, grant.refresh_token);
    expect(replay.status).toBe(400);
    expect((await use(app, next.access_token)).status).toBe(401);
    expect((await refresh(app, flow.client, next.refresh_token)).status).toBe(400);
    expect((await store.listTokens(null))[0].revokedAt).not.toBe(null);
  });

  it('a code used a second time ends the connection it bought', async () => {
    const { app } = setup();
    const flow = await approved(app);
    const grant = (await exchange(app, flow)).body;
    expect((await use(app, grant.access_token)).status).toBe(200);
    expect((await exchange(app, flow)).status).toBe(400);
    expect((await use(app, grant.access_token)).status).toBe(401);
    expect((await refresh(app, flow.client, grant.refresh_token)).status).toBe(400);
  });

  it('a code claimed twice at once gives one connection', async () => {
    const { app } = setup();
    const flow = await approved(app);
    const answers = await Promise.all([exchange(app, flow), exchange(app, flow), exchange(app, flow)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 400, 400]);
    expect((await request(app).get('/api/api-tokens').set('x-user', '1')).body.tokens.length).toBe(1);
  });

  it('a code lasts 10 minutes; the card\'s Revoke ends a connection, refresh included', async () => {
    const { app, clock } = setup();
    const late = await approved(app);
    clock.t += 11 * 60 * 1000;
    expect((await exchange(app, late)).status).toBe(400);
    const flow = await approved(app);
    const grant = (await exchange(app, flow)).body;
    const [row] = (await request(app).get('/api/api-tokens').set('x-user', '1')).body.tokens;
    expect((await request(app).delete(`/api/api-tokens/${row.id}`).set('x-user', '1')).status).toBe(200);
    expect((await use(app, grant.access_token)).status).toBe(401);
    expect((await refresh(app, flow.client, grant.refresh_token)).status).toBe(400);
  });

  it('consent: expires after 10 minutes, can\'t be forged, needs a browser session, and Deny says access_denied', async () => {
    const { app, clock } = setup();
    const client = (await register(app)).body;
    const auth = await request(app).get('/oauth/authorize').query({
      response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 's1',
    });
    const req = new URL(auth.headers.location, ORIGIN).searchParams.get('request');
    const get = (r, headers = { 'x-user': '1' }) => request(app).get('/api/oauth/consent').set(headers).query({ request: r });
    expect((await get(req)).body.scope).toBe('read');
    const [body, mac] = req.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), r: 'http://localhost:9/evil' })).toString('base64url');
    expect((await get(`${forged}.${mac}`)).status).toBe(400);
    expect((await get('junk')).status).toBe(400);
    expect((await get(req, { 'x-user': '1', Authorization: 'Bearer mk_x' })).status).toBe(403);
    expect((await get(req, {})).status).toBe(401);
    const deny = await request(app).post('/api/oauth/consent').set('x-user', '1').send({ request: req, approve: false });
    expect(Object.fromEntries(new URL(deny.body.redirect).searchParams)).toEqual({ error: 'access_denied', state: 's1' });
    expect((await request(app).post('/api/oauth/consent').set('x-user', '1').send({ request: req, approve: true, scope: 'admin' })).status).toBe(400);
    clock.t += 11 * 60 * 1000;
    expect((await get(req)).body.error).toMatch(/expired/);
  });

  it('refuses bad options', () => {
    const tokens = apiTokens({ store: memoryMcpStore(), loadUser: () => null });
    expect(() => mcpOAuth({ tokens, secret: 'short', publicOrigin: ORIGIN })).toThrow(/secret/);
    expect(() => mcpOAuth({ tokens, secret: 's'.repeat(40), publicOrigin: 'app.example.com' })).toThrow(/publicOrigin/);
    expect(() => mcpOAuth({ secret: 's'.repeat(40), publicOrigin: ORIGIN })).toThrow(/tokens/);
    for (const bad of ['https://app.example.com/', 'https://app.example.com/path', 'HTTPS://App.Example.com', 'https://app.example.com:443', 'ftp://app.example.com', 'https://u:p@app.example.com']) {
      expect(() => mcpOAuth({ tokens, secret: 's'.repeat(40), publicOrigin: bad }), bad).toThrow(/publicOrigin/);
    }
    expect(() => mcpOAuth({ tokens, secret: 's'.repeat(40), publicOrigin: 'http://localhost:3009' })).not.toThrow();
  });
});
