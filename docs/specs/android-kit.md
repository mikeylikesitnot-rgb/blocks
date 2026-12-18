# BLK-097 Android app kit (story 1 of 3)

Approved 2026-12-18 ("ship it"). Decision: [../decisions/android.md](../decisions/android.md).

## Story

As the owner, I want one command that gives any of my web apps a sideloaded Android app that opens
its live site, so I don't rebuild Postbox's setup for each app.

## Acceptance criteria

1. `ops/android-app.mjs setup --id --name --url` makes `capacitor.config.json` and `android/` from a
   template (Postbox's names replaced) and refuses to overwrite an existing project.
2. `ops/android-app.mjs build` makes a signed `dist/app/<name>.apk` and `version.json`: version code = commit
   count, key in `~/.<name>-android/`, `--if-available` skips with a note without Java, the SDK or the key.
3. Downloads (also blob: files, only from the site), the camera in file pickers without a camera
   permission, and links to other sites opening in Chrome. This is Postbox's Java made generic.
4. `@mn/blocks/android`: `isNativeApp`, `installedApp`, and the back button with the app's own steps
   (`initAndroidApp`, `backStep`).
5. Update check: `@mn/blocks/server/app-release` serves the version and the APK to signed-in people and refuses
   a half-copied one; `<AppUpdateBar>` offers Update or Later on open and when the app comes back, at most hourly.
6. Tests for the template replacement, the back-button order, the router and the update bar.

## Built as

- `ops/android-app.mjs` (setup, build, install) and `ops/android/template/`, not separate
  setup/build files: one ops entry, the same place as the other app scripts.
- Story 1 has no push code (story 2) and no sign-in return link (story 3). The template keeps
  Capacitor's stock google-services block, which does nothing without the file.
- The web side uses the `window.Capacitor` bridge, so no new peer dependencies.
- The file provider shares only `cache/camera/` (Postbox shared all external storage).

## Not doing

AutoDealer's switch from its TWA and Postbox's move onto the kit (their own repos), Play Store
or iPhone builds, and PHP server code (Postbox keeps AppRelease.php, which has the same shape).
