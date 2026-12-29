/*
 * Android alerts for apps made with ops/android-app.mjs (BLK-098), promoted from Postbox (WM-079,
 * WM-112). Phones sign up through pushRouter; the app calls pushSender().send() when something
 * should alert. Why it works this way: docs/decisions/push.md.
 *
 *   import { pushRouter, pushSender, pgPushStore, pushSchemaSql } from '@mn/blocks/server/push';
 *   await pool.query(pushSchemaSql());
 *   const store = pgPushStore(pool);
 *   app.use('/api/push', pushRouter({ store, secret: process.env.SESSION_SECRET,
 *     onAction: async ({ userId, data, action, text }) => { ... } }));   // POST /action needs no session
 *   const push = pushSender({ store, secret: process.env.SESSION_SECRET, serviceAccount: process.env.FCM_SERVICE_ACCOUNT });
 *   await push.send(userId, { channel: 'leads', title: 'New lead', text: 'Ana · 2019 Civic',
 *     open: { path: '/admin/leads/42' }, actions: [{ id: 'read', label: 'Mark read' }] }, { key: 'lead:42', data: { lead: 42 } });
 *
 * - Firebase carries ciphertext only: each alert is sealed with the phone's own AES-256 key
 *   (made on the phone, never in a backup), so Google never sees titles or text.
 * - Phone tokens and keys are stored encrypted with `secret`.
 * - An alert goes once per phone per key, never to a phone whose choices say no.
 * - Buttons work without a session: each alert carries an action token naming one phone, one
 *   person and one item, good for 24 hours; a typed answer works once; removing the phone ends it.
 * - Sign the phone out (disableAlerts) BEFORE the app's logout request: afterwards the server
 *   can't be told, and it keeps sending that person's alerts to the phone (which hides them).
 * - Call store.pruneSent(Date.now() - PUSH_TOKEN_TTL) daily; never prune younger rows (buttons need them).
 * Needs express and express-rate-limit (no Google library: the Firebase sign-in is a JWT signed with node:crypto).
 */
import express from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { createCipheriv, createHash, randomBytes, sign as rsaSign } from 'node:crypto';
import { decrypt, encrypt } from './crypto.js';
import { createLimiter } from './rateLimit.js';

export { memoryPushStore, pgPushStore, sqlitePushStore, pushSchemaSql } from './pushStores.js';

const DEVICE_SALT = 'mn-push-device';
const ACTION_SALT = 'mn-push-action';
/** How long an alert's buttons keep working. */
export const PUSH_TOKEN_TTL = 24 * 60 * 60 * 1000;
/** Firebase takes 4 KB of data; the sealed alert must fit with room to spare. */
export const MAX_SEALED = 3800;
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const FCM_TOKEN = /^[A-Za-z0-9_:.-]{20,4096}$/;
const SLUG = /^[a-z0-9_-]{1,40}$/;

const fail = (status, message) => Object.assign(new Error(message), { status });

// ---- sealing -----------------------------------------------------------------------

/** True for a base64 AES-256 key (what the phone sends). */
export function isPhoneKey(key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(key)) return false;
  return Buffer.from(key, 'base64').length === 32;
}

/** AES-256-GCM with the phone's key: base64 of nonce (12) + ciphertext + tag (16), as Java's Cipher reads it. */
export function sealAlert(payload, key) {
  if (!isPhoneKey(key)) throw new Error('This phone has no valid key.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64');
}

const half = (s) => `${s.slice(0, Math.floor(s.length / 2))}…`;

/** Seals the alert, shortening text, then subtext, then title until it fits Firebase's limit. */
export function fitAlert(payload, key, max = MAX_SEALED) {
  const p = { ...payload };
  for (let i = 0; i < 40; i++) {
    const sealed = sealAlert(p, key);
    if (sealed.length <= max) return sealed;
    if ((p.text || '').length > 20) p.text = half(p.text);
    else if ((p.subtext || '').length > 20) p.subtext = half(p.subtext);
    else if ((p.title || '').length > 40) p.title = half(p.title);
    else { p.text = ''; p.subtext = ''; const last = sealAlert(p, key); if (last.length <= max) return last; break; }
  }
  throw new Error('This alert is too large to send (its open target, buttons or data are too big).');
}

