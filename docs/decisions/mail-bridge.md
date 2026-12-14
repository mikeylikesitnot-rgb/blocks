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

**Where it runs (2026-12-13).** The module is a library: it copies mail only while some Node
process runs `engine.start()`, and Connect Gmail needs that process to serve an HTTPS callback.
The DFW Techies site is static HTML on DreamHost shared hosting (no Node, no sign-in, no
database), so it cannot mount it. For the one DFW Techies mailbox we chose the standalone Python
script (stdlib only, the same rules: UIDVALIDITY + last UID, Message-ID dedupe, `messages.import`)
run by DreamHost cron every 5 minutes, kept in the dfwtechies repo: nothing new to host, patch or
pay for, and setup is a one-time SSH job. The cost is no settings page (the log and Gmail's
"Mail bridge" label show it works) and a second implementation outside Blocks.

**dfwtechies retired its Python copy (2026-12-14).** It went live for `support@dfwtechies.com` on
2026-12-13 and worked, but Google is ending Gmail's "Send mail as" for non-Google addresses
(<https://support.google.com/mail/answer/17101213>), so Gmail cannot reply as the DreamHost address:
replies go out as the Gmail address. Copying mail into Gmail is then only half a mail client, so
dfwtechies removed the script (dfwtechies DFW-024; the code is in its git history, commit `b99ea47`)
and reads that mailbox in DreamHost webmail until Postbox (mikeylikesitnot-rgb/webmail) handles it.
This module is unchanged and still the way to copy IMAP mail into Gmail. The same limit applies to
it: it fits when Gmail is only for reading (an archive, a backup, a shared view), or when replies
are sent from somewhere else, not as the main client for a mailbox whose address you reply from.

Move to this module, run as a small service, when several mailboxes or people need it, or setup
should not need SSH. The plan for that day:

- **Service.** A small repo (e.g. `mail-bridge-service`): Express with Blocks sign-in, `engine.start()`
  with `sqliteMailBridgeStore`, `mailBridgeRouter` under `/api/mail-bridge`, a page with `<MailBridge>`.
- **Host: GCP Compute Engine e2-micro** (always-free tier in us-central1, us-east1 or us-west1;
  30 GB standard disk). An always-on VM fits: the engine's timer, run guard and OAuth `state` live
  in memory, SQLite needs a lasting disk, and there are no cold starts. Debian, Node LTS, a
  systemd unit (`Restart=always`), Caddy in front for automatic HTTPS. Upkeep: unattended-upgrades
  for OS patches, a nightly copy of the SQLite file (Blocks `ops/` backup script or a snapshot
  schedule).
- **Domain.** A subdomain such as `mail.dfwtechies.com`: an A record at DreamHost DNS to the VM's
  static IP. Google needs `https://mail.dfwtechies.com/api/mail-bridge/google/callback` as an
  authorised redirect URI on the OAuth client (Web application), with the consent screen in
  production.
- **Not Cloud Run.** It scales to zero, so a scheduler would have to wake it every 5 minutes, and
  its disk does not last, so SQLite would become Cloud SQL (billed hourly). More parts and money
  for one small loop.
- **Moving over.** Connect Gmail and re-add each mailbox in the page (passwords are not carried
  across); set its first check to `new` so nothing is copied twice (the Message-ID records do not
  move either), then remove the DreamHost cron line.

**IMAP library.** `imapflow` as an optional peer (Blocks' rule: server libraries are optional peers
so client installs stay small). The engine only uses a seven-method adapter (`imapflowAdapter`),
which is what the tests fake; a real-server smoke test ran it against a local IMAP server.
