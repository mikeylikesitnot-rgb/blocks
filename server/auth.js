import express from 'express';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify, createRemoteJWKSet } from 'jose';
import { createCodes, memoryCodeStore, CODE_TTL_MS } from './codes.js';
import { createLimiter } from './rateLimit.js';
import { ipKeyGenerator } from 'express-rate-limit';
import { loginCodeEmail, passwordChangedEmail } from './email.js';
import { appSignIn } from './appSignIn.js';
import { createSecondStep } from './secondStep.js';

/*
 * Sign-in for an Express app, ported from AutoDealer (docs/decisions/auth.md
 * there) and made app-agnostic.
 *
 *   const auth = createAuth({ secret: process.env.SESSION_SECRET, users: store, mailer, brand,
 *                             google: { clientId: process.env.GOOGLE_CLIENT_ID } });
 *   // In the Android app (BLK-100), Google sign-in runs in a Chrome tab and returns to the app:
 *   //   a server with no way out to Google: google: { clientId, verify, app: { scheme, pageUri: 'https://site/app-sign-in' } } + AppSignInPage there
 *   //   google: { clientId, clientSecret, app: { scheme: 'com.example.app', redirectUri: 'https://site/api/auth/google/app/callback' } }
 *   // Or one shared Google sign-in for many apps (BLK-150): createAuth({ secret, shared: sharedSignIn({ url, app, secret }) })
 *   app.use('/api/auth', auth.router);
 *   app.get('/api/things', auth.requireAuth, handler);          // req.user = { id, email, name, role }
 *   app.delete('/api/things/:id', auth.requireAuth, auth.requireRole('admin'), handler);
 *
 * Rules that carry over from AutoDealer, all load-bearing:
 *   - Session = a JWT in an httpOnly cookie, never in localStorage.
 *   - Idle timeout (30 min): every real request re-issues the cookie; a
 *     request with the X-Background-Request header (polling) does not renew,
 *     so an unattended tab still times out.
 *   - Absolute timeout (8 h) counted from sign-in, however active.
 *   - Logout bumps the user's token_version, ending every session on every
 *     device; a deleted user loses access on their next request.
 *   - Google proves who someone is, not that they may get in: the email must
 *     already be a user unless `signup` is on.
 *   - With `secondStep`, a password or emailed-code sign-in also takes a code from an authenticator app
 *     (server/secondStep.js). Google sign-in doesn't: it relies on Google's own check.
 *   - Role is read from the store per request, so a demotion is immediate.
 */

const BACKGROUND_HEADER = 'x-background-request';
// Lets a password be set without the old one shortly after an email-code
// sign-in: that is the "forgot password" flow.
const RESET_WINDOW_SEC = 15 * 60;
// Compared against when the email is unknown, so a wrong email and a wrong
// password take the same time.
const DUMMY_HASH = bcrypt.hashSync('mn-kit-timing-equaliser', 10);
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

