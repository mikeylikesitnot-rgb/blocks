/*
 * Mail bridge, server half: copies new mail from any IMAP mailbox (DreamHost, Yahoo, iCloud, Zoho,
 * a cPanel host…) into a Gmail account with the Gmail API's messages.import. Pairs with <MailBridge>
 * from @mn/blocks/mail-bridge. Rules and presets: ./mailBridgeRules.js. Decisions:
 * docs/decisions/mail-bridge.md.
 *
 *   import { mailBridgeRouter, mailBridgeEngine, pgMailBridgeStore, mailBridgeSchemaSql } from '@mn/blocks/server/mail-bridge';
 *   await pool.query(mailBridgeSchemaSql());
 *   const bridge = mailBridgeEngine({ store: pgMailBridgeStore(pool), secret: process.env.SESSION_SECRET,
 *     google: { clientId, clientSecret, redirectUri: 'https://admin.example.com/api/mail-bridge/google/callback' } });
 *   app.use('/api/mail-bridge', auth.requireRole('admin'), mailBridgeRouter({ engine: bridge, returnTo: '/mail-bridge' }));
 *   bridge.start();                       // checks every account every 5 minutes
 *
 * Needs the optional peer `imapflow` (or pass `imap`, an adapter, for tests). Talks to Google with
 * fetch, so no googleapis package.
 *
 *   GET    /                         {providers, accounts, destinations, google: {configured}, running}
 *   POST   /accounts                 the form -> account (400 {errors} for the form)
 *   PUT    /accounts/:id             the form (blank password keeps the stored one) -> account
 *   DELETE /accounts/:id
 *   POST   /accounts/test            the form, or {id}: signs in and counts the folder -> {ok, messages | error}
 *   POST   /accounts/:id/run         check now -> {copied, skipped, pending, error?}
 *   GET    /events?accountId=&limit= recent activity, newest first
 *   GET    /google/start             redirects to Google's consent screen (?json=1 -> {url})
 *   GET    /google/callback          Google sends the person back here; saves the Gmail connection
 *   DELETE /destinations/:id         409 while an account still copies into it
 */
import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { encrypt, decrypt } from './crypto.js';
import {
  MAIL_PROVIDERS, MAIL_BRIDGE_LIMITS, cleanAccount, explainError, publicAccount, retryAt, sendAsSettings,
} from './mailBridgeRules.js';

export * from './mailBridgeRules.js';
export {
  memoryMailBridgeStore, pgMailBridgeStore, sqliteMailBridgeStore, mailBridgeSchemaSql, mailBridgeSqliteSchemaSql,
} from './mailBridgeStores.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const IMPORT_URL = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/import';
/** gmail.insert adds messages, gmail.labels finds/creates the label; neither reads or deletes mail. */
export const GMAIL_SCOPES = Object.freeze(['openid', 'email', 'https://www.googleapis.com/auth/gmail.insert', 'https://www.googleapis.com/auth/gmail.labels']);
const SALT = 'mn-mail-bridge';
const SEEN_DAYS = 400;

const fail = (status, message, errors) => Object.assign(new Error(message), { status, errors });

/** Dedupe key: hash of the Message-ID header, else of the whole message. */
export function messageKey(raw) {
  const head = headerBlock(raw);
  const mid = /^message-id:\s*(.+(?:\r?\n[ \t].+)*)/im.exec(head)?.[1]?.replace(/\s+/g, '').trim();
  return createHash('sha256').update(mid || raw).digest('hex').slice(0, 32);
}
const headerBlock = (raw) => {
  const s = raw.subarray(0, Math.min(raw.length, 65536)).toString('latin1');
  const end = s.search(/\r?\n\r?\n/);
  return end < 0 ? s : s.slice(0, end);
};
/** Decoded From and Subject for the activity list (RFC 2047 words; best effort). */
export function messageSummary(raw) {
  const head = headerBlock(raw);
  const get = (name) => {
    const m = new RegExp(`^${name}:[ \\t]*(.*(?:\\r?\\n[ \\t].*)*)`, 'im').exec(head);
    return m ? decodeWords(m[1].replace(/\r?\n[ \t]+/g, ' ').trim()).slice(0, 200) : null;
  };
  return { subject: get('subject'), sender: get('from') };
}
const decodeWords = (s) => s.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (all, cs, enc, text) => {
  try {
    const bytes = enc.toLowerCase() === 'b'
      ? Buffer.from(text, 'base64')
      : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    return new TextDecoder(/utf-?8/i.test(cs) ? 'utf-8' : cs).decode(bytes);
  } catch { return all; }
});

