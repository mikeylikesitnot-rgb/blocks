import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

/*
 * Google sign-in through one shared address (BLK-150), so a new app needs no Google client of its own.
 *
 *   import { createAuth, sharedSignIn } from '@mn/blocks/server';
 *   const auth = createAuth({ secret, shared: sharedSignIn({ url: 'https://id.example.com', app: 'recipes', secret: process.env.SIGNIN_SECRET }) });
 *   app.use('/api/auth', auth.router);      // the return address to register there: https://recipes.example.com/api/auth/shared/callback
 *
 * The person goes to the shared address, signs in with Google and comes back with a one-time code. This server swaps the
 * code for who they are, with the app's secret and the proof (PKCE) it kept in this browser's cookie. Who may use the app
 * is kept at the shared address and asked again about once a minute, so removing someone ends their session here too.
 */

const FLOW_SEC = 10 * 60;
const MAX_PEOPLE = 5000;
const RETRY_MS = 20_000;
/** The words the login page knows (?signin=…). Nothing else from an address is ever shown. */
export const SHARED_SIGNIN_ERRORS = ['busy', 'cancelled', 'expired', 'failed'];

const b64 = (bytes) => randomBytes(bytes).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest();
const same = (a, b) => timingSafeEqual(sha(String(a)), sha(String(b)));
const normEmail = (e) => String(e ?? '').trim().toLowerCase();

/** A path on this site, or '/': never another site's address. */
export function localPath(raw) {
  const p = typeof raw === 'string' ? raw : '';
  // eslint-disable-next-line no-control-regex
  if (!p.startsWith('/') || p.length > 1000 || /[\\\u0000-\u001f\u007f]/.test(p)) return '/';
  try {
    const u = new URL(p, 'http://local.invalid');
    const path = u.pathname + u.search + u.hash;
    return u.origin === 'http://local.invalid' && !path.startsWith('//') ? path : '/';
  } catch { return '/'; }
}

