/*
 * Mail bridge rules, pure (no Node): provider presets, input cleaning and account status. The
 * server (./mailBridge.js) and the page (src/mail-bridge/) both import this file.
 *
 * Why the bridge exists: Gmail stopped fetching mail from other accounts (POP "Check mail from other
 * accounts" and Gmailify, 2026). The bridge reads a third-party mailbox over IMAP and adds each new
 * message to Gmail with the Gmail API's messages.import, so it lands like delivered mail (Inbox,
 * spam filter, original sender and date) without the SPF/DMARC failures plain forwarding gets.
 * Replies go out through Gmail's own "Send mail as" with the provider's SMTP server (`smtp` below).
 */

/**
 * Providers people actually use. `imap` / `smtp` are {host, port, secure}; secure=false on port 587
 * means STARTTLS. `{domain}` in a host is replaced with the part after @ (cPanel-style hosts).
 * `appPassword` says the provider wants an app password instead of the normal one (with 2-step
 * sign-in on, or always). `blocked` marks providers that no longer allow password sign-in over IMAP.
 */
export const MAIL_PROVIDERS = Object.freeze([
  { id: 'dreamhost', name: 'DreamHost', domains: [], imap: { host: 'imap.dreamhost.com', port: 993, secure: true }, smtp: { host: 'smtp.dreamhost.com', port: 465, secure: true } },
  { id: 'yahoo', name: 'Yahoo Mail', domains: ['yahoo.com', 'ymail.com', 'rocketmail.com', 'yahoo.co.uk', 'yahoo.ca'], imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true }, smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true }, appPassword: 'always', help: 'https://help.yahoo.com/kb/SLN15241.html' },
  { id: 'aol', name: 'AOL Mail', domains: ['aol.com', 'aim.com'], imap: { host: 'imap.aol.com', port: 993, secure: true }, smtp: { host: 'smtp.aol.com', port: 465, secure: true }, appPassword: 'always', help: 'https://help.aol.com/articles/Create-and-manage-app-password' },
  { id: 'icloud', name: 'iCloud Mail', domains: ['icloud.com', 'me.com', 'mac.com'], imap: { host: 'imap.mail.me.com', port: 993, secure: true }, smtp: { host: 'smtp.mail.me.com', port: 587, secure: false }, appPassword: 'always', help: 'https://support.apple.com/en-us/102654' },
  { id: 'zoho', name: 'Zoho Mail', domains: ['zoho.com', 'zohomail.com'], imap: { host: 'imap.zoho.com', port: 993, secure: true }, smtp: { host: 'smtp.zoho.com', port: 465, secure: true }, appPassword: '2fa', note: 'Turn on IMAP access in Zoho Mail settings first. Accounts outside the US use imap.zoho.eu, .in or .com.au.' },
  { id: 'fastmail', name: 'Fastmail', domains: ['fastmail.com', 'fastmail.fm'], imap: { host: 'imap.fastmail.com', port: 993, secure: true }, smtp: { host: 'smtp.fastmail.com', port: 465, secure: true }, appPassword: 'always', help: 'https://www.fastmail.help/hc/en-us/articles/360058752854' },
  { id: 'gmx', name: 'GMX', domains: ['gmx.com', 'gmx.us'], imap: { host: 'imap.gmx.com', port: 993, secure: true }, smtp: { host: 'mail.gmx.com', port: 587, secure: false }, note: 'Turn on POP3/IMAP access in GMX settings first.' },
  { id: 'mailcom', name: 'Mail.com', domains: ['mail.com', 'email.com', 'usa.com'], imap: { host: 'imap.mail.com', port: 993, secure: true }, smtp: { host: 'smtp.mail.com', port: 587, secure: false }, note: 'Turn on POP3/IMAP access in Mail.com settings first.' },
  { id: 'godaddy', name: 'GoDaddy Workspace Email', domains: [], imap: { host: 'imap.secureserver.net', port: 993, secure: true }, smtp: { host: 'smtpout.secureserver.net', port: 465, secure: true }, note: 'For GoDaddy "Professional Email". GoDaddy mailboxes on Microsoft 365 need Microsoft sign-in, which the bridge does not do yet.' },
  { id: 'privateemail', name: 'Namecheap Private Email', domains: [], imap: { host: 'mail.privateemail.com', port: 993, secure: true }, smtp: { host: 'mail.privateemail.com', port: 465, secure: true } },
  { id: 'ionos', name: 'IONOS', domains: [], imap: { host: 'imap.ionos.com', port: 993, secure: true }, smtp: { host: 'smtp.ionos.com', port: 587, secure: false } },
  { id: 'hostinger', name: 'Hostinger', domains: [], imap: { host: 'imap.hostinger.com', port: 993, secure: true }, smtp: { host: 'smtp.hostinger.com', port: 465, secure: true } },
  { id: 'cpanel', name: 'cPanel host (Bluehost, HostGator, SiteGround, A2…)', domains: [], imap: { host: 'mail.{domain}', port: 993, secure: true }, smtp: { host: 'mail.{domain}', port: 465, secure: true }, note: 'Most cPanel hosts use mail.yourdomain.com. If its certificate does not match, use the server name in cPanel → Email Accounts → Connect Devices.' },
  { id: 'comcast', name: 'Xfinity / Comcast', domains: ['comcast.net'], imap: { host: 'imap.comcast.net', port: 993, secure: true }, smtp: { host: 'smtp.comcast.net', port: 587, secure: false }, note: 'Turn on third-party access in Xfinity email security settings first.' },
  { id: 'att', name: 'AT&T Mail', domains: ['att.net', 'sbcglobal.net', 'bellsouth.net', 'pacbell.net'], imap: { host: 'imap.mail.att.net', port: 993, secure: true }, smtp: { host: 'smtp.mail.att.net', port: 465, secure: true }, appPassword: 'always', note: 'AT&T calls the app password a "secure mail key".' },
  { id: 'outlook', name: 'Outlook.com / Hotmail / Microsoft 365', domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'], imap: { host: 'outlook.office365.com', port: 993, secure: true }, smtp: { host: 'smtp-mail.outlook.com', port: 587, secure: false }, blocked: 'Microsoft turned off password sign-in over IMAP; it needs Microsoft sign-in (OAuth), which the bridge does not do yet. Forward Outlook mail to Gmail from Outlook settings instead.' },
  { id: 'proton', name: 'Proton Mail', domains: ['proton.me', 'protonmail.com', 'pm.me'], imap: { host: '127.0.0.1', port: 1143, secure: false }, smtp: { host: '127.0.0.1', port: 1025, secure: false }, blocked: 'Proton only offers IMAP through Proton Mail Bridge on your own computer, which a server cannot reach.' },
  { id: 'custom', name: 'Other (enter the server yourself)', domains: [], imap: { host: '', port: 993, secure: true }, smtp: { host: '', port: 465, secure: true } },
]);