/** The Gmail import request body: JSON metadata (labels) + the raw message. */
export function importBody(raw, labelIds, boundary = `mn_${randomBytes(12).toString('hex')}`) {
  const head = Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ labelIds })}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`);
  return { body: Buffer.concat([head, raw, Buffer.from(`\r\n--${boundary}--\r\n`)]), contentType: `multipart/related; boundary=${boundary}` };
}

// ---------------------------------------------------------------- Gmail

/** A small Gmail client over fetch: token refresh, labels, import. */
export function gmailClient({ clientId, clientSecret, refreshToken, fetch: fetchFn = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let token = null;
  let expires = 0;
  const accessToken = async () => {
    if (token && Date.now() < expires - 60_000) return token;
    const res = await fetchFn(TOKEN_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw fail(502, data.error === 'invalid_grant' ? 'invalid_grant: Gmail access was revoked or expired' : `Google token error: ${data.error || res.status}`);
    token = data.access_token;
    expires = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    return token;
  };
  const call = async (url, init = {}, tries = 4) => {
    for (let i = 0; ; i++) {
      const res = await fetchFn(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await accessToken()}` } });
      if (res.ok) return res.status === 204 ? {} : res.json();
      const text = await res.text().catch(() => '');
      if (res.status === 401 && i < tries - 1) { token = null; continue; }
      if ([429, 500, 502, 503, 504].includes(res.status) && i < tries - 1) { await sleep(2000 * 2 ** i); continue; }
      throw fail(502, `Gmail API ${res.status}: ${text.slice(0, 300)}`);
    }
  };
  return {
    async labelId(name) {
      const { labels = [] } = await call(`${GMAIL}/labels`);
      const found = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (found) return found.id;
      const made = await call(`${GMAIL}/labels`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }),
      });
      return made.id;
    },
    async importMessage(raw, labelIds, { neverSpam = false } = {}) {
      const { body, contentType } = importBody(raw, labelIds);
      const qs = new URLSearchParams({ uploadType: 'multipart', internalDateSource: 'dateHeader', neverMarkSpam: String(!!neverSpam), processForCalendar: 'false' });
      const data = await call(`${IMPORT_URL}?${qs}`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
      return data.id;
    },
  };
}

// ---------------------------------------------------------------- IMAP (imapflow adapter)

/**
 * The IMAP side as a small adapter, so tests pass a fake:
 *   connect({host, port, secure, user, pass}) -> session
 *   session.open(folder) -> {uidValidity: string, exists: number}
 *   session.uids({after?: n, since?: Date}) -> sorted uids    session.fetch(uid) -> Buffer | null
 *   session.markSeen(uid)  session.move(uid, folder)  session.remove(uid)  session.close()
 */
export const imapflowAdapter = {
  async connect({ host, port, secure, user, pass }) {
    let ImapFlow;
    try { ({ ImapFlow } = await import('imapflow')); } catch {
      throw new Error('The mail bridge needs the imapflow package: npm install imapflow');
    }
    const client = new ImapFlow({ host, port, secure, auth: { user, pass }, logger: false, connectionTimeout: 30_000, greetingTimeout: 15_000, socketTimeout: 120_000 });
    client.on('error', () => {}); // a dropped socket surfaces as a rejected call instead
    await client.connect();
    let lock = null;
    return {
      async open(folder) {
        lock = await client.getMailboxLock(folder);
        return { uidValidity: String(client.mailbox.uidValidity), exists: client.mailbox.exists };
      },
      async uids({ after, since } = {}) {
        const query = after != null ? { uid: `${after + 1}:*` } : since ? { since } : { all: true };
        const found = (await client.search(query, { uid: true })) || [];
        return found.filter((u) => after == null || u > after).sort((a, b) => a - b);
      },
      async fetch(uid) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        return msg?.source ?? null;
      },
      async markSeen(uid) { await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }); },
      async move(uid, folder) {
        try { await client.mailboxCreate(folder); } catch { /* exists */ }
        await client.messageMove(String(uid), folder, { uid: true });
      },
      async remove(uid) { await client.messageDelete(String(uid), { uid: true }); },
      async close() {
        try { lock?.release(); } catch { /* gone */ }
        try { await client.logout(); } catch { client.close(); }
      },
    };
  },
};

