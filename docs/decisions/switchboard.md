# Switchboard client

Switchboard (its own repo) holds the email, Slack, ntfy, Twilio and push logins. `server/switchboard.js` is how an
app talks to it. The app keeps one address and one token.

- **The queue is in the app, not only in Switchboard.** Switchboard being away must not lose a message, so what it
  can't take waits in the app's own database and retries for 24 hours. A second queue inside Switchboard covers the
  other half: Switchboard is up, but Gmail or Twilio isn't.
- **One key per message, on every try.** Switchboard answers a repeated key with the first result, so a try whose
  answer got lost can't send twice.
- **Waiting messages are encrypted** with the app's own secret: they hold customer names and contract PDFs.
- **`mailer().send()` never queues and `sendQuietly()` may.** That is the same line `createMailer` draws: `send` is for
  someone waiting (a sign-in code that arrives an hour late is useless), `sendQuietly` for alerts and receipts.
- **401 is retried, 403 isn't.** A refused token usually means it is being replaced; "not allowed" won't fix itself.
- **Push stays end-to-end.** Phones and their keys stay in the app; `pushSender({ deliver: sb.androidPush })` hands
  Switchboard an alert that is already sealed.
