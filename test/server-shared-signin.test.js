// @vitest-environment node
// BLK-150: Google sign-in through one shared address, against a stand-in for that address.
import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAuth, sharedSignIn } from '../server/index.js';
import { localPath } from '../server/sharedSignIn.js';

const SECRET = 's'.repeat(40), APP_SECRET = 'a'.repeat(40), ID = 'https://id.example.com';
const hash = (s) => createHash('sha256').update(s).digest('base64url');
let clock, people, codes, calls, down, app, logs, hold;

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
const idServer = async (url, init) => {
  const path = String(url).replace(`${ID}/api/`, ''), body = JSON.parse(init.body);
  calls.push([path, body]);
  if (down) { if (down === 'network') throw new TypeError('network'); return answer({}, down); }
  if (init.headers.Authorization !== `Bearer recipes.${APP_SECRET}`) return answer({}, 401);
  if (path === 'token') {
    const c = codes.get(body.code);
    codes.delete(body.code);
    return c && c.challenge === hash(body.proof) ? answer({ person: people.get(c.email) }) : answer({}, 400);
  }
  if (path === 'person') { const res = answer({ person: people.get(body.email) ?? null }); await hold; return res; }
  const p = people.get(body.email);
  if (p?.tokenVersion === body.tokenVersion) p.tokenVersion += 1;
  return answer({ ok: true });
};
const make = () => {
  const auth = createAuth({ secret: SECRET, rateLimits: false, secureCookie: false, logger: { warn: (...a) => logs.push(a.join(' ')) },
    shared: sharedSignIn({ url: ID, app: 'recipes', secret: APP_SECRET, fetch: idServer, now: () => clock }) });
  const a = express();
  a.use('/api/auth', auth.router);
  a.get('/admin', auth.requireAuth, auth.requireRole('admin'), (_q, r) => r.json({ ok: true }));
  a.use((e, _q, r, _n) => r.status(e.status ?? 500).json({ error: e.message }));
  return a;
};
beforeEach(() => {
  clock = Date.now(); calls = []; codes = new Map(); down = null; logs = []; hold = null;
  people = new Map([['ana@x.com', { email: 'ana@x.com', name: 'Ana', role: 'user', tokenVersion: 0 }], ['boss@x.com', { email: 'boss@x.com', name: 'Boss', role: 'admin', tokenVersion: 3 }]]);
  app = make();
});

/** Goes out to the shared address; the answer is what a browser would carry back. */
async function go(returnTo = '/orders?x=1') {
  const res = await request(app).get('/api/auth/shared/start').query({ returnTo }).expect(303);
  const to = new URL(res.headers.location);
  return { cookie: res.headers['set-cookie'][0].split(';')[0], raw: res.headers['set-cookie'][0], to, state: to.searchParams.get('state'), challenge: to.searchParams.get('challenge') };
}
const issue = (trip, email = 'ana@x.com') => { const code = `code-${codes.size}-${Math.random()}`; codes.set(code, { challenge: trip.challenge, email }); return code; };
const land = (cookie, query) => request(app).get('/api/auth/shared/callback').set('Cookie', cookie ?? '').query(query).expect(303);
async function signIn(email) {
  const trip = await go(), res = await land(trip.cookie, { code: issue(trip, email), state: trip.state });
  return { res, session: res.headers['set-cookie'].find((c) => c.startsWith('session=')).split(';')[0] };
}
const me = (session, status) => request(app).get('/api/auth/me').set('Cookie', session).expect(status);

