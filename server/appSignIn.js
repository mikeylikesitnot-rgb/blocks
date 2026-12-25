import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { decrypt, encrypt } from './crypto.js';

/*
 * Google sign-in for the Android app (BLK-100, from Postbox WM-078). Google refuses sign-in inside an
 * app's web view, so the app opens it in a Chrome tab. Chrome has its own cookies, so:
 *   1. POST start (in the app): sets a short-lived httpOnly "binding" cookie in the app's web view and
 *      returns Google's address. The state carries the PKCE verifier, the nonce and the binding's
 *      hash, encrypted with the session secret.
 *   2. GET callback (in Chrome): checks the state, trades the code for an ID token, checks it like
 *      /google, applies the same who-may-get-in rule, and sends Chrome back to <scheme>://login with
 *      a ticket (or ?error=…).
 *   3. POST redeem (in the app): the ticket works once, for two minutes, and only next to the binding
 *      cookie of the web view that started, so an app that grabs the link can't use it.
 * A server that can't reach Google (no way out to the network) sets `app.pageUri` instead of a client
 * secret and redirectUri. Step 1 then returns that page's address with the state and nonce after the
 * #; AppSignInPage shows Google's own button there, which gives the ID token to the page, and
 *   2b. POST page (in Chrome) checks state, token and nonce the same way and answers { to }: the
 *      <scheme>://login link for the page to open.
 * An app with Android's own account picker (BLK-143) needs no Chrome: `app.native` ({ clientId, verify }) lets
 *   1. POST start { native: true } answer { state, nonce } next to the binding cookie, and
 *   2. POST native { state, credential } sign in the web view that started, once, after the same checks.
 *      app.native.clientId is the Google client the app asks a token for; createAuth checks tokens for it only.
 * One server for two apps: `app.schemes` lists the other apps' ids. start { scheme } picks one, and Chrome goes back there.
 * createAuth mounts these when `google.app` is set; see docs/decisions/auth.md.
 */

