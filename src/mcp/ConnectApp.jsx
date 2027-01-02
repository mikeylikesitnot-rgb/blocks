/*
 * <ConnectApp>: the page an app like claude.ai sends someone to, to let it use this app as them (mcpOAuth's consent).
 * Render it at mcpOAuth's consentPath (default /connect). It shows what is asking, where it will send them back, the
 * account, and read vs read & write; Allow or Deny, and the server answers with where the browser goes next.
 */
import { useEffect, useState } from 'react';
import { Button } from '../Button.jsx';
import { Panel } from '../Layout.jsx';
import { Banner, EmptyState, Skeleton } from '../States.jsx';
import { cx } from '../cx.js';
import './mcp.css';

const requestFromPage = () => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('request') || '');
const go = (url) => window.location.assign(url);
// The server's no-framing headers only hold when its router is mounted before the app's static files; this is the page's own check.
const framed = () => typeof window !== 'undefined' && window.top !== window.self;

/**
 * api: mcpClient() (or a fake with consentInfo, answerConsent). loginHref: where to sign in when there's no session;
 * come back to this same address afterwards. appName: this app's name ("Use Acme as you?").
 */
export function ConnectApp({ api, loginHref, appName = 'this app', request = requestFromPage(), onRedirect = go, className }) {
  const [state, setState] = useState(() => (framed()
    ? { status: 'error', message: 'This page can’t be shown inside another page. Open it in its own tab.' }
    : request ? { status: 'loading' } : { status: 'error', message: 'This page is opened by an app asking to connect. Start from that app.' }));
  const [scope, setScope] = useState('read');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!request || framed()) return;
    api.consentInfo(request).then(
      (info) => { setState({ status: 'ready', info }); setScope(info.scope); },
      (err) => setState(err.status === 401 ? { status: 'signin' } : { status: 'error', message: err.message }),
    );
  }, [api, request]);

  const answer = async (approve) => {
    setBusy(true);
    try {
      const { redirect } = await api.answerConsent({ request, approve, scope });
      onRedirect(redirect);
    } catch (err) {
      setState({ status: 'error', message: err.message });
      setBusy(false);
    }
  };

  const body = () => {
    if (state.status === 'loading') return <div role="status" aria-label="Loading"><Skeleton style={{ height: 20, width: '70%' }} /><Skeleton style={{ height: 14, marginTop: 12 }} /><Skeleton style={{ height: 14, marginTop: 8, width: '85%' }} /></div>;
    if (state.status === 'error') return <EmptyState variant="error" title="Can’t connect" body={state.message} compact />;
    if (state.status === 'signin') {
      return (
        <EmptyState title="Sign in first" body="Sign in, then come back to this page to finish connecting." compact
          action={<Button href={loginHref}>Sign in</Button>} />
      );
    }
    const { info } = state;
    const who = info.account.name && info.account.email ? `${info.account.name} (${info.account.email})` : info.account.email || info.account.name;
    return (
      <>
        <h1 className="mk-mcp-consent-title">Allow {info.clientName} to use {appName} as you?</h1>
        <p className="mk-mcp-consent-text">
          It will act as <strong>{who}</strong>, seeing what you can see, and then send you back to <strong>{info.redirectHost}</strong>.
        </p>
        <fieldset className="mk-mcp-scopes">
          <legend>Access</legend>
          {[['read', 'Read only', 'Look things up. It can’t change anything.'], ['write', 'Read & write', 'Also make changes you could make yourself.']].map(([value, label, hint]) => (
            <label key={value} className={cx('mk-mcp-scope', scope === value && 'mk-mcp-scope-on')}>
              <input type="radio" name="mk-mcp-scope" value={value} checked={scope === value} onChange={() => setScope(value)} />
              <span><strong>{label}</strong><span className="mk-mcp-scope-hint">{hint}</span></span>
            </label>
          ))}
        </fieldset>
        {scope === 'write' && <Banner tone="warning">Read &amp; write lets {info.clientName} change your data. Pick it only if you asked it to.</Banner>}
        <p className="mk-mcp-consent-text mk-mcp-muted">Disconnect it any time under API tokens in your settings.</p>
        <div className="mk-mcp-consent-actions">
          <Button loading={busy} disabled={busy} onClick={() => answer(true)}>Allow</Button>
          <Button variant="secondary" disabled={busy} onClick={() => answer(false)}>Deny</Button>
        </div>
      </>
    );
  };

  return <Panel as="main" className={cx('mk-mcp-consent', className)}>{body()}</Panel>;
}
