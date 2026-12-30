// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAuth, hashPassword, memorySecondStepStore, memoryUserStore, pgSecondStepStore, secondStepSchemaSql, sqliteSecondStepStore,
} from '../server/index.js';
import { matchTotp, totpCodeAt, totpStepAt, totpUri } from '../server/totp.js';
import { onEveryStore } from './stores.js';

const SECRET = 'x'.repeat(40);
const PW = 'correct horse';
let hash;
beforeAll(async () => { hash = await hashPassword(PW); });
afterEach(() => vi.useRealTimers());

// Time stands still but can be moved, so codes never change in the middle of a test.
let T;
beforeEach(() => { T = Date.parse('2026-12-25T18:00:10Z'); vi.useFakeTimers({ toFake: ['Date'], now: T }); });
const pass = (ms) => { T += ms; vi.setSystemTime(T); };
const code = (secret, shift = 0) => totpCodeAt(secret, totpStepAt() + shift);

function setup(store = memorySecondStepStore(), opts = {}, second = {}) {
  const sent = []; const events = [];
  const users = memoryUserStore([
    { email: 'ana@example.com', name: 'Ana', passwordHash: hash, role: 'admin' },
    { email: 'ben@example.com', passwordHash: hash, role: 'sales' },
    { email: 'cy@example.com', role: 'sales' }, // no password
  ]);
  const auth = createAuth({
    secret: SECRET, users, rateLimits: false, brand: { appName: 'Test' }, secureCookie: false,
    mailer: { send: async (m) => sent.push(m), sendQuietly: (m) => sent.push(m) },
    google: { clientId: 'g', verify: async (c) => ({ email: c, email_verified: true }) },
    secondStep: { store, required: (u) => u.role === 'admin', onEvent: (e) => events.push(e), ...second }, ...opts,
  });
  const app = express();
  app.use('/api/auth', auth.router);
  const agent = () => request.agent(app);
  const post = (a, path, body) => a.post(`/api/auth${path}`).send(body ?? {});
  const login = (a, email = 'ana@example.com', password = PW) => post(a, '/login', { email, password });
  // Ana, set up and signed in.
  async function enrolled(email = 'ana@example.com') {
    const a = agent();
    const first = (await login(a, email)).body;
    if (first.step === 'setup') {
      const done = await post(a, '/second-step/setup', { ticket: first.ticket, code: code(first.secret) });
      pass(60_000);
      return { a, secret: first.secret, codes: done.body.recoveryCodes };
    }
    const s = (await post(a, '/second-step/start')).body;
    const done = await post(a, '/second-step/finish', { ticket: s.ticket, code: code(s.secret), password: PW });
    pass(60_000);
    return { a, secret: s.secret, codes: done.body.recoveryCodes };
  }
  return { app, agent, auth, users, store, sent, events, post, login, enrolled };
}
const me = (a) => a.get('/api/auth/me').then((r) => r.status);

describe('totp', () => {
  it('matches the RFC 6238 test values', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
    for (const [sec, want] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']]) {
      expect(totpCodeAt(secret, totpStepAt(sec * 1000))).toBe(want);
    }
    expect(matchTotp(secret, '287 082', 59_000)).toBe(1);
    expect(matchTotp(secret, '287082', 59_000 + 30_000)).toBe(1);
    expect(matchTotp(secret, '287082', 59_000 + 90_000)).toBe(null);
    expect(matchTotp(secret, undefined)).toBe(null);
  });
  it('totpUri keeps issuer and account apart', () => {
    expect(totpUri('ABC', 'a@b.co', 'Next: Gen')).toBe('otpauth://totp/Next%20%20Gen%3Aa%40b.co?secret=ABC&issuer=Next%20%20Gen');
  });
});

