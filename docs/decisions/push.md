# Android alerts

**Choice (2026-12-18, BLK-098):** apps made with `ops/android-app.mjs` get alerts through
Firebase Cloud Messaging, with the alert's content encrypted for each phone and buttons that work
without a session. Promoted from Postbox (webmail WM-079, WM-112), where it has run since
2026-12-14; Postbox's reasoning is in `webmail/docs/decisions/push.md`.

**Why Firebase:** on Android it is the only way to wake an app that is closed without keeping a
connection of our own open, which Android stops in the background and which drains the battery.
Web push from the browser has no buttons on the alert, and Chrome drops it when it is closed.

**What Google sees:** nothing but ciphertext. The phone makes its own AES-256 key, kept in the
app's no-backup folder; the server seals each alert with that key (AES-256-GCM, nonce + ciphertext
+ tag, base64) and Firebase carries one data field. Plain FCM notification messages would show
Google every title. The server keeps each phone's Firebase token and key encrypted with the app's
session secret.

**Buttons without a session:** sessions end after a day idle, so each alert carries an action
token (encrypted with the session secret) that names one phone, one person and one item, and lasts
24 hours, and lists the buttons that alert offered; no other action is taken. `POST /action` takes
only that token, is rate limited (60 a minute per client), and the token key is cached so junk
tokens can't make the server run scrypt over and over. A typed answer works once
(`push_sent.used_at`), and a failed one can be tried again; when its sent row has been pruned it
says expired, never "Sent". So prune with `pruneSent(Date.now() - PUSH_TOKEN_TTL)`, no tighter.
Removing the phone, or `stillAllowed(userId)` saying no, ends it. The phone posts the token only
to a path on the site's own origin.

**Once per phone per item:** `send(userId, alert, {key})` records (phone, key) in `push_sent`, so
the same lead or message never alerts a phone twice, even when two jobs notice it. A send Firebase
refuses is unrecorded, so the next send of that item tries the phone again.

**Sign-out:** the app calls `disableAlerts` before its logout request, while the server still
knows who is asking; after it, the server can't be told and only the phone is cleared (it hides
alerts for no one). A phone that someone else signs into moves to them with fresh choices, and
the old person's buttons on it stop working.

**Choices per phone:** each phone's `prefs` is the app's to shape. The kit reads only
`prefs.channels[id] === false` (skip that type); an app with finer choices (Postbox's per mailbox)
passes `filter(prefs)`. `PhoneAlerts` switches types on and off.

**Sounds:** each notification type the app declares is an Android channel, and Android owns a
channel's sound once it exists, so the kit ships no sounds. "Change sounds" opens Android's
settings for the app.

**No Google library:** the Firebase sign-in is a service-account JWT signed with `node:crypto`
and traded for an access token, cached until five minutes before it runs out. The service account
JSON is a secret: keep it on the server (an env var, plain or base64), never in git. Without it,
`send` sends nothing and says `off`. Without `google-services.json` in the key folder, the APK
builds with alerts off and `PhoneAlerts` says so.

**The alert format** (sealed): `{tag, channel, title, text, subtext, open, actions: [{id, label,
input, placeholder}], token}`, three buttons at most, cut to fit Firebase's 4 KB. Postbox's own
format is older and Postbox-shaped; its PHP server sends this one when Postbox moves to the kit.

**Setup per app (once):** Firebase console → Add project (Analytics off) → Add app → Android
with the app id → download `google-services.json` into `~/.<name>-android/` → Project settings →
Service accounts → Generate new private key → put it on the server as one env var, delete the
download → `npm run build:android` and install the new APK.

**Revisit when:** an app ships on iOS (APNs), or Firebase changes its HTTP v1 API or free tier.
