/*
 * <ApiTokensCard>: make, list and revoke API tokens, and connect Claude. The server half is apiTokens
 * (@mn/blocks/server/mcp). The plain token shows once, right after it is made.
 */
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../Badge.jsx';
import { Button } from '../Button.jsx';
import { CopyButton } from '../CopyButton.jsx';
import { Field, Input, Select } from '../Inputs.jsx';
import { Panel } from '../Layout.jsx';
import { useConfirm, useToast } from '../Overlay.jsx';
import { Banner, EmptyState, SkeletonRows } from '../States.jsx';
import { Ago } from '../time.jsx';
import { cx } from '../cx.js';
import './mcp.css';

const DAY = 86400000;
// A live token nobody has used in this long is probably safe to revoke.
const IDLE_DAYS = 30;
const SCOPE_LABEL = { read: 'Read only', write: 'Read & write' };
const scopeLabel = (s) => SCOPE_LABEL[s] ?? s;
const lifetimeLabel = (d) => (d == null ? 'Never expires' : d === 365 ? '1 year' : `${d} days`);

/** Revoked, Expired, Unused (no use in 30 days) or Active. */
export function tokenStatus(t, now = Date.now()) {
  if (t.revokedAt) return { label: 'Revoked', tone: 'neutral', dead: true };
  if (t.expiresAt && new Date(t.expiresAt).getTime() <= now) return { label: 'Expired', tone: 'neutral', dead: true };
  if (now - new Date(t.lastUsedAt || t.createdAt).getTime() > IDLE_DAYS * DAY) return { label: 'Unused', tone: 'warning', idle: true };
  return { label: 'Active', tone: 'success' };
}

function TokenRow({ t, showOwner, onRevoke }) {
  const status = tokenStatus(t);
  const where = t.lastUsedLocation || t.lastUsedIp;
  return (
    <li className={cx('mk-mcp-token', status.dead && 'mk-mcp-token-dead')}>
      <div className="mk-mcp-token-main">
        <div className="mk-mcp-token-name">
          <span>{t.name}</span>
          {t.oauth
            ? <Badge tone="info" title="Connected through the app's sign-in, not a pasted token">Connected app</Badge>
            : <code className="mk-mcp-prefix">{t.prefix}…</code>}
          <Badge tone={status.tone} title={status.idle ? `Not used in over ${IDLE_DAYS} days: revoke it if nothing needs it` : undefined}>{status.label}</Badge>
        </div>
        <div className="mk-mcp-token-meta">
          <span>{scopeLabel(t.scope)}</span>
          {showOwner && <span>{t.owner ?? '(deleted account)'}</span>}
          <span>Last used {t.lastUsedAt ? <Ago value={t.lastUsedAt} maxDays={60} /> : 'never'}{where && <span title={t.lastUsedIp ?? undefined}> · {where}</span>}</span>
          <span title={t.oauth ? 'Pushed back a month every time the app uses it' : undefined}>
            {t.expiresAt ? <>Expires <time dateTime={t.expiresAt}>{new Date(t.expiresAt).toLocaleDateString()}</time></> : 'Never expires'}
          </span>
        </div>
      </div>
      {!status.dead && <Button variant="soft-danger" size="sm" onClick={() => onRevoke(t)}>Revoke</Button>}
    </li>
  );
}

/**
 * api: mcpClient() (or a fake with list, create, revoke). mcpUrl: the /mcp address people paste into Claude.
 * serverName: what `claude mcp add` calls it.
 */