// ---------------------------------------------------------------- engine

/**
 * The bridge without Express: accounts, Gmail connections, runs and the timer.
 *   store      memoryMailBridgeStore / pgMailBridgeStore / sqliteMailBridgeStore
 *   secret     encrypts mailbox passwords and Gmail tokens at rest (the app's session secret)
 *   google     {clientId, clientSecret, redirectUri}: a Google Cloud OAuth client (Web application)
 */
export function mailBridgeEngine({
  store,
  secret,
  google = {},
  imap = imapflowAdapter,
  fetch: fetchFn = globalThis.fetch,
  now = () => new Date(),
  everyMs = 5 * 60_000,
  batch = MAIL_BRIDGE_LIMITS.batch,
  onError = (err) => console.error('[mail-bridge]', err),
  sleep,
} = {}) {
  if (!store || typeof store.accounts !== 'function') throw new Error('mailBridgeEngine needs a store (pgMailBridgeStore, sqliteMailBridgeStore or memoryMailBridgeStore)');
  if (!secret) throw new Error('mailBridgeEngine needs a secret to encrypt passwords and tokens');
  const seal = (v) => encrypt(v, secret, SALT);
  const open = (v) => decrypt(v, secret, SALT);
  const running = new Set();
  const pending = new Map(); // OAuth state -> {at, user}
  let timer = null;
  const googleReady = () => !!(google.clientId && google.clientSecret && google.redirectUri);

  const gmailFor = async (destinationId) => {
    const d = await store.destination(destinationId);
    if (!d) throw fail(400, 'The Gmail account this mailbox copies into is no longer connected');
    if (!googleReady()) throw fail(500, 'Google sign-in is not set up on the server');
    return gmailClient({ clientId: google.clientId, clientSecret: google.clientSecret, refreshToken: open(d.refresh_token), fetch: fetchFn, sleep });
  };

  const connectTo = (a, password) => imap.connect({ host: a.host, port: a.port, secure: a.secure, user: a.username, pass: password });

  async function overview() {
    const t = now();
    const [accounts, destinations] = await Promise.all([store.accounts(), store.destinations()]);
    return {
      providers: MAIL_PROVIDERS,
      accounts: accounts.map((a) => ({ ...publicAccount(a, t), running: running.has(a.id), sendAs: sendAsSettings(a) })),
      destinations: destinations.map((d) => ({ id: d.id, email: d.email, createdAt: d.created_at, inUse: accounts.filter((a) => a.destination_id === d.id).length })),
      google: { configured: googleReady() },
      running: !!timer,
      everyMs,
    };
  }

  async function checkDestination(id) {
    if (id != null && !(await store.destination(id))) throw fail(400, 'Pick a connected Gmail account', { destinationId: 'Pick a connected Gmail account' });
  }

  async function addAccount(input) {
    const { value, errors } = cleanAccount(input);
    if (Object.keys(errors).length) throw fail(400, 'Check the highlighted fields', errors);
    await checkDestination(value.destination_id);
    const row = await store.addAccount({ ...value, password: seal(value.password) });
    return publicAccount(row, now());
  }

  async function updateAccount(id, input) {
    const existing = await store.account(id);
    if (!existing) throw fail(404, 'Mailbox not found');
    const { value, errors } = cleanAccount(input, existing);
    if (Object.keys(errors).length) throw fail(400, 'Check the highlighted fields', errors);
    await checkDestination(value.destination_id);
    const patch = { ...value };
    if (value.password) patch.password = seal(value.password);
    // A new server, user or folder is a different mailbox: start over from "now" so old mail isn't copied by surprise.
    if (value.host !== existing.host || value.username !== existing.username || value.folder !== existing.folder) {
      Object.assign(patch, { uid_validity: null, last_uid: 0 });
    }
    if (value.enabled && !existing.enabled) Object.assign(patch, { fail_count: 0 });
    return publicAccount(await store.updateAccount(id, patch), now());
  }

  async function removeAccount(id) {
    if (!(await store.account(id))) throw fail(404, 'Mailbox not found');
    await store.removeAccount(id);
  }

  /** Signs in and counts the folder, from the form (password may be blank when editing) or an id. */
  async function testAccount(input = {}) {
    const existing = input.id != null ? await store.account(input.id) : null;
    if (input.id != null && !existing) throw fail(404, 'Mailbox not found');
    const { value, errors } = cleanAccount({ destinationId: 0, ...input }, existing);
    delete errors.destinationId; delete errors.label; delete errors.moveTo;
    if (Object.keys(errors).length) throw fail(400, 'Check the highlighted fields', errors);
    const password = value.password ?? (existing ? open(existing.password) : '');
    let session;
    try {
      session = await connectTo(value, password);
      const box = await session.open(value.folder);
      return { ok: true, messages: box.exists };
    } catch (err) {
      return { ok: false, error: explainError(err) };
    } finally {
      await session?.close().catch(() => {});
    }
  }

  async function startingUids(session, a, box) {
    if (a.uid_validity != null && a.uid_validity === box.uidValidity) return { uids: await session.uids({ after: a.last_uid }), fresh: false };
    if (a.uid_validity != null) return { uids: await session.uids({}), fresh: true, rebuilt: true };
    if (a.initial === 'all') return { uids: await session.uids({}), fresh: true };
    if (a.initial === 'days') return { uids: await session.uids({ since: new Date(now().getTime() - a.initial_days * 86_400_000) }), fresh: true };
    const all = await session.uids({});
    return { uids: [], fresh: true, baseline: all.length ? all[all.length - 1] : 0 };
  }

  /**
   * One pass over one account: copy what's new, save after every message (a failure resumes where it
   * stopped), skip Message-IDs already copied, then do the after-import step on the mailbox.
   */
  async function runAccount(id, { manual = false } = {}) {
    id = Number(id);
    if (running.has(id)) return { copied: 0, skipped: 0, pending: 0, busy: true };
    running.add(id);
    let session;
    let a = await store.account(id);
    const result = { copied: 0, skipped: 0, pending: 0 };
    try {
      if (!a) throw fail(404, 'Mailbox not found');
      if (!a.destination_id) throw fail(400, 'Pick the Gmail account to copy into');
      if (manual) await store.addEvent({ account_id: id, kind: 'started', message: 'Checked by hand' });
      const gmail = await gmailFor(a.destination_id);
      session = await connectTo(a, open(a.password));
      const box = await session.open(a.folder);
      const start = await startingUids(session, a, box);
      if (start.rebuilt) await store.addEvent({ account_id: id, kind: 'started', message: 'The mailbox was rebuilt on the server; rechecking it (nothing already copied is copied again)' });
      const patch = { uid_validity: box.uidValidity };
      if (start.baseline != null) patch.last_uid = start.baseline;
      if (start.rebuilt) patch.last_uid = 0;
      a = await store.updateAccount(id, patch);

      const labelIds = [...(a.add_to_inbox ? ['INBOX'] : []), ...(a.mark_unread ? ['UNREAD'] : [])];
      if (a.label) labelIds.push(await gmail.labelId(a.label));

      const todo = start.uids.slice(0, batch);
      result.pending = start.uids.length - todo.length;
      let lastUid = a.last_uid;
      for (const uid of todo) {
        const raw = await session.fetch(uid);
        if (raw && raw.length <= MAIL_BRIDGE_LIMITS.messageBytes) {
          const key = messageKey(raw);
          const info = messageSummary(raw);
          if (await store.hasSeen(id, key)) {
            result.skipped++;
          } else {
            const gmailId = await gmail.importMessage(raw, labelIds, { neverSpam: a.never_spam });
            await store.addSeen(id, key);
            await store.addEvent({ account_id: id, kind: 'copied', subject: info.subject, sender: info.sender, gmail_id: gmailId });
            result.copied++;
          }
        } else if (raw) {
          await store.addEvent({ account_id: id, kind: 'skipped', message: `Too large for Gmail (${Math.round(raw.length / 1048576)} MB); left in the mailbox`, ...messageSummary(raw) });
        }
        if (raw && a.after_import === 'seen') await session.markSeen(uid);
        if (raw && a.after_import === 'move') await session.move(uid, a.move_to);
        if (raw && a.after_import === 'delete') await session.remove(uid);
        lastUid = Math.max(lastUid, uid);
        await store.updateAccount(id, { last_uid: lastUid, copied_total: a.copied_total + result.copied });
      }
      await store.updateAccount(id, { last_run_at: now().toISOString(), last_ok_at: now().toISOString(), last_error: null, fail_count: 0 });
      return result;
    } catch (err) {
      const message = explainError(err);
      if (a) {
        await store.updateAccount(id, { last_run_at: now().toISOString(), last_error: message, fail_count: (a.fail_count || 0) + 1 }).catch(() => {});
        await store.addEvent({ account_id: id, kind: 'error', message }).catch(() => {});
      }
      if (err.status === 404) throw err;
      return { ...result, error: message };
    } finally {
      running.delete(id);
      await session?.close().catch(() => {});
    }
  }

  /** Every enabled account that is not waiting out a back-off. */
  async function runAll() {
    const t = now();
    const out = {};
    for (const a of await store.accounts()) {
      if (!a.enabled) continue;
      const wait = retryAt(a);
      if (wait && wait > t) continue;
      out[a.id] = await runAccount(a.id).catch((err) => { onError(err); return { error: err.message }; });
    }
    await store.pruneEvents(500).catch(onError);
    await store.pruneSeen(new Date(t.getTime() - SEEN_DAYS * 86_400_000).toISOString()).catch(onError);
    return out;
  }

  function start() {
    if (timer) return;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try { await runAll(); } catch (err) { onError(err); } finally { busy = false; }
    };
    timer = setInterval(tick, everyMs);
    timer.unref?.();
    setTimeout(tick, 5_000).unref?.();
  }
  function stop() { clearInterval(timer); timer = null; }

  // ---- Gmail connections (OAuth)
  function gmailAuthUrl({ user } = {}) {
    if (!googleReady()) throw fail(500, 'Google sign-in is not set up on the server (google.clientId, clientSecret, redirectUri)');
    const state = randomBytes(24).toString('base64url');
    const t = now().getTime();
    for (const [k, v] of pending) if (t - v.at > 15 * 60_000) pending.delete(k);
    pending.set(state, { at: t, user: user ?? null });
    return `${AUTH_URL}?${new URLSearchParams({
      client_id: google.clientId, redirect_uri: google.redirectUri, response_type: 'code', scope: GMAIL_SCOPES.join(' '),
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state,
    })}`;
  }

  async function finishGmail({ code, state, user } = {}) {
    const p = pending.get(state);
    pending.delete(state);
    if (!p || now().getTime() - p.at > 15 * 60_000) throw fail(400, 'That Gmail sign-in expired or was not started here. Try Connect Gmail again.');
    if (p.user != null && user != null && String(p.user) !== String(user)) throw fail(403, 'That Gmail sign-in was started by someone else');
    const res = await fetchFn(TOKEN_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: google.clientId, client_secret: google.clientSecret, redirect_uri: google.redirectUri, grant_type: 'authorization_code' }),
    });
    const tok = await res.json().catch(() => ({}));
    if (!res.ok) throw fail(502, `Google refused the sign-in: ${tok.error_description || tok.error || res.status}`);
    const granted = String(tok.scope || '').split(' ');
    if (!granted.includes('https://www.googleapis.com/auth/gmail.insert')) throw fail(400, 'Gmail access was not allowed. Connect again and tick "Add emails into your Gmail mailbox".');
    if (!tok.refresh_token) throw fail(400, 'Google did not return lasting access. Remove the app at myaccount.google.com/permissions and connect again.');
    // The ID token came straight from Google's token endpoint over TLS, so its claims can be read without re-verifying.
    let email = null;
    try { email = JSON.parse(Buffer.from(String(tok.id_token).split('.')[1], 'base64url').toString()).email; } catch { /* no id token */ }
    if (!email) throw fail(502, 'Google did not say which Gmail address was connected');
    const d = await store.addDestination({ email: String(email).toLowerCase(), refresh_token: seal(tok.refresh_token), created_by: p.user == null ? null : String(p.user) });
    return { id: d.id, email: d.email };
  }

  async function removeDestination(id) {
    const d = await store.destination(id);
    if (!d) throw fail(404, 'Gmail connection not found');
    const using = (await store.accounts()).filter((a) => a.destination_id === d.id);
    if (using.length) throw fail(409, `${using.length} mailbox${using.length > 1 ? 'es copy' : ' copies'} into ${d.email}. Move or delete ${using.length > 1 ? 'them' : 'it'} first.`);
    await store.removeDestination(id);
  }

  return {
    overview, addAccount, updateAccount, removeAccount, testAccount, runAccount, runAll, start, stop,
    gmailAuthUrl, finishGmail, removeDestination,
    events: (opts) => store.events(opts),
    get running() { return !!timer; },
  };
}

