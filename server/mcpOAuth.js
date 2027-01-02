/*
 * OAuth 2.1 for /mcp, so claude.ai (web, desktop, phone) and Claude Code connect without a pasted token.
 * Promoted from AutoDealer (lib/oauth.js, routes/oauth.js). Why it works this way: docs/decisions/mcp.md.
 *
 * The MCP SDK's handlers do the protocol (validation, PKCE, client authentication, rate limits); this is the
 * provider behind them:
 * - Registering grants nothing, and only Claude may register: every redirect must be a Claude callback or
 *   http on localhost / 127.0.0.1 (plus allowRedirects). Anything else is refused and nothing is stored.
 * - /oauth/authorize stores nothing. It sends the browser to the app's consent page with the request signed
 *   (HMAC with a key derived from `secret`, 10 minutes).
 * - Allow needs a browser session. It mints a single-use code (hash only, 10 minutes, bound to the app and
 *   redirect), claimed atomically.
 * - The code buys a token row (apiTokens' connections): a one-hour access token plus a refresh token that
 *   rotates in place and lapses 30 days after its last use. A replayed refresh token finds nothing.
 */
import express from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { authorizationHandler, redirectUriMatches } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js';
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { revocationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js';
import { InvalidClientMetadataError, InvalidGrantError, InvalidRequestError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { hashToken } from './mcpTokens.js';

const CODE_TTL = 10 * 60 * 1000;
const REQUEST_TTL = 10 * 60 * 1000;
const OAUTH_SCOPES = ['read', 'write'];
const MAX_NAME = 100;

/** Claude's connector callbacks: the only https redirects a connecting app may register by default. */
export const CLAUDE_CALLBACKS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const host = (uri) => new URL(uri).host;

/** Never framed: a framed Allow button can be clicked for you (clickjacking). */
const noFrame = (_req, res, next) => { res.set({ 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" }); next(); };

const SignedRequest = z.object({ c: z.string(), r: z.string(), cc: z.string(), s: z.string().nullable(), sc: z.enum(OAUTH_SCOPES), exp: z.number() });
const ConsentBody = z.object({ request: z.string().max(4000), approve: z.boolean(), scope: z.enum(OAUTH_SCOPES).optional() });

/**
 * OAuth for the MCP endpoint.
 *
 *   const oauth = mcpOAuth({ tokens, secret: process.env.SESSION_SECRET, publicOrigin: 'https://app.example.com' });
 *   app.use(oauth.router);      // /.well-known/*, /oauth/*, the consent page's no-framing headers: mount BEFORE static/SPA
 *                               // middleware, or the page that holds Allow is served without them and can be framed
 *   app.use('/api/oauth/consent', auth.requireAuth, oauth.consentRouter);    // what <ConnectApp> talks to
 *
 * tokens: apiTokens(). store: defaults to tokens.store. consentPath: the page that renders <ConnectApp>.
 * allowRedirects: more exact redirect URIs a connecting app may register. rateLimitKey(req): who an OAuth request
 * counts against behind a proxy, as in createAuth. mcpPath: where createMcp's router is mounted.
 */
export function mcpOAuth({
  tokens, store = tokens?.store, secret, publicOrigin, consentPath = '/connect', allowRedirects = [], rateLimitKey = null,
  mcpPath = '/mcp', resourceName = 'MCP server',
} = {}) {
  if (!tokens?.connections) throw new Error('mcpOAuth: `tokens` (from apiTokens) is required');
  if (!secret || String(secret).length < 32) throw new Error('mcpOAuth: `secret` must be at least 32 characters');
  const origin = URL.canParse(String(publicOrigin || '')) ? new URL(String(publicOrigin)) : null;
  if (!origin || !['http:', 'https:'].includes(origin.protocol) || origin.origin !== publicOrigin) {
    throw new Error('mcpOAuth: `publicOrigin` is the site\'s origin exactly as the browser shows it, e.g. https://app.example.com (no path or trailing /)');
  }
  if (!consentPath.startsWith('/')) throw new Error('mcpOAuth: `consentPath` starts with /');
  const now = tokens.now;
  // Its own key, so a consent request can never pass for a session cookie or the other way round.
  const key = createHmac('sha256', String(secret)).update('mn-mcp-consent-request').digest();

  const trustedRedirect = (uri) => {
    const s = String(uri);
    if (CLAUDE_CALLBACKS.includes(s) || allowRedirects.includes(s)) return true;
    if (!URL.canParse(s)) return false;
    const u = new URL(s);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && !u.username && !u.password;
  };

  const sign = (claims) => {
    const body = b64(JSON.stringify({ ...claims, exp: now() + REQUEST_TTL }));
    return `${body}.${b64(createHmac('sha256', key).update(body).digest())}`;
  };
  /** The pending request and its app, or null when it is forged, expired, or the app or its redirect is no longer allowed. */
  async function readRequest(token) {
    const [body, mac, extra] = String(token || '').split('.');
    if (!body || !mac || extra !== undefined) return null;
    const want = createHmac('sha256', key).update(body).digest();
    const given = Buffer.from(mac, 'base64url');
    if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
    const claims = SignedRequest.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
    if (claims.exp <= now()) return null;
    const client = await store.getClient(claims.c);
    if (!client || !trustedRedirect(claims.r) || !client.redirect_uris.some((reg) => redirectUriMatches(claims.r, reg))) return null;
    return { client, redirectUri: claims.r, codeChallenge: claims.cc, state: claims.s, scope: claims.sc };
  }

  const clientName = (client) => String(client.client_name || '').trim().slice(0, MAX_NAME) || 'An app';
  const redirectWith = (uri, params) => {
    const url = new URL(uri);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    return url.href;
  };

  async function liveCode(client, code) {
    const row = await store.getCode(hashToken(code));
    // A code used again means someone else has it: the connection it bought ends (OAuth 2.1 4.1.3).
    if (row?.usedAt != null && row.tokenId && row.clientId === client.client_id) {
      const bought = await store.getToken(row.tokenId);
      if (bought) await tokens.connections.end(bought, 'code-reused');
    }
    if (!row || row.usedAt != null || row.clientId !== client.client_id || row.expiresAt <= now()) throw new InvalidGrantError('Invalid or expired authorization code');
    return row;
  }

  const provider = {
    clientsStore: {
      getClient: async (id) => (await store.getClient(id)) ?? undefined,
      async registerClient(client) {
        const uris = Array.isArray(client.redirect_uris) ? client.redirect_uris : [];
        const bad = uris.find((u) => !trustedRedirect(u));
        if (!uris.length || bad) throw new InvalidClientMetadataError(`Only Claude can connect to this server; ${bad ? `redirect URI ${bad} is` : 'no redirect URI was'} not allowed`);
        await store.addClient(client.client_id, client, now());
        return client;
      },
    },
    async authorize(client, params, res) {
      if (!params.codeChallenge) throw new InvalidRequestError('code_challenge is required');
      const request = sign({ c: client.client_id, r: params.redirectUri, cc: params.codeChallenge, s: params.state ?? null, sc: params.scopes.includes('write') ? 'write' : 'read' });
      res.redirect(302, `${consentPath}?request=${encodeURIComponent(request)}`);
    },
    challengeForAuthorizationCode: async (client, code) => (await liveCode(client, code)).codeChallenge,
    async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
      const found = await liveCode(client, code);
      if (redirectUri !== undefined && redirectUri !== found.redirectUri) throw new InvalidGrantError('redirect_uri does not match the authorization request');
      // Of two exchanges at once, only one claims the code.
      if (!(await store.claimCode(hashToken(code), now()))) throw new InvalidGrantError('Invalid or expired authorization code');
      const made = await tokens.connections.create({ userId: found.userId, clientId: client.client_id, name: clientName(client), scope: found.scope });
      await store.setCodeToken(hashToken(code), made.tokenId);
      return made.grant;
    },
    async exchangeRefreshToken(client, refreshToken) {
      const grant = await tokens.connections.rotate(refreshToken, client.client_id);
      if (!grant) throw new InvalidGrantError('Invalid or expired refresh token');
      return grant;
    },
    async verifyAccessToken(token) {
      const row = await tokens.findLive(token);
      if (!row) throw new InvalidTokenError('Invalid or expired token');
      return { token, clientId: row.clientId ?? 'api-token', scopes: [row.scope], expiresAt: row.expiresAt == null ? undefined : Math.floor(row.expiresAt / 1000) };
    },
    revokeToken: async (client, { token }) => tokens.connections.revoke(token, client.client_id),
  };

  const rateLimit = rateLimitKey ? { keyGenerator: (req) => ipKeyGenerator(String(rateLimitKey(req) || req.ip || req.socket?.remoteAddress || 'unknown')) } : undefined;
  const o = publicOrigin;
  const authServer = {
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/register`,
    revocation_endpoint: `${o}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
    revocation_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
    scopes_supported: OAUTH_SCOPES,
  };
  const resource = { resource: `${o}${mcpPath}`, authorization_servers: [o], scopes_supported: OAUTH_SCOPES, bearer_methods_supported: ['header'], resource_name: resourceName };
  const metadata = (doc) => (req, res) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*', 'Cache-Control': 'public, max-age=300' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    res.json(doc);
  };

  const router = express.Router();
  router.all('/.well-known/oauth-authorization-server', metadata(authServer));
  // RFC 9728's path form first; the bare one for clients that only try that.
  router.all(`/.well-known/oauth-protected-resource${mcpPath}`, metadata(resource));
  router.all('/.well-known/oauth-protected-resource', metadata(resource));
  router.use('/oauth/authorize', authorizationHandler({ provider, rateLimit }));
  router.use('/oauth/token', tokenHandler({ provider, rateLimit }));
  // Secrets never expire: an expiring one would break refresh for a connection approved last week.
  router.use('/oauth/register', clientRegistrationHandler({ clientsStore: provider.clientsStore, clientSecretExpirySeconds: 0, rateLimit }));
  router.use('/oauth/revoke', revocationHandler({ provider, rateLimit }));
  // Sets the headers and passes on to the app's page; only effective when this router is mounted before static/SPA middleware.
  router.get(consentPath, noFrame, (_req, _res, next) => next());

  // The consent page's API. A signed-in person, never a token: a token that could approve connections could mint its own successors.
  const consentRouter = express.Router();
  consentRouter.use(noFrame, (req, res, next) => {
    if (req.token || req.headers.authorization !== undefined) return res.status(403).json({ error: 'Not available to API tokens.' });
    if (req.user?.id == null) return res.status(401).json({ error: 'Sign in first.' });
    next();
  }, express.json({ limit: '8kb' }));
  const expired = (res) => res.status(400).json({ error: 'This connection request has expired. Start again from the app that sent you here.' });
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  consentRouter.get('/', wrap(async (req, res) => {
    const request = await readRequest(req.query.request);
    if (!request) return expired(res);
    res.json({
      clientName: clientName(request.client), redirectHost: host(request.redirectUri), scope: request.scope,
      account: { email: req.user.email ?? null, name: req.user.name ?? null },
    });
  }));
  consentRouter.post('/', wrap(async (req, res) => {
    const body = ConsentBody.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const request = await readRequest(body.data.request);
    if (!request) return expired(res);
    if (!body.data.approve) return res.json({ redirect: redirectWith(request.redirectUri, { error: 'access_denied', state: request.state }) });
    const code = randomBytes(32).toString('base64url');
    await store.pruneCodes(now());
    await store.addCode({
      codeHash: hashToken(code), clientId: request.client.client_id, userId: String(req.user.id), scope: body.data.scope ?? request.scope,
      codeChallenge: request.codeChallenge, redirectUri: request.redirectUri, expiresAt: now() + CODE_TTL,
    });
    res.json({ redirect: redirectWith(request.redirectUri, { code, state: request.state }) });
  }));

  return { consentRouter, router, trustedRedirect, resourceMetadataUrl: `${o}/.well-known/oauth-protected-resource${mcpPath}` };
}
