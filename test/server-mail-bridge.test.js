/*
 * Mail bridge engine + router on the memory and SQLite stores, with a fake IMAP server and a fake
 * Google (token, labels, import). No network.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import {
  mailBridgeEngine, mailBridgeRouter, memoryMailBridgeStore, sqliteMailBridgeStore, messageKey, messageSummary, importBody,
  cleanAccount, providerForEmail, serverSettings, accountStatus, retryAt, explainError, sendAsSettings, MAIL_PROVIDERS,
} from '../server/mailBridge.js';
import { decrypt } from '../server/crypto.js';

const SECRET = 'test-secret';
const msg = (n, { mid = `<m${n}@example.com>`, subject = `Test ${n}`, size } = {}) => Buffer.from(
  `From: =?UTF-8?B?${Buffer.from(`Sénder ${n}`).toString('base64')}?= <s${n}@example.com>\r\nTo: support@dfwtechies.com\r\nSubject: ${subject}\r\n`
  + `Message-ID: ${mid}\r\nDate: Fri, 11 Dec 2026 10:00:00 -0600\r\n\r\n${size ? 'x'.repeat(size) : `Body ${n}`}\r\n`,
);

/** A fake IMAP server: one folder, UIDs, flags. `fail` makes connect throw. */
function fakeImap() {
  const box = { uidValidity: '100', mail: new Map([[1, msg(1)], [2, msg(2)]]), seen: new Set(), moved: [], removed: [], fail: null, logins: [] };
  return {
    box,
    async connect(opts) {
      box.logins.push(opts);
      if (box.fail) throw box.fail;
      return {
        async open(folder) { if (folder !== 'INBOX' && folder !== 'Archive') throw new Error("Mailbox doesn't exist"); return { uidValidity: box.uidValidity, exists: box.mail.size }; },
        async uids({ after, since } = {}) {
          let u = [...box.mail.keys()].sort((a, b) => a - b);
          if (after != null) u = u.filter((x) => x > after);
          if (since) u = u.filter((x) => x >= 2); // pretend only UID 2+ is recent
          return u;
        },
        async fetch(uid) { return box.mail.get(uid) ?? null; },
        async markSeen(uid) { box.seen.add(uid); },
        async move(uid, folder) { box.moved.push([uid, folder]); box.mail.delete(uid); },
        async remove(uid) { box.removed.push(uid); box.mail.delete(uid); },
        async close() {},
      };
    },
  };
}

/** A fake Google: token endpoint, labels, import. */
function fakeGoogle() {
  const g = { imports: [], labels: [{ id: 'INBOX', name: 'INBOX' }], tokenCalls: 0, failImport: [], codes: { good: { refresh_token: 'rt-1', email: 'dfwtechies@gmail.com', scope: 'openid email https://www.googleapis.com/auth/gmail.insert https://www.googleapis.com/auth/gmail.labels' } } };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  g.fetch = async (url, init = {}) => {
    url = String(url);
    if (url === 'https://oauth2.googleapis.com/token') {
      g.tokenCalls++;
      const p = new URLSearchParams(String(init.body));
      if (p.get('grant_type') === 'authorization_code') {
        const c = g.codes[p.get('code')];
        if (!c) return json(400, { error: 'invalid_grant' });
        const idt = `x.${Buffer.from(JSON.stringify({ email: c.email })).toString('base64url')}.y`;
        return json(200, { access_token: 'at', expires_in: 3600, refresh_token: c.refresh_token, id_token: idt, scope: c.scope });
      }
      if (p.get('refresh_token') === 'revoked') return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: 'at', expires_in: 3600 });
    }
    expect(init.headers.Authorization).toBe('Bearer at');
    if (url.endsWith('/labels') && (init.method ?? 'GET') === 'GET') return json(200, { labels: g.labels });
    if (url.endsWith('/labels')) { const l = { id: `Label_${g.labels.length}`, name: JSON.parse(init.body).name }; g.labels.push(l); return json(200, l); }
    if (url.startsWith('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/import')) {
      const code = g.failImport.shift();
      if (code) return new Response('{}', { status: code });
      const boundary = init.headers['Content-Type'].split('boundary=')[1];
      const parts = Buffer.from(init.body).toString('latin1').split(`--${boundary}`);
      const meta = JSON.parse(parts[1].split('\r\n\r\n')[1]);
      const raw = parts[2].slice(parts[2].indexOf('\r\n\r\n') + 4, -2);
      g.imports.push({ labelIds: meta.labelIds, raw, url });
      return json(200, { id: `g${g.imports.length}` });
    }
    throw new Error(`unexpected ${url}`);
  };
  return g;
}