// ---------------------------------------------------------------- router

/**
 * Express router for <MailBridge>. Mount behind the app's sign-in and an admin check: it holds
 * mailbox passwords. Parses its own JSON.
 *   engine    mailBridgeEngine(...)
 *   user      (req) => id of the signed-in person (binds a Gmail sign-in to who started it)
 *   returnTo  where /google/callback sends the browser afterwards ('/'); gets ?gmail=connected|error&message=
 */
export function mailBridgeRouter({ engine, user = (req) => req.user?.id ?? null, returnTo = '/', onError = (err) => console.error('[mail-bridge]', err) } = {}) {
  if (!engine) throw new Error('mailBridgeRouter needs an engine (mailBridgeEngine)');
  const r = express.Router();
  r.use(express.json({ limit: '64kb' }));
  const h = (fn) => async (req, res) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) onError(err);
      res.status(status).json({ error: status >= 500 && !err.status ? 'Something went wrong' : err.message, ...(err.errors ? { errors: err.errors } : {}) });
    }
  };
  const back = (params) => `${returnTo}${returnTo.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`;

  r.get('/', h(() => engine.overview()));
  r.post('/accounts', h((req) => engine.addAccount(req.body || {})));
  r.post('/accounts/test', h((req) => engine.testAccount(req.body || {})));
  r.put('/accounts/:id', h((req) => engine.updateAccount(req.params.id, req.body || {})));
  r.delete('/accounts/:id', h(async (req) => { await engine.removeAccount(req.params.id); return { ok: true }; }));
  r.post('/accounts/:id/run', h((req) => engine.runAccount(req.params.id, { manual: true })));
  r.get('/events', h((req) => engine.events({ accountId: req.query.accountId ? Number(req.query.accountId) : undefined, limit: Number(req.query.limit) || 50 })));
  r.get('/google/start', h((req, res) => {
    const url = engine.gmailAuthUrl({ user: user(req) });
    if (req.query.json) return { url };
    res.redirect(url);
  }));
  r.get('/google/callback', async (req, res) => {
    if (req.query.error) return res.redirect(back({ gmail: 'error', message: req.query.error === 'access_denied' ? 'Gmail access was not allowed' : String(req.query.error).slice(0, 100) }));
    try {
      const d = await engine.finishGmail({ code: String(req.query.code || ''), state: String(req.query.state || ''), user: user(req) });
      res.redirect(back({ gmail: 'connected', email: d.email }));
    } catch (err) {
      if (!err.status || err.status >= 500) onError(err);
      res.redirect(back({ gmail: 'error', message: err.message.slice(0, 200) }));
    }
  });
  r.delete('/destinations/:id', h(async (req) => { await engine.removeDestination(req.params.id); return { ok: true }; }));
  return r;
}