// ---- action tokens ------------------------------------------------------------------

/** An alert's action token: names the phone (d), person (u), item (k), its buttons (a) and the app's data (x). */
export function actionToken({ deviceId, userId, key, data = {}, actions = [] }, secret, { now = Date.now(), ttl = PUSH_TOKEN_TTL } = {}) {
  // a: the buttons this alert offered; /action refuses any other.
  return encrypt(JSON.stringify({ p: 'push', d: deviceId, u: String(userId), k: key, x: data, a: actions, e: now + ttl }), secret, ACTION_SALT);
}

/** The token's claims when it is ours and not expired, else null. Doesn't check the phone. */
export function readActionToken(token, secret, { now = Date.now() } = {}) {
  if (typeof token !== 'string' || !token || token.length > 4000) return null;
  try {
    const c = JSON.parse(decrypt(token, secret, ACTION_SALT));
    if (c.p !== 'push' || !c.d || !c.u || typeof c.k !== 'string' || !Array.isArray(c.a) || !(c.e > now)) return null;
    return c;
  } catch {
    return null;
  }
}

// ---- Firebase ------------------------------------------------------------------------

/** The Firebase service account from its JSON (plain or base64) or an object; null when alerts are off. */
export function readServiceAccount(value) {
  if (!value) return null;
  let v = value;
  if (typeof v === 'string') {
    const raw = v.trim();
    try { v = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')); } catch { return null; }
  }
  return v && v.project_id && v.client_email && v.private_key ? v : null;
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** The signed JWT Google trades for an access token (service-account flow). */
export function serviceAccountJwt(account, { now = Date.now() } = {}) {
  const iat = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: account.token_uri || 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 }));
  const sig = rsaSign('RSA-SHA256', Buffer.from(`${head}.${claims}`), account.private_key);
  return `${head}.${claims}.${b64url(sig)}`;
}

/**
 * Sends alerts. send(userId, alert, {key, data, filter, ttl}) seals the alert for each of that
 * person's phones and hands it to Firebase.
 *   alert: {channel ('default'), title, text, subtext, open {...} (what onAlertOpened gets),
 *           actions [{id, label, input (a typed answer), placeholder}] (3 at most)}
 *   key: the item it is about ('lead:42'): once per phone per key, and what a button names.
 *   data: small app data carried in the action token (onAction gets it back).
 *   filter(prefs, device): false skips that phone (finer choices than per channel).
 * -> {sent, skipped, gone, failed: [{deviceId, error}], off (no service account)}
 * deliver({token, sealed, ttl}) -> 'ok' | 'gone': hands the sealed alert to something else that holds the
 *   Firebase login (Switchboard's androidPush), so the app needs no service account.
 */
