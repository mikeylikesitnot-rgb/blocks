# Error reports

`@mn/blocks/errors` (page) and `@mn/blocks/server/errors` (server), BLK-145. Before this, an app that broke in
someone's browser told nobody.

- **Kept in the app's own database, not Sentry.** Reports can hold customer data, the apps are small, and there is
  no monthly bill or outside account. If an app outgrows this, `createErrorReports` is the one place to swap.
- **The same error is one row with a count.** "Same" is the app, page or server, the message with its numbers and
  ids removed, and the first stack line that is the app's own, without line numbers or build hashes. So a new
  build doesn't make an old error new.
- **One alert per error, not per report:** when it is first seen, and when a resolved one comes back. At most 10 an
  hour each for pages and the server, because a bad deploy, or a stranger posting junk, must not flood a phone or use up the
  server's alerts. One that didn't fit alerts the next time it happens.
- **Anyone may send a report** (the sign-in page can break too), so it is rate limited, 32 KB at most, and at most
  1,000 errors are kept. Over that, page errors seen once go first. The list needs the app's own admin check:
  without `admin`, it doesn't exist.
- **Cleaned before saving:** `?query` and `#hash` come off addresses; emails, tokens and long keys are blanked. This
  is pattern matching, so it is a safety net. Don't put customer data in error messages.
- **Reporting never breaks anything.** A report that can't be sent or saved is dropped, and the failed request waits for it
  two seconds at most.
- Stack traces are from the built files. Source maps are not read; the build id says which commit to look at.
