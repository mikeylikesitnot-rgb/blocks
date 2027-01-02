# MCP server kit: tokens, /mcp and Claude sign-in

`@mn/blocks/server/mcp` and `@mn/blocks/mcp` (BLK-165) are AutoDealer's API tokens, MCP endpoint and
OAuth provider (its `docs/decisions/api-tokens-and-mcp.md`) made app-agnostic. Project Hub's port
(`server/mcp-oauth.ts`) lacked the redirect allowlist; the kit has it. These rules are why it is shaped the way it
is; keep them.

## A token is its owner, reloaded every request

A token row holds `user_id`; `loadUser(userId)` is called on every request, like a cookie session re-reads the
user. A demotion applies to the token's next request, and a deleted account (loadUser returns null) ends its
tokens without touching them. A token is always minted for the signed-in person, never for someone else.

## What's stored

Only the SHA-256 of the token and a short display prefix (`mk_` + 6 characters). The token is 32 random bytes, so a
fast hash is enough (bcrypt is for guessable passwords) and the lookup is one indexed equality. The plain token is
in the create response and nowhere else. Stores take hashes in and never give one back, so no list can leak one.

## Scopes, and what a token can never reach

- `read` tokens get GET, HEAD and OPTIONS only (403 otherwise); `/mcp` doesn't even list write tools to them.
- `write` tokens get whatever the owner could do over the app's API.
- Any other scope an app adds (AutoDealer's `texts`) is held to `reaches(scope, req)`, default nothing, and is
  refused at `/mcp`.
- A request with an `Authorization` header is judged on it alone (`requireTokenOr`): a bad token is a 401 even
  with a good cookie beside it, so a script never silently acts as whoever last used the browser.
- The token routes (list, mint, revoke) and the consent API refuse any request that carries a token or an
  `Authorization` header: a token that could mint tokens or approve connections could outlive its own revocation.
- Each person manages their own tokens; `isAdmin` sees and revokes everyone's. Someone else's token is "not found".
- `revokeAllFor(userId)` revokes every token and connection and spends unused sign-in codes. createAuth's
  `onSignOutEverywhere(user, {why})` hook is where an app calls it; it runs after a password change and after an
  admin's Reset code, so either locks out a stolen token as well as a stolen cookie. A plain logout doesn't call
  it. The hook is opt-in: createAuth's behaviour without it is unchanged.

## Last used, and from where

`last_used_at` is written at most once a minute per token; a new public address is written at once, because a
token turning up somewhere new is what's worth seeing. Private, loopback and carrier-grade NAT addresses never
replace a real one (the loopback API forwards the caller's address in `X-Forwarded-For`; set `trust proxy` so
`req.ip` reads it). The place comes from `locate(ip)`, off by default; `ipinfoLocate()` asks ipinfo.io in the
background, so a request never waits, and keeps the last 500 places in memory. That sends the address (never the
token) to ipinfo. A failed lookup goes to `onEvent('locate-failed', {tokenId, ip, error})`, not the log, and leaves
the address showing alone. It is a hint, not a security control.

## /mcp: stateless, and tools call the app's own API

Streamable HTTP with no sessions and JSON responses: a fresh `McpServer` per POST, nothing held between requests,
GET and DELETE answer 405 with `Allow: POST`. Tools get `ctx.api`, a call into the app's own `/api` over a
loopback listener (127.0.0.1, a free port, `unref()`), with the caller's own token. Every check the routes make
(roles, filters, the change log) then holds for a tool too; a tool that went to the database would have to restate
them and would drift. It also skips everything outside Express: a forward-auth gate, a proxy's IP allowlist or rate
limit in front of the app never sees a tool's call, so a rule that lives there (and not in a route) doesn't hold
for tools. An `ApiError` (or any error with a 4xx status) reaches the model as the tool's error text and
isn't logged; anything else is logged, then reported the same way.

## Untrusted text

What the public typed (a form, an email) can try to steer a connected model. `untrusted(value)` and
`markUntrusted(row, fields)` wrap such text as `{ "untrusted_text": "…" }`, and every server's instructions end
with `UNTRUSTED_NOTE`, saying a value of that shape is data, never instructions. The stored text is untouched.
Which fields are public is the app's call.

## OAuth: Claude connects without a pasted token

claude.ai connectors can't send a static header; they speak OAuth 2.1 with discovery, dynamic registration and
PKCE. The app is its own authorization server: `mcpOAuth` mounts the MCP SDK's protocol handlers and is the
provider behind them.

- **Discovery.** A 401 from `/mcp` carries `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`
  (plus `error="invalid_token"` when a token was sent, so the client refreshes). Both that path form and the bare
  one are served, with CORS and a five-minute cache. URLs come from `publicOrigin`, which is required and must be an
  exact origin (`new URL(o).origin === o`): an issuer taken from the Host header would let a request describe the
  server however it likes.
- **Only Claude may register.** Registration refuses (400 `invalid_client_metadata`, nothing stored) unless every
  redirect URI is one of `CLAUDE_CALLBACKS`, plain `http` on `localhost` / `127.0.0.1` at any port (Claude Code),
  or in `allowRedirects`. Without this, anyone could register "Claude" with their own callback and mail someone a
  real consent link; one click would hand them a token (AutoDealer security audit 2026-12, item 1). The consent API
  checks the redirect again, so narrowing `allowRedirects` also ends pending requests. Client secrets never expire,
  or refresh would break for a connection approved last month.
- **Authorize stores nothing.** It redirects to `consentPath?request=…`, a ten-minute request signed with
  HMAC-SHA256 under a key derived from `secret` for this use only, so it can never pass for a session cookie.
  S256 is the only PKCE method.
- **Consent needs a browser session and is never framed.** `consentRouter` sits behind the app's session auth and
  refuses tokens; it and the consent page send `X-Frame-Options: DENY` and `frame-ancestors 'none'`, so Allow
  can't be clicked for you in a hidden frame. The page's headers come from `oauth.router`, so it must be mounted
  before static/SPA middleware; `<ConnectApp>` also refuses to render inside a frame, in case it isn't. The person picks read or read & write (defaulting to what the app
  asked for).
- **Codes are single use.** Ten minutes, hash only, bound to the app and the redirect URI, claimed with one
  atomic `UPDATE … WHERE used_at IS NULL AND expires_at > now` so two exchanges at once get one connection. The
  code row records the connection it bought; using the code again ends that connection (`onEvent('code-reused')`),
  until the code is pruned after its ten minutes.
- **A connection is a token row.** `client_id` is set; the token is a one-hour access token and `refresh_hash` a
  refresh token (`mkr_`). Every refresh rotates both in place and moves the lapse to 30 days from now. The previous
  refresh hash is kept: a refresh token used again after its rotation means a copy is out there, so the connection
  ends (RFC 9700 §4.14.2, `onEvent('refresh-reused')`). Only the last rotation is remembered; an older one just fails. Revoking either (RFC 7009) ends both. Being a token row is the point: the
  owner reload, the read-only scope, last use and the card's Revoke all apply with no new code. The card shows it
  as "Connected app", with the refresh's lapse as its expiry.
- `rateLimitKey(req)` keys the SDK's rate limits behind a proxy, as in createAuth.

## Not done

- SSE streams, sessions, prompts and resources: nothing needs them yet.
- No audit table: `onEvent(kind, row)` (`create`, `revoke`, `revoke-all`, `connect`) is for the app's own log.
- The SDK compares client secrets with `!==`, not in constant time; Claude registers as a public client
  (`token_endpoint_auth_method: none`), so there is usually no secret.
