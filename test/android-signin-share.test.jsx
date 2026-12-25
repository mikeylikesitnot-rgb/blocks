import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { LoginPage } from '../src/index.js';
import {
  canPickGoogleAccount, forgetGoogleAccount, APP_SIGNIN_ERRORS, APP_SIGNIN_EVENT, finishAppSignIn, initAndroidApp, initAppSignIn, onShared, parseAppReturn, startAppGoogleSignIn,
} from '../src/android/index.js';
import { CANCEL_GRACE_MS } from '../src/android/signin.js';
import { SHARE_CHUNK } from '../src/android/share.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); delete globalThis.Capacitor; localStorage.clear(); });

/** Capacitor's bridge with the App, Browser and AppShare plugins, faked. */
function fakeCap({ launchUrl = null, share = null, files: extra = {} } = {}) {
  const listeners = {};
  const on = (name, fn) => { listeners[name] = fn; return Promise.resolve({ remove: () => { if (listeners[name] === fn) delete listeners[name]; } }); };
  const files = { 'a/0': 'hello', 'a/1': null, ...extra };
  const Plugins = {
    App: { addListener: vi.fn(on), getLaunchUrl: vi.fn(async () => (launchUrl ? { url: launchUrl } : undefined)) },
    Browser: { open: vi.fn(async () => {}), close: vi.fn(async () => {}), addListener: vi.fn(on) },
    AppShare: {
      addListener: vi.fn(on),
      take: vi.fn(async () => ({ share })),
      read: vi.fn(async ({ key, offset, length }) => { if (files[key] == null) throw new Error('gone'); return { data: btoa(files[key].slice(offset, offset + length)) }; }),
      done: vi.fn(async () => {}),
    },
  };
  return { cap: { isNativePlatform: () => true, Plugins }, Plugins, listeners };
}

const json = (status, data) => ({ ok: status < 400, status, json: async () => data });

