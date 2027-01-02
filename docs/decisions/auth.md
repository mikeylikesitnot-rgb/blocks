# Sign-in and email

`@mn/blocks/server` is AutoDealer's sign-in (its `docs/decisions/auth.md`) made
app-agnostic. These rules are why it is shaped the way it is; keep them.

**The session is a JWT in an httpOnly cookie.** Never localStorage: page
script, an XSS or an extension can read localStorage, but it cannot read an httpOnly cookie.

**Two timeouts.** Each token lives `idleMinutes` (default 1440, a day) and every real request
re-issues it. A request carrying `X-Background-Request: 1` (polling) is
authenticated but does not renew, or an unattended tab would never time out. Nor does an event stream
(`Accept: text/event-stream`), which the browser reopens by itself.
Re-issuing stops `maxHours` (default 720, 30 days) after sign-in, however active.
The cookie's Max-Age matches the idle timeout, so closing the browser doesn't sign out.
The defaults were 30 minutes and 8 hours until v0.89.0; the owner chose Postbox's
values (2026-12-16) for his own apps. An app with customers or shared devices passes
shorter ones (AutoDealer's customer portal: 15 minutes, 2 hours).

**Logout ends every session on every device.** A JWT can't be cancelled, so
each carries the user's `token_version` and every request checks it (one
indexed query). Logout and password changes bump it. The same lookup means a
deleted user or a role change takes effect on the next request.

**Google proves identity, not access.** A verified Google email gets in only
if it is already a user, unless the app turns on `signup` and supplies
`createUser`. The same goes for an emailed code; the login page's sign-up form
sends a name with the code, used only when the account is created. Tokens are
checked against Google's keys with `jose`, with no Google SDK.

**Email codes follow AutoDealer's customer portal:**
- 6 digits, live 10 minutes, and only the newest code counts.
- 5 wrong guesses kill a code.
- One address gets at most 3 codes per 15 minutes.
- Only an HMAC of the code is stored.
- `POST /code` answers the same whether or not the email has an account.

**Forgot password = sign in with a code.** For 15 minutes after a code
sign-in, `POST /password` needs no current password; otherwise it does. The
change bumps `token_version` (other devices are signed out), keeps this
device signed in, and emails a "password changed" notice. It ends the 15-minute window and doesn't
restart `maxHours` (until v0.137.0 it did both, so the window could be kept open for good).
An app with API tokens passes `onSignOutEverywhere: (u) => tokens.revokeAllFor(u.id)` (BLK-165). It runs after a password
change and after an admin's Reset code (`resetSecondStep`), so those also end every token and Claude connection; see
[mcp.md](mcp.md). A plain logout doesn't call it: signing out of one browser shouldn't disconnect Claude.

**Rate limits are per category** (login 10, code request 8, code verify 15,
per 15 minutes per IP), in memory. That is right for single-process apps; pass a
shared `store` if an app ever runs more than one instance.

**Email is HTML plus text, from one layout.** `renderEmail` uses tables and inline
styles because that is what Gmail, Outlook and Apple Mail render alike. It
escapes every value and drops any link that is not http(s). With no SMTP host
outside production, the mailer prints the email to the console, so code sign-in
works locally with no setup.

**Password sign-in can be turned off** (`password: false`, v0.12.0). For single-owner apps that sign in with
Google only: `/login` and `/password` answer 404, `/config` reports `password: false`, and LoginPage shows just
the Google button when email codes are off too.