const google = { clientId: 'cid', clientSecret: 'cs', redirectUri: 'https://admin.example.com/api/mail-bridge/google/callback' };
const form = (o = {}) => ({ email: 'support@dfwtechies.com', provider: 'dreamhost', password: 'pw', destinationId: 1, ...o });

for (const kind of ['memory', 'sqlite']) {
  describe(`mail bridge engine (${kind} store)`, () => {
    let store; let imap; let g; let engine; let t;
    beforeEach(async () => {
      t = new Date('2026-12-12T12:00:00Z');
      const now = () => t;
      store = kind === 'memory' ? memoryMailBridgeStore({ now }) : sqliteMailBridgeStore(new Database(':memory:'), { now });
      imap = fakeImap(); g = fakeGoogle();
      engine = mailBridgeEngine({ store, secret: SECRET, google, imap, fetch: g.fetch, now, sleep: async () => {}, onError: () => {} });
      // Connect Gmail the real way: start (state) -> callback (code).
      const url = new URL(engine.gmailAuthUrl({ user: 7 }));
      await engine.finishGmail({ code: 'good', state: url.searchParams.get('state'), user: 7 });
    });

    it('connects Gmail with the narrow scopes and stores the token encrypted', async () => {
      const [d] = await store.destinations();
      expect(d.email).toBe('dfwtechies@gmail.com');
      expect(d.refresh_token).not.toContain('rt-1');
      expect(decrypt(d.refresh_token, SECRET, 'mn-mail-bridge')).toBe('rt-1');
      const url = new URL(engine.gmailAuthUrl());
      expect(url.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/gmail.insert https://www.googleapis.com/auth/gmail.labels');
      expect(url.searchParams.get('access_type')).toBe('offline');
    });

    it('refuses a reused, foreign or unknown sign-in state', async () => {
      const url = new URL(engine.gmailAuthUrl({ user: 7 }));
      const state = url.searchParams.get('state');
      await expect(engine.finishGmail({ code: 'good', state, user: 8 })).rejects.toThrow(/someone else/);
      await expect(engine.finishGmail({ code: 'good', state, user: 7 })).rejects.toThrow(/expired|not started/);
      await expect(engine.finishGmail({ code: 'good', state: 'made-up' })).rejects.toThrow(/expired|not started/);
    });

    it('refuses a sign-in where Gmail access was not ticked', async () => {
      g.codes.noscope = { refresh_token: 'rt-2', email: 'x@gmail.com', scope: 'openid email' };
      const state = new URL(engine.gmailAuthUrl()).searchParams.get('state');
      await expect(engine.finishGmail({ code: 'noscope', state })).rejects.toThrow(/not allowed/);
    });

    it('adds a mailbox (password encrypted, never returned) and starts from now by default', async () => {
      const a = await engine.addAccount(form());
      expect(a).toMatchObject({ email: 'support@dfwtechies.com', host: 'imap.dreamhost.com', port: 993, secure: true, label: 'support@dfwtechies.com', initial: 'new' });
      expect(a).not.toHaveProperty('password');
      const row = await store.account(a.id);
      expect(decrypt(row.password, SECRET, 'mn-mail-bridge')).toBe('pw');

      expect(await engine.runAccount(a.id)).toEqual({ copied: 0, skipped: 0, pending: 0 });
      imap.box.mail.set(3, msg(3));
      expect(await engine.runAccount(a.id)).toEqual({ copied: 1, skipped: 0, pending: 0 });
      expect(g.imports).toHaveLength(1);
      expect(g.imports[0].raw).toBe(msg(3).toString('latin1'));
      expect(g.imports[0].labelIds).toEqual(['INBOX', 'UNREAD', 'Label_1']);
      expect(g.imports[0].url).toContain('internalDateSource=dateHeader');
      expect(g.labels.map((l) => l.name)).toContain('support@dfwtechies.com');
      expect(await engine.runAccount(a.id)).toEqual({ copied: 0, skipped: 0, pending: 0 });
      const [ev] = await engine.events({ accountId: a.id });
      expect(ev).toMatchObject({ kind: 'copied', subject: 'Test 3', sender: 'Sénder 3 <s3@example.com>', gmail_id: 'g1' });
      expect((await store.account(a.id)).copied_total).toBe(1);
      expect(imap.box.logins.at(-1)).toMatchObject({ host: 'imap.dreamhost.com', user: 'support@dfwtechies.com', pass: 'pw' });
    });

    it('copies everything with initial=all, skipping a repeated Message-ID', async () => {
      imap.box.mail.set(3, msg(3, { mid: '<m1@example.com>' }));
      const a = await engine.addAccount(form({ initial: 'all' }));
      expect(await engine.runAccount(a.id)).toEqual({ copied: 2, skipped: 1, pending: 0 });
    });

    it('copies the last N days with initial=days', async () => {
      const a = await engine.addAccount(form({ initial: 'days', initialDays: 7 }));
      expect((await engine.runAccount(a.id)).copied).toBe(1);
    });

    it('rescans without duplicates when the server rebuilds the mailbox (UIDVALIDITY)', async () => {
      const a = await engine.addAccount(form({ initial: 'all' }));
      await engine.runAccount(a.id);
      imap.box.uidValidity = '200';
      imap.box.mail = new Map([[10, msg(1)], [11, msg(2)], [12, msg(4)]]);
      expect(await engine.runAccount(a.id)).toEqual({ copied: 1, skipped: 2, pending: 0 });
    });

    it('resumes after a failure part-way without losing or duplicating mail', async () => {
      const a = await engine.addAccount(form({ initial: 'all' }));
      g.failImport.push(400);
      const r = await engine.runAccount(a.id);
      expect(r.copied).toBe(0);
      expect(r.error).toMatch(/Gmail API 400/);
      expect((await store.account(a.id)).fail_count).toBe(1);
      expect(await engine.runAccount(a.id, { manual: true })).toEqual({ copied: 2, skipped: 0, pending: 0 });
      expect((await store.account(a.id)).fail_count).toBe(0);
    });

    it('retries Google 503s and refreshes the token on a 401', async () => {
      const a = await engine.addAccount(form({ initial: 'all' }));
      g.failImport.push(503, 401);
      expect((await engine.runAccount(a.id)).copied).toBe(2);
      expect(g.tokenCalls).toBeGreaterThanOrEqual(2);
    });

    it('does the after-import step: seen, move, delete', async () => {
      const a = await engine.addAccount(form({ initial: 'all', afterImport: 'seen' }));
      await engine.runAccount(a.id);
      expect([...imap.box.seen]).toEqual([1, 2]);
      const b = await engine.addAccount(form({ email: 'b@dfwtechies.com', initial: 'all', afterImport: 'move', moveTo: 'Archive' }));
      imap.box.mail.set(5, msg(5));
      await engine.runAccount(b.id);
      expect(imap.box.moved.map(([u]) => u)).toEqual([1, 2, 5]);
      imap.box.mail.set(6, msg(6));
      const c = await engine.addAccount(form({ email: 'c@dfwtechies.com', initial: 'all', afterImport: 'delete' }));
      await engine.runAccount(c.id);
      expect(imap.box.removed).toEqual([6]);
    });

    it('leaves a message too large for Gmail in the mailbox and says so', async () => {
      const a = await engine.addAccount(form({ initial: 'all' }));
      imap.box.mail = new Map([[1, msg(1, { size: 36 * 1024 * 1024 })]]);
      expect((await engine.runAccount(a.id)).copied).toBe(0);
      expect((await engine.events({ accountId: a.id }))[0]).toMatchObject({ kind: 'skipped', message: expect.stringMatching(/Too large/) });
    });

    it('records a wrong password in plain words, backs off, and runAll skips it until then', async () => {
      const a = await engine.addAccount(form());
      imap.box.fail = Object.assign(new Error('Command failed'), { authenticationFailed: true });
      const r = await engine.runAccount(a.id);
      expect(r.error).toMatch(/rejected the username or password/);
      const row = await store.account(a.id);
      expect(accountStatus(row, t)).toMatchObject({ state: 'backoff', tone: 'danger' });
      imap.box.logins.length = 0;
      await engine.runAll();
      expect(imap.box.logins).toHaveLength(0);
      t = new Date(t.getTime() + 2 * 60_000);
      await engine.runAll();
      expect(imap.box.logins).toHaveLength(1);
    });

    it('says to reconnect Gmail when Google revoked the token', async () => {
      await store.addDestination({ email: 'dfwtechies@gmail.com', refresh_token: (await import('../server/crypto.js')).encrypt('revoked', SECRET, 'mn-mail-bridge') });
      const a = await engine.addAccount(form({ initial: 'all' }));
      expect((await engine.runAccount(a.id)).error).toMatch(/Connect the Gmail account again/);
    });

    it('tests a connection from the form, or with the saved password', async () => {
      expect(await engine.testAccount(form({ destinationId: undefined }))).toEqual({ ok: true, messages: 2 });
      const a = await engine.addAccount(form());
      expect(await engine.testAccount({ id: a.id, ...form({ password: '' }) })).toEqual({ ok: true, messages: 2 });
      expect(imap.box.logins.at(-1).pass).toBe('pw');
      expect(await engine.testAccount(form({ folder: 'Nope' }))).toEqual({ ok: false, error: 'That folder does not exist in the mailbox.' });
    });

    it('edits keep the password when blank and restart from now when the mailbox changes', async () => {
      const a = await engine.addAccount(form({ initial: 'all' }));
      await engine.runAccount(a.id);
      await engine.updateAccount(a.id, { ...form({ password: '' }), name: 'Support' });
      let row = await store.account(a.id);
      expect(row.name).toBe('Support');
      expect(decrypt(row.password, SECRET, 'mn-mail-bridge')).toBe('pw');
      expect(row.last_uid).toBe(2);
      await engine.updateAccount(a.id, form({ password: '', folder: 'Archive' }));
      row = await store.account(a.id);
      expect([row.last_uid, row.uid_validity]).toEqual([0, null]);
    });

    it('will not disconnect a Gmail account that a mailbox copies into', async () => {
      const a = await engine.addAccount(form());
      await expect(engine.removeDestination(1)).rejects.toMatchObject({ status: 409 });
      await engine.removeAccount(a.id);
      await engine.removeDestination(1);
      expect(await store.destinations()).toEqual([]);
    });

    it('overview never includes a password or token', async () => {
      await engine.addAccount(form());
      const o = await engine.overview();
      const text = JSON.stringify(o);
      expect(text).not.toMatch(/"password"|refresh_token/);
      expect(o.accounts[0].sendAs).toEqual({ email: 'support@dfwtechies.com', server: 'smtp.dreamhost.com', port: 465, security: 'SSL', username: 'support@dfwtechies.com' });
      expect(o.destinations[0]).toMatchObject({ email: 'dfwtechies@gmail.com', inUse: 1 });
      expect(o.google.configured).toBe(true);
    });
  });
}

describe('mail bridge router', () => {
  const setup = () => {
    const store = memoryMailBridgeStore();
    const g = fakeGoogle();
    const engine = mailBridgeEngine({ store, secret: SECRET, google, imap: fakeImap(), fetch: g.fetch, sleep: async () => {}, onError: () => {} });
    const app = express();
    app.use((req, _res, next) => { req.user = { id: 7 }; next(); });
    app.use('/api/mail-bridge', mailBridgeRouter({ engine, returnTo: '/admin/mail-bridge', onError: () => {} }));
    return { app, store };
  };

  it('runs the Gmail sign-in round trip and sends the browser back', async () => {
    const { app } = setup();
    const start = await request(app).get('/api/mail-bridge/google/start');
    expect(start.status).toBe(302);
    const state = new URL(start.headers.location).searchParams.get('state');
    const back = await request(app).get(`/api/mail-bridge/google/callback?code=good&state=${state}`);
    expect(back.headers.location).toBe('/admin/mail-bridge?gmail=connected&email=dfwtechies%40gmail.com');
    const denied = await request(app).get('/api/mail-bridge/google/callback?error=access_denied');
    expect(denied.headers.location).toMatch(/gmail=error&message=Gmail\+access\+was\+not\+allowed/);
    const json = await request(app).get('/api/mail-bridge/google/start?json=1');
    expect(json.body.url).toMatch(/^https:\/\/accounts\.google\.com\//);
  });

  it('returns field errors for the form and the account without its password', async () => {
    const { app } = setup();
    const bad = await request(app).post('/api/mail-bridge/accounts').send({ email: 'nope', provider: 'outlook' });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.errors)).toEqual(expect.arrayContaining(['email', 'provider', 'password', 'destinationId']));
    const noDest = await request(app).post('/api/mail-bridge/accounts').send(form());
    expect(noDest.status).toBe(400);
    expect(noDest.body.errors.destinationId).toBeTruthy();
  });

  it('404s an unknown mailbox', async () => {
    const { app } = setup();
    expect((await request(app).post('/api/mail-bridge/accounts/99/run')).status).toBe(404);
    expect((await request(app).delete('/api/mail-bridge/accounts/99')).status).toBe(404);
  });

  it('says Google is not configured instead of crashing', async () => {
    const engine = mailBridgeEngine({ store: memoryMailBridgeStore(), secret: SECRET, imap: fakeImap(), onError: () => {} });
    const app = express().use('/m', mailBridgeRouter({ engine, onError: () => {} }));
    const r = await request(app).get('/m/google/start?json=1');
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/not set up/);
    expect((await request(app).get('/m/')).body.google.configured).toBe(false);
  });
});