export const AFTER_IMPORT = Object.freeze(['keep', 'seen', 'move', 'delete']);
export const INITIAL_MODES = Object.freeze(['new', 'all', 'days']);
export const MAIL_BRIDGE_LIMITS = Object.freeze({ batch: 200, messageBytes: 35 * 1024 * 1024, nameMax: 80, labelMax: 100, folderMax: 200, daysMax: 3650 });

export const providerById = (id) => MAIL_PROVIDERS.find((p) => p.id === id) || null;

export const domainOf = (email) => {
  const at = String(email || '').lastIndexOf('@');
  return at < 0 ? '' : String(email).slice(at + 1).trim().toLowerCase();
};

/** The preset for an address by its domain (yahoo.com -> Yahoo), or null for custom domains. */
export const providerForEmail = (email) => {
  const d = domainOf(email);
  return (d && MAIL_PROVIDERS.find((p) => p.domains.includes(d))) || null;
};

const fill = (host, email) => String(host || '').replace('{domain}', domainOf(email) || 'yourdomain.com');

/** IMAP and SMTP settings for a provider and address, with {domain} filled in. */
export function serverSettings(providerId, email) {
  const p = providerById(providerId) || providerById('custom');
  return {
    imap: { ...p.imap, host: fill(p.imap.host, email) },
    smtp: { ...p.smtp, host: fill(p.smtp.host, email) },
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const bool = (v, d) => (v === undefined || v === null || v === '' ? d : v === true || v === 1 || v === '1' || v === 'true' || v === 'on');

/**
 * Cleans an account from the form. `existing` is the stored row when editing: a blank password
 * keeps the stored one. Returns {value, errors}; errors maps a field to a message for the form.
 */
export function cleanAccount(input = {}, existing = null) {
  const errors = {};
  const s = (k, max = 300) => String(input[k] ?? existing?.[k] ?? '').trim().slice(0, max);
  const email = s('email').toLowerCase();
  if (!EMAIL.test(email)) errors.email = 'Enter the full email address, like support@example.com';

  const provider = providerById(s('provider', 40)) ? s('provider', 40) : 'custom';
  const preset = providerById(provider);
  if (preset.blocked) errors.provider = preset.blocked;

  const defaults = serverSettings(provider, email).imap;
  const host = (s('host', 253) || defaults.host).toLowerCase();
  if (!HOST.test(host)) errors.host = 'Enter the IMAP server name, like imap.example.com';
  const port = Number(input.port ?? existing?.port ?? defaults.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.port = 'Port is a number from 1 to 65535 (usually 993)';
  const secure = bool(input.secure ?? existing?.secure, port === 993);

  const username = s('username') || email;
  const password = String(input.password ?? '');
  if (!password && !existing?.has_password) errors.password = preset.appPassword ? `Enter the ${preset.name} app password` : 'Enter the mailbox password';

  const name = s('name', MAIL_BRIDGE_LIMITS.nameMax) || email;
  const folder = s('folder', MAIL_BRIDGE_LIMITS.folderMax) || 'INBOX';
  const label = String(input.label ?? existing?.label ?? email).trim().slice(0, MAIL_BRIDGE_LIMITS.labelMax);
  if (/^(inbox|spam|trash|unread|starred|important|sent|draft|chat)$/i.test(label)) errors.label = 'Pick a label name that is not a Gmail system label';

  const destinationId = input.destinationId ?? input.destination_id ?? existing?.destination_id ?? null;
  if (destinationId == null || destinationId === '') errors.destinationId = 'Pick the Gmail account to copy into (connect one first)';

  const afterImport = AFTER_IMPORT.includes(input.afterImport ?? input.after_import) ? (input.afterImport ?? input.after_import) : (existing?.after_import ?? 'keep');
  const moveTo = String(input.moveTo ?? input.move_to ?? existing?.move_to ?? '').trim().slice(0, MAIL_BRIDGE_LIMITS.folderMax);
  if (afterImport === 'move' && !moveTo) errors.moveTo = 'Name the folder to move copied mail to';

  const initial = INITIAL_MODES.includes(input.initial) ? input.initial : (existing?.initial ?? 'new');
  const initialDays = Math.min(MAIL_BRIDGE_LIMITS.daysMax, Math.max(1, Number(input.initialDays ?? input.initial_days ?? existing?.initial_days ?? 30) || 30));

  return {
    errors,
    value: {
      name, provider, email, host, port, secure, username, folder, label,
      ...(password ? { password } : {}),
      destination_id: destinationId == null || destinationId === '' ? null : Number(destinationId),
      add_to_inbox: bool(input.addToInbox ?? input.add_to_inbox ?? existing?.add_to_inbox, true),
      mark_unread: bool(input.markUnread ?? input.mark_unread ?? existing?.mark_unread, true),
      never_spam: bool(input.neverSpam ?? input.never_spam ?? existing?.never_spam, false),
      after_import: afterImport,
      move_to: afterImport === 'move' ? moveTo : null,
      initial,
      initial_days: initialDays,
      enabled: bool(input.enabled ?? existing?.enabled, true),
    },
  };
}

/** Where an account stands, for its badge: Paused, Never checked, Error, Backing off or OK. */
export function accountStatus(a, now = new Date()) {
  if (!a.enabled) return { state: 'paused', label: 'Paused', tone: 'neutral' };
  if (a.last_error && (!a.last_ok_at || a.last_run_at > a.last_ok_at)) {
    const wait = retryAt(a);
    if (wait && wait > now) return { state: 'backoff', label: 'Error — retrying', tone: 'danger', detail: a.last_error };
    return { state: 'error', label: 'Error', tone: 'danger', detail: a.last_error };
  }
  if (!a.last_ok_at) return { state: 'new', label: 'Not checked yet', tone: 'info' };
  return { state: 'ok', label: 'Working', tone: 'success' };
}

/**
 * After repeated failures an account waits before the next timed run: 1, 2, 4… minutes after its
 * last run, up to an hour, so a wrong password doesn't hammer the provider (and get the address
 * locked). A person pressing Check now always runs it.
 */
export function retryAt(a) {
  const fails = Number(a.fail_count || 0);
  if (!fails || !a.last_run_at) return null;
  const minutes = Math.min(60, 2 ** (fails - 1));
  return new Date(new Date(a.last_run_at).getTime() + minutes * 60_000);
}

/** The account as the page sees it: never the password. */
export const publicAccount = (a, now = new Date()) => ({
  id: a.id, name: a.name, provider: a.provider, email: a.email, host: a.host, port: a.port, secure: a.secure,
  username: a.username, folder: a.folder, label: a.label, destinationId: a.destination_id,
  addToInbox: a.add_to_inbox, markUnread: a.mark_unread, neverSpam: a.never_spam,
  afterImport: a.after_import, moveTo: a.move_to, initial: a.initial, initialDays: a.initial_days, enabled: a.enabled,
  lastRunAt: a.last_run_at, lastOkAt: a.last_ok_at, lastError: a.last_error, failCount: a.fail_count,
  copiedTotal: a.copied_total, createdAt: a.created_at, updatedAt: a.updated_at,
  status: accountStatus(a, now),
});

/** Gmail's "Send mail as" settings for an account, to show next to it. */
export function sendAsSettings(a) {
  const { smtp } = serverSettings(a.provider, a.email);
  return { email: a.email, server: smtp.host, port: smtp.port, security: smtp.secure ? 'SSL' : 'TLS', username: a.username || a.email };
}

/** A plain-words reason for an IMAP or Gmail failure. */
export function explainError(err) {
  const m = String(err?.responseText || err?.message || err || '');
  if (/AUTHENTICATIONFAILED|Invalid credentials|authentication failed|LOGIN failed|\[AUTH\]/i.test(m) || err?.authenticationFailed) {
    return 'The mailbox rejected the username or password. Check them, and use an app password if the provider needs one.';
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return 'The IMAP server name was not found. Check the server name.';
  if (/ECONNREFUSED|ETIMEDOUT|timed out|ECONNRESET/i.test(m)) return 'Could not reach the IMAP server. Check the server name and port.';
  if (/certificate|self.signed|CERT_/i.test(m)) return 'The IMAP server\'s certificate does not match its name. Use the server name the host gives for email apps.';
  if (/Mailbox doesn't exist|NONEXISTENT|Unknown Mailbox/i.test(m)) return 'That folder does not exist in the mailbox.';
  if (/invalid_grant/.test(m)) return 'Gmail access was revoked or expired. Connect the Gmail account again.';
  return m.slice(0, 300) || 'Unknown error';
}