describe('second step', () => {
  onEveryStore({
    memory: memorySecondStepStore, sqlite: sqliteSecondStepStore, pg: pgSecondStepStore, schema: secondStepSchemaSql(),
    tables: ['second_step_codes', 'second_step_tries', 'second_step_recovery', 'second_step_devices'],
  }, (make) => {
    it('an admin sets one up at the first password sign-in; no session before that', async () => {
      const x = setup(await make());
      const a = x.agent();
      const res = await x.login(a);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.body).toMatchObject({ step: 'setup', uri: expect.stringContaining('issuer=Test') });
      expect(res.body.user).toBeUndefined();
      expect(await me(a)).toBe(401);
      expect((await x.post(a, '/second-step/setup', { ticket: res.body.ticket, code: '000000' })).status).toBe(401);
      const done = await x.post(a, '/second-step/setup', { ticket: res.body.ticket, code: code(res.body.secret) });
      expect(done.body.user.email).toBe('ana@example.com');
      expect(done.body.recoveryCodes).toHaveLength(10);
      expect(await me(a)).toBe(200);
      expect(x.events.map((e) => e.kind)).toEqual(['on']);
      expect(x.sent[0].subject).toMatch(/code was added/);
      // The same setup ticket can't replace the code it made.
      pass(30_000);
      expect((await x.post(x.agent(), '/second-step/setup', { ticket: res.body.ticket, code: code(res.body.secret) })).status).toBe(401);
    });
    it('asks for a code next time; each code works once', async () => {
      const x = setup(await make());
      const { secret } = await x.enrolled();
      const b = x.agent();
      const first = (await x.login(b)).body;
      expect(first).toMatchObject({ step: 'code', trustDays: 30 });
      const c = code(secret);
      expect((await x.post(b, '/second-step/verify', { ticket: first.ticket, code: c })).body.user.email).toBe('ana@example.com');
      const d = x.agent();
      const again = (await x.login(d)).body;
      const replay = await x.post(d, '/second-step/verify', { ticket: again.ticket, code: c });
      expect(replay.status).toBe(401);
      expect(replay.body.error).toMatch(/already used.*4 tries left/);
    });
    it('the same code sent twice at once signs in once', async () => {
      const x = setup(await make());
      const { secret } = await x.enrolled();
      const t = (await x.login(x.agent())).body.ticket;
      const c = code(secret);
      const all = await Promise.all([1, 2, 3].map(() => x.post(x.agent(), '/second-step/verify', { ticket: t, code: c })));
      expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    });
    it('five wrong codes pause it, even sent together, for 15 minutes', async () => {
      const x = setup(await make());
      const { secret } = await x.enrolled();
      const t = (await x.login(x.agent())).body.ticket;
      const wrong = await Promise.all(Array.from({ length: 9 }, () => x.post(x.agent(), '/second-step/verify', { ticket: t, code: 'WRONG-CODE' })));
      // Sent together, some may be refused early, but there are never more than five guesses.
      const spent = () => wrong.filter((r) => r.status === 401).length;
      expect(spent()).toBeLessThanOrEqual(5);
      while (wrong.at(-1).status !== 429 || wrong.length < 10) wrong.push(await x.post(x.agent(), '/second-step/verify', { ticket: t, code: 'WRONG-CODE' }));
      expect(spent()).toBe(5);
      const right = await x.post(x.agent(), '/second-step/verify', { ticket: t, code: code(secret) });
      expect(right.status).toBe(429);
      pass(15 * 60_000 + 1000);
      const t2 = (await x.login(x.agent())).body.ticket;
      expect((await x.post(x.agent(), '/second-step/verify', { ticket: t2, code: code(secret) })).status).toBe(200);
    });
    it('a recovery code signs in once, in any case, and never trusts the device', async () => {
      const x = setup(await make());
      const { codes } = await x.enrolled();
      const typed = codes[3].toLowerCase().replace('-', ' ');
      const b = x.agent();
      const t = (await x.login(b)).body.ticket;
      const ok = await x.post(b, '/second-step/verify', { ticket: t, code: typed, trust: true });
      expect(ok.status).toBe(200);
      expect(ok.headers['set-cookie'].join()).not.toMatch(/_device_/);
      expect((await x.post(x.agent(), '/second-step/verify', { ticket: t, code: typed })).status).toBe(401);
      expect((await b.get('/api/auth/second-step')).body).toMatchObject({ on: true, required: true, recoveryLeft: 9, recoveryTotal: 10 });
      expect(x.events.map((e) => e.kind)).toContain('recovery_used');
    });
    it('a trusted device skips the code for that person only, for 30 days', async () => {
      const x = setup(await make());
      const { secret } = await x.enrolled();
      await x.enrolled('ben@example.com');
      const b = x.agent();
      const t = (await x.login(b)).body.ticket;
      const ok = await x.post(b, '/second-step/verify', { ticket: t, code: code(secret), trust: true });
      const cookie = ok.headers['set-cookie'].find((c) => /_device_/.test(c));
      expect(cookie).toMatch(/Path=\/api\/auth;.*HttpOnly.*SameSite=Lax/);
      await x.post(b, '/logout');
      expect((await x.login(b)).body.user.email).toBe('ana@example.com');
      expect((await x.login(b, 'ben@example.com')).body.step).toBe('code');
      expect((await x.login(x.agent())).body.step).toBe('code');
      pass(31 * 86_400_000);
      expect((await x.login(b)).body.step).toBe('code');
    }, 30_000); // several sign-ins with password hashing: the 5s default is too tight when the whole suite runs at once
    it('moving to a new phone takes a code from the old one; the old stops working', async () => {
      const x = setup(await make());
      const { a, secret, codes } = await x.enrolled();
      const s = (await x.post(a, '/second-step/start')).body;
      expect((await x.post(a, '/second-step/finish', { ticket: s.ticket, code: code(s.secret), password: PW })).status).toBe(401);
      expect((await x.post(a, '/second-step/finish', { ticket: s.ticket, code: '111111', current: code(secret) })).body.error).toMatch(/new app/);
      const done = await x.post(a, '/second-step/finish', { ticket: s.ticket, code: code(s.secret), current: code(secret) });
      expect(done.body.recoveryCodes).toHaveLength(10);
      pass(60_000);
      const t = (await x.login(x.agent())).body.ticket;
      expect((await x.post(x.agent(), '/second-step/verify', { ticket: t, code: code(secret) })).status).toBe(401);
      expect((await x.post(x.agent(), '/second-step/verify', { ticket: t, code: codes[0] })).status).toBe(401);
      expect((await x.post(x.agent(), '/second-step/verify', { ticket: t, code: code(s.secret) })).status).toBe(200);
    });
    it('reset signs the person out everywhere and starts over', async () => {
      const x = setup(await make());
      const { a, codes } = await x.enrolled();
      expect(await x.auth.resetSecondStep('ana@example.com', { by: 'Boss' })).toBe(true);
      expect(await me(a)).toBe(401);
      const again = (await x.login(x.agent())).body;
      expect(again.step).toBe('setup');
      expect(await x.store.recovery(1)).toEqual([]);
      expect(codes).toHaveLength(10);
      expect(x.events.at(-1)).toMatchObject({ kind: 'reset', by: 'Boss' });
      expect(await x.auth.resetSecondStep('nobody@example.com')).toBe(false);
    });
  });

  it('optional for others: password proves the owner, off needs a code, required cannot turn it off', async () => {
    const x = setup();
    const b = x.agent();
    expect((await x.login(b, 'ben@example.com')).body.user.email).toBe('ben@example.com');
    const s = (await x.post(b, '/second-step/start')).body;
    expect((await x.post(b, '/second-step/finish', { ticket: s.ticket, code: code(s.secret), password: 'nope' })).body.error).toMatch(/isn’t your password/);
    expect((await x.post(b, '/second-step/finish', { ticket: s.ticket, code: code(s.secret), password: PW })).status).toBe(200);
    pass(60_000);
    expect((await x.post(b, '/second-step/off', { code: '123123' })).status).toBe(401);
    expect((await x.post(b, '/second-step/off', { code: code(s.secret) })).status).toBe(200);
    expect((await x.login(x.agent(), 'ben@example.com')).body.user).toBeTruthy();
    const { a, secret } = await x.enrolled();
    expect((await x.post(a, '/second-step/off', { code: code(secret) })).status).toBe(403);
    expect((await x.post(a, '/second-step/recovery', { code: code(secret) })).body.recoveryCodes).toHaveLength(10);
  });
  it('an account with no password needs a recent sign-in instead', async () => {
    const x = setup();
    const c = x.agent();
    await x.post(c, '/google', { credential: 'cy@example.com' });
    const s = (await x.post(c, '/second-step/start')).body;
    pass(16 * 60_000);
    const s2 = (await x.post(c, '/second-step/start')).body;
    expect((await x.post(c, '/second-step/finish', { ticket: s2.ticket, code: code(s2.secret) })).body.error).toMatch(/Sign out and in again/);
    await x.post(c, '/google', { credential: 'cy@example.com' });
    expect((await x.post(c, '/second-step/finish', { ticket: s2.ticket, code: code(s2.secret) })).status).toBe(200);
    expect(s.ticket).toBeTruthy();
  });
  it('an emailed code is only a first step too; Google never asks', async () => {
    const x = setup();
    const { secret } = await x.enrolled();
    const b = x.agent();
    await x.post(b, '/code', { email: 'ana@example.com' });
    const mailed = /\b(\d{6})\b/.exec(x.sent.at(-1).text)[1];
    const res = await x.post(b, '/code/verify', { email: 'ana@example.com', code: mailed });
    expect(res.body.step).toBe('code');
    expect(await me(b)).toBe(401);
    // Forgot password still works: emailed code, app code, then a new password without the old one.
    expect((await x.post(b, '/second-step/verify', { ticket: res.body.ticket, code: code(secret) })).status).toBe(200);
    expect((await x.post(b, '/password', { password: 'brand new pw' })).status).toBe(200);
    expect((await x.post(x.agent(), '/google', { credential: 'ana@example.com' })).body.user.email).toBe('ana@example.com');
  });
  it('a password change takes a code too, and ends trusted devices', async () => {
    const x = setup();
    const { secret } = await x.enrolled();
    const b = x.agent();
    const t = (await x.login(b)).body.ticket;
    await x.post(b, '/second-step/verify', { ticket: t, code: code(secret), trust: true });
    pass(60_000);
    const change = { password: 'brand new pw', currentPassword: PW };
    expect((await x.post(b, '/password', change)).body.code).toBe('second_step');
    expect((await x.post(b, '/password', { ...change, code: '000000' })).status).toBe(401);
    expect((await x.post(b, '/password', { ...change, code: code(secret) })).status).toBe(200);
    expect((await x.login(b, 'ana@example.com', 'brand new pw')).body.step).toBe('code');
  });
  it('a ticket is not a session, a session is not a ticket, and kinds do not mix', async () => {
    const x = setup();
    const { a, secret } = await x.enrolled();
    const { ticket } = (await x.login(x.agent())).body;
    expect((await request(x.app).get('/api/auth/me').set('Cookie', `session=${ticket}`)).status).toBe(401);
    const session = (await a.get('/api/auth/me')).headers['set-cookie'][0].split(';')[0].slice('session='.length);
    for (const [path, t] of [['/second-step/verify', session], ['/second-step/setup', ticket], ['/second-step/verify', undefined], ['/second-step/verify', { a: 1 }]]) {
      expect((await x.post(x.agent(), path, { ticket: t, code: code(secret) })).body.code).toBe('ticket_expired');
    }
    const change = (await x.post(a, '/second-step/start')).body.ticket;
    expect((await x.post(x.agent(), '/second-step/verify', { ticket: change, code: code(secret) })).status).toBe(401);
    // Someone else's ticket.
    const b = x.agent();
    await x.login(b, 'ben@example.com');
    expect((await x.post(b, '/second-step/finish', { ticket: change, code: code(secret), password: PW })).status).toBe(401);
  });
  it('a ticket dies after ten minutes and with a password change', async () => {
    const x = setup();
    const { a, secret } = await x.enrolled();
    const { ticket } = (await x.login(x.agent())).body;
    await x.post(a, '/password', { password: 'brand new pw', currentPassword: PW, code: code(secret) });
    pass(60_000);
    expect((await x.post(x.agent(), '/second-step/verify', { ticket, code: code(secret) })).body.code).toBe('ticket_expired');
    const t2 = (await x.login(x.agent(), 'ana@example.com', 'brand new pw')).body.ticket;
    pass(11 * 60_000);
    expect((await x.post(x.agent(), '/second-step/verify', { ticket: t2, code: code(secret) })).body.code).toBe('ticket_expired');
  });
  it('twenty wrong tries in a day stop it until tomorrow', async () => {
    const x = setup();
    const { secret } = await x.enrolled();
    for (let round = 0; round < 4; round++) {
      const { ticket } = (await x.login(x.agent())).body;
      for (let i = 0; i < 5; i++) await x.post(x.agent(), '/second-step/verify', { ticket, code: 'nope' });
      pass(16 * 60_000);
    }
    const { ticket } = (await x.login(x.agent())).body;
    expect((await x.post(x.agent(), '/second-step/verify', { ticket, code: code(secret) })).body.error).toMatch(/today/);
  });
  it('secrets and recovery codes are stored encrypted', async () => {
    const x = setup();
    const { secret, codes } = await x.enrolled();
    expect((await x.store.get(1)).secret).not.toContain(secret);
    expect(JSON.stringify(await x.store.recovery(1))).not.toContain(codes[0]);
  });
  it('without secondStep nothing changes', async () => {
    const x = setup(undefined, { secondStep: null });
    expect((await x.login(x.agent())).body.user.email).toBe('ana@example.com');
    expect((await request(x.app).get('/api/auth/config')).body.secondStep).toBeUndefined();
    expect((await request(x.app).post('/api/auth/second-step/verify').send({})).status).toBe(404);
    expect(await x.auth.resetSecondStep('ana@example.com')).toBe(false);
  });
  it('needs a store', () => {
    expect(() => createAuth({ secret: SECRET, users: memoryUserStore(), secondStep: {} })).toThrow(/needs a store/);
  });

  it('a trusted device and the mailbox are not enough to change the password', async () => {
    const x = setup(); const { a, secret } = await x.enrolled();
    const t = (await x.login(a)).body;
    await x.post(a, '/second-step/verify', { ticket: t.ticket, code: code(secret), trust: true });
    pass(60_000);
    await x.post(a, '/code', { email: 'ana@example.com' });
    const mailed = x.sent.at(-1).text.match(/\b\d{6}\b/)[0];
    expect((await x.post(a, '/code/verify', { email: 'ana@example.com', code: mailed })).body.user.email).toBe('ana@example.com');
    const res = await x.post(a, '/password', { password: 'brand new pw' });
    expect([res.status, res.body.code]).toEqual([401, 'second_step']);
    expect((await x.post(a, '/password', { password: 'brand new pw', code: code(secret) })).status).toBe(200);
  });
  it('one emailed code changes the password once, and does not start the session over', async () => {
    const x = setup(undefined, { secondStep: null, maxHours: 1 }); const a = x.agent();
    await x.post(a, '/code', { email: 'ben@example.com' });
    const mailed = x.sent.at(-1).text.match(/\b\d{6}\b/)[0];
    await x.post(a, '/code/verify', { email: 'ben@example.com', code: mailed });
    pass(10 * 60_000);
    expect((await x.post(a, '/password', { password: 'brand new pw' })).status).toBe(200);
    expect((await x.post(a, '/password', { password: 'another new pw' })).status).toBe(401);
    pass(51 * 60_000);
    expect(await me(a)).toBe(401);
  });
  it('an event stream does not keep an unattended tab signed in', async () => {
    const x = setup(undefined, { secondStep: null }); const a = x.agent(); await x.login(a);
    const get = (accept) => a.get('/api/auth/me').set('Accept', accept);
    expect((await get('text/event-stream')).headers['set-cookie']).toBeUndefined();
    expect((await get('application/json')).headers['set-cookie']).toBeTruthy();
  });
  it('settings work when the app\'s publicUser has no id or email', async () => {
    const x = setup(undefined, { publicUser: (u) => ({ name: u.name }) }); const { a, secret } = await x.enrolled();
    const t = (await x.login(a)).body;
    await x.post(a, '/second-step/verify', { ticket: t.ticket, code: code(secret), trust: true });
    expect((await a.get('/api/auth/second-step')).body).toMatchObject({ on: true, devices: 1 });
    await x.post(a, '/second-step/forget-devices');
    expect((await x.login(a)).body.step).toBe('code');
  });
  it('after SESSION_SECRET changes, it says what to do instead of failing', async () => {
    const x = setup(); await x.enrolled();
    const y = setup(x.store, { secret: 'y'.repeat(40), logger: { warn() {} } });
    const b = y.agent(); const t = (await y.login(b)).body;
    // Another run of the app: the store's rows are by user id, the same in both.
    const res = await y.post(b, '/second-step/verify', { ticket: t.ticket, code: '123456' });
    expect([res.status, res.body.error]).toEqual([409, expect.stringMatching(/Ask an admin/)]);
  });
});