export function pushSender({ store, secret, serviceAccount, deliver = null, fetch: fetchFn = globalThis.fetch, now = () => Date.now(), log = () => {} } = {}) {
  if (!store) throw new Error('pushSender needs a store');
  if (!secret) throw new Error('pushSender needs a secret (the app\'s session secret)');
  const account = readServiceAccount(serviceAccount);
  let cached = null; // {token, until}

  async function accessToken() {
    if (cached && cached.until > now() + 5 * 60 * 1000) return cached.token;
    const res = await fetchFn(account.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: serviceAccountJwt(account, { now: now() }) }).toString(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) throw new Error(`Firebase sign-in failed (${res.status}). Check the service account.`);
    cached = { token: body.access_token, until: now() + Number(body.expires_in || 3600) * 1000 };
    return cached.token;
  }

  async function fcm(deviceToken, sealed, ttl) {
    const res = await fetchFn(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken()}` },
      body: JSON.stringify({ message: { token: deviceToken, data: { p: sealed }, android: { priority: 'high', ttl: `${ttl}s` } } }),
    });
    if (res.ok) return 'ok';
    const text = await res.text().catch(() => '');
    // Firebase answers 404 UNREGISTERED for a token whose app was uninstalled or cleared.
    if (res.status === 404 || /UNREGISTERED/.test(text)) return 'gone';
    if (res.status === 401) cached = null;
    throw new Error(`Firebase answered ${res.status}`);
  }

  function clean(alert) {
    if (!alert || typeof alert.title !== 'string' || !alert.title.trim()) throw new Error('An alert needs a title.');
    const channel = alert.channel == null ? 'default' : String(alert.channel);
    if (!SLUG.test(channel)) throw new Error('An alert channel is a short id like "leads".');
    const actions = (alert.actions || []).slice(0, 3).map((a) => {
      if (!a || !SLUG.test(String(a.id)) || !a.label) throw new Error('Each alert button needs an id like "reply" and a label.');
      return { id: String(a.id), label: String(a.label).slice(0, 30), ...(a.input ? { input: true, placeholder: String(a.placeholder || a.label).slice(0, 40) } : {}) };
    });
    return {
      channel,
      title: alert.title.trim().slice(0, 200),
      text: String(alert.text ?? '').slice(0, 2000),
      subtext: String(alert.subtext ?? '').slice(0, 100),
      open: alert.open && typeof alert.open === 'object' ? alert.open : {},
      actions,
    };
  }

  return {
    configured: !!(account || deliver),
    async send(userId, alert, { key, data = {}, filter, ttl = 900 } = {}) {
      if (typeof key !== 'string' || !key || key.length > 200) throw new Error('send needs a key naming the item (e.g. "lead:42").');
      const a = clean(alert);
      const out = { sent: 0, skipped: 0, gone: 0, failed: [], off: !account && !deliver };
      const devices = await store.listDevices(userId);
      if (out.off) { out.skipped = devices.length; return out; }
      for (const d of devices) {
        if (d.prefs?.channels?.[a.channel] === false || (filter && !filter(d.prefs || {}, d))) { out.skipped++; continue; }
        let phone;
        try { phone = JSON.parse(decrypt(d.payload, secret, DEVICE_SALT)); } catch { out.skipped++; continue; }
        if (!(await store.markSent(d.id, key, now()))) { out.skipped++; continue; }
        try {
          const token = actionToken({ deviceId: d.id, userId, key, data, actions: a.actions.map((x) => x.id) }, secret, { now: now() });
          const sealed = fitAlert({ tag: key, ...a, token }, phone.key);
          const r = deliver ? await deliver({ token: phone.token, sealed, ttl }) : await fcm(phone.token, sealed, ttl);
          if (r === 'gone') { await store.removeDevice(d.id); out.gone++; } else out.sent++;
        } catch (e) {
          // Not delivered: a later send of the same item may try this phone again.
          await store.unmarkSent(d.id, key).catch(() => {});
          out.failed.push({ deviceId: d.id, error: e.message });
          log(`push: ${d.id}: ${e.message}`);
        }
      }
      return out;
    },
  };
}

// ---- router --------------------------------------------------------------------------

/**
 * Express router. Signed-in people (user(req), default req.user.id or .email):
 *   POST /devices {token, key, name, replaces, prefs} -> {id}    sign this phone up (or update it)
 *   GET /devices -> [{id, name, prefs, createdAt, seenAt}]
 *   PATCH /devices/:id {prefs}     DELETE /devices/:id
 * Anyone holding an alert's token (the phone, with no session):
 *   POST /action {token, action, text} -> onAction({userId, deviceId, key, data, action, text, req})
 *   A typed answer (text) works once. Throw an Error with .status to refuse with that message.
 * stillAllowed(userId): false ends a person's buttons (e.g. removed from the app).
 * actionLimit: /action requests per minute per client (rateLimitKey(req) behind a proxy, as in createAuth).
 */
export function pushRouter({ store, secret, user = (req) => req.user?.id ?? req.user?.email, onAction, stillAllowed = () => true, now = () => Date.now(), actionLimit = 60, rateLimitKey } = {}) {
  if (!store) throw new Error('pushRouter needs a store');
  if (!secret) throw new Error('pushRouter needs a secret (the app\'s session secret)');
  const r = express.Router();
  r.use(express.json({ limit: '32kb' }));
  const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
    const status = e.status >= 400 && e.status < 600 ? e.status : 500;
    res.status(status).json({ error: status === 500 ? 'That didn\'t work. Try again in the app.' : e.message });
  });

  // Public, so limited: enough for someone tapping buttons, tight for a flood of junk tokens.
  // IPv6 is grouped by /56, as in createAuth: a phone or home network has many addresses and could rotate past the limit.
  const keyGenerator = rateLimitKey
    ? (req) => ipKeyGenerator(String(rateLimitKey(req) || req.ip || req.socket?.remoteAddress || 'unknown'))
    : undefined;
  const limiter = createLimiter({ minutes: 1, limit: actionLimit, message: 'Too many alert actions. Try again in a minute.', ...(keyGenerator ? { keyGenerator } : {}) });
  r.post('/action', limiter, wrap(async (req, res) => {
    const { token, action, text } = req.body || {};
    const expired = fail(403, 'This alert has expired. Open the app to answer it.');
    const c = readActionToken(token, secret, { now: now() });
    if (!c) throw expired;
    const device = await store.getDevice(c.d);
    // Switching the phone off, or the person losing access, ends its alerts' buttons too.
    if (!device || device.userId !== c.u || !(await stillAllowed(c.u))) throw expired;
    if (typeof action !== 'string' || !c.a.includes(action)) throw fail(400, 'Unknown button.');
    const typed = typeof text === 'string' ? text.replace(/\r\n/g, '\n').trim() : '';
    if (typed.length > 5000) throw fail(400, 'That is too long to send from an alert.');
    if (!onAction) throw fail(404, 'This app has no alert buttons.');
    if (typed) {
      const claim = await store.claimSent(c.d, c.k, now());
      // missing: its sent row was pruned, so it can't be answered once-only any more.
      if (claim === 'missing') throw expired;
      if (claim !== 'claimed') throw fail(409, 'This alert was already answered.');
    }
    try {
      await onAction({ userId: c.u, deviceId: c.d, key: c.k, data: c.x || {}, action, text: typed, req });
    } catch (e) {
      // Not done, so the alert's button can be tried again.
      if (typed) await store.releaseSent(c.d, c.k);
      throw e;
    }
    res.json({ ok: true });
  }));

  r.use((req, res, next) => {
    const id = user(req);
    if (id == null || id === '') return res.status(401).json({ error: 'Sign in first.' });
    req.pushUser = String(id);
    next();
  });

  const prefsOf = (v) => {
    if (v === undefined) return undefined;
    if (!v || typeof v !== 'object' || Array.isArray(v) || JSON.stringify(v).length > 4000) throw fail(400, 'Those alert choices are not valid.');
    return v;
  };

  r.post('/devices', wrap(async (req, res) => {
    const { token, key, name, replaces, prefs } = req.body || {};
    if (typeof token !== 'string' || !FCM_TOKEN.test(token) || !isPhoneKey(key)) throw fail(400, 'This phone could not be set up for alerts.');
    const id = await store.saveDevice({
      userId: req.pushUser,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      payload: encrypt(JSON.stringify({ token, key }), secret, DEVICE_SALT),
      name: String(name || '').trim().slice(0, 100) || 'Android phone',
      prefs: prefsOf(prefs),
      replaces: typeof replaces === 'string' && replaces ? replaces : undefined,
      now: now(),
    });
    res.json({ id });
  }));

  r.get('/devices', wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json((await store.listDevices(req.pushUser)).map(({ id, name, prefs, createdAt, seenAt }) => ({ id, name, prefs, createdAt, seenAt })));
  }));

  const own = async (req) => {
    const d = await store.getDevice(req.params.id);
    if (!d || d.userId !== req.pushUser) throw fail(404, 'That phone is not signed up for alerts.');
    return d;
  };

  r.patch('/devices/:id', wrap(async (req, res) => {
    await own(req);
    await store.updatePrefs(req.params.id, prefsOf(req.body?.prefs) ?? {});
    res.json({ ok: true });
  }));

  r.delete('/devices/:id', wrap(async (req, res) => {
    // Removing it twice is harmless.
    const d = await store.getDevice(req.params.id);
    if (d && d.userId === req.pushUser) await store.removeDevice(d.id);
    res.json({ ok: true });
  }));

  return r;
}