describe('Google sign-in return (BLK-100)', () => {
  it('reads the return link; never shows text from it', () => {
    expect(parseAppReturn('com.example.app://login?ticket=t1')).toEqual({ ticket: 't1' });
    expect(parseAppReturn('com.example.app://login?error=access')).toEqual({ error: APP_SIGNIN_ERRORS.access });
    expect(parseAppReturn('com.example.app://login?error=<b>Your account is locked, call 555</b>')).toEqual({ error: APP_SIGNIN_ERRORS.failed });
    expect(parseAppReturn('https://evil.example.com/login?ticket=t')).toBeNull();
    expect(parseAppReturn('com.example.app://other?ticket=t')).toBeNull();
    expect(parseAppReturn('not a url')).toBeNull();
  });

  it('opens Google in a Chrome tab; refuses outside the app', async () => {
    const { cap, Plugins } = fakeCap();
    const fetch = vi.fn(async () => json(200, { url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' }));
    await startAppGoogleSignIn({ apiBase: '/a', capacitor: cap, fetch });
    expect(fetch.mock.calls[0][0]).toBe('/a/google/app/start');
    expect(Plugins.Browser.open).toHaveBeenCalledWith({ url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' });
    await expect(startAppGoogleSignIn({ capacitor: { isNativePlatform: () => false } })).rejects.toThrow(/app/);
  });

  it('redeems the ticket, closes the tab, and reloads when no login page took it', async () => {
    const { cap, Plugins } = fakeCap();
    const fetch = vi.fn(async () => json(200, { user: { email: 'ben@example.com' } }));
    const win = new EventTarget();
    win.location = { reload: vi.fn() };
    const out = await finishAppSignIn('com.example.app://login?ticket=t1', { capacitor: cap, fetch, win });
    expect(out).toEqual({ user: { email: 'ben@example.com' } });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ ticket: 't1' });
    expect(Plugins.Browser.close).toHaveBeenCalled();
    expect(win.location.reload).toHaveBeenCalled();
    // A login page that handles it: no reload.
    win.addEventListener(APP_SIGNIN_EVENT, (e) => e.preventDefault());
    win.location.reload.mockClear();
    await finishAppSignIn('com.example.app://login?ticket=t2', { capacitor: cap, fetch, win });
    expect(win.location.reload).not.toHaveBeenCalled();
    expect(await finishAppSignIn('https://site/x', { capacitor: cap, fetch, win })).toBeNull();
  });

  it('closing the tab without finishing says cancelled; a return in time does not', async () => {
    vi.useFakeTimers();
    const { cap, listeners } = fakeCap();
    const fetch = vi.fn(async () => json(200, { url: 'https://accounts.google.com/x' }));
    const win = new EventTarget();
    const seen = [];
    win.addEventListener(APP_SIGNIN_EVENT, (e) => { e.preventDefault(); seen.push(e.detail); });
    await startAppGoogleSignIn({ capacitor: cap, fetch, win });
    listeners.browserFinished();
    await vi.advanceTimersByTimeAsync(CANCEL_GRACE_MS + 10);
    expect(seen).toEqual([{ error: APP_SIGNIN_ERRORS.cancelled }]);
    await startAppGoogleSignIn({ capacitor: cap, fetch, win });
    listeners.browserFinished();
    await finishAppSignIn('com.example.app://login?error=access', { capacitor: cap, win });
    await vi.advanceTimersByTimeAsync(CANCEL_GRACE_MS + 10);
    expect(seen).toEqual([{ error: APP_SIGNIN_ERRORS.cancelled }, { error: APP_SIGNIN_ERRORS.access }]);
  });

  it('uses the link that started the app once, not again when Android reopens it from Recents', async () => {
    const seen = [];
    const win = window;
    const on = (e) => { e.preventDefault(); seen.push(e.detail); };
    win.addEventListener(APP_SIGNIN_EVENT, on);
    const fetch = vi.fn(async () => json(401, { error: 'Google sign-in expired. Please try again.' }));
    initAppSignIn({ capacitor: fakeCap({ launchUrl: 'com.example.app://login?ticket=t9' }).cap, fetch, win });
    await waitFor(() => expect(seen).toHaveLength(1));
    initAppSignIn({ capacitor: fakeCap({ launchUrl: 'com.example.app://login?ticket=t9' }).cap, fetch, win });
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toHaveLength(1);
    win.removeEventListener(APP_SIGNIN_EVENT, on);
  });

  it('finishes from the link that started the app and from later links; initAndroidApp wires it', async () => {
    const { cap, listeners } = fakeCap({ launchUrl: 'com.example.app://login?error=expired' });
    const seen = [];
    const win = new EventTarget();
    win.addEventListener(APP_SIGNIN_EVENT, (e) => { e.preventDefault(); seen.push(e.detail); });
    const stop = initAppSignIn({ capacitor: cap, win, fetch: vi.fn() });
    await waitFor(() => expect(seen).toEqual([{ error: APP_SIGNIN_ERRORS.expired }]));
    listeners.appUrlOpen({ url: 'com.example.app://login?error=cancelled' });
    await waitFor(() => expect(seen).toHaveLength(2));
    stop();
    const two = fakeCap();
    initAndroidApp({ capacitor: two.cap, doc: document, win: window });
    await waitFor(() => expect(two.listeners.appUrlOpen).toBeTypeOf('function'));
    const none = fakeCap();
    initAndroidApp({ capacitor: none.cap, signIn: false, doc: document, win: window });
    expect(none.listeners.appUrlOpen).toBeUndefined();
  });
});

describe('Android\'s account picker (BLK-143)', () => {
  /** window.AppGoogle, faked: answers each message with what `say` returns. */
  const withPicker = (win, say) => {
    const sent = [];
    win.AppGoogle = { postMessage: (m) => { const q = JSON.parse(m); sent.push(q); setTimeout(() => win.AppGoogle.onmessage({ data: JSON.stringify({ id: q.id, ...say(q) }) })); } };
    return sent;
  };
  const page = () => { const win = new EventTarget(); win.location = { reload: vi.fn() }; const seen = []; win.addEventListener(APP_SIGNIN_EVENT, (e) => { e.preventDefault(); seen.push(e.detail); }); return { win, seen }; };
  const api = () => vi.fn(async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.endsWith('/start')) return json(200, body.native ? { state: 's1', nonce: 'n1' } : { url: 'https://accounts.google.com/x' });
    return body.credential === 'stranger' ? json(403, { error: 'no access' }) : json(200, { user: { email: 'ben@example.com' } });
  });

  it('signs in without Chrome, and passes on auto', async () => {
    const { cap, Plugins } = fakeCap(), { win, seen } = page(), fetch = api();
    const sent = withPicker(win, () => ({ credential: 'tok' }));
    await startAppGoogleSignIn({ auto: true, capacitor: cap, fetch, win });
    expect(sent).toMatchObject([{ nonce: 'n1', auto: true }]);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ native: true });
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ state: 's1', credential: 'tok' });
    expect(seen).toEqual([{ user: { email: 'ben@example.com' } }]);
    expect(Plugins.Browser.open).not.toHaveBeenCalled();
  });

  it('closing it is no error; not available goes through Chrome; a stranger hears why', async () => {
    const { cap, Plugins } = fakeCap(), { win, seen } = page(), fetch = api();
    withPicker(win, () => ({ error: 'cancelled' }));
    await startAppGoogleSignIn({ capacitor: cap, fetch, win });
    expect(seen).toEqual([{ cancelled: true }]);
    expect(Plugins.Browser.open).not.toHaveBeenCalled();
    withPicker(win, () => ({ credential: 'stranger' }));
    await expect(startAppGoogleSignIn({ capacitor: cap, fetch, win })).rejects.toThrow('no access');
    withPicker(win, () => ({ error: 'unavailable' }));
    await startAppGoogleSignIn({ capacitor: cap, fetch, win });
    expect(Plugins.Browser.open).toHaveBeenCalledWith({ url: 'https://accounts.google.com/x' });
    Plugins.Browser.open.mockClear();
    await expect(startAppGoogleSignIn({ pickerOnly: true, capacitor: cap, fetch, win })).rejects.toThrow(/picker/);
    expect(Plugins.Browser.open).not.toHaveBeenCalled();
  });

  it('LoginPage takes the known account by itself once; a tap shows them all', async () => {
    globalThis.Capacitor = fakeCap().cap;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => (url.endsWith('/config') ? json(200, { password: false, google: 'x', googleApp: true }) : api()(url, init))));
    const sent = withPicker(window, () => ({ error: 'cancelled' }));
    try {
      render(<LoginPage appSignIn={{ auto: true, pickerOnly: true }} />);
      await waitFor(() => expect(sent).toHaveLength(1));
      const button = screen.getByRole('button', { name: 'Continue with Google' });
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.click(button);
      await waitFor(() => expect(sent).toHaveLength(2));
      expect(sent.map((s) => s.auto)).toEqual([true, false]);
    } finally { delete window.AppGoogle; }
  });

  it('forgets the account after signing out, and never fails without a picker', async () => {
    const { win } = page();
    expect(canPickGoogleAccount(win)).toBe(false);
    await forgetGoogleAccount(win);
    const sent = withPicker(win, () => ({ cleared: 'yes' }));
    expect(canPickGoogleAccount(win)).toBe(true);
    await forgetGoogleAccount(win);
    expect(sent).toMatchObject([{ clear: true }]);
  });
});

