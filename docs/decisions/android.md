# Android app kit

**Choice (2026-12-18, BLK-097):** any web app gets an Android app from one command,
`ops/android-app.mjs setup`. It's a Capacitor app that opens the live site, signed with a key kept
outside the repo and installed outside the Play Store. Promoted from Postbox (webmail WM-078,
WM-111), where it has run since 2026-12-13. Postbox's own reasoning is in
`webmail/docs/decisions/android.md`; this note keeps what applies to every app.

**Why it opens the live site:** the session cookie, CSRF and OAuth callbacks stay same-origin,
so the server needs no change for the app, and every deploy reaches the app without a new APK.
A bundled copy of the site would need cross-origin sessions and token auth. The cost: no
connection, no app. Android's web view then shows its own error page. `android-offline/` is only the
page Capacitor needs to bundle; showing it offline (Capacitor's `server.errorPath`) is untested on a phone.

**Why Capacitor, not a Trusted Web Activity:** a TWA (AutoDealer's "NextGen Staff" today) can't
add native pieces: downloads with the session cookie, the camera in file pickers, push alerts,
share-into-app. Capacitor can, and it keeps one interface to maintain, not a native client too.

**What the kit adds to the web view** (`ops/android/template/`, laid over `npx cap add android`):
- Downloads: server files go to Android's DownloadManager with the session cookie, and only the
  site's own URLs, because the cookie goes with them. Files the page makes (blob:/data: links) are
  read by the page and posted through a web-message port (`window.AppDownloads`) that accepts only
  the site's origin, never a frame. Android 8-9 (Fire tablets) save to the app's own Downloads
  folder, which needs no storage permission.
- Camera: a file input opens one Android picker with the camera app next to Files and Photos.
  The app declares no CAMERA permission, since the camera app takes the photo; declaring it would
  make Android require it. The file provider shares only `cache/camera/`. Postbox shared the
  whole external storage root, which nothing needed.
- Sign-ins survive a quick kill: `MainActivity.onPause` flushes the CookieManager. The web view
  keeps new cookies in memory for about 30 seconds, and a phone that killed the app in that time
  lost the sign-in just made (found on AutoDealer's staff app). Apps set up before v0.113.2 add
  the `onPause` override to their own `MainActivity.java` by hand.
- Test builds (`build --url http://…`): the server goes into `capacitor.config.json` *before*
  `cap sync`, because Capacitor writes the cleartext permission into the Android project during
  sync; set afterwards, an http:// server failed with ERR_CLEARTEXT_NOT_PERMITTED. The config is
  put back and synced again after the build, so the repo is unchanged and release APKs stay
  https-only.
- Back button (`initAndroidApp` in `@mn/blocks/android`): menu, then the top modal, then the
  app's own steps, then `canGoBack`, else the app goes to the background and keeps its place.
- Updates: `@mn/blocks/server/app-release` serves `version.json` and the APK to signed-in people.
  `<AppUpdateBar>` offers Update or Later on open and when the page comes back to the front, at
  most hourly. The update is offered, never forced: Android always asks before installing. The same
  bar offers Reload in a browser tab when the site was deployed since it loaded.

- Shortcuts and widgets (`AppActions`, v0.131.0): the intent `<app id>.DO` with a name reaches the page
  as `onAppAction`. The launcher activity is exported, so any app can send one: a name may open a
  screen, never save, send or delete. A launch from the recent apps list doesn't repeat it.
  The app keeps the last tap until the page says it had it, or a listener that stops early would lose it.
  With the app lock on, a tap reaches the page only once it is unlocked (v0.131.1): the page behind the cover would act on it.
- Camera without a file input (`AppCamera`, `takePhoto`, v0.131.0): a web view opens a file input only
  on a tap inside the page, and a widget tap isn't one. Photos stay in the app's cache until the page
  says it saved them, because Android often closes the app behind the camera; `leftPhoto` hands over
  what was left, for a day. One camera at a time: Capacitor knows only a plugin's last call, so with two
  open the first would answer for the second and delete its photo.
- App lock (`AppLock`, `AppLockSwitch`, v0.131.0): fingerprint, face or the phone's PIN on open and after
  5 minutes away. It hides the web view and the app's picture in the recent apps list. It keeps out
  someone holding the unlocked phone; it doesn't encrypt anything and isn't a second sign-in. Taking the phone's screen lock off (which needs
  its PIN) turns this off too: there is nothing left to ask for.

**Two apps in one repo** (`--dir`, `--out`, `--own-version`, v0.131.0, for Papers next to Project Hub):
the second app's version code counts only commits that touched its folder, else every deploy would
offer its people an update with nothing new in it. `--full-history` keeps the count from going down
at a merge. Don't switch an installed app to it.

**The web side uses the injected bridge, not npm packages:** Capacitor puts `window.Capacitor`
into the page, also for a remote URL, so `@mn/blocks/android` needs no `@capacitor/*` in the
site's bundle and is a no-op in a browser. The Capacitor packages are dev dependencies of the
app, for building the APK only.

**Signing and versions:** the first build makes `~/.<name>-android/` (key, random password,
mode 600), where `<name>` is the app id's last part. Postbox's existing key folder fits that rule, so
Postbox can adopt the kit without a new key. Back the folder up: if it's lost, every phone has
to uninstall before a new build installs. The version code is the commit count, so each build
updates the last one. `build --if-available` skips with a note where Java, the SDK or the key is
missing, so `npm run build` works on any computer and never makes a second key.

**One-time setup per Mac:** `brew install openjdk@21 && brew install --cask android-commandlinetools`, then
`JAVA_HOME=/opt/homebrew/opt/openjdk@21 sdkmanager "platform-tools" "platforms;android-37" "build-tools;36.0.0"`.

**Servers in other languages:** Postbox's server is PHP, so it keeps its own endpoint
(`AppRelease.php`). It reads the same `version.json` and answers the same `{ build, android }`
shape, so `<AppUpdateBar fetchVersion>` works against either.

**Alerts** (Firebase, encrypted per phone, buttons without a session) came in BLK-098:
[push.md](push.md).

**Google sign-in (BLK-100):** Google refuses sign-in inside a web view, so in the app LoginPage's
"Continue with Google" opens a Chrome tab (`@capacitor/browser`) and Chrome comes back to
`<app id>://login` with a ticket. The server rules are in [auth.md](auth.md). The app shows its
own fixed words for a failed return, never text from the link, since any page can open it.
Connecting mailboxes or other Google accounts stays on the website.

**Android's account picker (BLK-143, v0.136.0):** with a Google client in the config, "Continue with Google" opens the phone's own
account sheet instead of Chrome. Off until set, and Chrome stays the way in when the phone or Google can't do it. Google reports an
app it doesn't know as "cancelled" with `[16]`, so that one goes to Chrome too. Setup: README, "The account picker".

**More than one site in an app** (`server.allowNavigation`, exact host names): those sites get the app's bridge and downloads too, so
list only your own. They must also not be able to reach each other through the app: Capacitor's `CapacitorHttp` sends the web view's
cookies to any address, with no CORS and no `Origin`. So setup writes `"disabled": true` for `CapacitorHttp` and `CapacitorCookies`, and
`MainActivity` refuses Capacitor's own `/_capacitor_…` file routes; `android.resolveServiceWorkerRequests: false` keeps a service worker from going around that. An app set up before v0.136.0 adds all three before it lists a second site.
A download goes only to the site whose page asked for it.

**Share into the app (BLK-100, new; Postbox WM-080 never shipped it):** the app is a share target
for any file and for text. `AppShare.java` copies a share into the app's cache (10 files, 25 MB in
all, text cut at 100,000 characters; the rest is counted as `left`) and the page gets one
`onShared` event with real `File` objects. Only `content://` links from other apps are read: a
`file://` link, or one into this app's own provider, would let another app make this app hand its
own private files to the page. Files cross to the page in 512 KB pieces, so a big share never sits in memory twice
at once. Copies are deleted once a listener has had them (a screen that unmounts first leaves the
share for the next one), or when the app next starts; a newer share replaces one never taken.
Reopening the app from Recents doesn't replay the old share or the old sign-in link. The kit uploads
nothing; each app decides what a share does. An app that doesn't use it runs `setup --no-share`,
which leaves it out of Android's share sheet.

**Apps set up before v0.99.0** add these by hand: `npm install -D @capacitor/browser`, copy
`AppShare.java` and the three new intent filters from `ops/android/template`, register the
plugin in MainActivity as the template does, then `npx cap sync android`.

App-specific native code goes in the app's own `android/` folder. setup runs once and never
rewrites an existing project.

**Revisit if:** an app needs Play Store distribution (Play signing, an AAB), or must work with
no connection (then bundle the frontend).