describe('mail bridge rules', () => {
  it('finds presets by address and fills cPanel hosts', () => {
    expect(providerForEmail('me@yahoo.com').id).toBe('yahoo');
    expect(providerForEmail('Me@ICloud.com').id).toBe('icloud');
    expect(providerForEmail('support@dfwtechies.com')).toBeNull();
    expect(serverSettings('cpanel', 'a@shop.example').imap.host).toBe('mail.shop.example');
    expect(serverSettings('icloud', 'x@icloud.com').smtp).toEqual({ host: 'smtp.mail.me.com', port: 587, secure: false });
    expect(MAIL_PROVIDERS.every((p) => p.imap && p.smtp && p.name)).toBe(true);
  });

  it('cleans the form', () => {
    const { value, errors } = cleanAccount(form({ email: ' Support@DFWTechies.com ', label: 'INBOX', afterImport: 'move' }));
    expect(value.email).toBe('support@dfwtechies.com');
    expect(errors).toEqual({ label: expect.any(String), moveTo: expect.any(String) });
    expect(cleanAccount(form({ provider: 'custom', host: 'bad host!' })).errors.host).toBeTruthy();
    expect(cleanAccount(form({ provider: 'proton' })).errors.provider).toMatch(/Proton Mail Bridge/);
    expect(cleanAccount(form({ port: 70000 })).errors.port).toBeTruthy();
    expect(cleanAccount(form({ provider: 'nonsense' })).value.provider).toBe('custom');
  });

  it('backs off 1, 2, 4… minutes up to an hour', () => {
    const at = '2026-12-12T12:00:00.000Z';
    expect(retryAt({ fail_count: 0, last_run_at: at })).toBeNull();
    expect(retryAt({ fail_count: 1, last_run_at: at }).toISOString()).toBe('2026-12-12T12:01:00.000Z');
    expect(retryAt({ fail_count: 3, last_run_at: at }).toISOString()).toBe('2026-12-12T12:04:00.000Z');
    expect(retryAt({ fail_count: 20, last_run_at: at }).toISOString()).toBe('2026-12-12T13:00:00.000Z');
  });

  it('keys by Message-ID (folded too), else by bytes; summarises encoded headers', () => {
    expect(messageKey(msg(1))).toBe(messageKey(msg(9, { mid: '<m1@example.com>' })));
    expect(messageKey(Buffer.from('Subject: a\r\nMessage-ID:\r\n <m1@example.com>\r\n\r\nx'))).toBe(messageKey(msg(1)));
    expect(messageKey(Buffer.from('Subject: a\r\n\r\nx'))).not.toBe(messageKey(Buffer.from('Subject: b\r\n\r\nx')));
    expect(messageSummary(Buffer.from('Subject: =?utf-8?q?Caf=C3=A9_time?=\r\nFrom: a@b.c\r\n\r\n'))).toEqual({ subject: 'Café time', sender: 'a@b.c' });
  });

  it('builds the multipart import body around the raw bytes', () => {
    const raw = Buffer.from([0xff, 0x00, 0x41]);
    const { body, contentType } = importBody(raw, ['INBOX'], 'BND');
    expect(contentType).toBe('multipart/related; boundary=BND');
    expect(body.includes(raw)).toBe(true);
    expect(body.toString('latin1')).toMatch(/^--BND\r\nContent-Type: application\/json; charset=UTF-8\r\n\r\n\{"labelIds":\["INBOX"\]\}\r\n--BND\r\nContent-Type: message\/rfc822\r\n\r\n/);
    expect(body.toString('latin1').endsWith('\r\n--BND--\r\n')).toBe(true);
  });

  it('explains common failures', () => {
    expect(explainError(new Error('getaddrinfo ENOTFOUND imap.nope'))).toMatch(/not found/);
    expect(explainError(new Error('connect ETIMEDOUT'))).toMatch(/Could not reach/);
    expect(explainError(new Error('self signed certificate'))).toMatch(/certificate/);
    expect(sendAsSettings({ provider: 'yahoo', email: 'a@yahoo.com', username: '' })).toMatchObject({ server: 'smtp.mail.yahoo.com', username: 'a@yahoo.com' });
  });
});
