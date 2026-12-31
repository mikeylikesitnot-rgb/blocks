import { useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { cx } from './cx.js';
import { Badge } from './Badge.jsx';
import { Button } from './Button.jsx';
import { copyText } from './CopyButton.jsx';
import { Field, Input } from './Inputs.jsx';
import { Banner, EmptyState, Skeleton } from './States.jsx';
import { qrPath } from './qr.js';
import { authPost, SessionCtx } from './session.js';

/*
 * The second sign-in step (createAuth's secondStep): LoginPage shows CodeStep and SetupStep by itself;
 * an app's settings page mounts <SecondStepSettings />. The pieces only show and collect.
 */

/** A QR code as an SVG, drawn in the page (nothing is sent anywhere). Always dark on white, so phones read it in dark mode too. */
export function QrCode({ text, size = 200, label = 'QR code', className }) {
  const { size: n, d } = useMemo(() => qrPath(text), [text]);
  return (
    <svg className={cx('mk-qr', className)} width={size} height={size} viewBox={`-4 -4 ${n + 8} ${n + 8}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x="-4" y="-4" width={n + 8} height={n + 8} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** One code box. mode: 'app' (6 digits), 'recovery' or 'either'. */
function CodeInput({ mode = 'app', value, onChange, ...rest }) {
  return (
    <Input
      {...rest}
      className="mk-code-input"
      inputMode={mode === 'app' ? 'numeric' : undefined}
      autoComplete={mode === 'recovery' ? 'off' : 'one-time-code'}
      autoCapitalize={mode === 'app' ? 'none' : 'characters'}
      spellCheck={false}
      maxLength={mode === 'app' ? 7 : 12}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
CodeInput.mkField = true; // Field labels it like any input
const appCode = (s) => /^\s*\d{3}\s?\d{3}\s*$/.test(s);

/** After the password: type the code. onSubmit({ code, trust }). */
export function CodeStep({ appName, trustDays = 30, busy, error, onSubmit, onBack }) {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [trust, setTrust] = useState(false);
  const errorId = useId();
  const swap = () => { setRecovery((r) => !r); setCode(''); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit({ code, trust: trust && !recovery }); }} noValidate>
      {error && <Banner id={errorId} className="mk-auth-error">{error}</Banner>}
      <Field key={recovery ? 'r' : 'a'} label={recovery ? 'Recovery code' : '6-digit code'}
        hint={recovery ? 'One of the codes you saved when you set this up. Each works once.' : `From your authenticator app${appName ? `, under ${appName}` : ''}.`}>
        <CodeInput mode={recovery ? 'recovery' : 'app'} value={code} onChange={setCode} autoFocus {...(error ? { 'aria-invalid': true } : {})} />
      </Field>
      {!recovery && trustDays > 0 && (
        <label className="mk-check-row">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          <span>Trust this device for {trustDays} days</span>
        </label>
      )}
      <div className="mk-auth-actions">
        <Button type="submit" block loading={busy} disabled={busy || (recovery ? code.trim().length < 8 : !appCode(code))}>Sign in</Button>
        <div className="mk-auth-row">
          <Button variant="ghost" size="sm" onClick={swap}>{recovery ? 'Use my authenticator app' : 'I don’t have my phone'}</Button>
          <Button variant="ghost" size="sm" onClick={onBack}>Start over</Button>
        </div>
      </div>
      {recovery && <p className="mk-auth-hint">No recovery codes either? Ask an admin to reset your sign-in code.</p>}
    </form>
  );
}

/**
 * Scan the new secret, then prove the app has it. onSubmit({ code, current, password }).
 * needCurrent: moving to a new app also takes a code from the one in use. needPassword: a first code from Settings.
 */
export function SetupStep({ setup, needCurrent = false, needPassword = false, busy, error, onSubmit, onCancel, cancelLabel = 'Cancel', submitLabel }) {
  const [code, setCode] = useState('');
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [copied, setCopied] = useState(null);
  const copy = async () => { setCopied(await copyText(setup.secret)); };
  const ready = appCode(code) && (!needCurrent || current.trim().length >= 6) && (!needPassword || password);
  return (
    <form className="mk-2step" onSubmit={(e) => { e.preventDefault(); onSubmit({ code, current, password }); }} noValidate>
      {error && <Banner className="mk-auth-error">{error}</Banner>}
      <p className="mk-2step-text">Scan this with an authenticator app, such as Google Authenticator or your password manager.</p>
      <QrCode text={setup.uri} label="QR code for your authenticator app" />
      <div className="mk-2step-row">
        <Button variant="secondary" size="sm" href={setup.uri}>Open in my app</Button>
        <Button variant="secondary" size="sm" onClick={copy}>{copied ? 'Copied' : 'Copy the key'}</Button>
      </div>
      {copied === false && <p className="mk-2step-text">Couldn’t copy. Type this key into your app: <code className="mk-2step-key">{setup.secret}</code></p>}
      <p className="mk-hint mk-2step-center">On this phone? Use “Open in my app” instead of scanning.</p>
      <div className="mk-form">
        {needCurrent && (
          <Field label="Code from your current app, or a recovery code"><CodeInput mode="either" value={current} onChange={setCurrent} /></Field>
        )}
        {needPassword && (
          <Field label="Your password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        )}
        <Field label={needCurrent ? 'Code from the new app' : 'Then type the code it shows'}><CodeInput value={code} onChange={setCode} /></Field>
      </div>
      <div className="mk-2step-actions">
        <Button type="submit" loading={busy} disabled={busy || !ready}>{submitLabel || (needCurrent ? 'Move it' : 'Turn it on')}</Button>
        {onCancel && <Button variant="secondary" onClick={onCancel}>{cancelLabel}</Button>}
      </div>
    </form>
  );
}

/** The recovery codes, shown once, so Finish waits for the tick. */
export function RecoveryCodes({ codes, appName = '', onDone, doneLabel = 'Finish' }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(null);
  const text = `${appName ? `${appName} ` : ''}recovery codes. Each works once.\n\n${codes.join('\n')}\n`;
  const copy = async () => { setCopied(await copyText(text)); };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${(appName || 'sign-in').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-recovery-codes.txt` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <div className="mk-2step">
      <p className="mk-2step-text">If you lose your phone, one of these signs you in. Each works once. They won’t be shown again.</p>
      <ul className="mk-2step-codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="mk-2step-row">
        <Button variant="secondary" size="sm" onClick={copy}>{copied ? 'Copied' : 'Copy all'}</Button>
        <Button variant="secondary" size="sm" onClick={download}>Download</Button>
      </div>
      {copied === false && <p className="mk-error-text" role="alert">Couldn’t copy. Download them, or write them down.</p>}
      <label className="mk-check-row">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I saved these somewhere other than this phone</span>
      </label>
      <div className="mk-2step-actions"><Button disabled={!saved} onClick={onDone}>{doneLabel}</Button></div>
    </div>
  );
}

/**
 * The signed-in person's own sign-in code, for a settings page: turn it on, move it to a new phone, make new
 * recovery codes, forget trusted devices, turn it off (when their account doesn't have to have one).
 *   <Panel title="Sign-in code"><SecondStepSettings appName="NextGen" /></Panel>
 */
export function SecondStepSettings({ apiBase: apiProp, appName = '', onChange }) {
  const session = useContext(SessionCtx);
  const api = `${apiProp || session?.apiBase || '/api/auth'}/second-step`;
  const [status, setStatus] = useState(null);
  const [failed, setFailed] = useState(null);
  const [flow, setFlow] = useState(null); // { kind: 'setup' | 'recovery' | 'off' | 'codes', setup, codes }
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setFailed(null);
    try {
      const res = await fetch(api, { credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      setStatus(data);
    } catch (e) { setFailed(e.message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const open = (next) => { setError(null); setCode(''); setFlow(next); };
  const close = () => { open(null); load(); };
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const begin = () => run(async () => open({ kind: 'setup', setup: await authPost(`${api}/start`) }));

  if (failed) return <EmptyState variant="error" compact body={failed} onRetry={load} />;
  if (!status) return <div role="status" aria-label="Loading"><Skeleton style={{ width: '60%' }} /></div>;

  if (flow?.kind === 'setup') {
    return (
      <SetupStep setup={flow.setup} needCurrent={status.on} needPassword={!status.on && status.hasPassword} busy={busy} error={error} onCancel={close}
        onSubmit={(typed) => run(async () => {
          const { recoveryCodes } = await authPost(`${api}/finish`, { ticket: flow.setup.ticket, ...typed });
          open({ kind: 'codes', codes: recoveryCodes });
          onChange?.(status.on ? 'moved' : 'on');
        })} />
    );
  }
  if (flow?.kind === 'codes') return <RecoveryCodes codes={flow.codes} appName={appName} onDone={close} />;
  if (flow) {
    const off = flow.kind === 'off';
    return (
      <form className="mk-2step" noValidate onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const out = await authPost(`${api}/${flow.kind}`, { code });
          onChange?.(off ? 'off' : 'recovery');
          if (off) close(); else open({ kind: 'codes', codes: out.recoveryCodes });
        });
      }}>
        {error && <Banner className="mk-auth-error">{error}</Banner>}
        <p className="mk-2step-text">{off ? 'You’ll sign in with only your password.' : 'Your old recovery codes stop working.'}</p>
        <Field label="Code from your app, or a recovery code"><CodeInput mode="either" value={code} onChange={setCode} autoFocus /></Field>
        <div className="mk-2step-actions">
          <Button type="submit" variant={off ? 'danger' : 'primary'} loading={busy} disabled={busy || code.trim().length < 6}>{off ? 'Turn off' : 'Make new codes'}</Button>
          <Button variant="secondary" onClick={close}>Cancel</Button>
        </div>
      </form>
    );
  }

  return (
    <div className="mk-2step">
      {error && <Banner className="mk-auth-error">{error}</Banner>}
      <p className="mk-2step-text">
        <Badge tone={status.on ? 'success' : 'neutral'}>{status.on ? 'On' : 'Off'}</Badge>{' '}
        {status.on || status.required
          ? 'You need a code from your authenticator app when you sign in on a new device.'
          : 'Add a code from an authenticator app, asked for when you sign in on a new device.'}
        {' '}Signing in with Google uses Google’s own check.
      </p>
      {status.on && (
        <p className="mk-2step-text">
          <strong>{status.recoveryLeft} of {status.recoveryTotal}</strong> recovery codes left · <strong>{status.devices}</strong> trusted {status.devices === 1 ? 'device' : 'devices'}
        </p>
      )}
      <div className="mk-2step-actions">
        {status.on ? (
          <>
            <Button variant="secondary" size="sm" loading={busy} onClick={begin}>Move to a new phone</Button>
            <Button variant="secondary" size="sm" onClick={() => open({ kind: 'recovery' })}>New recovery codes</Button>
            <Button variant="secondary" size="sm" disabled={!status.devices || busy} onClick={() => run(async () => { await authPost(`${api}/forget-devices`); await load(); })}>Forget trusted devices</Button>
            {!status.required && <Button variant="soft-danger" size="sm" onClick={() => open({ kind: 'off' })}>Turn off</Button>}
          </>
        ) : <Button variant="secondary" loading={busy} onClick={begin}>Set up a code</Button>}
      </div>
    </div>
  );
}
