import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import {
  AppUpdateBar, backStep, dueForCheck, initAndroidApp, installedApp, isNativeApp, pickUpdate,
  readDismissed, releaseLine, runBackStep, saveBlobLink, saveDismissed, CHECK_EVERY, UPDATE_LATER_KEY,
} from '../src/android/index.js';

afterEach(() => { cleanup(); document.body.innerHTML = ''; delete document.documentElement.dataset.nativeApp; localStorage.clear(); });

/** A stand-in for the bridge Capacitor injects into the page. */
function fakeCapacitor({ native = true, build = '41', version = '1.0.41 (abc1234)' } = {}) {
  const listeners = {};
  const removed = [];
  const App = {
    getInfo: vi.fn(async () => ({ build, version })),
    minimizeApp: vi.fn(async () => {}),
    addListener: vi.fn((name, fn) => { listeners[name] = fn; return Promise.resolve({ remove: () => removed.push(name) }); }),
  };
  return { isNativePlatform: () => native, Plugins: { App }, listeners, removed };
}

const RELEASE = { versionCode: 42, versionName: '1.0.42 (def5678)', size: 6_100_000, sha256: 'a'.repeat(64), builtAt: '2026-12-16T10:00:00Z' };

describe('native detection', () => {
  it('is a browser without the bridge, the app with it', async () => {
    expect(isNativeApp(null)).toBe(false);
    expect(isNativeApp(fakeCapacitor({ native: false }))).toBe(false);
    expect(isNativeApp(fakeCapacitor())).toBe(true);
    expect(await installedApp(fakeCapacitor({ native: false }))).toBeNull();
    expect(await installedApp(fakeCapacitor())).toEqual({ code: 41, name: '1.0.41 (abc1234)' });
    expect(await installedApp(fakeCapacitor({ build: 'dev' }))).toBeNull();
  });
});

describe('backStep', () => {
  const page = (html) => { document.body.innerHTML = html; return document; };

  it('closes a menu first, then the top modal', () => {
    const root = page('<div role="dialog" aria-modal="true" id="a"></div><div role="dialog" aria-modal="true" id="b"></div><ul role="menu" id="m"></ul>');
    expect(backStep({ root })).toEqual({ kind: 'escape', target: root.getElementById('m') });
    root.getElementById('m').remove();
    expect(backStep({ root })).toEqual({ kind: 'escape', target: root.getElementById('b') });
  });

  it('then the app steps in order, then history, then leave', () => {
    const root = page('<button class="scrim"></button><button class="back"></button>');
    const steps = [{ selector: '.missing' }, { selector: '.back', action: 'click' }, { selector: '.scrim' }];
    expect(backStep({ root, steps }).target).toBe(root.querySelector('.back'));
    expect(backStep({ root, steps: [{ selector: '.scrim', action: 'escape' }] }).kind).toBe('escape');
    expect(backStep({ root: page(''), canGoBack: (s) => s?.depth > 0, state: { depth: 1 } })).toEqual({ kind: 'history' });
    expect(backStep({ root: page(''), canGoBack: () => { throw new Error('x'); } })).toEqual({ kind: 'leave' });
    expect(backStep({ root: page('') })).toEqual({ kind: 'leave' });
  });

  it('runBackStep clicks, sends Escape, goes back or minimises', () => {
    const root = page('<button id="b"></button>');
    const b = root.getElementById('b');
    const click = vi.fn(); b.addEventListener('click', click);
    const keys = []; root.addEventListener('keydown', (e) => keys.push(e.key));
    runBackStep({ kind: 'click', target: b });
    runBackStep({ kind: 'escape', target: b });
    const history = { back: vi.fn() };
    runBackStep({ kind: 'history' }, { history });
    const cap = fakeCapacitor();
    runBackStep({ kind: 'leave' }, { capacitor: cap });
    expect(click).toHaveBeenCalledOnce();
    expect(keys).toEqual(['Escape']);
    expect(history.back).toHaveBeenCalledOnce();
    expect(cap.Plugins.App.minimizeApp).toHaveBeenCalledOnce();
  });
});

