/*
 * The second sign-in step: a code from an authenticator app after the password or the emailed code
 * (BLK-146, docs/decisions/auth.md "The second step"). From AutoDealer's lib/secondStep.js.
 * createAuth({ secondStep: { store, … } }) turns it on and mounts the routes; this file holds the rules.
 *
 *   createAuth({ …, secondStep: {
 *     store: pgSecondStepStore(pool),              // await pool.query(secondStepSchemaSql()) first
 *     required: (user) => user.role === 'admin',   // who must have one; everyone else may turn it on
 *     issuer: 'NextGen',                           // the name in the authenticator app (default brand.appName)
 *     onEvent: ({ kind, user, by }) => …,          // for a change log or an alert; the person is emailed already
 *   } })
 */
import express from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { decrypt, encrypt } from './crypto.js';
import { renderEmail } from './email.js';
import { matchTotp, newTotpSecret, totpUri } from './totp.js';

export const RECOVERY_CODES = 10;
export const SECOND_STEP_TRIES = 5;
export const SECOND_STEP_TRIES_PER_DAY = 20;
const WINDOW_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const FRESH_SEC = 15 * 60;
const SALT = 'mn-second-step';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const cleanRecovery = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// No 0/O, 1/I/L or U, so a code read off paper is hard to get wrong.
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const recoveryCode = () => {
  const s = Array.from({ length: 8 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
};
const left = (n) => (n === 0 ? 'No tries left for now.' : `${n === 1 ? '1 try' : `${n} tries`} left.`);

const MESSAGES = {
  on: ['A sign-in code was added to your account', 'If it wasn’t you, change your password now and ask an admin to reset the code.'],
  moved: ['Your sign-in code moved to a new app', 'If it wasn’t you, change your password now and ask an admin to reset the code.'],
  off: ['Your sign-in code was turned off', 'If it wasn’t you, change your password now and turn it on again.'],
  reset: ['Your sign-in code was reset', 'You were signed out everywhere. If you didn’t ask for this, change your password now.'],
  recovery_used: ['A recovery code was used on your account', 'If it wasn’t you, change your password now.'],
  recovery_new: ['New recovery codes were made for your account', 'The old ones no longer work. If it wasn’t you, change your password now.'],
  wrong_codes: ['Wrong sign-in codes on your account', 'Someone who got past your password, or is signed in as you, typed too many wrong codes, so codes are paused for a while. If it wasn’t you, change your password now.'],
};

export function createSecondStep({
  secret, store, users, required = () => false, issuer, trustDays = 30, cookieName = 'session', secureCookie = true,
  mailer = null, brand = {}, onEvent = null, logger = console,
}) {
  if (!store?.spendStep) throw new Error('createAuth: secondStep needs a store (pgSecondStepStore, sqliteSecondStepStore or memorySecondStepStore)');
  // Its own key, so a ticket can never pass for a session cookie.
  const ticketKey = new TextEncoder().encode(`${secret}:second-step`);
  const seal = (text) => encrypt(text, secret, SALT);
  const open = (text) => decrypt(text, secret, SALT);
  const appName = issuer || brand.appName || 'App';

  function tell(kind, user, extra = {}) {
    const [title, body] = MESSAGES[kind];
    mailer?.sendQuietly?.({ to: user.email, ...renderEmail({ brand, subject: title, title, paragraphs: [body], footnote: 'Sent because of a change to how your account signs in.' }) });
    Promise.resolve().then(() => onEvent?.({ kind, user: { id: user.id, email: user.email }, ...extra }))
      .catch((err) => logger.warn?.(`[blocks auth] secondStep.onEvent failed: ${err?.message || err}`));
  }

  // ---- the ticket between the two steps: proof that the first one was right, for ten minutes ----
  // Tied to token_version, so a password change, a reset or a logout voids it.
  const makeTicket = (user, step, via, extra = {}) => new SignJWT({ tv: Number(user.tokenVersion ?? 0), step, via, ...extra })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(user.email).setIssuedAt().setExpirationTime('10m').sign(ticketKey);

  // The new secret rides in the ticket, encrypted, so nothing is stored until it is proven.
  async function startSetup(user, step, via) {
    const s = newTotpSecret();
    return { ticket: await makeTicket(user, step, via, { s: seal(s) }), secret: s, uri: totpUri(s, user.email, appName) };
  }

  async function readTicket(ticket, step) {
    let claims;
    try { ({ payload: claims } = await jwtVerify(String(ticket ?? ''), ticketKey, { algorithms: ['HS256'] })); } catch { return null; }
    if (claims.step !== step) return null;
    const user = await users.findUser(claims.sub);
    if (!user || Number(user.tokenVersion ?? 0) !== claims.tv) return null;
    return { user, via: claims.via, secret: claims.s ? open(claims.s) : null };
  }

  // ---- checking ----
  // A try is stored before anything is compared, so a restart or requests fired together don't buy guesses:
  // each adds its row and then counts. Sign-in and Settings are counted apart, so an open session can't use
  // up the tries its owner needs to sign in.
  async function takeTry(user, place) {
    const at = Date.now();
    const id = await store.addTry(user.id, place, at);
    const all = await store.tries(user.id, place, at - DAY_MS);
    const recent = all.filter((t) => t > at - WINDOW_MS).length;
    const n = Math.min(SECOND_STEP_TRIES - recent, SECOND_STEP_TRIES_PER_DAY - all.length);
    if (n >= 0) return { ok: true, left: n };
    // A refused request doesn't count, so the wait isn't stretched by retrying.
    await store.dropTry(id);
    return { ok: false, day: all.length > SECOND_STEP_TRIES_PER_DAY };
  }
  const paused = (t) => ({ ok: false, status: 429, error: t.day ? 'Too many wrong tries today. Try again tomorrow, or ask an admin to reset your sign-in code.' : 'Too many wrong tries. Try again in 15 minutes.' });

  async function spendApp(user, sealed, code) {
    const step = matchTotp(open(sealed), code);
    // Each code works once.
    return step !== null && store.spendStep(user.id, step);
  }
  async function spendRecovery(user, code) {
    const given = Buffer.from(cleanRecovery(code));
    const hit = (await store.recovery(user.id)).find((r) => {
      const want = Buffer.from(cleanRecovery(open(r.code)));
      return want.length === given.length && timingSafeEqual(want, given);
    });
    if (!hit || !(await store.spendRecovery(hit.id))) return false;
    tell('recovery_used', user);
    return true;
  }

  /** Six digits is an app code, anything else a recovery code. -> { ok } or { ok: false, status, error }. */
  async function spendCode(user, typed, place) {
    const { secret: sealed } = await store.get(user.id);
    if (!sealed) return { ok: false, status: 409, error: 'No sign-in code is set up on this account.' };
    try { open(sealed); } catch {
      // SESSION_SECRET was changed. Nothing typed can work, so don't use up a try.
      logger.warn?.('[blocks auth] a sign-in code can’t be read; was SESSION_SECRET changed? Reset it with resetSecondStep.');
      return { ok: false, status: 409, error: 'Your sign-in code can’t be read any more. Ask an admin to reset it.' };
    }
    const t = await takeTry(user, place);
    if (!t.ok) return paused(t);
    const app = /^\s*\d{3}\s?\d{3}\s*$/.test(String(typed ?? ''));
    if (app ? await spendApp(user, sealed, typed) : await spendRecovery(user, typed)) {
      await store.clearTries(user.id, place);
      return { ok: true };
    }
    if (t.left === 0) tell('wrong_codes', user, { place });
    return { ok: false, status: 401, error: `That code didn’t work, or it was already used. ${app && t.left ? 'Wait for a new one. ' : ''}${left(t.left)}` };
  }

  /** What a signed-in person gives before a first code is added: their password, or a sign-in from the last 15 minutes. */
  async function proveOwner(user, typed, session) {
    if (!user.passwordHash) {
      const fresh = Date.now() / 1000 - Number(session?.loginAt || 0) < FRESH_SEC;
      return fresh ? { ok: true } : { ok: false, status: 401, error: 'Sign out and in again first, then set this up within 15 minutes.' };
    }
    const t = await takeTry(user, 'settings');
    if (!t.ok) return paused(t);
    if (typeof typed === 'string' && typed && await bcrypt.compare(typed, user.passwordHash)) {
      await store.clearTries(user.id, 'settings');
      return { ok: true };
    }
    return { ok: false, status: 401, error: `That isn’t your password. ${left(t.left)}` };
  }

  // ---- on, off, reset ----
  // Encrypted, not hashed: they are worth exactly what the secret beside them is.
  async function newRecoveryCodes(user) {
    const codes = Array.from({ length: RECOVERY_CODES }, recoveryCode);
    await store.setRecovery(user.id, codes.map(seal));
    return codes;
  }

  /** `code` proves the app has the secret. -> the recovery codes, or null (wrong code, or someone set it up first). */
  async function turnOn(user, newSecret, code, was) {
    const step = matchTotp(newSecret, code);
    if (step === null || !(await store.turnOn(user.id, { secret: seal(newSecret), step, was }))) return null;
    await store.forgetDevices(user.id);
    const codes = await newRecoveryCodes(user);
    tell(was ? 'moved' : 'on', user);
    return codes;
  }
  async function clear(user) {
    await store.turnOff(user.id);
    await store.setRecovery(user.id, []);
    await store.forgetDevices(user.id);
    await store.clearTries(user.id);
  }
  /** For an admin's "Reset code" button or a script on the server: forgets the code and signs the person out everywhere. */
  async function reset(email, { by = null } = {}) {
    const user = await users.findUser(email);
    if (!user) return false;
    await clear(user);
    await users.bumpTokenVersion(user.email, Number(user.tokenVersion ?? 0));
    tell('reset', user, { by });
    return true;
  }
  /** A new password ends trusted devices and lifts a pause: whoever ran up the wrong codes no longer has the password. */
  async function afterPasswordChange(user) {
    await store.forgetDevices(user.id);
    await store.clearTries(user.id, 'sign-in');
  }

  // ---- trusted devices: a random cookie per account, so two people can share a computer ----
  const deviceCookie = (user) => `${cookieName}_device_${sha256(`${user.id}`).slice(0, 12)}`;
  // Sent to the auth routes only (/api/auth), where /login looks for it.
  async function trust(req, res, user) {
    const token = randomBytes(32).toString('hex');
    const ms = trustDays * DAY_MS;
    await store.addDevice(user.id, sha256(token), Date.now() + ms);
    res.cookie(deviceCookie(user), token, { httpOnly: true, sameSite: 'lax', secure: secureCookie, maxAge: ms, path: req.baseUrl.replace(/\/second-step$/, '') || '/' });
  }
  async function trusted(readCookie, req, user) {
    const token = trustDays > 0 ? readCookie(req, deviceCookie(user)) : null;
    return Boolean(token) && (await store.devices(user.id, Date.now())).includes(sha256(String(token)));
  }

  const isOn = async (user) => Boolean((await store.get(user.id)).secret);

  /** What a sign-in still owes: null, or the answer to send instead of a session. */
  async function owed(readCookie, req, user, via) {
    if (await isOn(user)) {
      if (await trusted(readCookie, req, user)) return null;
      return { step: 'code', ticket: await makeTicket(user, 'code', via), trustDays };
    }
    return required(user) ? { step: 'setup', ...(await startSetup(user, 'setup', via)) } : null;
  }

  async function status(user) {
    const on = await isOn(user);
    return {
      on, required: Boolean(required(user)), hasPassword: Boolean(user.passwordHash),
      recoveryLeft: on ? (await store.recovery(user.id)).length : 0, recoveryTotal: RECOVERY_CODES,
      devices: on ? (await store.devices(user.id, Date.now())).length : 0,
    };
  }

  /** Mounted by createAuth at /second-step. */
  function router({ requireAuth, limiter, startSession }) {
    const r = express.Router();
    const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
    const expired = (res) => res.status(401).json({ error: 'That took too long. Please sign in again.', code: 'ticket_expired' });
    const say = (res, out) => res.status(out.status).json({ error: out.error });
    // From the session, not req.user: an app's publicUser may leave out the id or the email.
    const me = (req) => users.findUser(req.session.sub);

    // Signing in.
    r.post('/verify', limiter, wrap(async (req, res) => {
      const t = await readTicket(req.body?.ticket, 'code');
      if (!t) return expired(res);
      const out = await spendCode(t.user, req.body?.code, 'sign-in');
      if (!out.ok) return say(res, out);
      // A recovery code means the phone is gone; that is no moment to skip the next check.
      if (req.body?.trust === true && trustDays > 0 && /^\s*\d{3}\s?\d{3}\s*$/.test(String(req.body.code))) await trust(req, res, t.user);
      return res.json({ user: await startSession(res, t.user, t.via, { two: true }) });
    }));
    r.post('/setup', limiter, wrap(async (req, res) => {
      const t = await readTicket(req.body?.ticket, 'setup');
      if (!t) return expired(res);
      const codes = await turnOn(t.user, t.secret, req.body?.code, null);
      if (!codes) return res.status(401).json({ error: 'That code didn’t work. Check the app shows this account and type the newest code.' });
      return res.json({ user: await startSession(res, t.user, t.via, { two: true }), recoveryCodes: codes });
    }));

    // Settings, signed in.
    r.get('/', requireAuth, wrap(async (req, res) => res.json(await status(await me(req)))));
    r.post('/start', requireAuth, limiter, wrap(async (req, res) => res.json(await startSetup(await me(req), 'change', req.session.via))));
    r.post('/finish', requireAuth, limiter, wrap(async (req, res) => {
      const t = await readTicket(req.body?.ticket, 'change');
      if (!t || t.user.id !== (await me(req)).id) return res.status(401).json({ error: 'That took too long. Start again.', code: 'ticket_expired' });
      // The new app's code first: it costs nothing to check, and the current code works only once.
      if (matchTotp(t.secret, req.body?.code) === null) return res.status(401).json({ error: 'The code from the new app didn’t work. Type the newest one.' });
      const { secret: was } = await store.get(t.user.id);
      const proof = was ? await spendCode(t.user, req.body?.current, 'settings') : await proveOwner(t.user, req.body?.password, req.session);
      if (!proof.ok) return say(res, proof);
      const codes = await turnOn(t.user, t.secret, req.body?.code, was);
      return codes ? res.json({ recoveryCodes: codes }) : res.status(409).json({ error: 'This was changed somewhere else just now. Start again.' });
    }));
    r.post('/recovery', requireAuth, limiter, wrap(async (req, res) => {
      const user = await me(req);
      const out = await spendCode(user, req.body?.code, 'settings');
      if (!out.ok) return say(res, out);
      const codes = await newRecoveryCodes(user);
      tell('recovery_new', user);
      return res.json({ recoveryCodes: codes });
    }));
    r.post('/forget-devices', requireAuth, wrap(async (req, res) => { await store.forgetDevices((await me(req)).id); res.json({ ok: true }); }));
    r.post('/off', requireAuth, limiter, wrap(async (req, res) => {
      const user = await me(req);
      if (required(user)) return res.status(403).json({ error: 'Your account has to have a sign-in code. You can move it to a new app.' });
      const out = await spendCode(user, req.body?.code, 'settings');
      if (!out.ok) return say(res, out);
      await clear(user);
      tell('off', user);
      return res.json({ ok: true });
    }));
    return r;
  }

  return { owed, spendCode, isOn, status, reset, afterPasswordChange, router };
}
