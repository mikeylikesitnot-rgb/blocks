import { createDecipheriv, generateKeyPairSync, randomBytes, verify as rsaVerify } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  actionToken, fitAlert, isPhoneKey, MAX_SEALED, memoryPushStore, pushRouter, pushSender, readActionToken,
  readServiceAccount, sealAlert, serviceAccountJwt, sqlitePushStore,
} from '../server/push.js';
import { decrypt } from '../server/crypto.js';

const SECRET = 'test-session-secret';
const phoneKey = () => randomBytes(32).toString('base64');
const fcmToken = (n = 1) => `fcm-token-${n}-${'x'.repeat(40)}`;

/** Opens a sealed alert exactly as AlertService.java does: nonce (12) | ciphertext | tag (16). */
function javaOpen(sealed, key) {
  const raw = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8'));
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ACCOUNT = {
  project_id: 'blocks-test', client_email: 'push@blocks-test.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token',
};

/** Firebase and Google's token endpoint, faked. gone: tokens Firebase calls unregistered. */
function fakeGoogle({ gone = [], fail = [] } = {}) {
  const sent = [];
  const fetch = vi.fn(async (url, init) => {
    if (url === ACCOUNT.token_uri) return { ok: true, status: 200, json: async () => ({ access_token: 'ya29.test', expires_in: 3600 }) };
    const body = JSON.parse(init.body);
    sent.push({ url, auth: init.headers.Authorization, ...body.message });
    if (gone.includes(body.message.token)) return { ok: false, status: 404, text: async () => '{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}' };
    if (fail.includes(body.message.token)) return { ok: false, status: 500, text: async () => 'boom' };
    return { ok: true, status: 200, json: async () => ({ name: 'projects/x/messages/1' }) };
  });
  return { fetch, sent };
}

function app(store, opts = {}, user = { id: 7 }) {
  const a = express();
  a.use((req, res, next) => { req.user = user; next(); });
  a.use('/api/push', pushRouter({ store, secret: SECRET, ...opts }));
  return a;
}

describe('sealing', () => {
  it('seals in the format the phone opens, and only that phone', () => {
    const key = phoneKey();
    const sealed = sealAlert({ title: 'New lead', text: 'Ana · 2019 Civic' }, key);
    expect(javaOpen(sealed, key)).toEqual({ title: 'New lead', text: 'Ana · 2019 Civic' });
    expect(() => javaOpen(sealed, phoneKey())).toThrow();
    expect(sealed).not.toContain('Ana');
  });

  it('checks phone keys', () => {
    expect(isPhoneKey(phoneKey())).toBe(true);
    expect(isPhoneKey(randomBytes(16).toString('base64'))).toBe(false);
    expect(isPhoneKey('not base64!')).toBe(false);
  });

  it('shortens text, then subtext, then title to fit Firebase\'s 4 KB', () => {
    const key = phoneKey();
    const sealed = fitAlert({ title: 'T'.repeat(300), text: 'x'.repeat(9000), subtext: 's'.repeat(90), open: { path: '/a' } }, key);
    expect(sealed.length).toBeLessThanOrEqual(MAX_SEALED);
    const a = javaOpen(sealed, key);
    expect(a.open).toEqual({ path: '/a' });
    expect(a.text.length).toBeLessThan(9000);
    expect(() => fitAlert({ title: 'x', open: { big: 'y'.repeat(5000) } }, key)).toThrow(/too large/);
  });
});

describe('Firebase sign-in', () => {
  it('reads the service account as JSON or base64, else null', () => {
    expect(readServiceAccount(JSON.stringify(ACCOUNT)).project_id).toBe('blocks-test');
    expect(readServiceAccount(Buffer.from(JSON.stringify(ACCOUNT)).toString('base64')).client_email).toBe(ACCOUNT.client_email);
    expect(readServiceAccount('')).toBeNull();
    expect(readServiceAccount('{"project_id":"x"}')).toBeNull();
  });

  it('signs an RS256 JWT for the messaging scope', () => {
    const jwt = serviceAccountJwt(ACCOUNT, { now: 1_700_000_000_000 });
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url'))).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(c, 'base64url'))).toMatchObject({ iss: ACCOUNT.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', iat: 1_700_000_000, exp: 1_700_003_600 });
    expect(rsaVerify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, 'base64url'))).toBe(true);
  });
});