**Sign-in rate limits can key on a proxy's client-IP header** (`rateLimitKey: (req) => …`, v0.13.0). Without it the
limiter keys on the socket address, which behind Tailscale serve is the same for everyone, so one bad actor
could lock every user out. IPv6 keys are grouped by /56 (express-rate-limit's ipKeyGenerator).

**Google sign-in in the Android app runs in a Chrome tab** (`google.app`, v0.99.0, from Postbox
WM-078). Google refuses its sign-in inside a web view, and Chrome doesn't share the app's cookies, so:
- It is the full code flow with PKCE and a nonce, which needs `google.clientSecret` (server only).
  The ID token is checked with `jose` exactly as `/google` checks it, and the same rule decides who
  gets in: identity, not access.
- `/google/app/start` sets an httpOnly binding cookie in the app's web view. The `state` carries
  the verifier, the nonce and the binding's hash, encrypted with the session secret, and lasts 10 minutes.
- The callback sends Chrome back to `<app id>://login` with a ticket naming the person and the
  binding. A ticket works once, for two minutes, and only next to the binding cookie, so an app that
  catches the link can't use it. "Once" is kept in the server's memory: a restart, or a second
  instance, could take the same ticket again within its two minutes, still only with the cookie.
  A rate limit on the callback still sends Chrome back to the app, with a fixed error. Failures go back as a fixed error word; the app never shows the link's text.
- Known gap (as in Postbox): a hostile app that claims the same scheme *and* gets you to finish a
  sign-in it started could get its own web view signed in as you. Closing it needs a verified https App
  Link (assetlinks.json); not done, because Chrome tabs don't reliably hand redirects to App Links.
- **Page mode** (`google.app.pageUri`, v0.131.0, for Project Hub's Papers, whose server has no way
  out to the network). The code exchange needs a call to Google, so instead Chrome opens a page of
  the site with Google's own button (`AppSignInPage`), which gives the ID token straight to the page.
  The page posts it with the `state` to `/google/app/page` and gets the link back to the app. The same
  checks hold: signature, the nonce from the sealed state, verified email, `admit`, and the ticket with
  its binding cookie. No PKCE, because there is no code. State and nonce travel after the `#`, so they
  reach no log; the page takes them out of the address. That route gives Chrome no session.
- **Android's account picker** (`google.app.native`, BLK-143, v0.136.0, for Papers). The app asks Google for the ID token itself, so
  nothing leaves the web view that started: `/google/app/start` with `native: true` gives a nonce and a sealed state next to the
  binding cookie, and `/google/app/native` signs in only when state, cookie and the token's nonce belong together, once. A picker
  state is refused by the Chrome routes and the other way round. Which Google client a site gets a token for is in the app's
  `capacitor.config.json`, looked up by the origin the browser reports, never by what the page says: an app that opens two sites
  would otherwise let one of them collect sign-ins for the other. `native.clientId` may differ from the website's client, because
  Google lets one Android app (id + signing key) belong to one Google Cloud project only.
- **One server sends Chrome back to one app.** A second app id was tried and dropped: the link reaches whichever site that app shows, so
  an app with two sites could hand one site's page a ticket for the other, made with a binding cookie of the attacker's. A second app signs
  in with the picker only (`pickerOnly`).
- Inside the app, LoginPage hides Google's own button when the server has no `google.app`: it can't work there.

## Shared sign-in

`createAuth({ shared: sharedSignIn({ url, app, secret }) })` (BLK-150, v0.138.0): one address holds the one Google client, and the
list of who may use which app. The app sends the person there and gets a one-time code back.

- **The code alone is worth nothing.** Swapping it takes the app's secret and the proof (PKCE) sealed in this browser's cookie. The `state`
  must match that cookie too, so nobody can finish someone else's sign-in, or sign them in as another person.
- **It is the only way in.** `createAuth` refuses `shared` next to a password, emailed codes, its own Google client, `users`, `signup` or
  `secondStep`: each would let someone past the shared list. A Google account's own second step still applies.
- **The list is asked again about once a minute** per person, so a removal ends open sessions. When the shared address is down,
  people already in keep working for up to an hour (it is tried again every 20 seconds, not on every request), and nobody new gets in. A 4xx is an answer, not an outage.
- **Sign out** raises the token version at the shared address, for this app only. If that call fails, this server still refuses the old
  session and tells the shared address again before it trusts its next answer. Only a restart in between forgets that.
- **An error comes back as one of four fixed words** (`?signin=`); the login page never shows text from an address.
- **Not inside an Android app:** Google refuses a web view. LoginPage says to use the browser.

## The second step

`secondStep: { store, required }` (BLK-146, v0.137.0, from AutoDealer) asks for a 6-digit code from an authenticator app
after the password. Off unless an app passes it.

- **An emailed code owes it too.** Otherwise whoever reads the mailbox walks around it. **Google sign-in doesn't:** it relies
  on the check on the Google account.
- **No session until both are right.** The first step answers with a ticket: ten minutes, signed with its own key so it can't pass
  for a session cookie, and void after a password change or logout.
- **`required(user)`** says who must have one. They set it up at their next sign-in; sessions already open last until they expire.
  Anyone else can turn it on in Settings, and only they can turn it off, with a code.
- **Each code works once.** Five wrong ones pause codes for 15 minutes, and 20 a day at most. A try is stored before it is compared, so
  requests fired together don't buy guesses. Sign-in and Settings count apart, so an open session can't lock its owner out.
  The person is emailed when codes pause. Someone who has the password or the mailbox can keep codes paused; a new password or an
  admin reset ends that, and trusted devices still get in.
- **Changing the password needs a code too**, unless this very sign-in, by emailed code in the last 15 minutes, already took one. A
  trusted device skips the code at sign-in but not here.
- **Trusted devices** skip the code for 30 days: a random cookie per account, only its hash stored. A new password, a new phone or
  a reset ends them. A recovery code never trusts a device.
- **Ten recovery codes**, shown once, each good once. They and the secret are encrypted with `SESSION_SECRET`, so **changing
  `SESSION_SECRET` makes every sign-in code unreadable**: reset them, or they can't sign in.
- **Lost phone and codes:** an admin calls `auth.resetSecondStep(email)`. It signs the person out everywhere and emails them.
  Protect the route that calls it like any admin action. With one admin, keep a script on the server that can call it.
- `auth.startSession` still signs in without asking. An app that calls it from its own route decides that itself.
