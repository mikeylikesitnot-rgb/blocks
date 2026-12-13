# Mail bridge (BLK-089)

**Why.** Gmail retired POP fetching ("Check mail from other accounts") and Gmailify in 2026. DFW
Techies receives mail at `support@dfwtechies.com` on DreamHost and works in `dfwtechies@gmail.com`.
Forwarding was the obvious replacement and the wrong one: a forwarded message reaches Gmail from
DreamHost's servers, fails the original sender's SPF, and is spam-foldered or rejected (550 5.7.26)
whenever that sender publishes a strict DMARC policy. It also turns a DreamHost mailbox into a
forward-only address with no password, which breaks Gmail's "Send mail as".

**How.** Read the mailbox over IMAP and add each message with the Gmail API's `messages.import`.
Gmail treats an import as delivered mail (spam scan, labels, Inbox, `internalDateSource=dateHeader`
keeps the original date) and never runs the forwarding checks on it. The mailbox stays a normal
mailbox, so "Send mail as" through its SMTP server keeps working. A first version was a standalone
Python script for one DreamHost mailbox; this is the same rules for any provider, as a Blocks
module so every admin app can mount it.

**Scopes.** `gmail.insert` + `gmail.labels` (+ `openid email` to learn which address was
connected). Not `gmail.modify` or `mail.google.com`: the bridge can add mail and labels and can
never read or delete what is already in Gmail. The refresh token and every mailbox password are
encrypted at rest with `encrypt` (salt `mn-mail-bridge`) under the app's session secret, and no
route ever returns them. The consent screen must be **published**: in "Testing", Google expires
refresh tokens after 7 days and the bridge would silently stop.

**Never lose, never double.**
- The place in each mailbox is `uid_validity` + `last_uid`, saved after every message, so a crash
  or a Gmail error part-way resumes at the next message.
- A Message-ID hash per account (`mail_bridge_seen`, kept 400 days) skips anything already copied:
  a retry after an import whose answer was lost, a message filed twice, or a mailbox the server
  rebuilt (new UIDVALIDITY), which is rescanned from the start.
- The first check copies nothing old unless asked (`initial`: `new` default, `all`, `days`).
  Changing an account's server, user or folder starts it over from "now" for the same reason.
- Mail stays in the mailbox unless `after_import` says `seen`, `move` (folder created if missing)
  or `delete`. Messages over 35 MB (Gmail's import limit is larger, but large uploads fail
  unpredictably) are left in place with a "Skipped" event.

**Failures.** Errors are rewritten into plain words (`explainError`): wrong password / app password
needed, server name not found, unreachable, certificate mismatch, missing folder, Gmail access
revoked. A failing account backs off 1, 2, 4… minutes after its last run, up to an hour, so a wrong
password doesn't trip the provider's lockout; "Check now" ignores the back-off. Gmail 429/5xx are
retried with back-off, a 401 refreshes the token once.

**Providers.** Presets fill the IMAP server and say when an app password is needed (Yahoo, AOL,
iCloud, Fastmail, AT&T always; Zoho with 2-step sign-in). `{domain}` covers cPanel hosts
(`mail.example.com`). Outlook.com / Microsoft 365 and Proton are listed but refused with the reason:
Microsoft turned off password sign-in over IMAP (it needs OAuth, a later addition), and Proton's
IMAP exists only through Proton Mail Bridge on a desktop. The preset list lives in the pure
`server/mailBridgeRules.js`; the page gets it from `GET /`, so the browser never imports server code.

**One process.** The timer, the per-account "already running" guard and the OAuth `state` map live
in the engine's memory. Admin apps run one Node process on one VPS, so that is enough; an app that
scales out runs `engine.start()` on one instance only and keeps the Google callback sticky.

**IMAP library.** `imapflow` as an optional peer (Blocks' rule: server libraries are optional peers
so client installs stay small). The engine only uses a seven-method adapter (`imapflowAdapter`),
which is what the tests fake; a real-server smoke test ran it against a local IMAP server.