describe('action tokens', () => {
  it('name one phone, person and item, and expire', () => {
    const t = actionToken({ deviceId: 'd1', userId: 7, key: 'lead:42', data: { lead: 42 }, actions: ['reply'] }, SECRET, { now: 1000 });
    expect(readActionToken(t, SECRET, { now: 2000 })).toMatchObject({ d: 'd1', u: '7', k: 'lead:42', x: { lead: 42 }, a: ['reply'] });
    expect(readActionToken(t, SECRET, { now: 1000 + 24 * 3600 * 1000 })).toBeNull();
    expect(readActionToken(t, 'other-secret')).toBeNull();
    expect(readActionToken('junk', SECRET)).toBeNull();
  });
});

for (const [name, make] of [['memory', () => memoryPushStore()], ['sqlite', () => sqlitePushStore(new Database(':memory:'))]]) {
  describe(`pushRouter + pushSender (${name} store)`, () => {
    const register = (a, n = 1, body = {}) => request(a).post('/api/push/devices').send({ token: fcmToken(n), key: body.key || phoneKey(), name: 'Pixel 8', ...body });

    it('signs phones up for signed-in people only, keeping token and key encrypted', async () => {
      const store = make();
      expect((await request(app(store, {}, null)).get('/api/push/devices')).status).toBe(401);
      expect((await register(app(store, {}, null))).status).toBe(401);
      const res = await register(app(store), 1, { prefs: { channels: { leads: true } } });
      expect(res.status).toBe(200);
      const [d] = await store.listDevices('7');
      expect(d.id).toBe(res.body.id);
      expect(d.payload).not.toContain('fcm-token');
      expect(JSON.parse(decrypt(d.payload, SECRET, 'mn-push-device')).token).toBe(fcmToken(1));
      const list = await request(app(store)).get('/api/push/devices');
      expect(list.body).toEqual([{ id: d.id, name: 'Pixel 8', prefs: { channels: { leads: true } }, createdAt: expect.any(String), seenAt: expect.any(String) }]);
      expect(list.body[0].payload).toBeUndefined();
    });

    it('refuses bad tokens and keys', async () => {
      const a = app(make());
      expect((await request(a).post('/api/push/devices').send({ token: 'short', key: phoneKey() })).status).toBe(400);
      expect((await request(a).post('/api/push/devices').send({ token: fcmToken(), key: 'abc' })).status).toBe(400);
      expect((await register(a, 1, { prefs: [1] })).status).toBe(400);
    });

    it('one row per Firebase token: a new token replaces the old row, another person takes the phone over', async () => {
      const store = make();
      const first = (await register(app(store), 1)).body.id;
      const again = (await register(app(store), 1)).body.id;
      expect(again).toBe(first);
      const renewed = (await register(app(store), 2, { replaces: first })).body.id;
      expect((await store.listDevices('7')).map((d) => d.id)).toEqual([renewed]);
      await register(app(store, {}, { id: 9 }), 2);
      expect(await store.listDevices('7')).toEqual([]);
      expect((await store.listDevices('9')).map((d) => d.id)).toEqual([renewed]);
    });

    it('a phone taken over by someone else starts with fresh choices and no sent alerts', async () => {
      const store = make();
      const id = (await register(app(store), 1, { prefs: { channels: { leads: false } } })).body.id;
      await store.markSent(id, 'lead:1', 100);
      await register(app(store, {}, { id: 9 }), 1);
      expect((await store.getDevice(id)).prefs).toEqual({});
      expect(await store.claimSent(id, 'lead:1', 200)).toBe('missing');
      await register(app(store, {}, { id: 9 }), 1, { prefs: { channels: { tasks: true } } });
      await register(app(store, {}, { id: 9 }), 1);
      expect((await store.getDevice(id)).prefs).toEqual({ channels: { tasks: true } });
    });

    it('changes and removes only your own phones', async () => {
      const store = make();
      const id = (await register(app(store), 1)).body.id;
      expect((await request(app(store, {}, { id: 9 })).patch(`/api/push/devices/${id}`).send({ prefs: {} })).status).toBe(404);
      expect((await request(app(store)).patch(`/api/push/devices/${id}`).send({ prefs: { channels: { mail: false } } })).status).toBe(200);
      expect((await store.getDevice(id)).prefs).toEqual({ channels: { mail: false } });
      expect((await request(app(store, {}, { id: 9 })).delete(`/api/push/devices/${id}`)).status).toBe(200);
      expect(await store.getDevice(id)).not.toBeNull();
      expect((await request(app(store)).delete(`/api/push/devices/${id}`)).status).toBe(200);
      expect(await store.getDevice(id)).toBeNull();
      expect((await request(app(store)).delete(`/api/push/devices/${id}`)).status).toBe(200);
    });

    it('sends each phone its own sealed alert, once per item, honouring choices', async () => {
      const store = make();
      const keys = [phoneKey(), phoneKey(), phoneKey()];
      await register(app(store), 1, { key: keys[0] });
      await register(app(store), 2, { key: keys[1], prefs: { channels: { leads: false } } });
      await register(app(store), 3, { key: keys[2], prefs: { mailboxes: ['a'] } });
      const g = fakeGoogle();
      const push = pushSender({ store, secret: SECRET, serviceAccount: ACCOUNT, fetch: g.fetch });
      const alert = { channel: 'leads', title: 'New lead', text: 'Ana · 2019 Civic', open: { path: '/leads/42' }, actions: [{ id: 'reply', label: 'Reply', input: true }, { id: 'read', label: 'Mark read' }] };
      const r = await push.send('7', alert, { key: 'lead:42', data: { lead: 42 }, filter: (prefs) => !prefs.mailboxes });
      expect(r).toEqual({ sent: 1, skipped: 2, gone: 0, failed: [], off: false });
      expect(g.sent).toHaveLength(1);
      const m = g.sent[0];
      expect(m.url).toBe('https://fcm.googleapis.com/v1/projects/blocks-test/messages:send');
      expect(m.auth).toBe('Bearer ya29.test');
      expect(m.token).toBe(fcmToken(1));
      expect(m.android).toEqual({ priority: 'high', ttl: '900s' });
      expect(Object.keys(m.data)).toEqual(['p']);
      expect(JSON.stringify(m)).not.toContain('Ana');
      const opened = javaOpen(m.data.p, keys[0]);
      expect(opened).toMatchObject({ tag: 'lead:42', channel: 'leads', title: 'New lead', text: 'Ana · 2019 Civic', open: { path: '/leads/42' } });
      expect(opened.actions).toEqual([{ id: 'reply', label: 'Reply', input: true, placeholder: 'Reply' }, { id: 'read', label: 'Mark read' }]);
      expect(readActionToken(opened.token, SECRET)).toMatchObject({ u: '7', k: 'lead:42', x: { lead: 42 } });
      expect(readActionToken(opened.token, SECRET).a).toEqual(['reply', 'read']);
      expect((await push.send('7', alert, { key: 'lead:42', filter: (prefs) => !prefs.mailboxes })).sent).toBe(0);
      expect(g.fetch.mock.calls.filter(([u]) => u === ACCOUNT.token_uri)).toHaveLength(1);
    });

    it('drops phones Firebase says are gone; reports other failures without throwing', async () => {
      const store = make();
      await register(app(store), 1);
      await register(app(store), 2);
      const push = pushSender({ store, secret: SECRET, serviceAccount: ACCOUNT, fetch: fakeGoogle({ gone: [fcmToken(1)], fail: [fcmToken(2)] }).fetch, log: () => {} });
      const r = await push.send('7', { title: 'Hi' }, { key: 'k1' });
      expect(r.gone).toBe(1);
      expect(r.failed).toEqual([{ deviceId: expect.any(String), error: 'Firebase answered 500' }]);
      expect((await store.listDevices('7'))).toHaveLength(1);
      // The failed phone isn't marked: the next send of the same item tries it again.
      const retry = pushSender({ store, secret: SECRET, serviceAccount: ACCOUNT, fetch: fakeGoogle().fetch, log: () => {} });
      expect((await retry.send('7', { title: 'Hi' }, { key: 'k1' })).sent).toBe(1);
    });

    it('sends nothing without a service account, and checks the alert', async () => {
      const store = make();
      await register(app(store), 1);
      const push = pushSender({ store, secret: SECRET, serviceAccount: '' });
      expect(push.configured).toBe(false);
      expect(await push.send('7', { title: 'x' }, { key: 'k' })).toEqual({ sent: 0, skipped: 1, gone: 0, failed: [], off: true });
      await expect(push.send('7', { title: '' }, { key: 'k' })).rejects.toThrow(/title/);
      await expect(push.send('7', { title: 'x' }, {})).rejects.toThrow(/key/);
      await expect(push.send('7', { title: 'x', actions: [{ id: 'Bad Id', label: 'x' }] }, { key: 'k' })).rejects.toThrow(/button/);
    });

    it('buttons work without a session, a typed answer once, and stop when the phone goes', async () => {
      const store = make();
      const key = phoneKey();
      const id = (await register(app(store), 1, { key })).body.id;
      const g = fakeGoogle();
      await pushSender({ store, secret: SECRET, serviceAccount: ACCOUNT, fetch: g.fetch }).send('7', { title: 'Mail', actions: [{ id: 'reply', label: 'Reply', input: true }, { id: 'read', label: 'Mark read' }] }, { key: 'm:1', data: { msg: 1 } });
      const { token } = javaOpen(g.sent[0].data.p, key);
      const onAction = vi.fn(async () => {});
      const anon = app(store, { onAction }, null);
      const ok = await request(anon).post('/api/push/action').send({ token, action: 'reply', text: ' Thanks!\r\n ' });
      expect(ok.status).toBe(200);
      expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ userId: '7', deviceId: id, key: 'm:1', data: { msg: 1 }, action: 'reply', text: 'Thanks!' }));
      expect((await request(anon).post('/api/push/action').send({ token, action: 'reply', text: 'again' })).status).toBe(409);
      expect((await request(anon).post('/api/push/action').send({ token, action: 'read' })).status).toBe(200);
      expect((await request(anon).post('/api/push/action').send({ token: 'forged', action: 'read' })).status).toBe(403);
      expect((await request(anon).post('/api/push/action').send({ token, action: '../x' })).status).toBe(400);
      expect((await request(anon).post('/api/push/action').send({ token, action: 'delete' })).status).toBe(400);
      expect((await request(app(store, { onAction, stillAllowed: () => false }, null)).post('/api/push/action').send({ token, action: 'read' })).status).toBe(403);
      await store.removeDevice(id);
      expect((await request(anon).post('/api/push/action').send({ token, action: 'read' })).body.error).toMatch(/expired/);
    });

    it('a failed answer can be tried again; the app\'s message comes through', async () => {
      const store = make();
      const key = phoneKey();
      await register(app(store), 1, { key });
      const g = fakeGoogle();
      await pushSender({ store, secret: SECRET, serviceAccount: ACCOUNT, fetch: g.fetch }).send('7', { title: 'Chat', actions: [{ id: 'reply', label: 'Reply', input: true }, { id: 'read', label: 'Mark read' }] }, { key: 'c:1' });
      const { token } = javaOpen(g.sent[0].data.p, key);
      let tries = 0;
      const onAction = async () => { tries++; if (tries === 1) throw Object.assign(new Error('Messenger is offline.'), { status: 502 }); };
      const a = app(store, { onAction }, null);
      const first = await request(a).post('/api/push/action').send({ token, action: 'reply', text: 'Hi' });
      expect(first.status).toBe(502);
      expect(first.body.error).toBe('Messenger is offline.');
      expect((await request(a).post('/api/push/action').send({ token, action: 'reply', text: 'Hi' })).status).toBe(200);
      const crash = app(store, { onAction: async () => { throw new Error('db password=hunter2'); } }, null);
      const hidden = await request(crash).post('/api/push/action').send({ token, action: 'read' });
      expect(hidden.status).toBe(500);
      expect(hidden.body.error).not.toMatch(/hunter2/);
    });

    it('a typed answer to a pruned alert reads as expired, not as sent', async () => {
      const store = make();
      const key = phoneKey();
      await register(app(store), 1, { key });
      const g = fakeGoogle();
      await pushSender({ store, secret: SECRET, serviceAccount: ACCOUNT, fetch: g.fetch, now: () => 1000 }).send('7', { title: 'Chat', actions: [{ id: 'reply', label: 'Reply', input: true }] }, { key: 'c:2' });
      const { token } = javaOpen(g.sent[0].data.p, key);
      await store.pruneSent(2000);
      const res = await request(app(store, { onAction: async () => {}, now: () => 1500 }, null)).post('/api/push/action').send({ token, action: 'reply', text: 'Hi' });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/expired/);
    });

    it('limits /action per client', async () => {
      const a = app(make(), { actionLimit: 2 }, null);
      for (let i = 0; i < 2; i++) expect((await request(a).post('/api/push/action').send({ token: 'x', action: 'read' })).status).toBe(403);
      expect((await request(a).post('/api/push/action').send({ token: 'x', action: 'read' })).status).toBe(429);
    });

    it('counts alert buttons per client behind a proxy, IPv6 by /56, with no limiter warning', async () => {
      const warned = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const a = app(memoryPushStore(), { actionLimit: 2, rateLimitKey: (req) => req.get('x-client-ip') ?? req.ip }, null);
        const tryAs = async (ip) => (await request(a).post('/api/push/action').set('X-Client-IP', ip).send({ token: 'x', action: 'read' })).status;
        // Changing address inside one home network buys no more tries.
        expect([await tryAs('2001:db8:0:1::1'), await tryAs('2001:db8:0:1::2'), await tryAs('2001:db8:0:2::3')]).toEqual([403, 403, 429]);
        expect(await tryAs('2001:db8:1:1::1')).toBe(403);
        expect([await tryAs('203.0.113.9'), await tryAs('203.0.113.9'), await tryAs('203.0.113.9')]).toEqual([403, 403, 429]);
        expect(await tryAs('198.51.100.7')).toBe(403);
        // No header value: falls back to the connection's address, and still counts.
        expect([await tryAs(''), await tryAs(''), await tryAs('')]).toEqual([403, 403, 429]);
        expect(warned.mock.calls.flat().map(String).join('\n')).not.toMatch(/ipKeyGenerator|ERR_ERL/);
      } finally { warned.mockRestore(); }
    });
  });
}

describe('stores', () => {
  it('prune sent rows older than a time', async () => {
    for (const store of [memoryPushStore(), sqlitePushStore(new Database(':memory:'))]) {
      expect(await store.markSent('d', 'k', 100)).toBe(true);
      expect(await store.markSent('d', 'k', 200)).toBe(false);
      await store.pruneSent(150);
      expect(await store.markSent('d', 'k', 300)).toBe(true);
    }
  });
});
