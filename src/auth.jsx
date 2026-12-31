import { APP_SIGNIN_EVENT, canAppGoogleSignIn, startAppGoogleSignIn } from './android/signin.js';
import { isNativeApp } from './android/native.js';
import { useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { Button } from './Button.jsx';
import { Input, Field } from './Inputs.jsx';
import { Banner } from './States.jsx';
import { authPost as post, SessionCtx } from './session.js';
import { CodeStep, RecoveryCodes, SetupStep } from './SecondStep.jsx';

/*
 * Front end for @mn/blocks/server's createAuth router.
 *
 *   <SessionProvider apiBase="/api/auth">
 *     <AuthGate login={{ appName: 'NextGen', logo: '/logo.svg' }}>
 *       <App />            // only rendered when signed in
 *     </AuthGate>
 *   </SessionProvider>
 *
 *   const { user, signOut } = useSession();
 */

export function SessionProvider({ apiBase = '/api/auth', children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/me`, { credentials: 'same-origin' });
      setUser(res.ok ? (await res.json()).user : null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => { refresh(); }, [refresh]);

  const signOut = useCallback(async () => {
    try { await post(`${apiBase}/logout`); } finally { setUser(null); }
  }, [apiBase]);

  return (
    <SessionCtx.Provider value={{ user, loading, apiBase, setUser, refresh, signOut }}>
      {children}
    </SessionCtx.Provider>
  );
}

/** { user, loading, refresh, signOut, setUser, apiBase }. user is null when signed out. */
export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('useSession must be used inside <SessionProvider>');
  return c;
}

/** Renders children when signed in, the LoginPage when not, nothing while checking. */
export function AuthGate({ children, login = {}, loading: loadingView = null }) {
  const { user, loading } = useSession();
  if (loading) return loadingView;
  if (!user) return <LoginPage {...login} />;
  return children;
}

let gsiPromise;
function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  gsiPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve(window.google);
    s.onerror = () => { gsiPromise = null; reject(new Error('Couldn’t load Google sign-in')); };
    document.head.appendChild(s);
  });
  return gsiPromise;
}

function GoogleButton({ clientId, onCredential, oneTap = true, nonce }) {
  const el = useRef(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadGoogle().then((google) => {
      if (!live || !el.current) return;
      google.accounts.id.initialize({
        client_id: clientId,
        ...(nonce ? { nonce } : {}),
        callback: (r) => cb.current(r.credential),
        // One Tap never signs in by itself: it shows "Sign in as <you>" and waits for the click.
        auto_select: false,
        cancel_on_tap_outside: false,
        use_fedcm_for_prompt: true,
      });
      google.accounts.id.renderButton(el.current, {
        theme: document.documentElement.dataset.theme === 'dark' ? 'filled_black' : 'outline',
        size: 'large', text: 'continue_with', shape: 'rectangular', width: Math.min(el.current.offsetWidth || 320, 400),
      });
      // One Tap: Google's own card in the top right when this browser has a Google session.
      // Dismissed, blocked or unavailable, it does nothing and the button below still works.
      if (oneTap) { try { google.accounts.id.prompt(); } catch { /* the button and form remain */ } }
    }).catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (oneTap) window.google?.accounts?.id?.cancel?.();
    };
  }, [clientId, nonce, oneTap]);
  if (failed) return null;
  return <div ref={el} className="mk-auth-google" />;
}

const SIGNIN_ERRORS = {
  busy: 'Too many sign-in attempts. Please try again later.',
  cancelled: 'Google sign-in was cancelled.',
  expired: 'That sign-in ran out of time. Please try again.',
  failed: 'Google sign-in didn’t finish. Please try again.',
};
// How a shared sign-in ended (?signin=…), as fixed words only.
const sharedError = () => {
  const why = new URLSearchParams(window.location.search).get('signin');
  return Object.hasOwn(SIGNIN_ERRORS, why) ? SIGNIN_ERRORS[why] : null;
};

const TITLES = { second: 'Enter your code', setup: 'Add a sign-in code', recovery: 'Save your recovery codes' };

/**
 * Sign-in screen: password, Google, and emailed code, showing whichever the
 * server has turned on (GET {apiBase}/config). When the server has `signup`
 * on and can send email, it also offers "Create an account": name + email,
 * then the emailed code signs them in and creates the account.
 *   <LoginPage appName="NextGen" logo="/logo.svg" subtitle="Staff sign-in" />
 * Inside a SessionProvider it signs the app in by itself; otherwise pass onSignedIn(user).
 * With the server's `secondStep` on, a password or code sign-in goes on to a code from an authenticator app
 * (or to setting one up, with recovery codes shown once) before anyone is signed in.
 * With Google on it also shows Google One Tap (the "Sign in as …" card, top right) for anyone already
 * signed in to Google; pass oneTap={false} to show only the button.
 * Inside the Android app (BLK-100) Google refuses its own button, so when the server has google.app
 * on, "Continue with Google" opens Android's account picker (BLK-143), or a Chrome tab, and the app comes back signed in.
 * With the server's `shared` on (BLK-150) the button goes to the shared sign-in address and comes back signed in.
 * appSignIn = { auto, pickerOnly }: options of startAppGoogleSignIn. With auto it starts by itself, once; a tap always shows every account.
 */
export function LoginPage({ appName, logo, subtitle, apiBase: apiProp, onSignedIn, footer, oneTap = true, appSignIn }) {
  const session = useContext(SessionCtx);
  const apiBase = apiProp || session?.apiBase || '/api/auth';
  const [config, setConfig] = useState(null);
  const [step, setStep] = useState('start'); // start | signup | code | second | setup | recovery
  const [second, setSecond] = useState(null); // what the server still wants, or { user, recoveryCodes } once set up
  const [signingUp, setSigningUp] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(sharedError);
  const errorId = useId();
  // While a sign-in error shows, each field points at it so a screen reader reads it with the field.
  const errProps = error ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    fetch(`${apiBase}/config`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { password: true }))
      .then(setConfig)
      .catch(() => setConfig({ password: true }));
  }, [apiBase]);

  // Read once: a reload doesn't show it again, and it isn't carried back into the next sign-in.
  useEffect(() => {
    const u = new URL(window.location.href);
    if (!u.searchParams.has('signin')) return;
    u.searchParams.delete('signin');
    window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
  }, []);
  // Back from Google with the browser's Back button: the page returns as it was left, spinner and all.
  useEffect(() => {
    const on = (e) => { if (e.persisted) setBusy(null); };
    window.addEventListener('pageshow', on);
    return () => window.removeEventListener('pageshow', on);
  }, []);
  const openShared = () => {
    const l = window.location;
    setBusy('google');
    l.assign(`${apiBase}/shared/start?${new URLSearchParams({ returnTo: l.pathname + l.search + l.hash })}`);
  };

  const done = (user) => {
    session?.setUser(user);
    onSignedIn?.(user);
  };
  const doneRef = useRef(done);
  doneRef.current = done;

  // The first step was right: signed in, or on to the second one.
  const next = (answer) => {
    if (!answer.step) return done(answer.user);
    setSecond(answer);
    return setStep(answer.step === 'setup' ? 'setup' : 'second');
  };
  const startOver = (message = null) => { setSecond(null); setPassword(''); setCode(''); setStep('start'); setError(message); };
  const secondStep = (what, path, body, then) => run(what, async () => {
    try { then(await post(`${apiBase}/second-step/${path}`, { ticket: second.ticket, ...body })); } catch (err) {
      if (err.code !== 'ticket_expired') throw err;
      setSecond(null); setPassword(''); setCode(''); setStep('start');
      throw err;
    }
  })();

  // The Android app's Google sign-in comes back here from the Chrome tab (initAppSignIn).
  useEffect(() => {
    const on = (e) => {
      e.preventDefault();
      setBusy(null);
      if (e.detail?.user) doneRef.current(e.detail.user);
      else if (e.detail?.cancelled) setStep('start');
      else { setError(e.detail?.error || 'Google sign-in didn’t finish. Please try again.'); setStep('start'); }
    };
    window.addEventListener(APP_SIGNIN_EVENT, on);
    return () => window.removeEventListener(APP_SIGNIN_EVENT, on);
  }, []);

  const run = (what, fn) => async (e) => {
    e?.preventDefault?.();
    setBusy(what);
    setError(null);
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(null); }
  };

  const signInPassword = run('password', async () => {
    next(await post(`${apiBase}/login`, { email, password }));
  });

  const sendCode = run('send', async () => {
    if (!email.trim()) throw new Error('Enter your email first');
    await post(`${apiBase}/code`, { email });
    setCode('');
    setSigningUp(false);
    setStep('code');
    setNotice(`If ${email.trim()} has an account, a 6-digit code is on its way.`);
  });

  const sendSignupCode = run('signup', async () => {
    if (!name.trim()) throw new Error('Enter your name');
    if (!email.trim()) throw new Error('Enter your email');
    await post(`${apiBase}/code`, { email });
    setCode('');
    setSigningUp(true);
    setStep('code');
    setNotice(`We sent a 6-digit code to ${email.trim()}. Enter it to create your account.`);
  });

  const resend = signingUp ? sendSignupCode : sendCode;

  const verifyCode = run('verify', async () => {
    // The name only matters when this sign-in creates the account.
    const body = signingUp ? { email, code, name: name.trim() } : { email, code };
    next(await post(`${apiBase}/code/verify`, body));
  });

  const goTo = (next) => { setStep(next); setError(null); };
  const canSignup = !!(config?.signup && config?.code);
  // Google-only servers (password off, no email codes) show just the Google button.
  const hasForm = !!config && (config.password !== false || !!config.code);

  const google = (credential) => run('google', async () => {
    const { user } = await post(`${apiBase}/google`, { credential });
    done(user);
  })();
  // In the app: the Chrome tab when the server offers it; Google's own button never works there.
  const appGoogle = canAppGoogleSignIn(config);
  const showGoogle = !!config?.google && (appGoogle || !isNativeApp());
  const openAppGoogle = run('google', () => startAppGoogleSignIn({ apiBase, ...appSignIn, auto: false }));
  const autoAppGoogle = run('google', () => startAppGoogleSignIn({ apiBase, ...appSignIn }));
  const started = useRef(false);
  const goAuto = !!appSignIn?.auto && appGoogle;
  useEffect(() => {
    if (!goAuto || started.current) return;
    started.current = true;
    autoAppGoogle();
  });

  return (
    <div className="mk-auth">
      <div className="mk-auth-card">
        <div className="mk-auth-head">
          {logo && <img src={logo} alt="" className="mk-auth-logo" />}
          <h1 className="mk-auth-title">
            {TITLES[step] ? TITLES[step] : step === 'code' ? 'Check your email' : step === 'signup' ? `Create your account${appName ? ` on ${appName}` : ''}` : `Sign in${appName ? ` to ${appName}` : ''}`}
          </h1>
          {step === 'start' && subtitle && <p className="mk-auth-sub">{subtitle}</p>}
          {step === 'code' && notice && <p className="mk-auth-sub">{notice}</p>}
        </div>

        {error && step !== 'second' && step !== 'setup' && <Banner id={errorId} className="mk-auth-error">{error}</Banner>}

        {!config ? null : step === 'second' ? (
          <CodeStep appName={appName} trustDays={second.trustDays} busy={busy === 'second'} error={error} onBack={() => startOver()}
            onSubmit={(typed) => secondStep('second', 'verify', typed, (out) => done(out.user))} />
        ) : step === 'setup' ? (
          <SetupStep setup={second} busy={busy === 'setup'} error={error} onCancel={() => startOver()} cancelLabel="Start over"
            onSubmit={({ code: typed }) => secondStep('setup', 'setup', { code: typed }, (out) => { setSecond(out); setStep('recovery'); })} />
        ) : step === 'recovery' ? (
          <RecoveryCodes codes={second.recoveryCodes} appName={appName} onDone={() => done(second.user)} />
        ) : step === 'start' ? (
          <>
            {config.shared && (isNativeApp()
              ? <p className="mk-auth-sub">Google sign-in doesn’t work inside this app yet. Open {appName || 'the site'} in your browser instead.</p>
              : <Button variant="secondary" block loading={busy === 'google'} disabled={!!busy} onClick={openShared}>Continue with Google</Button>)}
            {showGoogle && (
              <>
                {appGoogle
                  ? <Button variant="secondary" block loading={busy === 'google'} disabled={!!busy} onClick={openAppGoogle}>Continue with Google</Button>
                  : <GoogleButton clientId={config.google} onCredential={google} oneTap={oneTap} />}
                {hasForm && <div className="mk-auth-divider"><span>or</span></div>}
              </>
            )}
            {hasForm && <form onSubmit={signInPassword} noValidate>
              <div className="mk-form">
                <Field label="Email">
                  <Input {...errProps} type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </Field>
                {config.password !== false && (
                  <Field label="Password">
                    <Input {...errProps} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                  </Field>
                )}
              </div>
              <div className="mk-auth-actions">
                {config.password !== false && (
                  <Button type="submit" block loading={busy === 'password'} disabled={!email || !password || !!busy}>Sign in</Button>
                )}
                {config.code && (
                  <Button variant="secondary" block loading={busy === 'send'} disabled={!!busy} onClick={sendCode}>
                    Email me a sign-in code
                  </Button>
                )}
              </div>
              {config.code && config.password !== false && (
                <p className="mk-auth-hint">Forgot your password? Sign in with an emailed code, then set a new one.</p>
              )}
            </form>}
            {canSignup && (
              <p className="mk-auth-switch">
                New here? <button type="button" className="mk-link-btn" onClick={() => goTo('signup')}>Create an account</button>
              </p>
            )}
          </>
        ) : step === 'signup' && canSignup ? (
          <form onSubmit={sendSignupCode} noValidate>
            <div className="mk-form">
              <Field label="Name">
                <Input {...errProps} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus />
              </Field>
              <Field label="Email">
                <Input {...errProps} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </Field>
            </div>
            <div className="mk-auth-actions">
              <Button type="submit" block loading={busy === 'signup'} disabled={!name.trim() || !email.trim() || !!busy}>Email me a code</Button>
            </div>
            <p className="mk-auth-hint">We’ll email you a 6-digit code to confirm it’s your address.</p>
            <p className="mk-auth-switch">
              Already have an account? <button type="button" className="mk-link-btn" onClick={() => goTo('start')}>Sign in</button>
            </p>
          </form>
        ) : (
          <form onSubmit={verifyCode} noValidate>
            <div className="mk-form">
              <Field label="6-digit code">
                <Input
                  {...errProps}
                  className="mk-code-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  autoFocus
                />
              </Field>
            </div>
            <div className="mk-auth-actions">
              <Button type="submit" block loading={busy === 'verify'} disabled={code.length !== 6 || !!busy}>{signingUp ? 'Create account' : 'Sign in'}</Button>
              <div className="mk-auth-row">
                <Button variant="ghost" size="sm" onClick={() => goTo(signingUp ? 'signup' : 'start')}>Use a different email</Button>
                <Button variant="ghost" size="sm" disabled={!!busy} onClick={resend}>Send a new code</Button>
              </div>
            </div>
          </form>
        )}
        {footer && <div className="mk-auth-footer">{footer}</div>}
      </div>
    </div>
  );
}

/**
 * The page the Android app opens in Chrome when the server has google.app.pageUri (a server that
 * can't reach Google): Google's own button, then back to the app. Mount it at that address, outside
 * AuthGate; it signs nobody in here. onAnswer(body) may take over the server's answer: return true
 * and render something else. go: opens the link back (tests).
 */
export function AppSignInPage({ appName = 'the app', logo, apiBase = '/api/auth', onAnswer, go = (to) => { window.location.href = to; } }) {
  // Read once: the state is taken out of the address so a reload or a shared link doesn't carry it.
  const [asked] = useState(() => { const q = new URLSearchParams(window.location.hash.slice(1)); return { state: q.get('state'), nonce: q.get('nonce') }; });
  const [clientId, setClientId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [back, setBack] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!asked.state || !asked.nonce) return;
    window.history.replaceState(null, '', window.location.pathname);
    fetch(`${apiBase}/config`).then((r) => r.json()).then((c) => { if (c.google) setClientId(c.google); else throw new Error(); })
      .catch(() => setError('Couldn’t load Google sign-in. Go back to the app and try again.'));
  }, [apiBase, asked]);
  const send = async (credential) => {
    setBusy(true);
    setError(null);
    try {
      const body = await post(`${apiBase}/google/app/page`, { credential, state: asked.state });
      if (onAnswer?.(body)) return;
      // Only an app link (com.example.app://login), whatever the answer says.
      if (!/^[a-z][a-z0-9+_-]*(\.[a-z0-9+_-]+)+:\/\/login\?/.test(String(body.to))) throw new Error('Google sign-in didn’t finish. Please try again.');
      setBack(body.to);
      go(body.to);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const lost = !asked.state || !asked.nonce;
  return (
    <div className="mk-auth">
      <div className="mk-auth-card">
        <div className="mk-auth-head">
          {logo && <img src={logo} alt="" className="mk-auth-logo" />}
          <h1 className="mk-auth-title">{back ? 'Almost there' : `Sign in to ${appName}`}</h1>
          <p className="mk-auth-sub">{lost ? `Open ${appName} on your phone and choose Continue with Google.` : back ? `If ${appName} didn’t open, tap the button.` : 'You go back to the app after this.'}</p>
        </div>
        {error && <Banner className="mk-auth-error">{error}</Banner>}
        {back ? <Button block href={back}>{`Open ${appName}`}</Button>
          : !lost && clientId && <div aria-busy={busy}><GoogleButton clientId={clientId} nonce={asked.nonce} oneTap={false} onCredential={send} /></div>}
      </div>
    </div>
  );
}