describe('initAndroidApp', () => {
  it('does nothing in a browser', () => {
    const stop = initAndroidApp({ capacitor: fakeCapacitor({ native: false }) });
    expect(document.documentElement.dataset.nativeApp).toBeUndefined();
    stop();
  });

  it('marks the page, wires the back button and removes it on stop', () => {
    const cap = fakeCapacitor();
    document.body.innerHTML = '<button class="close"></button>';
    const click = vi.fn();
    document.querySelector('.close').addEventListener('click', click);
    const stop = initAndroidApp({ capacitor: cap, steps: [{ selector: '.close' }] });
    expect(document.documentElement.dataset.nativeApp).toBe('android');
    cap.listeners.backButton();
    expect(click).toHaveBeenCalledOnce();
    stop();
    return Promise.resolve().then(() => expect(cap.removed.sort()).toEqual(['appUrlOpen', 'backButton']));
  });

  it('hands blob download links to the app with their names; leaves other links alone', async () => {
    const port = { postMessage: vi.fn() };
    window.AppDownloads = port;
    const fetch = vi.fn(async () => ({ blob: async () => new Blob(['hello'], { type: 'text/plain' }) }));
    vi.stubGlobal('fetch', fetch);
    try {
      const stop = initAndroidApp({ capacitor: fakeCapacitor() });
      document.body.innerHTML = '<a id="blob" href="blob:https://app.example.com/1" download="notes.txt">x</a><a id="srv" href="#files-1" download>y</a>';
      const blobClick = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.getElementById('blob').dispatchEvent(blobClick);
      expect(blobClick.defaultPrevented).toBe(true);
      const srvClick = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.getElementById('srv').dispatchEvent(srvClick);
      expect(srvClick.defaultPrevented).toBe(false);
      await waitFor(() => expect(port.postMessage).toHaveBeenCalledOnce());
      expect(JSON.parse(port.postMessage.mock.calls[0][0])).toEqual({ data: btoa('hello'), name: 'notes.txt', type: 'text/plain' });
      stop();
    } finally {
      delete window.AppDownloads;
      vi.unstubAllGlobals();
    }
  });

  it('saveBlobLink reports a failed read instead of throwing', async () => {
    const port = { postMessage: vi.fn() };
    await saveBlobLink({ href: 'blob:x', download: 'a' }, port, { fetch: async () => { throw new Error('gone'); } });
    expect(JSON.parse(port.postMessage.mock.calls[0][0])).toEqual({ error: 'gone' });
  });
});

describe('pickUpdate', () => {
  const info = { build: 'bbbbbbb', android: RELEASE };
  it('offers a newer app first, inside the app only', () => {
    expect(pickUpdate(info, 41, 'aaaaaaa', {})).toEqual({ kind: 'app', release: RELEASE, installed: 41 });
    expect(pickUpdate(info, null, 'aaaaaaa', {})).toEqual({ kind: 'web', build: 'bbbbbbb' });
    expect(pickUpdate(info, 42, 'bbbbbbb', {})).toBeNull();
  });
  it('Later hides that version only', () => {
    expect(pickUpdate(info, 41, 'bbbbbbb', { app: 42 })).toBeNull();
    expect(pickUpdate({ ...info, android: { ...RELEASE, versionCode: 43 } }, 41, 'bbbbbbb', { app: 42 }).kind).toBe('app');
    expect(pickUpdate(info, null, 'aaaaaaa', { web: 'bbbbbbb' })).toBeNull();
  });
  it('never offers a reload without both builds (dev)', () => {
    expect(pickUpdate({ build: '', android: null }, null, 'aaaaaaa', {})).toBeNull();
    expect(pickUpdate(info, null, '', {})).toBeNull();
    expect(pickUpdate(null, 41, 'a', {})).toBeNull();
  });
  it('dueForCheck: forced, first, then hourly', () => {
    expect(dueForCheck(null, 5)).toBe(true);
    expect(dueForCheck(0, CHECK_EVERY - 1)).toBe(false);
    expect(dueForCheck(0, CHECK_EVERY)).toBe(true);
    expect(dueForCheck(0, 1, true)).toBe(true);
  });
  it('keeps Later in storage and survives junk', () => {
    saveDismissed({ app: 42, web: 'bbbbbbb' });
    expect(readDismissed()).toEqual({ app: 42, web: 'bbbbbbb' });
    localStorage.setItem(UPDATE_LATER_KEY, '{nope');
    expect(readDismissed()).toEqual({});
    expect(releaseLine({ size: 6_100_000 })).toBe('6.1 MB');
    expect(releaseLine(RELEASE)).toMatch(/^6\.1 MB · /);
  });
});