export function ApiTokensCard({ api, mcpUrl = typeof window === 'undefined' ? '/mcp' : `${window.location.origin}/mcp`, serverName = 'app', title = 'API tokens & Claude', className }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [data, setData] = useState({ status: 'loading' });
  const [form, setForm] = useState({ name: '', scope: 'read', days: null });
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(null);

  const load = useCallback(() => api.list().then(
    (d) => { setData({ status: 'ready', ...d }); setForm((f) => (f.days === null ? { ...f, days: String(d.defaultDays) } : f)); },
    (error) => setData((old) => ({ ...old, status: old.tokens ? 'stale' : 'error', error })),
  ), [api]);
  useEffect(() => { load(); }, [load]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const made = await api.create({ name: form.name, scope: form.scope, days: form.days === 'never' ? null : Number(form.days) });
      setFresh(made);
      setForm((f) => ({ ...f, name: '' }));
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (t) => {
    const ok = await confirm({ title: `Revoke “${t.name}”?`, body: 'Anything using it stops working on its next request. This can’t be undone.', confirmLabel: 'Revoke', danger: true });
    if (!ok) return;
    try {
      await api.revoke(t.id);
      toast(`Revoked “${t.name}”`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const tokens = data.tokens ?? [];
  const showOwner = new Set(tokens.map((t) => t.userId)).size > 1;
  const command = `claude mcp add --transport http ${serverName} ${mcpUrl} --header "Authorization: Bearer <token>"`;

  return (
    <Panel title={title} subtitle="A token lets a script or Claude act as you. Read tokens only look; read & write tokens can change things too." className={cx('mk-mcp-card', className)}>
      <div className="mk-mcp-how">
        <p><strong>Claude (web, desktop, phone):</strong> Settings → Connectors → Add custom connector, and paste this address. Claude sends you here to sign in and choose the access; no token to copy.</p>
        <div className="mk-mcp-line"><code>{mcpUrl}</code><CopyButton text={mcpUrl} label="Copy MCP address" toast="Copied" /></div>
        <p><strong>Claude Code:</strong> make a token below, then run</p>
        <div className="mk-mcp-line"><code>{command}</code><CopyButton text={command} label="Copy command" toast="Copied" /></div>
      </div>

      {fresh && (
        <Banner tone="success" className="mk-mcp-fresh">
          <p><strong>Copy “{fresh.name}” now.</strong> It won’t be shown again.</p>
          <div className="mk-mcp-line"><code>{fresh.token}</code><CopyButton text={fresh.token} label="Copy token" toast="Token copied" /></div>
          <Button variant="secondary" size="sm" onClick={() => setFresh(null)}>Done</Button>
        </Banner>
      )}

      {data.scopes && (
        <form className="mk-mcp-form" onSubmit={create}>
          <Field label="Name" className="mk-mcp-grow">
            <Input value={form.name} maxLength={100} required placeholder="Claude on my laptop" onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </Field>
          <Field label="Access">
            <Select value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))}>
              {data.scopes.map((s) => <option key={s} value={s}>{scopeLabel(s)}</option>)}
            </Select>
          </Field>
          <Field label="Expires">
            <Select value={form.days ?? ''} onChange={(e) => setForm((f) => ({ ...f, days: e.target.value }))}>
              {data.lifetimes.map((d) => <option key={d ?? 'never'} value={d ?? 'never'}>{lifetimeLabel(d)}</option>)}
            </Select>
          </Field>
          <Button type="submit" loading={busy} disabled={busy || !form.name.trim()}>Create token</Button>
        </form>
      )}

      {data.status === 'loading' && <SkeletonRows rows={3} cols={3} label="Loading tokens" />}
      {data.status === 'error' && <EmptyState variant="error" title="Couldn’t load your tokens" body={data.error.message} onRetry={load} compact />}
      {data.status === 'stale' && <Banner onRetry={load}>Couldn’t refresh the list: {data.error.message}</Banner>}
      {data.tokens && tokens.length === 0 && (
        <EmptyState title="No tokens yet" body="Make one above, or connect Claude. Each is listed here with when and where it was last used." compact />
      )}
      {tokens.length > 0 && (
        <ul className="mk-mcp-tokens" aria-label="API tokens">
          {tokens.map((t) => <TokenRow key={t.id} t={t} showOwner={showOwner} onRevoke={revoke} />)}
        </ul>
      )}
    </Panel>
  );
}