export function sharedSignIn({ url, app, secret, freshMs = 60_000, staleMs = 60 * 60_000, timeoutMs = 5000, fetch: fetchFn = (...a) => fetch(...a), now = Date.now } = {}) {
  const at = new URL(url);
  if (at.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(at.hostname)) throw new Error('sharedSignIn: `url` must be https');
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(String(app ?? ''))) throw new Error('sharedSignIn: `app` must be the app’s short name');
  if (!secret || String(secret).length < 32) throw new Error('sharedSignIn: `secret` must be at least 32 characters');
  const base = at.origin;

  async function call(path, body) {
    const res = await fetchFn(`${base}/api/${path}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${app}.${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!res.ok) throw Object.assign(new Error(`shared sign-in answered ${res.status}`), { answered: res.status });
    return res.json();
  }

  // ── who may use this app, as the shared address says ──
  const people = new Map(); // email -> { at (answered), tried, user | null }
  const ended = new Map(); // email -> the last token version signed out here, until the shared address knows it too
  const asking = new Map();
  let turn = 0; // a sign-out or sign-in makes answers already on their way too old to keep
  const put = (map, email, value) => {
    map.delete(email);
    map.set(email, value);
    if (map.size > MAX_PEOPLE) map.delete(map.keys().next().value);
  };
  const keep = (email, user) => { put(people, email, { at: now(), tried: now(), user }); return user; };
  const shape = (p, email) => {
    if (p === null) return null;
    if (normEmail(p?.email) !== email || !Number.isInteger(p.tokenVersion)) throw new Error('shared sign-in gave an answer that isn’t valid');
    return { id: email, email, name: p.name || null, role: p.role === 'admin' ? 'admin' : 'user', tokenVersion: p.tokenVersion };
  };
  /** A sign-out the shared address missed (it was down) is told again before its answer counts. */
  async function settle(user) {
    if (!user || !ended.has(user.email)) return user;
    if (user.tokenVersion > ended.get(user.email)) { ended.delete(user.email); return user; }
    await call('signout', { email: user.email, tokenVersion: user.tokenVersion });
    return { ...user, tokenVersion: user.tokenVersion + 1 };
  }
  async function ask(email) {
    const mine = turn;
    const user = await settle(shape((await call('person', { email })).person, email));
    return mine === turn ? keep(email, user) : user;
  }
  const users = {
    async findUser(raw) {
      const email = normEmail(raw);
      const had = people.get(email);
      if (had && now() - had.at < freshMs) return had.user;
      const usable = had && now() - had.at < staleMs;
      // It didn't answer a moment ago: don't make every request wait to find that out again.
      if (usable && had.tried > had.at && now() - had.tried < RETRY_MS) return had.user;
      let mine = asking.get(email);
      if (!mine) {
        mine = ask(email).finally(() => { if (asking.get(email) === mine) asking.delete(email); });
        asking.set(email, mine);
      }
      try {
        return await mine;
      } catch (err) {
        // Down, or restarting: people already in keep working for a while. A refusal (wrong secret, app removed) is an answer.
        const refused = err.answered >= 400 && err.answered < 500 && err.answered !== 429;
        if (refused) keep(email, null);
        else if (usable) {
          const last = people.get(email) ?? had; // a sign-out may have changed it meanwhile
          last.tried = now();
          return last.user;
        }
        throw Object.assign(new Error('Sign-in can’t be checked right now', { cause: err }), { status: 503 });
      }
    },
    async bumpTokenVersion(raw, tokenVersion) {
      const email = normEmail(raw);
      const forget = () => { turn += 1; asking.delete(email); };
      forget();
      // Ended here first, so it holds even if the shared address doesn't answer.
      put(ended, email, Math.max(tokenVersion, ended.get(email) ?? 0));
      const had = people.get(email);
      if (had?.user && had.user.tokenVersion <= tokenVersion) had.user = { ...had.user, tokenVersion: tokenVersion + 1 };
      await call('signout', { email, tokenVersion });
      forget(); // an answer read before that call may still be on its way
      people.delete(email);
    },
  };

  /** The two addresses createAuth mounts. */
  function routes({ sessionSecret, cookieName, secureCookie, readCookie, signIn, logger = console, page = '/' }) {
    // A key of its own, so this cookie can never pass for a session.
    const key = sha(`mn-shared-sign-in:${sessionSecret}`);
    // __Host-: another site on the same domain can't plant one.
    const cookie = `${secureCookie ? '__Host-' : ''}${cookieName}_shared`;
    const opts = { httpOnly: true, sameSite: 'lax', secure: secureCookie, path: '/' };
    const back = (res, why) => res.redirect(303, `${page}${page.includes('?') ? '&' : '?'}signin=${why}`);
    return {
      busy: (_req, res) => back(res, 'busy'),
      async start(req, res) {
        const state = b64(32), proof = b64(32);
        const flow = await new SignJWT({ state, proof, to: localPath(req.query?.returnTo) })
          .setProtectedHeader({ alg: 'HS256' }).setExpirationTime(Math.floor(now() / 1000) + FLOW_SEC).sign(key);
        res.cookie(cookie, flow, { ...opts, maxAge: FLOW_SEC * 1000 });
        res.set('Cache-Control', 'no-store');
        res.redirect(303, `${base}/authorize?${new URLSearchParams({ app, challenge: sha(proof).toString('base64url'), state })}`);
      },
      async callback(req, res) {
        res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        let flow;
        try {
          ({ payload: flow } = await jwtVerify(readCookie(req, cookie) ?? '', key, { algorithms: ['HS256'], currentDate: new Date(now()) }));
        } catch { return back(res, 'expired'); }
        // Only this browser's own attempt: a link someone else made is left alone, and so is the attempt.
        if (typeof req.query?.state !== 'string' || !same(req.query.state, flow.state)) return back(res, 'expired');
        res.clearCookie(cookie, opts);
        if (req.query.error) return back(res, SHARED_SIGNIN_ERRORS.includes(req.query.error) ? req.query.error : 'failed');
        try {
          const answer = await call('token', { code: String(req.query.code ?? ''), proof: flow.proof });
          const user = await settle(shape(answer.person, normEmail(answer.person?.email)));
          if (!user) return back(res, 'failed');
          turn += 1;
          await signIn(res, keep(user.email, user));
        } catch (err) {
          logger.warn?.('[blocks auth] shared sign-in failed:', err?.message || err);
          return back(res, err.answered === 400 ? 'expired' : 'failed');
        }
        return res.redirect(303, localPath(flow.to));
      },
    };
  }

  return { app, url: base, users, routes };
}