describe('LoginPage in the Android app', () => {
  const server = (config) => vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/config')) return json(200, config);
    if (url.endsWith('/google/app/start')) return json(200, { url: 'https://accounts.google.com/x' });
    return json(404, {});
  }));

  it('offers Continue with Google through Chrome, and signs in when the app comes back', async () => {
    const { cap, Plugins } = fakeCap();
    globalThis.Capacitor = cap;
    server({ password: true, code: false, google: 'cid', googleApp: true });
    const onSignedIn = vi.fn();
    render(<LoginPage appName="Test" onSignedIn={onSignedIn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(Plugins.Browser.open).toHaveBeenCalledWith({ url: 'https://accounts.google.com/x' }));
    window.dispatchEvent(new CustomEvent(APP_SIGNIN_EVENT, { detail: { error: APP_SIGNIN_ERRORS.access }, cancelable: true }));
    expect(await screen.findByText(APP_SIGNIN_ERRORS.access)).toBeTruthy();
    const ev = new CustomEvent(APP_SIGNIN_EVENT, { detail: { user: { email: 'ben@example.com' } }, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(onSignedIn).toHaveBeenCalledWith({ email: 'ben@example.com' });
  });

  it('hides Google\'s own button in the app when the server has no app sign-in', async () => {
    globalThis.Capacitor = fakeCap().cap;
    server({ password: true, code: false, google: 'cid', googleApp: false });
    render(<LoginPage appName="Test" />);
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
    expect(document.querySelector('.mk-auth-google')).toBeNull();
  });
});

describe('onShared (BLK-100)', () => {
  it('hands over text and files from the share that started the app, once, and frees the copies', async () => {
    const share = { id: 's1', text: 'Look at this', subject: 'Car', left: 1, files: [{ key: 'a/0', name: 'note.txt', type: 'text/plain', size: 5 }, { key: 'a/1', name: 'gone.jpg', type: 'image/jpeg', size: 9 }] };
    const { cap, Plugins, listeners } = fakeCap({ share });
    const got = [];
    const stop = onShared((s) => got.push(s), { capacitor: cap });
    await waitFor(() => expect(got).toHaveLength(1));
    const [s] = got;
    expect(s.text).toBe('Look at this');
    expect(s.subject).toBe('Car');
    expect(s.left).toBe(2);
    expect(s.files).toHaveLength(1);
    expect(s.files[0]).toBeInstanceOf(File);
    expect(s.files[0].name).toBe('note.txt');
    expect(await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsText(s.files[0]); })).toBe('hello');
    expect(Plugins.AppShare.done).toHaveBeenCalledWith({ id: 's1' });
    // The same share again through the event is not handed over twice; a new one is.
    listeners.shared(share);
    listeners.shared({ id: 's2', text: 'More', files: [] });
    await waitFor(() => expect(got.map((x) => x.text)).toEqual(['Look at this', 'More']));
    stop();
  });

  it('reads a big file in pieces', async () => {
    const big = 'x'.repeat(SHARE_CHUNK * 2 + 100);
    const share = { id: 's3', files: [{ key: 'b/0', name: 'big.bin', type: 'application/octet-stream', size: big.length }] };
    const { cap, Plugins } = fakeCap({ share, files: { 'b/0': big } });
    const got = [];
    onShared((s) => got.push(s), { capacitor: cap });
    await waitFor(() => expect(got).toHaveLength(1));
    expect(got[0].files[0].size).toBe(big.length);
    expect(Plugins.AppShare.read).toHaveBeenCalledTimes(3);
  });

  it('a listener that stops before it is done leaves the share for the next one', async () => {
    const share = { id: 's4', text: 'Hi', files: [] };
    const { cap, Plugins } = fakeCap({ share });
    const first = vi.fn();
    const stop = onShared(first, { capacitor: cap });
    stop();
    await new Promise((r) => setTimeout(r, 10));
    expect(first).not.toHaveBeenCalled();
    expect(Plugins.AppShare.done).not.toHaveBeenCalled();
    const second = vi.fn();
    onShared(second, { capacitor: cap });
    await waitFor(() => expect(second).toHaveBeenCalledOnce());
    expect(Plugins.AppShare.done).toHaveBeenCalledWith({ id: 's4' });
  });

  it('does nothing in a browser', () => {
    const cb = vi.fn();
    expect(onShared(cb, { capacitor: { isNativePlatform: () => false } })).toBeTypeOf('function');
    expect(cb).not.toHaveBeenCalled();
  });
});
