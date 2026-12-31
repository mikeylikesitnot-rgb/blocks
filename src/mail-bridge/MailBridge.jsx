/*
 * <MailBridge>: the whole mail bridge page. Connect Gmail accounts, add mailboxes from any provider
 * (presets fill in the IMAP server; Test connection signs in before saving), see each mailbox's
 * status and recent activity, check one now, pause, edit or delete it, and copy the settings for
 * Gmail's "Send mail as". The server half is mailBridgeRouter (@mn/blocks/server/mail-bridge).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '../Badge.jsx';
import { Button } from '../Button.jsx';
import { CopyButton } from '../CopyButton.jsx';
import { Disclosure } from '../Disclosure.jsx';
import { Field, Input, Select } from '../Inputs.jsx';
import { Panel } from '../Layout.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { Modal, useConfirm, useToast } from '../Overlay.jsx';
import { Banner, EmptyState, SkeletonRows } from '../States.jsx';
import { Ago } from '../time.jsx';
import { PlusIcon } from '../icons.jsx';
import { mailBridgeClient } from './client.js';
import './mail-bridge.css';

const AFTER_LABELS = {
  keep: 'Leave it in the mailbox',
  seen: 'Mark it read',
  move: 'Move it to a folder',
  delete: 'Delete it from the mailbox',
};
const INITIAL_LABELS = { new: 'Only mail that arrives from now on', all: 'Everything in the folder now', days: 'Mail from the last few days' };

const domainOf = (email) => { const i = String(email || '').lastIndexOf('@'); return i < 0 ? '' : String(email).slice(i + 1).toLowerCase(); };
const fillHost = (host, email) => String(host || '').replace('{domain}', domainOf(email) || 'yourdomain.com');
const presetFor = (providers, email) => providers.find((p) => p.domains?.includes(domainOf(email))) || null;

/** The form's starting values: blank for a new mailbox, the account's for an edit. */
export function mailBridgeForm(account, { destinations = [] } = {}) {
  if (account) {
    return {
      name: account.name, provider: account.provider, email: account.email, username: account.username, password: '',
      host: account.host, port: String(account.port), secure: account.secure, folder: account.folder,
      destinationId: account.destinationId ?? '', label: account.label ?? '', afterImport: account.afterImport,
      moveTo: account.moveTo ?? '', initial: account.initial, initialDays: String(account.initialDays ?? 30), neverSpam: !!account.neverSpam,
    };
  }
  return {
    name: '', provider: 'custom', email: '', username: '', password: '', host: '', port: '993', secure: true, folder: 'INBOX',
    destinationId: destinations.length === 1 ? destinations[0].id : '', label: '', afterImport: 'keep', moveTo: '',
    initial: 'new', initialDays: '30', neverSpam: false,
  };
}

