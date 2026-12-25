// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createAuth, memoryUserStore } from '../server/index.js';
import { APP_TICKET_TTL_SEC, checkAppSignIn } from '../server/appSignIn.js';

const SECRET = 'x'.repeat(40);
const SCHEME = 'com.example.app';
const REDIRECT = 'https://site.example.com/api/auth/google/app/callback';

/** Google's token endpoint, faked: the "ID token" is the claims as JSON; verify reads it back. */
function fakeGoogle({ claims = {}, status = 200 } = {}) {
  const calls = [];
  const fetch = vi.fn(async (url, init) => {
    const body = new URLSearchParams(init.body);
    calls.push({ url, body });
    const nonce = fakeGoogle.nonce;
    return { ok: status === 200, status, json: async () => ({ id_token: JSON.stringify({ email: 'ben@example.com', email_verified: true, nonce, ...claims }) }) };
  });
  return { fetch, calls };
}

function setup({ google = fakeGoogle(), users = memoryUserStore([{ email: 'ben@example.com', role: 'user' }]), ...opts } = {}) {
  const auth = createAuth({
    secret: SECRET, users, rateLimits: false,
    google: { clientId: 'cid', clientSecret: 'cs', verify: async (t) => JSON.parse(t), app: { scheme: SCHEME, redirectUri: REDIRECT, fetch: google.fetch } },
    ...opts,
  });
  const app = express();
  app.use('/api/auth', auth.router);
  app.get('/api/me', auth.requireAuth, (req, res) => res.json({ user: req.user }));
  return { app, google };
}

const cookie = (res, name) => res.headers['set-cookie']?.find((c) => c.startsWith(`${name}=`))?.split(';')[0];

/** Start in the app, then Google's redirect into the callback in "Chrome" (no app cookies). */
async function signInThroughChrome(ctx, query = {}) {
  const start = await request(ctx.app).post('/api/auth/google/app/start').send({});
  const url = new URL(start.body.url);
  fakeGoogle.nonce = url.searchParams.get('nonce');
  const cb = await request(ctx.app).get('/api/auth/google/app/callback').query({ code: 'c0de', state: url.searchParams.get('state'), ...query });
  return { start, url, cb, bind: cookie(start, 'session_app'), back: cb.headers.location ? new URL(cb.headers.location) : null };
}

afterEach(() => { vi.restoreAllMocks(); fakeGoogle.nonce = undefined; });