describe('AppUpdateBar', () => {
  beforeEach(() => localStorage.clear());

  it('offers the new app inside the app, and Later hides it for good', async () => {
    const fetchVersion = vi.fn(async () => ({ build: 'bbbbbbb', android: RELEASE }));
    const { unmount } = render(<AppUpdateBar fetchVersion={fetchVersion} downloadUrl="/api/app/download" appName="Postbox" capacitor={fakeCapacitor()} />);
    expect(await screen.findByText(/A new version of the Postbox app is ready/)).toBeTruthy();
    expect(screen.getByText(/1\.0\.42/)).toBeTruthy();
    // jsdom can't follow the download link; the app's DownloadManager does.
    const noNav = (e) => e.preventDefault();
    document.addEventListener('click', noNav);
    const update = screen.getByRole('link', { name: 'Update' });
    expect(update.getAttribute('href')).toBe('/api/app/download');
    fireEvent.click(update);
    expect(screen.getByText(/Downloading the new app/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Update' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('status')).toBeNull();
    unmount();
    document.removeEventListener('click', noNav);
    render(<AppUpdateBar fetchVersion={fetchVersion} downloadUrl="/d" capacitor={fakeCapacitor()} />);
    await waitFor(() => expect(fetchVersion).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('offers Reload in a browser when the site was deployed since the page loaded', async () => {
    render(<AppUpdateBar fetchVersion={async () => ({ build: 'bbbbbbb', android: RELEASE })} build="aaaaaaa" appName="Hub" capacitor={null} />);
    expect(await screen.findByText(/Hub was updated/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('shows nothing when current, and nothing when the check fails', async () => {
    const ok = vi.fn(async () => ({ build: 'aaaaaaa', android: RELEASE }));
    render(<AppUpdateBar fetchVersion={ok} build="aaaaaaa" capacitor={fakeCapacitor({ build: '42' })} />);
    await waitFor(() => expect(ok).toHaveBeenCalled());
    const fail = vi.fn(async () => { throw new Error('offline'); });
    render(<AppUpdateBar fetchVersion={fail} build="aaaaaaa" capacitor={null} />);
    await waitFor(() => expect(fail).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not ask again when the parent re-renders with a new inline fetchVersion', async () => {
    const calls = vi.fn(async () => ({ build: 'a', android: null }));
    const { rerender } = render(<AppUpdateBar fetchVersion={() => calls()} capacitor={null} />);
    await waitFor(() => expect(calls).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 3; i++) rerender(<AppUpdateBar fetchVersion={() => calls()} capacitor={null} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('checks again when the page comes back, but not within the hour', async () => {
    const fetchVersion = vi.fn(async () => ({ build: 'a', android: null }));
    render(<AppUpdateBar fetchVersion={fetchVersion} capacitor={null} />);
    await waitFor(() => expect(fetchVersion).toHaveBeenCalledTimes(1));
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    expect(fetchVersion).toHaveBeenCalledTimes(1);
    const now = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + CHECK_EVERY + 1);
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(fetchVersion).toHaveBeenCalledTimes(2));
    spy.mockRestore();
  });
});
