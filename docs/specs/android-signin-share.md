# Android Google sign-in and share-in (BLK-100, v0.99.0)

Status: approved 2026-12-18 ("ship it"). Kit story 3 after BLK-097 (app kit) and BLK-098 (alerts).

**Story:** as the owner, I want Google sign-in and share-in to work in any app made with the Android
kit, since Google refuses sign-in inside an app and other apps can't hand files to mine.

## Acceptance criteria
1. **The login page in the Android app** shows "Continue with Google". It opens Google in a Chrome tab,
   and after picking the account you are back in the app, signed in. A browser is unchanged.
2. **The return ticket** lasts two minutes, works once, and only in the app that started the sign-in.
   Google proves who you are, not that you may get in: the same rule as today.
3. **A failed or cancelled sign-in** shows a fixed message on the login page; text from the return
   link is never shown.
4. **Sharing into the app:** photos, files or text shared from another app arrive as one event
   (`onShared(cb)`) with real `File` objects, text and subject, whether the app was closed or open.
   The kit uploads or sends nothing.
5. **Limits:** at most 10 files and 25 MB in all; the rest is counted (`left`). File names are cleaned.
6. **Setup:** a new app gets all of it from `ops/android-app.mjs setup`; older apps get the steps in
   the README and docs/decisions/android.md.

## Plan (as built)
- `server/appSignIn.js`, mounted by `createAuth` when `google: { clientId, clientSecret, app: { scheme, redirectUri } }`:
  `POST /google/app/start`, `GET /google/app/callback`, `POST /google/app/redeem`; `/config` says `googleApp`.
- Template: `@capacitor/browser` added to the packages; manifest `<app id>://login` and SEND / SEND_MULTIPLE
  filters; `AppShare.java` plugin, registered in MainActivity.
- `@mn/blocks/android`: `startAppGoogleSignIn`, `finishAppSignIn`, `initAppSignIn` (wired by
  `initAndroidApp`, option `authBase`, `signIn: false` to leave it out), `parseAppReturn`,
  `APP_SIGNIN_EVENT`, `onShared`, `SHARE_LIMITS`. LoginPage switches its Google button in the app.
- Docs: auth.md (new rules, nothing weakened), android.md; demo: Shared into the app panel.

## Review fixes (fresh-eyes review)
A share is deleted only after a listener had it; files read in 512 KB pieces; Recents doesn't replay a
share or a sign-in link; a recreated activity can't wipe a share mid-copy; invisible format characters
leave file names; closing the tab says cancelled; the callback's rate limit still returns to the app; the
scheme must be lowercase; `setup --no-share`. Not done: one shared Google token-exchange helper for
auth, push and the mail bridge (a refactor across three modules).

## Not doing
Verified App Links; connecting Gmail/Outlook in the app; moving Postbox or AutoDealer onto the kit
(adoption story); iOS.

## Open questions (defaults taken)
- Accepted share types: any file plus text; each app filters.
- What a share does: the kit only hands it over; each app's screen uses it.
