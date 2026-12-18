# BLK-098 Android alerts (story 2 of 3)

Approved 2026-12-18 ("ship it"). Decision: [../decisions/push.md](../decisions/push.md).

## Story

As the owner, I want any app made with the Android kit to alert the phone even when the app is
closed, with buttons on the alert, so AutoDealer (leads), Postbox and future apps get alerts
without rebuilding Postbox's code.

## Acceptance criteria

1. Alerts in the app: the template gains Postbox's alert code made generic (Firebase wakes the app,
   tapping opens what the alert is about, the buttons come from the alert, notification types per
   app each with a sound). Without `google-services.json` the app builds and says alerts aren't set up.
2. Page side (`@mn/blocks/android`): `enableAlerts`, `disableAlerts`, `refreshAlerts` (a new
   Firebase token is sent), `onAlertOpened`, and `<PhoneAlerts>` (on/off, Android's permission once,
   a switch per type, Change sounds). Signing out switches alerts off.
3. Phones on the server (`@mn/blocks/server/push`): `pushRouter` signs a phone up, lists, changes
   choices and removes, for signed-in people; Postgres, SQLite and memory stores; token and key encrypted.
4. Sending: `sendAlert` seals with each phone's key (Firebase sees only ciphertext), fits 4 KB,
   Firebase HTTP v1 with the service account (sign-in with `node:crypto`), once per phone per item,
   skips phones whose choices say no, drops uninstalled phones.
5. Buttons: an action token naming one phone, person and item, 24 hours, posted to `POST /action`
   with no session, which calls the app's `onAction`; a typed answer once; removing the phone ends
   it; the alert shows Sent or "didn't work: why" and keeps its buttons when it fails.
6. Tests: seal round trip in the Java format, router, sender with a fake Firebase, token rules,
   PhoneAlerts, template.

## Built as

- `sendAlert` is `pushSender({...}).send(userId, alert, {key, data, filter})`.
- Template: `AppAlerts.java` (plugin), `AlertService.java`, `AlertActions.java`, `AlertStore.java`,
  `res/drawable/ic_stat_alert.xml`; MainActivity registers the plugin and passes taps.
- Checked: the template compiles into a signed APK with Capacitor 9 and Firebase; pgPushStore
  against Postgres 16 (`test/push-pg.test.js`, gated on PUSH_PG_URL).

## Not doing

iPhone and web push; rules for what alerts (each app calls `send`); Postbox's PHP server and
AutoDealer adopting the kit (their own repos).
