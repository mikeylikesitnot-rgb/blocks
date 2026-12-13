/*
 * A fake mailBridgeClient for the demo and the UI tests: everything in memory, with the real pure rules
 * (server/mailBridgeRules.js: presets, form cleaning, status, send-as settings). "Check now" pretends
 * new mail arrived; a mailbox whose password is "wrong" fails like a real one.
 */
import { MAIL_PROVIDERS, cleanAccount, publicAccount, sendAsSettings } from '../server/mailBridgeRules.js';

export function fakeMailBridgeClient({ now = () => new Date('2026-12-12T15:00:00Z'), delay = 0, google = true, empty = false } = {}) {
  let seq = 10;
  const at = (minAgo) => new Date(now().getTime() - minAgo * 60_000).toISOString();
  const db = {
    destinations: empty ? [] : [{ id: 1, email: 'dfwtechies@gmail.com', created_at: at(60 * 24 * 3) }],
    accounts: empty ? [] : [
      {
        id: 2, name: 'support@dfwtechies.com', provider: 'dreamhost', email: 'support@dfwtechies.com', host: 'imap.dreamhost.com', port: 993, secure: true,
        username: 'support@dfwtechies.com', password: 'secret', has_password: true, folder: 'INBOX', label: 'support@dfwtechies.com', destination_id: 1,
        add_to_inbox: true, mark_unread: true, never_spam: false, after_import: 'keep', move_to: null, initial: 'new', initial_days: 30, enabled: true,
        last_run_at: at(3), last_ok_at: at(3), last_error: null, fail_count: 0, copied_total: 42, created_at: at(60 * 24 * 3), updated_at: at(60),
      },
      {
        id: 3, name: 'Billing (Yahoo)', provider: 'yahoo', email: 'dfwbilling@yahoo.com', host: 'imap.mail.yahoo.com', port: 993, secure: true,
        username: 'dfwbilling@yahoo.com', password: 'wrong', has_password: true, folder: 'INBOX', label: 'billing', destination_id: 1,
        add_to_inbox: true, mark_unread: true, never_spam: false, after_import: 'seen', move_to: null, initial: 'new', initial_days: 30, enabled: true,
        last_run_at: at(1), last_ok_at: at(60 * 5), last_error: 'The mailbox rejected the username or password. Check them, and use an app password if the provider needs one.',
        fail_count: 4, copied_total: 7, created_at: at(60 * 24 * 2), updated_at: at(1),
      },
    ],
    events: empty ? [] : [
      { id: 1, account_id: 2, at: at(40), kind: 'copied', subject: 'Quote request for 3 laptops', sender: 'Dana Ortiz <dana@example.com>' },
      { id: 2, account_id: 2, at: at(25), kind: 'copied', subject: 'Re: Printer still offline', sender: 'Lee <lee@example.org>' },
      { id: 3, account_id: 3, at: at(1), kind: 'error', message: 'The mailbox rejected the username or password. Check them, and use an app password if the provider needs one.' },
    ],
  };
  const wait = () => (delay ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  const fail = (status, message, errors) => { throw Object.assign(new Error(message), { status, errors }); };
  const account = (id) => db.accounts.find((a) => a.id === Number(id)) || fail(404, 'Mailbox not found');
  const subjects = ['Invoice #1042', 'New client intake form', 'Your domain renews in 30 days', 'Wi-Fi keeps dropping', 'Meeting Thursday?'];

  return {
    db,
    async overview() {
      await wait();
      return {
        providers: MAIL_PROVIDERS,
        accounts: db.accounts.map((a) => ({ ...publicAccount(a, now()), running: false, sendAs: sendAsSettings(a) })),
        destinations: db.destinations.map((d) => ({ id: d.id, email: d.email, createdAt: d.created_at, inUse: db.accounts.filter((a) => a.destination_id === d.id).length })),
        google: { configured: google },
        running: true,
        everyMs: 300_000,
      };
    },
    async events({ accountId, limit = 30 } = {}) {
      await wait();
      return db.events.filter((e) => !accountId || e.account_id === accountId).sort((a, b) => b.id - a.id).slice(0, limit);
    },
    async addAccount(input) {
      await wait();
      const { value, errors } = cleanAccount(input);
      if (Object.keys(errors).length) fail(400, 'Check the highlighted fields', errors);
      const row = { ...value, id: ++seq, has_password: true, last_run_at: null, last_ok_at: null, last_error: null, fail_count: 0, copied_total: 0, created_at: now().toISOString(), updated_at: now().toISOString() };
      db.accounts.push(row);
      return publicAccount(row, now());
    },
    async saveAccount(id, input) {
      await wait();
      const a = account(id);
      const { value, errors } = cleanAccount(input, a);
      if (Object.keys(errors).length) fail(400, 'Check the highlighted fields', errors);
      Object.assign(a, value, value.enabled && !a.enabled ? { fail_count: 0, last_error: null } : {});
      return publicAccount(a, now());
    },
    async removeAccount(id) { await wait(); account(id); db.accounts = db.accounts.filter((a) => a.id !== Number(id)); db.events = db.events.filter((e) => e.account_id !== Number(id)); return { ok: true }; },
    async testAccount(input) {
      await wait();
      const existing = input.id ? account(input.id) : null;
      const { errors } = cleanAccount({ destinationId: 0, ...input }, existing);
      delete errors.destinationId; delete errors.label; delete errors.moveTo;
      if (Object.keys(errors).length) fail(400, 'Check the highlighted fields', errors);
      const pw = input.password || existing?.password;
      return pw === 'wrong' ? { ok: false, error: 'The mailbox rejected the username or password. Check them, and use an app password if the provider needs one.' } : { ok: true, messages: 128 };
    },
    async runAccount(id) {
      await wait();
      const a = account(id);
      a.last_run_at = now().toISOString();
      if (a.password === 'wrong') {
        a.fail_count += 1;
        a.last_error = 'The mailbox rejected the username or password. Check them, and use an app password if the provider needs one.';
        db.events.push({ id: ++seq, account_id: a.id, at: now().toISOString(), kind: 'error', message: a.last_error });
        return { copied: 0, skipped: 0, pending: 0, error: a.last_error };
      }
      const n = (seq % 3);
      for (let i = 0; i < n; i++) db.events.push({ id: ++seq, account_id: a.id, at: now().toISOString(), kind: 'copied', subject: subjects[seq % subjects.length], sender: 'Customer <someone@example.com>' });
      Object.assign(a, { last_ok_at: now().toISOString(), last_error: null, fail_count: 0, copied_total: a.copied_total + n });
      return { copied: n, skipped: 0, pending: 0 };
    },
    async removeDestination(id) {
      await wait();
      const using = db.accounts.filter((a) => a.destination_id === Number(id)).length;
      if (using) fail(409, `${using} mailbox${using > 1 ? 'es copy' : ' copies'} into it. Move or delete ${using > 1 ? 'them' : 'it'} first.`);
      db.destinations = db.destinations.filter((d) => d.id !== Number(id));
      return { ok: true };
    },
    connectGmailUrl: () => '#connect-gmail',
  };
}