export const APP_TICKET_TTL_SEC = 120;
export const APP_STATE_TTL_SEC = 600;
const STATE_SALT = 'mn-auth-app-state';
const TICKET_SALT = 'mn-auth-app-ticket';
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
// Lowercase only: Android matches an intent filter's scheme case-sensitively, in lowercase.
const SCHEME = /^[a-z][a-z0-9+_-]*(\.[a-z0-9+_-]+)+$/;

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha = (s) => createHash('sha256').update(String(s)).digest('base64url');
const nowSec = () => Math.floor(Date.now() / 1000);
const same = (a, b) => {
  const x = Buffer.from(String(a ?? '')); const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

const isSite = (address) => {
  try {
    const u = new URL(String(address ?? ''));
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
  } catch { return false; }
};

/** The settings' problems (empty when fine). */
export function checkAppSignIn(app, clientSecret) {
  const out = [];
  if (!SCHEME.test(String(app?.scheme ?? ''))) out.push('google.app.scheme must be the app id, e.g. com.example.app');
  if (app?.schemes && ![].concat(app.schemes).every((s) => SCHEME.test(String(s)))) out.push('google.app.schemes must be app ids, e.g. com.example.app');
  if (app?.native && !app.native.clientId) out.push('google.app.native.clientId is needed for sign-in with Android’s account picker');
  if (app?.pageUri) {
    if (!isSite(app.pageUri)) out.push('google.app.pageUri must be the https address of the page that shows AppSignInPage');
    return out;
  }
  if (!clientSecret) out.push('google.clientSecret is needed for app sign-in');
  if (!isSite(app?.redirectUri)) {
    out.push('google.app.redirectUri must be the https address of <auth router>/google/app/callback');
  }
  return out;
}

const seal = (value, secret, salt) => b64url(Buffer.from(encrypt(JSON.stringify(value), secret, salt), 'base64'));
function open(text, secret, salt) {
  if (typeof text !== 'string' || !text || text.length > 4096) return null;
  try {
    const v = JSON.parse(decrypt(Buffer.from(text, 'base64url').toString('base64'), secret, salt));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/**
 * The steps, for createAuth. verifyIdToken(idToken) -> claims (createAuth's Google verifier); verifyNative the same for app.native.clientId;
 * admit(claims) -> user | null (the same rule as /google); signIn(res, user) starts the session.
 */
export function appSignIn({ secret, clientId, clientSecret, app, cookieName, secureCookie, verifyIdToken, verifyNative = verifyIdToken, admit, findUser, signIn, fetch: fetchFn = globalThis.fetch, logger = console }) {
  const problems = checkAppSignIn(app, clientSecret);
  if (problems.length) throw new Error(`createAuth: ${problems.join('; ')}`);
  const bindCookie = `${cookieName}_app`;
  const schemes = [app.scheme, ...[].concat(app.schemes ?? [])];
  // Only an app id from the settings: a state from before schemes existed has none.
  const back = (q, scheme) => `${schemes.includes(scheme) ? scheme : app.scheme}://login?${new URLSearchParams(q)}`;
  // Tickets already redeemed, until they expire: a ticket works once (per server process; the
  // binding cookie is needed as well, see docs/decisions/auth.md).
  const used = new Map();
  const spend = (id, exp) => {
    const now = nowSec();
    for (const [k, e] of used) if (e < now) used.delete(k);
    if (used.has(id)) return false;
    used.set(id, exp);
    return true;
  };

  function start(req, res) {
    const bind = b64url(randomBytes(32));
    const verifier = b64url(randomBytes(48));
    const nonce = b64url(randomBytes(16));
    res.cookie(bindCookie, bind, { httpOnly: true, sameSite: 'lax', secure: secureCookie, maxAge: APP_STATE_TTL_SEC * 1000, path: '/' });
    // A native state works only at `native`, any other only through Chrome.
    const native = Boolean(app.native && req.body?.native === true);
    const scheme = schemes.includes(req.body?.scheme) ? req.body.scheme : app.scheme;
    const state = seal({ v: verifier, n: nonce, b: sha(bind), e: nowSec() + APP_STATE_TTL_SEC, s: scheme, ...(native ? { a: 1 } : {}) }, secret, STATE_SALT);
    if (native) return res.json({ state, nonce });
    if (app.pageUri) return res.json({ url: `${app.pageUri}#${new URLSearchParams({ state, nonce })}` });
    const url = `${GOOGLE_AUTH}?${new URLSearchParams({
      client_id: clientId, redirect_uri: app.redirectUri, response_type: 'code', scope: 'openid email profile',
      state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256', prompt: 'select_account',
    })}`;
    res.json({ url });
  }

  // Runs in Chrome. Every answer goes back to the app; the app shows its own fixed words for an
  // error, never text from the link (any page can open <scheme>://login).
  async function callback(req, res) {
    const s = open(req.query.state, secret, STATE_SALT);
    const fail = (error) => res.redirect(303, back({ error }, s?.s));
    if (!s || s.a || !(s.e > nowSec()) || !s.v || !s.n || !s.b) return fail('expired');
    if (req.query.error) return fail('cancelled');
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) return fail('failed');
    let claims;
    try {
      const r = await fetchFn(GOOGLE_TOKEN, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: app.redirectUri, grant_type: 'authorization_code', code_verifier: s.v }).toString(),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || typeof body.id_token !== 'string') throw new Error(`token endpoint answered ${r.status}`);
      claims = await verifyIdToken(body.id_token);
    } catch (e) {
      logger.warn?.('[blocks auth] app Google sign-in failed:', e?.message || e);
      return fail('failed');
    }
    res.redirect(303, back(await outcome(claims, s), s.s));
  }

  /** { ticket } for someone who may come in, else { error }. */
  async function outcome(claims, s) {
    if (!same(claims?.nonce, s.n) || !claims?.email || claims.email_verified === false) return { error: 'failed' };
    const user = await admit(claims);
    if (!user) return { error: 'access' };
    return { ticket: seal({ u: user.email, b: s.b, e: nowSec() + APP_TICKET_TTL_SEC, j: b64url(randomBytes(12)) }, secret, TICKET_SALT) };
  }

  // Runs in Chrome too, for pageUri: the page has the ID token from Google's button. It gets no
  // session, only the link back to the app.
  async function page(req, res) {
    const s = open(req.body?.state, secret, STATE_SALT);
    if (!s || s.a || !(s.e > nowSec()) || !s.n || !s.b) return res.json({ to: back({ error: 'expired' }, s?.s) });
    let claims;
    try { claims = await verifyIdToken(String(req.body?.credential ?? '')); } catch (e) {
      logger.warn?.('[blocks auth] app Google sign-in failed:', e?.message || e);
      return res.json({ to: back({ error: 'failed' }, s.s) });
    }
    res.json({ to: back(await outcome(claims, s), s.s) });
  }

  // Android's account picker (BLK-143) runs in the web view that started, so there is no link and no
  // ticket: the state, its binding cookie and the nonce in Google's token must all belong together.
  async function native(req, res) {
    const s = open(req.body?.state, secret, STATE_SALT);
    const bind = readBind(req);
    if (!s || !s.a || !(s.e > nowSec()) || !s.n || !s.b || !bind || !same(s.b, sha(bind))) {
      return res.status(401).json({ error: 'Google sign-in expired. Please try again.' });
    }
    let claims = null;
    try { claims = await verifyNative(String(req.body?.credential ?? '')); } catch (e) {
      logger.warn?.('[blocks auth] app Google sign-in failed:', e?.message || e);
    }
    if (!same(claims?.nonce, s.n) || !claims?.email || claims.email_verified === false || !spend(`n:${s.n}`, s.e)) {
      return res.status(401).json({ error: 'Google sign-in failed. Please try again.' });
    }
    res.clearCookie(bindCookie, { path: '/' });
    const user = await admit(claims);
    if (!user) return res.status(403).json({ error: 'This Google account doesn’t have access' });
    res.json({ user: await signIn(res, user) });
  }

  async function redeem(req, res) {
    const expired = () => res.status(401).json({ error: 'Google sign-in expired. Please try again.' });
    const t = open(req.body?.ticket, secret, TICKET_SALT);
    const bind = readBind(req);
    if (!t || !(t.e > nowSec()) || !t.j || !bind || !same(t.b, sha(bind))) return expired();
    if (!spend(t.j, t.e)) return expired();
    const user = await findUser(t.u);
    if (!user) return res.status(403).json({ error: 'This Google account doesn’t have access' });
    res.clearCookie(bindCookie, { path: '/' });
    res.json({ user: await signIn(res, user) });
  }

  function readBind(req) {
    if (req.cookies?.[bindCookie] !== undefined) return req.cookies[bindCookie];
    for (const part of String(req.headers?.cookie ?? '').split(';')) {
      const i = part.indexOf('=');
      if (i > -1 && part.slice(0, i).trim() === bindCookie) return decodeURIComponent(part.slice(i + 1).trim());
    }
    return null;
  }

  return { start, callback, page, redeem, ...(app.native ? { native } : {}) };
}