describe('Google sign-in in the Android app (BLK-100)', () => {
  it('starts with PKCE, a nonce and a binding cookie, and says so in /config', async () => {
    const ctx = setup();
    expect((await request(ctx.app).get('/api/auth/config')).body.googleApp).toBe(true);
    const { start, url } = await signInThroughChrome(ctx);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(start.headers['set-cookie'].find((c) => c.startsWith('session_app='))).toMatch(/HttpOnly/);
    expect(url.searchParams.get('state')).not.toContain('ben');
  });

  it('comes back to the app with a ticket only the web view that started can use, once', async () => {
    const ctx = setup();
    const { url, cb, bind, back } = await signInThroughChrome(ctx);
    expect(cb.status).toBe(303);
    expect(back.protocol).toBe(`${SCHEME}:`);
    expect(back.host).toBe('login');
    const ticket = back.searchParams.get('ticket');
    expect(ticket).toBeTruthy();
    // The code went to Google with the verifier that matches the challenge.
    const sent = ctx.google.calls[0].body;
    expect(sent.get('client_secret')).toBe('cs');
    expect(createHash('sha256').update(sent.get('code_verifier')).digest('base64url')).toBe(url.searchParams.get('code_challenge'));

    // Another app that caught the link has no binding cookie, or a different one.
    expect((await request(ctx.app).post('/api/auth/google/app/redeem').send({ ticket })).status).toBe(401);
    const other = await request(ctx.app).post('/api/auth/google/app/start').send({});
    expect((await request(ctx.app).post('/api/auth/google/app/redeem').set('Cookie', cookie(other, 'session_app')).send({ ticket })).status).toBe(401);

    const ok = await request(ctx.app).post('/api/auth/google/app/redeem').set('Cookie', bind).send({ ticket });
    expect(ok.status).toBe(200);
    expect(ok.body.user.email).toBe('ben@example.com');
    const me = await request(ctx.app).get('/api/me').set('Cookie', cookie(ok, 'session'));
    expect(me.body.user.email).toBe('ben@example.com');
    expect((await request(ctx.app).post('/api/auth/google/app/redeem').set('Cookie', bind).send({ ticket })).status).toBe(401);
  });

  it('a ticket lasts two minutes', async () => {
    const ctx = setup();
    const { bind, back } = await signInThroughChrome(ctx);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + (APP_TICKET_TTL_SEC + 1) * 1000);
    expect((await request(ctx.app).post('/api/auth/google/app/redeem').set('Cookie', bind).send({ ticket: back.searchParams.get('ticket') })).status).toBe(401);
  });

  it('Google proves identity, not access: the same rule as the web button', async () => {
    const ctx = setup({ google: fakeGoogle({ claims: { email: 'stranger@example.com' } }) });
    expect((await signInThroughChrome(ctx)).back.searchParams.get('error')).toBe('access');
    const unverified = setup({ google: fakeGoogle({ claims: { email_verified: false } }) });
    expect((await signInThroughChrome(unverified)).back.searchParams.get('error')).toBe('failed');
  });

  it('refuses a wrong nonce, a forged state, a cancel and a failed code exchange, always back to the app', async () => {
    const wrongNonce = setup({ google: fakeGoogle({ claims: { nonce: 'other' } }) });
    expect((await signInThroughChrome(wrongNonce)).back.searchParams.get('error')).toBe('failed');
    const ctx = setup();
    expect((await signInThroughChrome(ctx, { state: 'forged' })).back.searchParams.get('error')).toBe('expired');
    expect((await signInThroughChrome(ctx, { error: 'access_denied' })).back.searchParams.get('error')).toBe('cancelled');
    const down = setup({ google: fakeGoogle({ status: 500 }) });
    const r = await signInThroughChrome(down);
    expect(r.back.searchParams.get('error')).toBe('failed');
    expect(r.back.searchParams.get('ticket')).toBeNull();
  });

  it('over the callback\'s rate limit, Chrome still goes back to the app', async () => {
    const ctx = setup({ rateLimits: true });
    let last;
    for (let i = 0; i < 21; i++) last = await request(ctx.app).get('/api/auth/google/app/callback').query({ state: 'x', code: 'c' });
    expect(last.status).toBe(303);
    expect(last.headers.location).toBe(`${SCHEME}://login?error=failed`);
  });

  describe('Android\'s account picker (BLK-143)', () => {
    const claims = (over) => JSON.stringify({ email: 'ben@example.com', email_verified: true, ...over });
    const nativeSetup = (app = {}) => {
      const web = vi.fn(async () => { throw new Error('the web client does not take this token'); });
      return { web, app: (() => {
        const auth = createAuth({ secret: SECRET, users: memoryUserStore([{ email: 'ben@example.com', role: 'user' }]), rateLimits: false,
          google: { clientId: 'cid', clientSecret: 'cs', verify: web, app: { scheme: SCHEME, redirectUri: REDIRECT, native: { clientId: 'phone', verify: async (t) => JSON.parse(t) }, ...app } } });
        const a = express();
        a.use('/api/auth', auth.router);
        a.get('/api/me', auth.requireAuth, (req, res) => res.json({ user: req.user }));
        return a;
      })() };
    };
    const begin = async (app) => {
      const r = await request(app).post('/api/auth/google/app/start').send({ native: true });
      return { ...r.body, bind: cookie(r, 'session_app') };
    };
    const finish = (app, { state, bind }, credential) => {
      const r = request(app).post('/api/auth/google/app/native');
      return (bind ? r.set('Cookie', bind) : r).send({ state, credential });
    };

    it('signs in the web view that asked, once, with a token for the phone\'s client', async () => {
      const { app, web } = nativeSetup();
      const a = await begin(app);
      expect(a.url).toBeUndefined();
      const b = await begin(app);
      expect((await finish(app, { state: a.state }, claims({ nonce: a.nonce }))).status).toBe(401);
      expect((await finish(app, { state: a.state, bind: b.bind }, claims({ nonce: a.nonce }))).status).toBe(401);
      const ok = await finish(app, a, claims({ nonce: a.nonce }));
      expect(ok.body.user.email).toBe('ben@example.com');
      expect((await request(app).get('/api/me').set('Cookie', cookie(ok, 'session'))).status).toBe(200);
      const again = await finish(app, a, claims({ nonce: a.nonce }));
      expect(again.status).toBe(401);
      expect(cookie(again, 'session')).toBeUndefined();
      expect(web).not.toHaveBeenCalled();
    });

    it('refuses another nonce, a stranger, an unverified email, a bad token and an old or forged state', async () => {
      const { app } = nativeSetup();
      const go = async (over) => { const a = await begin(app); return (await finish(app, a, claims({ nonce: a.nonce, ...over }))).status; };
      expect(await go({ nonce: 'other' })).toBe(401);
      expect(await go({ nonce: undefined })).toBe(401);
      expect(await go({ email_verified: false })).toBe(401);
      expect(await go({ email: 'stranger@example.com' })).toBe(403);
      const a = await begin(app);
      expect((await finish(app, a, 'not a token')).status).toBe(401);
      expect((await finish(app, { ...a, state: 'forged' }, claims({ nonce: a.nonce }))).status).toBe(401);
      const now = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(now + 601 * 1000);
      expect((await finish(app, a, claims({ nonce: a.nonce }))).status).toBe(401);
    });

    it('keeps a picker state and a Chrome state apart', async () => {
      const { app } = nativeSetup();
      const a = await begin(app);
      const cb = await request(app).get('/api/auth/google/app/callback').query({ code: 'c', state: a.state });
      expect(cb.headers.location).toBe(`${SCHEME}://login?error=expired`);
      const start = await request(app).post('/api/auth/google/app/start').send({});
      const url = new URL(start.body.url);
      const r = await finish(app, { state: url.searchParams.get('state'), bind: cookie(start, 'session_app') }, claims({ nonce: url.searchParams.get('nonce') }));
      expect(r.status).toBe(401);
    });

    it('without it on the server, an app that asks gets Chrome\'s address', async () => {
      const { app } = setup();
      expect((await request(app).post('/api/auth/google/app/start').send({ native: true })).body.url).toMatch(/^https:\/\/accounts\.google\.com/);
      expect((await request(app).post('/api/auth/google/app/native').send({})).status).toBe(404);
      expect(checkAppSignIn({ scheme: SCHEME, redirectUri: REDIRECT, native: {} }, 'cs')).toHaveLength(1);
      expect(checkAppSignIn({ scheme: SCHEME, redirectUri: REDIRECT, schemes: ['https'] }, 'cs')).toHaveLength(1);
    });

    it('sends Chrome back to the app that asked, among the ids in the settings only', async () => {
      const { app } = nativeSetup({ schemes: ['com.example.second'] });
      const from = async (scheme) => {
        const state = new URL((await request(app).post('/api/auth/google/app/start').send({ scheme })).body.url).searchParams.get('state');
        return (await request(app).get('/api/auth/google/app/callback').query({ state, error: 'access_denied' })).headers.location;
      };
      expect(await from('com.example.second')).toBe('com.example.second://login?error=cancelled');
      expect(await from('com.evil.app')).toBe(`${SCHEME}://login?error=cancelled`);
    });
  });

  describe('page mode: a server that cannot reach Google (BLK-136)', () => {
    const PAGE = 'https://site.example.com/app-sign-in';
    const claims = (over) => JSON.stringify({ email: 'ben@example.com', email_verified: true, ...over });
    const pageSetup = (opts) => {
      const network = vi.fn();
      const ctx = setup({ google: { fetch: network }, ...opts });
      const auth = createAuth({ secret: SECRET, users: memoryUserStore([{ email: 'ben@example.com', role: 'user' }]), rateLimits: false,
        google: { clientId: 'cid', verify: async (t) => JSON.parse(t), app: { scheme: SCHEME, pageUri: PAGE, fetch: network } }, ...opts });
      const app = express();
      app.use('/api/auth', auth.router);
      app.get('/api/me', auth.requireAuth, (req, res) => res.json({ user: req.user }));
      return { ...ctx, app, network };
    };
    const begin = async (app) => {
      const start = await request(app).post('/api/auth/google/app/start').send({});
      const url = new URL(start.body.url);
      const hash = new URLSearchParams(url.hash.slice(1));
      return { url, state: hash.get('state'), nonce: hash.get('nonce'), bind: cookie(start, 'session_app') };
    };
    const finish = async (app, state, credential) => {
      const r = await request(app).post('/api/auth/google/app/page').send({ state, credential });
      return { r, back: r.body.to ? new URL(r.body.to).searchParams : null };
    };
    const redeem = (app, ticket, bind) => {
      const r = request(app).post('/api/auth/google/app/redeem');
      return (bind ? r.set('Cookie', bind) : r).send({ ticket });
    };

    it('sends the state after the #, gives Chrome no session, and never calls Google', async () => {
      const { app, network } = pageSetup();
      const { url, state, nonce, bind } = await begin(app);
      expect(url.origin + url.pathname).toBe(PAGE);
      expect(url.search).toBe('');
      const { r, back } = await finish(app, state, claims({ nonce }));
      expect(r.headers['set-cookie']).toBeUndefined();
      expect(r.body.to.startsWith(`${SCHEME}://login?ticket=`)).toBe(true);
      const ticket = back.get('ticket');
      const other = await begin(app);
      expect((await redeem(app, ticket)).status).toBe(401);
      expect((await redeem(app, ticket, other.bind)).status).toBe(401);
      const ok = await redeem(app, ticket, bind);
      expect(ok.body.user.email).toBe('ben@example.com');
      expect((await request(app).get('/api/me').set('Cookie', cookie(ok, 'session'))).body.user.email).toBe('ben@example.com');
      expect((await redeem(app, ticket, bind)).status).toBe(401);
      expect(network).not.toHaveBeenCalled();
      expect((await request(app).get('/api/auth/google/app/callback')).status).toBe(404);
    });

    it('refuses another sign-in\'s token, a stranger, an unverified email, a bad token and a forged or old state', async () => {
      const { app } = pageSetup();
      const { state, nonce } = await begin(app);
      expect((await finish(app, state, claims({ nonce: 'other' }))).back.get('error')).toBe('failed');
      expect((await finish(app, state, claims({}))).back.get('error')).toBe('failed');
      expect((await finish(app, state, claims({ nonce, email: 'stranger@example.com' }))).back.get('error')).toBe('access');
      expect((await finish(app, state, claims({ nonce, email_verified: false }))).back.get('error')).toBe('failed');
      expect((await finish(app, state, 'not a token')).back.get('error')).toBe('failed');
      expect((await finish(app, 'forged', claims({ nonce }))).back.get('error')).toBe('expired');
      const now = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(now + 60 * 60 * 1000);
      expect((await finish(app, state, claims({ nonce }))).back.get('error')).toBe('expired');
    });

    it('needs no client secret, but an https page', () => {
      expect(checkAppSignIn({ scheme: SCHEME, pageUri: PAGE }, '')).toEqual([]);
      expect(checkAppSignIn({ scheme: SCHEME, pageUri: 'http://site.example.com/x' }, '')).toHaveLength(1);
      expect(checkAppSignIn({ scheme: 'app', pageUri: PAGE }, '')).toHaveLength(1);
    });
  });

  it('is off unless set up, and refuses half a setup', async () => {
    const auth = createAuth({ secret: SECRET, users: memoryUserStore(), google: { clientId: 'cid', verify: async () => ({}) } });
    const app = express();
    app.use('/a', auth.router);
    expect((await request(app).get('/a/config')).body.googleApp).toBe(false);
    expect((await request(app).post('/a/google/app/start')).status).toBe(404);
    expect(checkAppSignIn({ scheme: 'app', redirectUri: 'http://site.example.com/cb' }, '')).toHaveLength(3);
    expect(checkAppSignIn({ scheme: SCHEME, redirectUri: REDIRECT }, 'cs')).toEqual([]);
    // Android matches the scheme in lowercase only.
    expect(checkAppSignIn({ scheme: 'com.Example.app', redirectUri: REDIRECT }, 'cs')).toHaveLength(1);
    expect(() => createAuth({ secret: SECRET, users: memoryUserStore(), google: { clientId: 'cid', app: { scheme: SCHEME, redirectUri: REDIRECT } } })).toThrow(/clientSecret/);
  });
});