const nowSec = () => Math.floor(Date.now() / 1000);
const normEmail = (e) => String(e ?? '').trim().toLowerCase();
const looksLikeEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function readCookie(req, name) {
  if (req.cookies?.[name] !== undefined) return req.cookies[name];
  const header = req.headers?.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export const hashPassword = (password) => bcrypt.hash(String(password), 12);

export function createAuth(options) {
  const {
    secret,
    // Google sign-in through one shared address (server/sharedSignIn.js). It brings the list of people, so nothing else may.
    shared = null,
    users = shared?.users,
    cookieName = 'session',
    // A day idle, 30 days at most (Postbox's values). Public or shared-device apps should pass shorter ones.
    idleMinutes = 24 * 60,
    maxHours = 30 * 24,
    secureCookie = process.env.NODE_ENV === 'production',
    google = null,
    // false = no password sign-in (e.g. Google-only): /login and /password answer 404, the login page hides the form.
    password: passwordOn = !shared,
    mailer = null,
    brand = {},
    codeStore = memoryCodeStore(),
    signup = false,
    // { store, required, issuer, trustDays, onEvent }: a code from an authenticator app after the password (server/secondStep.js).
    secondStep: secondStepOptions = null,
    minPasswordLength = 8,
    rateLimits = true,
    // (req) => string | null: who a sign-in attempt counts against. Behind a proxy chain that hides the
    // client (e.g. Tailscale serve, which rewrites X-Forwarded-For), return a client-IP header your own
    // proxy sets. Null/empty falls back to the socket's address.
    rateLimitKey = null,
    publicUser = (u) => ({ id: u.id, email: u.email, name: u.name ?? null, role: u.role ?? 'user' }),
    // (user, { why: 'password' | 'reset-code' }) => after a password change or an admin's Reset code, both of which sign
    // the person out everywhere. Wire apiTokens' revokeAllFor(user.id) here so tokens and Claude connections end too.
    onSignOutEverywhere = null,
    logger = console,
  } = options || {};

  if (!secret || String(secret).length < 32) throw new Error('createAuth: `secret` must be at least 32 characters');
  // Any other way in would let someone past the shared list, or past Google's own check.
  const clash = shared && ['users', 'google', 'mailer', 'signup', 'secondStep', 'password'].find((k) => options[k]);
  if (clash) throw new Error(`createAuth: \`shared\` can’t be used together with \`${clash}\``);
  if (!users?.findUser || !users?.bumpTokenVersion) throw new Error('createAuth: `users` needs findUser and bumpTokenVersion');
  if (signup && !users.createUser) throw new Error('createAuth: `signup` needs users.createUser(email, { name })');

  const key = new TextEncoder().encode(secret);
  const IDLE = idleMinutes * 60;
  const MAX = maxHours * 60 * 60;
  const codes = createCodes(codeStore, secret);
  const googleVerify = google?.clientId ? (google.verify || makeGoogleVerifier(google.clientId)) : null;

  const second = secondStepOptions
    ? createSecondStep({ secret, users, cookieName, secureCookie, mailer, brand, logger, ...secondStepOptions }) : null;

  // ── tokens and cookies ──
  async function sign({ email, tv, loginAt, via, two }) {
    const remaining = loginAt + MAX - nowSec();
    return new SignJWT({ tv, loginAt, via, ...(two ? { two: true } : {}) })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(email)
      .setIssuedAt()
      .setExpirationTime(nowSec() + Math.max(1, Math.min(IDLE, remaining)))
      .sign(key);
  }

  // Replaces a session cookie already set on this response (requireAuth's
  // renewal, then a password change's fresh session) instead of sending two.
  function setCookie(res, token) {
    const prior = [].concat(res.getHeader('Set-Cookie') ?? []);
    const kept = prior.filter((c) => !String(c).startsWith(`${cookieName}=`));
    if (kept.length !== prior.length) res.setHeader('Set-Cookie', kept);
    res.cookie(cookieName, token, { httpOnly: true, sameSite: 'lax', secure: secureCookie, maxAge: IDLE * 1000, path: '/' });
  }

  function clearCookie(res) {
    res.clearCookie(cookieName, { path: '/' });
  }

  // two: a code from the authenticator app was really given for this session (a trusted device skips it).
  async function startSession(res, user, via, { two = false, loginAt = nowSec() } = {}) {
    const token = await sign({ email: user.email, tv: Number(user.tokenVersion ?? 0), loginAt, via, two });
    setCookie(res, token);
    return publicUser(user);
  }

  // The first step was right. Answers with a session, or with what is still owed (no cookie yet).
  async function finishSignIn(req, res, user, via) {
    const owed = second ? await second.owed(readCookie, req, user, via) : null;
    return res.json(owed || { user: await startSession(res, user, via) });
  }

  /** The live session's { claims, user }, or null. */
  async function readSession(req) {
    const token = readCookie(req, cookieName);
    if (!token) return null;
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(token, key, { algorithms: ['HS256'] }));
    } catch {
      return null;
    }
    if (nowSec() >= claims.loginAt + MAX) return null;
    const user = await users.findUser(claims.sub);
    if (!user || Number(user.tokenVersion ?? 0) !== claims.tv) return null;
    return { claims, user };
  }

  // ── middleware ──
  // Polling says so with a header. An event stream can't send one, and the browser reopens it by itself, so it
  // never counts as someone being there.
  const renews = (req) => !req.get(BACKGROUND_HEADER) && !/text\/event-stream/i.test(req.get('accept') || '');

  async function requireAuth(req, res, next) {
    try {
      const session = await readSession(req);
      if (!session) return res.status(401).json({ error: 'Not signed in' });
      req.user = publicUser(session.user);
      req.session = session.claims;
      if (renews(req)) setCookie(res, await sign({ email: session.user.email, ...pick(session.claims) }));
      next();
    } catch (err) {
      next(err);
    }
  }

  async function optionalAuth(req, res, next) {
    try {
      const session = await readSession(req);
      if (session) {
        req.user = publicUser(session.user);
        req.session = session.claims;
        if (renews(req)) setCookie(res, await sign({ email: session.user.email, ...pick(session.claims) }));
      }
    } catch (err) {
      logger.warn?.('[blocks auth] session lookup failed:', err?.message || err);
    }
    next();
  }

  const requireRole = (...roles) => (req, res, next) =>
    roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'You don’t have access to this' });

  // ── routes ──
  const router = express.Router();
  router.use(express.json({ limit: '20kb' }));
  const keyGenerator = rateLimitKey
    ? (req) => `${ipKeyGenerator(String(rateLimitKey(req) || req.socket?.remoteAddress || 'unknown'))}`
    : undefined;
  const limit = (opts) => (rateLimits ? createLimiter(keyGenerator ? { ...opts, keyGenerator } : opts) : (_q, _s, n) => n());
  const loginLimiter = limit({ limit: 10, message: 'Too many sign-in attempts. Please try again later.' });
  const codeLimiter = limit({ limit: 8, message: 'Too many code requests from this device. Please try again later.' });
  const verifyLimiter = limit({ limit: 15, message: 'Too many sign-in attempts. Please try again later.' });
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  async function findOrCreate(email, extra) {
    const existing = await users.findUser(email);
    if (existing) return existing;
    if (!signup) return null;
    return users.createUser(email, extra);
  }

  // The same rule as /google: a verified email gets in only as an existing user (or with signup).
  const admitGoogle = (profile) => findOrCreate(normEmail(profile.email), { name: profile.name });
  const appGoogle = googleVerify && google?.app ? appSignIn({
    secret, clientId: google.clientId, clientSecret: google.clientSecret, app: google.app, cookieName, secureCookie,
    verifyIdToken: googleVerify,
    ...(google.app.native ? { verifyNative: google.app.native.verify || (google.app.native.clientId === google.clientId ? googleVerify : makeGoogleVerifier(google.app.native.clientId)) } : {}),
    admit: admitGoogle, findUser: (email) => users.findUser(email),
    signIn: (res, user) => startSession(res, user, 'google'), fetch: google.app.fetch, logger,
  }) : null;
  if (appGoogle) {
    router.post('/google/app/start', loginLimiter, appGoogle.start);
    if (google.app.pageUri) {
      router.post('/google/app/page', limit({ limit: 20, message: 'Too many sign-in attempts. Please try again later.' }), wrap(appGoogle.page));
    } else {
      // Its own budget, and over it Chrome still goes back to the app (JSON there would strand the person).
      const callbackLimiter = limit({ limit: 20, handler: (_req, res) => res.redirect(303, `${google.app.scheme}://login?error=failed`) });
      router.get('/google/app/callback', callbackLimiter, wrap(appGoogle.callback));
    }
    if (appGoogle.native) router.post('/google/app/native', limit({ limit: 20, message: 'Too many sign-in attempts. Please try again later.' }), wrap(appGoogle.native));
    router.post('/google/app/redeem', verifyLimiter, wrap(appGoogle.redeem));
  }

  if (shared) {
    const via = shared.routes({ sessionSecret: secret, cookieName, secureCookie, readCookie, logger, signIn: (res, user) => startSession(res, user, 'google') });
    // Whole pages, not calls from one: over the limit the person still lands on the login page.
    const pageLimit = () => limit({ limit: 20, handler: via.busy });
    router.get('/shared/start', pageLimit(), wrap(via.start));
    router.get('/shared/callback', pageLimit(), wrap(via.callback));
  }

  // Which sign-in methods the login page should show.
  router.get('/config', (_req, res) => {
    res.json({ password: Boolean(passwordOn), code: Boolean(mailer), google: google?.clientId || null, googleApp: Boolean(appGoogle), signup, ...(shared ? { shared: true } : {}), ...(second ? { secondStep: true } : {}) });
  });

  router.post('/login', loginLimiter, wrap(async (req, res) => {
    if (!passwordOn) return res.status(404).json({ error: 'Password sign-in is not set up' });
    const email = normEmail(req.body?.email);
    const password = String(req.body?.password ?? '');
    const user = email && password ? await users.findUser(email) : null;
    const ok = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH);
    if (!user || !user.passwordHash || !ok) return res.status(401).json({ error: 'Wrong email or password' });
    return finishSignIn(req, res, user, 'password');
  }));

  router.post('/google', loginLimiter, wrap(async (req, res) => {
    if (!googleVerify) return res.status(404).json({ error: 'Google sign-in is not set up' });
    let profile;
    try {
      profile = await googleVerify(String(req.body?.credential ?? ''));
    } catch {
      return res.status(401).json({ error: 'Google sign-in failed. Please try again.' });
    }
    if (!profile?.email || profile.email_verified === false) return res.status(401).json({ error: 'That Google account has no verified email' });
    const user = await admitGoogle(profile);
    if (!user) return res.status(403).json({ error: 'This Google account doesn’t have access' });
    res.json({ user: await startSession(res, user, 'google') });
  }));

  // Always answers the same way, so the form can't be used to find out who has an account.
  router.post('/code', codeLimiter, wrap(async (req, res) => {
    if (!mailer) return res.status(404).json({ error: 'Email sign-in is not set up' });
    const email = normEmail(req.body?.email);
    if (!looksLikeEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    const user = signup ? true : await users.findUser(email);
    if (user) {
      const code = await codes.issue(email);
      if (code) {
        try {
          await mailer.send({ to: email, ...loginCodeEmail({ brand, code, minutes: CODE_TTL_MS / 60000 }) });
        } catch (err) {
          logger.error?.('[blocks auth] could not send sign-in code:', err?.message || err);
          return res.status(502).json({ error: 'We couldn’t send the email. Please try again in a minute.' });
        }
      }
    }
    res.json({ sent: true });
  }));

  router.post('/code/verify', verifyLimiter, wrap(async (req, res) => {
    const email = normEmail(req.body?.email);
    if (!email || !(await codes.verify(email, req.body?.code))) {
      return res.status(401).json({ error: 'That code is wrong or has expired' });
    }
    // A sign-up form sends the person's name with the code; it is used only
    // when this sign-in creates the account.
    const name = String(req.body?.name ?? '').trim().slice(0, 100);
    const user = await findOrCreate(email, name ? { name } : {});
    if (!user) return res.status(401).json({ error: 'That code is wrong or has expired' });
    return finishSignIn(req, res, user, 'code');
  }));

  // Set or change the password. The old one is required, except within 15
  // minutes of an email-code sign-in (the "forgot password" path).
  router.post('/password', requireAuth, wrap(async (req, res) => {
    if (!passwordOn || !users.setPassword) return res.status(404).json({ error: 'Passwords can’t be changed here' });
    const password = String(req.body?.password ?? '');
    if (password.length < minPasswordLength) return res.status(400).json({ error: `Use at least ${minPasswordLength} characters` });
    const user = await users.findUser(req.session.sub);
    const resetting = req.session.via === 'code' && nowSec() - req.session.loginAt < RESET_WINDOW_SEC;
    if (user.passwordHash && !resetting && !(await bcrypt.compare(String(req.body?.currentPassword ?? ''), user.passwordHash))) {
      return res.status(401).json({ error: 'Your current password is wrong' });
    }
    // A new password lifts a pause on codes, so an open session with a stolen password must not be able to set one,
    // nor someone on a trusted computer who can read the mailbox. Only a reset that already took a code is let off.
    if (second && !(resetting && req.session.two) && await second.isOn(user)) {
      if (!req.body?.code) return res.status(401).json({ error: 'Enter a code from your authenticator app too', code: 'second_step' });
      const out = await second.spendCode(user, req.body.code, 'settings');
      if (!out.ok) return res.status(out.status).json({ error: out.error, code: 'second_step' });
    }
    await users.setPassword(user.email, await hashPassword(password));
    await users.bumpTokenVersion(user.email, Number(user.tokenVersion ?? 0));
    await second?.afterPasswordChange(user);
    await onSignOutEverywhere?.(publicUser(user), { why: 'password' });
    const fresh = await users.findUser(user.email);
    // The same sign-in goes on: its time limit doesn't start over, and the reset it allowed is used up.
    const out = await startSession(res, fresh, req.session.via === 'code' ? 'password' : req.session.via, { two: req.session.two, loginAt: req.session.loginAt });
    mailer?.sendQuietly?.({ to: user.email, ...passwordChangedEmail({ brand }) });
    res.json({ user: out });
  }));

  // Revokes server-side too, so a copy of the cookie taken earlier stops
  // working. Checks the signature but not expiry: a timed-out session still
  // revokes. Never needs a live session.
  router.post('/logout', wrap(async (req, res) => {
    const token = readCookie(req, cookieName);
    if (token) {
      try {
        const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'], currentDate: new Date(0) });
        await users.bumpTokenVersion(payload.sub, payload.tv);
      } catch { /* bad or forged token: just clear the cookie */ }
    }
    clearCookie(res);
    res.json({ ok: true });
  }));

  if (second) router.use('/second-step', second.router({ requireAuth, limiter: limit({ limit: 30, message: 'Too many tries from this device. Please try again later.' }), startSession }));

  router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

  return {
    router, requireAuth, optionalAuth, requireRole, readSession, startSession, hashPassword,
    /** An admin's "Reset code": forgets the person's code and signs them out everywhere. false: no such user, or no second step. */
    resetSecondStep: async (email, options) => {
      if (!second || !(await second.reset(email, options))) return false;
      await onSignOutEverywhere?.(publicUser(await users.findUser(email)), { why: 'reset-code' });
      return true;
    },
    /** { on, required, hasPassword, recoveryLeft, … } for a staff list; null without a second step. */
    secondStepStatus: async (email) => { const u = second && await users.findUser(email); return u ? second.status(u) : null; },
  };
}

const pick = (c) => ({ tv: c.tv, loginAt: c.loginAt, via: c.via, two: c.two });

/** Verifies a Google Sign-In ID token against Google's published keys. */
export function makeGoogleVerifier(clientId) {
  const jwks = createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));
  return async (credential) => {
    const { payload } = await jwtVerify(credential, jwks, {
      issuer: ['accounts.google.com', 'https://accounts.google.com'],
      audience: clientId,
    });
    return payload;
  };
}