function AccountForm({ open, account, data, client, onClose, onSaved }) {
  const toast = useToast();
  const providers = data?.providers || [];
  const destinations = data?.destinations || [];
  const [form, setForm] = useState(() => mailBridgeForm(account, { destinations }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const [advanced, setAdvanced] = useState(false);
  const [providerPicked, setProviderPicked] = useState(!!account);
  const [labelTouched, setLabelTouched] = useState(!!account);

  useEffect(() => {
    if (!open) return;
    setForm(mailBridgeForm(account, { destinations }));
    setErrors({}); setTest(null); setAdvanced(false); setProviderPicked(!!account); setLabelTouched(!!account);
  }, [open, account]); // eslint-disable-line react-hooks/exhaustive-deps

  const preset = providers.find((p) => p.id === form.provider) || null;
  const applyPreset = (f, p) => (p ? { ...f, provider: p.id, host: fillHost(p.imap.host, f.email), port: String(p.imap.port), secure: p.imap.secure } : f);
  const set = (k) => (e) => {
    const v = e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e;
    setTest(null);
    setForm((f) => {
      let next = { ...f, [k]: v };
      if (k === 'email') {
        if (!providerPicked) next = applyPreset(next, presetFor(providers, v));
        else if (preset?.imap.host.includes('{domain}')) next.host = fillHost(preset.imap.host, v);
        if (!labelTouched) next.label = v.trim().toLowerCase();
      }
      if (k === 'provider') next = applyPreset(next, providers.find((p) => p.id === v));
      return next;
    });
    if (k === 'provider') { setProviderPicked(true); if (v === 'custom') setAdvanced(true); }
    if (k === 'label') setLabelTouched(true);
    setErrors((er) => ({ ...er, [k]: undefined }));
  };

  const payload = () => ({ ...form, port: Number(form.port), initialDays: Number(form.initialDays), destinationId: form.destinationId === '' ? null : Number(form.destinationId), ...(account ? { id: account.id } : {}) });

  const runTest = async () => {
    setTesting(true); setTest(null);
    try {
      setTest(await client.testAccount(payload()));
    } catch (err) {
      if (err.errors) { setErrors(err.errors); if (err.errors.host || err.errors.port) setAdvanced(true); }
      setTest({ ok: false, error: err.message });
    } finally { setTesting(false); }
  };

  const save = async (e) => {
    e?.preventDefault();
    setSaving(true);
    try {
      const saved = account ? await client.saveAccount(account.id, payload()) : await client.addAccount(payload());
      toast(account ? 'Mailbox saved' : `Added ${saved.email}. It is checked every few minutes.`);
      onSaved(saved);
    } catch (err) {
      if (err.errors) { setErrors(err.errors); if (err.errors.host || err.errors.port || err.errors.username) setAdvanced(true); }
      else toast.error(err.message);
    } finally { setSaving(false); }
  };

  const showAdvanced = advanced || form.provider === 'custom';
  const whoFields = (
    <>
      <Field label="Email address" htmlFor="mb-email" error={errors.email}>
        <Input id="mb-email" type="email" autoComplete="off" value={form.email} onChange={set('email')} invalid={!!errors.email} placeholder="support@example.com" />
      </Field>
      <Field label="Provider" htmlFor="mb-provider" error={errors.provider} hint={preset && !preset.blocked ? providerHint(preset) : undefined}>
        <Select id="mb-provider" value={form.provider} onChange={set('provider')}>
          {providers.map((p) => <option key={p.id} value={p.id}>{p.name}{p.blocked ? ' (not supported)' : ''}</option>)}
        </Select>
      </Field>
    </>
  );
  const copyFields = (
    <>
      <Field label={preset?.appPassword === 'always' ? 'App password' : 'Password'} htmlFor="mb-password" error={errors.password}
        hint={account ? 'Leave blank to keep the saved password.' : preset?.appPassword === '2fa' ? 'With 2-step sign-in on, use an app password.' : 'Stored encrypted on the server.'}>
        <Input id="mb-password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} invalid={!!errors.password} />
      </Field>
      <Field label="Copy into Gmail account" htmlFor="mb-dest" error={errors.destinationId}>
        <Select id="mb-dest" value={form.destinationId} onChange={set('destinationId')}>
          <option value="">Pick a Gmail account…</option>
          {destinations.map((d) => <option key={d.id} value={d.id}>{d.email}</option>)}
        </Select>
      </Field>
      <Field label="Gmail label" htmlFor="mb-label" error={errors.label} hint="Added to every copied message. Leave blank for none.">
        <Input id="mb-label" value={form.label} onChange={set('label')} invalid={!!errors.label} />
      </Field>
      <Field label="After a message is copied" htmlFor="mb-after" error={errors.moveTo}>
        <Select id="mb-after" value={form.afterImport} onChange={set('afterImport')}>
          {Object.entries(AFTER_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Field>
      {form.afterImport === 'move' && (
        <Field label="Folder to move it to" htmlFor="mb-move" error={errors.moveTo} hint="Created if it doesn't exist. Some hosts want INBOX.Name.">
          <Input id="mb-move" value={form.moveTo} onChange={set('moveTo')} invalid={!!errors.moveTo} placeholder="Copied to Gmail" />
        </Field>
      )}
      {!account && (
        <Field label="On the first check, copy" htmlFor="mb-initial">
          <Select id="mb-initial" value={form.initial} onChange={set('initial')}>
            {Object.entries(INITIAL_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </Field>
      )}
      {!account && form.initial === 'days' && (
        <Field label="Days back" htmlFor="mb-days">
          <Input id="mb-days" type="number" min="1" max="3650" value={form.initialDays} onChange={set('initialDays')} />
        </Field>
      )}
    </>
  );
  return (
    <Modal open={open} onClose={onClose} title={account ? `Edit ${account.name}` : 'Add a mailbox'} subtitle="New mail in this mailbox is copied into Gmail every few minutes."
      footer={(
        <div className="mk-mail-bridge-footer">
          <Button variant="secondary" onClick={runTest} loading={testing} disabled={saving}>Test connection</Button>
          <span className="mk-mail-bridge-grow" />
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} loading={saving}>{account ? 'Save' : 'Add mailbox'}</Button>
        </div>
      )}>
      <form className="mk-mail-bridge-form" onSubmit={save} noValidate>
        {/* One stack, so a blocked provider's banner appearing never remounts the fields (and the Provider select keeps focus). */}
        <div className="mk-form mk-mail-bridge-stack">
          {whoFields}
          {preset?.blocked && <Banner tone="warning" className="mk-mail-bridge-note">{preset.blocked}</Banner>}
          {copyFields}
        </div>
        <label className="mk-mail-bridge-check">
          <input type="checkbox" checked={form.neverSpam} onChange={set('neverSpam')} /> Never send copied mail to Gmail's Spam folder
        </label>

        <Disclosure summary="Server settings" open={showAdvanced} onToggle={setAdvanced}>
          <div className="mk-mail-bridge-advanced">
            <div className="mk-form mk-mail-bridge-stack">
              <Field label="Name" htmlFor="mb-name" hint="Shown in this list. Defaults to the address.">
                <Input id="mb-name" value={form.name} onChange={set('name')} />
              </Field>
              <Field label="Username" htmlFor="mb-user" error={errors.username} hint="Usually the full email address.">
                <Input id="mb-user" autoComplete="off" value={form.username} onChange={set('username')} placeholder={form.email} />
              </Field>
            </div>
            <div className="mk-mail-bridge-row">
              <Field label="IMAP server" htmlFor="mb-host" error={errors.host}>
                <Input id="mb-host" autoComplete="off" value={form.host} onChange={set('host')} invalid={!!errors.host} placeholder="imap.example.com" />
              </Field>
              <Field label="Port" htmlFor="mb-port" error={errors.port}>
                <Input id="mb-port" inputMode="numeric" value={form.port} onChange={set('port')} invalid={!!errors.port} />
              </Field>
            </div>
            <label className="mk-mail-bridge-check">
              <input type="checkbox" checked={!!form.secure} onChange={set('secure')} /> Use SSL/TLS (port 993). Off means STARTTLS.
            </label>
            <Field label="Folder" htmlFor="mb-folder" hint="The folder to copy from.">
              <Input id="mb-folder" value={form.folder} onChange={set('folder')} />
            </Field>
          </div>
        </Disclosure>
        {test && (
          <Banner tone={test.ok ? 'success' : 'danger'}>
            {test.ok ? `Signed in. The folder has ${test.messages} message${test.messages === 1 ? '' : 's'}.` : test.error}
          </Banner>
        )}
      </form>
    </Modal>
  );
}

function providerHint(p) {
  const bits = [];
  if (p.appPassword === 'always') bits.push(`${p.name} needs an app password, not your normal one.`);
  if (p.note) bits.push(p.note);
  return bits.join(' ') || undefined;
}

function SendAs({ account, onClose }) {
  const s = account?.sendAs;
  return (
    <Modal open={!!account} onClose={onClose} title="Reply from this address in Gmail" subtitle={s?.email}>
      {s && (
        <div className="mk-mail-bridge-sendas">
          <p className="mk-mail-bridge-muted">
            In Gmail: Settings → See all settings → Accounts and Import → Send mail as → Add another email address.
            Leave “Treat as an alias” ticked, then enter:
          </p>
          <dl>
            {[['SMTP server', s.server], ['Port', String(s.port)], ['Username', s.username], ['Password', 'the mailbox password (or app password)'], ['Security', s.security === 'SSL' ? 'Secured connection using SSL' : 'Secured connection using TLS']].map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{v}{k !== 'Password' && k !== 'Security' && <CopyButton text={v} label={`Copy ${k.toLowerCase()}`} />}</dd></div>
            ))}
          </dl>
          <p className="mk-mail-bridge-muted">Gmail emails a confirmation code to {s.email}. The bridge copies it into Gmail within a few minutes.</p>
        </div>
      )}
    </Modal>
  );
}

/** Reads ?gmail=connected|error&email=&message= left by the Google sign-in, once. */
function useGmailNotice(search) {
  return useMemo(() => {
    const q = new URLSearchParams(search ?? (typeof window !== 'undefined' ? window.location.search : ''));
    const g = q.get('gmail');
    if (g === 'connected') return { tone: 'success', text: `Connected ${q.get('email') || 'Gmail'}. Add a mailbox to copy into it.` };
    if (g === 'error') return { tone: 'danger', text: q.get('message') || 'Gmail could not be connected.' };
    return null;
  }, [search]);
}

/**
 * Props: client (mailBridgeClient or a fake), apiBase ('/api/mail-bridge'), search (the URL query after the Google
 * sign-in; defaults to window.location.search), intro, refreshMs (30000), className.
 */
export function MailBridge({ client: clientProp, apiBase = '/api/mail-bridge', search, intro, refreshMs = 30_000, className = '' }) {
  const client = useMemo(() => clientProp || mailBridgeClient(apiBase), [clientProp, apiBase]);
  const confirm = useConfirm();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [events, setEvents] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(null); // null | 'new' | account
  const [sendAs, setSendAs] = useState(null);
  const [busy, setBusy] = useState({});
  const notice = useGmailNotice(search);

  const load = useCallback(async () => {
    try {
      const [o, ev] = await Promise.all([client.overview(), client.events({ limit: 30 })]);
      setData(o); setEvents(ev); setLoadError(null);
    } catch (err) { setLoadError(err.message); }
  }, [client]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!refreshMs) return undefined;
    const t = setInterval(load, refreshMs);
    return () => clearInterval(t);
  }, [load, refreshMs]);

  const destEmail = (id) => data?.destinations.find((d) => d.id === id)?.email;
  const providerName = (id) => data?.providers.find((p) => p.id === id)?.name ?? id;

  const runNow = async (a) => {
    setBusy((b) => ({ ...b, [a.id]: true }));
    try {
      const r = await client.runAccount(a.id);
      if (r.error) toast.error(r.error);
      else if (r.busy) toast.info('Already checking this mailbox');
      else toast(r.copied ? `Copied ${r.copied} message${r.copied === 1 ? '' : 's'}${r.pending ? ` (${r.pending} more next time)` : ''}` : 'No new mail');
    } catch (err) { toast.error(err.message); }
    setBusy((b) => ({ ...b, [a.id]: false }));
    load();
  };
  const togglePause = async (a) => {
    try { await client.saveAccount(a.id, { enabled: !a.enabled }); toast(a.enabled ? 'Paused' : 'Resumed'); } catch (err) { toast.error(err.message); }
    load();
  };
  const remove = async (a) => {
    const ok = await confirm({ title: `Delete ${a.name}?`, body: 'The bridge stops copying it and forgets its settings. Mail already in Gmail stays there.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try { await client.removeAccount(a.id); toast('Deleted'); } catch (err) { toast.error(err.message); }
    load();
  };
  const disconnect = async (d) => {
    const ok = await confirm({ title: `Disconnect ${d.email}?`, body: 'The bridge can no longer add mail to it. To fully revoke access, also remove the app at myaccount.google.com/permissions.', confirmLabel: 'Disconnect', danger: true });
    if (!ok) return;
    try { await client.removeDestination(d.id); toast('Disconnected'); } catch (err) { toast.error(err.message); }
    load();
  };

  if (!data && loadError) return <EmptyState variant="error" title="Could not load the mail bridge" body={loadError} onRetry={load} />;
  const accounts = data?.accounts || [];
  const destinations = data?.destinations || [];

  return (
    <div className={`mk-mail-bridge ${className}`.trim()}>
      {intro !== null && (
        <p className="mk-mail-bridge-intro">
          {intro ?? 'Gmail no longer fetches mail from other accounts. The bridge checks each mailbox here every few minutes and adds new mail to Gmail, with the original sender and date.'}
        </p>
      )}
      {notice && <Banner tone={notice.tone}>{notice.text}</Banner>}
      {data && loadError && <Banner tone="danger" onRetry={load}>Could not refresh: {loadError}</Banner>}
      {data && !data.google.configured && (
        <Banner tone="warning">Google sign-in is not set up on the server, so Gmail accounts can't be connected. See the mail bridge setup in the Blocks README.</Banner>
      )}

      <Panel title="Gmail accounts" subtitle="Where copied mail goes."
        actions={<Button size="sm" variant={data && !destinations.length ? 'primary' : 'secondary'} href={client.connectGmailUrl()} disabled={!data?.google.configured}>Connect Gmail</Button>}>
        {!data ? <SkeletonRows rows={1} cols={2} /> : destinations.length === 0 ? (
          <EmptyState compact title="No Gmail account connected" body="Connect the Gmail account that should receive the mail first." />
        ) : (
          <ul className="mk-mail-bridge-list">
            {destinations.map((d) => (
              <li key={d.id} className="mk-mail-bridge-item">
                <div className="mk-mail-bridge-grow">
                  <div className="mk-mail-bridge-title">{d.email}</div>
                  <div className="mk-mail-bridge-muted">{d.inUse ? `${d.inUse} mailbox${d.inUse === 1 ? '' : 'es'} copy here` : 'Nothing copies here yet'}</div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => disconnect(d)}>Disconnect</Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Mailboxes" subtitle="Checked every few minutes."
        actions={<Button size="sm" variant="primary" icon={PlusIcon} onClick={() => setEditing('new')} disabled={!destinations.length}>Add mailbox</Button>}>
        {!data ? <SkeletonRows rows={2} cols={3} /> : accounts.length === 0 ? (
          <EmptyState compact title="No mailboxes yet" body={destinations.length ? 'Add the mailbox whose mail should show up in Gmail.' : 'Connect a Gmail account, then add a mailbox.'} />
        ) : (
          <ul className="mk-mail-bridge-list">
            {accounts.map((a) => (
              <li key={a.id} className="mk-mail-bridge-item">
                <div className="mk-mail-bridge-grow">
                  <div className="mk-mail-bridge-title">
                    {a.name}
                    <Badge tone={a.status.tone} dot>{a.running ? 'Checking…' : a.status.label}</Badge>
                  </div>
                  <div className="mk-mail-bridge-muted">
                    {a.name !== a.email && <>{a.email} · </>}{providerName(a.provider)} → {destEmail(a.destinationId) || 'no Gmail account'}
                  </div>
                  <div className="mk-mail-bridge-muted">
                    {a.lastRunAt ? <Ago value={a.lastRunAt} prefix="Checked " /> : 'Not checked yet'}
                    {' · '}{a.copiedTotal} copied
                  </div>
                  {a.status.detail && <div className="mk-mail-bridge-error">{a.status.detail}</div>}
                </div>
                <div className="mk-mail-bridge-actions">
                  <Button size="sm" variant="soft" onClick={() => runNow(a)} loading={!!busy[a.id]} disabled={!a.enabled}>Check now</Button>
                  <MenuButton label="More" items={[
                    { label: 'Edit', onClick: () => setEditing(a) },
                    { label: 'Reply-from settings for Gmail', onClick: () => setSendAs(a) },
                    { label: a.enabled ? 'Pause' : 'Resume', onClick: () => togglePause(a) },
                    'sep',
                    { label: 'Delete', danger: true, onClick: () => remove(a) },
                  ]} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Recent activity">
        {!data ? <SkeletonRows rows={3} cols={2} /> : events.length === 0 ? (
          <EmptyState compact title="Nothing yet" body="Copied messages and errors show up here." />
        ) : (
          <ul className="mk-mail-bridge-events">
            {events.map((ev) => {
              const acc = accounts.find((a) => a.id === ev.account_id);
              return (
                <li key={ev.id}>
                  <Badge tone={ev.kind === 'error' ? 'danger' : ev.kind === 'copied' ? 'success' : ev.kind === 'skipped' ? 'warning' : 'neutral'}>
                    {{ copied: 'Copied', error: 'Error', skipped: 'Skipped', started: 'Note' }[ev.kind] || ev.kind}
                  </Badge>
                  <span className="mk-mail-bridge-grow mk-mail-bridge-event-text">
                    {ev.kind === 'copied' ? <><strong>{ev.subject || '(no subject)'}</strong>{ev.sender && <span className="mk-mail-bridge-muted"> from {ev.sender}</span>}</> : ev.message}
                    {acc && <span className="mk-mail-bridge-muted"> · {acc.name}</span>}
                  </span>
                  <Ago value={ev.at} className="mk-mail-bridge-muted mk-mail-bridge-when" />
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <AccountForm open={!!editing} account={editing === 'new' ? null : editing} data={data} client={client}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      <SendAs account={sendAs} onClose={() => setSendAs(null)} />
    </div>
  );
}