describe('shared sign-in', () => {
  it('goes out with a challenge, and comes back signed in where the person was', async () => {
    const trip = await go();
    expect(trip.to.origin + trip.to.pathname).toBe(`${ID}/authorize`);
    expect([...trip.to.searchParams.keys()].sort()).toEqual(['app', 'challenge', 'state']);
    expect(trip.raw).toMatch(/HttpOnly/i);
    const { res, session } = await signIn('ana@x.com');
    expect(res.headers.location).toBe('/orders?x=1');
    expect((await me(session, 200)).body.user).toEqual({ id: 'ana@x.com', email: 'ana@x.com', name: 'Ana', role: 'user' });
    await request(app).get('/admin').set('Cookie', session).expect(403);
    await request(app).get('/admin').set('Cookie', (await signIn('boss@x.com')).session).expect(200);
  });

  it('refuses a link from another browser, a changed state and an old attempt', async () => {
    const mine = await go(), other = await go();
    for (const [cookie, state] of [[null, mine.state], [other.cookie, mine.state], [mine.cookie, 'x'], [mine.cookie, undefined]]) {
      const res = await land(cookie, { code: issue(mine), ...(state ? { state } : {}) });
      expect(res.headers.location).toBe('/?signin=expired');
      expect(String(res.headers['set-cookie'])).not.toContain('session=ey');
    }
    expect(calls).toEqual([]); // no code was spent on any of them
    clock += 11 * 60_000;
    expect((await land(mine.cookie, { code: issue(mine), state: mine.state })).headers.location).toBe('/?signin=expired');
  });

  it('a code works once, and only with the proof this browser kept', async () => {
    const a = await go(), b = await go(), code = issue(a);
    expect((await land(b.cookie, { code, state: b.state })).headers.location).toBe('/?signin=expired');
    expect((await land(a.cookie, { code, state: a.state })).headers.location).toBe('/?signin=expired');
  });

  it('passes on only words it knows, and never an address outside the site', async () => {
    const t = await go();
    expect((await land(t.cookie, { error: 'cancelled', state: t.state })).headers.location).toBe('/?signin=cancelled');
    const u = await go();
    expect((await land(u.cookie, { error: '<b>hi', state: u.state })).headers.location).toBe('/?signin=failed');
    for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', '/\t/evil.com', '/.//evil.com', '/a/..//evil.com', 'javascript:1', '', undefined, ['/a']]) expect(localPath(bad)).toBe('/');
    expect(localPath('/a/b?c=//d#e')).toBe('/a/b?c=//d#e');
  });

  it('its own cookie is not a session', async () => {
    const t = await go();
    await me(t.cookie.replace('session_shared=', 'session='), 401);
  });

  it('removing someone ends their session within a minute, and asks no more than once a minute', async () => {
    const { session } = await signIn('ana@x.com');
    calls = [];
    await Promise.all([me(session, 200), me(session, 200)]);
    expect(calls).toEqual([]);
    people.delete('ana@x.com');
    clock += 61_000;
    await Promise.all([me(session, 401), me(session, 401), me(session, 401)]);
    expect(calls).toHaveLength(1);
  });

  it('keeps people in for an hour while the shared address is down, then says so', async () => {
    const { session } = await signIn('ana@x.com');
    clock += 61_000;
    for (const d of ['network', 503, 429]) { down = d; await me(session, 200); clock += 21_000; }
    clock += 60 * 60_000;
    await me(session, 503);
  });

  it('signing in again right after a sign-out that got lost works, and the old session stays dead', async () => {
    const { session } = await signIn('ana@x.com');
    down = 'network';
    await request(app).post('/api/auth/logout').set('Cookie', session).expect(200);
    down = null;
    const again = await signIn('ana@x.com');
    await me(again.session, 200);
    await me(session, 401);
    clock += 61_000;
    await me(again.session, 200);
    await me(session, 401);
  });

  it('an answer read before a sign-out but arriving after it is not kept', async () => {
    const { session } = await signIn('ana@x.com');
    clock += 61_000;
    let letGo;
    hold = new Promise((r) => { letGo = r; });
    const slow = request(app).get('/api/auth/me').set('Cookie', session).then((r) => r);
    while (!calls.some(([p]) => p === 'person')) await new Promise((r) => setTimeout(r, 5));
    hold = null;
    await request(app).post('/api/auth/logout').set('Cookie', session).expect(200);
    letGo();
    await slow;
    await me(session, 401);
  });

  it('asks a silent address again only now and then', async () => {
    const { session } = await signIn('ana@x.com');
    clock += 61_000;
    down = 'network'; calls = [];
    for (let i = 0; i < 5; i++) await me(session, 200);
    expect(calls).toHaveLength(1);
    clock += 21_000;
    await me(session, 200);
    expect(calls).toHaveLength(2);
  });

  it('on https the attempt is kept in a cookie no other site can plant', async () => {
    const auth = createAuth({ secret: SECRET, secureCookie: true, rateLimits: false, shared: sharedSignIn({ url: ID, app: 'recipes', secret: APP_SECRET, fetch: idServer }) });
    const res = await request(express().use('/api/auth', auth.router)).get('/api/auth/shared/start').expect(303);
    expect(res.headers['set-cookie'][0]).toMatch(/^__Host-session_shared=.*Path=\/;.*Secure/);
  });

  it('a refused secret is an answer, not an outage', async () => {
    const { session } = await signIn('ana@x.com');
    clock += 61_000;
    down = 401;
    await me(session, 503);
    down = 'network';
    await me(session, 401);
  });

  it('signing out ends every copy of the session, even when the shared address is down', async () => {
    const { session } = await signIn('ana@x.com');
    down = 'network';
    await request(app).post('/api/auth/logout').set('Cookie', session).expect(200);
    await me(session, 401);
    down = null;
    clock += 61_000; // back again: it still has the old version, and is told
    await me(session, 401);
    expect(people.get('ana@x.com').tokenVersion).toBe(1);
    const again = await signIn('ana@x.com');
    await request(app).post('/api/auth/logout').set('Cookie', again.session).expect(200);
    await me(again.session, 401);
    expect(people.get('ana@x.com').tokenVersion).toBe(2);
  });

  it('a failure lands on the login page and logs no code or secret', async () => {
    const t = await go();
    down = 500;
    const code = issue(t);
    expect((await land(t.cookie, { code, state: t.state })).headers.location).toBe('/?signin=failed');
    expect(logs.join()).toContain('answered 500');
    expect(logs.join()).not.toMatch(new RegExp(`${code}|${APP_SECRET}`));
  });

  it('is the only way in, and is checked when the app starts', async () => {
    const shared = sharedSignIn({ url: ID, app: 'recipes', secret: APP_SECRET });
    for (const extra of [{ signup: true }, { password: true }, { mailer: {} }, { google: { clientId: 'x' } }, { users: {} }, { secondStep: {} }]) expect(() => createAuth({ secret: SECRET, shared, ...extra })).toThrow(/together/);
    expect(() => sharedSignIn({ url: 'http://id.example.com', app: 'recipes', secret: APP_SECRET })).toThrow(/https/);
    expect(() => sharedSignIn({ url: ID, app: 'recipes', secret: 'short' })).toThrow(/32/);
    expect(() => sharedSignIn({ url: ID, app: 'Bad App', secret: APP_SECRET })).toThrow(/short name/);
    await request(app).post('/api/auth/login').send({ email: 'ana@x.com', password: 'x' }).expect(404);
    expect((await request(app).get('/api/auth/config')).body).toEqual({ password: false, code: false, google: null, googleApp: false, signup: false, shared: true });
  });

  it('too many tries land on the login page, not on raw text', async () => {
    const auth = createAuth({ secret: SECRET, shared: sharedSignIn({ url: ID, app: 'recipes', secret: APP_SECRET, fetch: idServer }) });
    const a = express().use('/api/auth', auth.router);
    for (let i = 0; i < 20; i++) await request(a).get('/api/auth/shared/start').expect(303);
    expect((await request(a).get('/api/auth/shared/start').expect(303)).headers.location).toBe('/?signin=busy');
  });
});
