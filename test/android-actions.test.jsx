import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { AppSignInPage } from '../src/index.js';
import { AppLockSwitch, appLockStatus, canTakePhoto, leftPhoto, onAppAction, takePhoto } from '../src/android/index.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.google; window.history.replaceState(null, '', '/'); });
const app = (Plugins) => ({ isNativePlatform: () => true, Plugins });
const browser = { isNativePlatform: () => false, Plugins: {} };

describe('shortcuts and widgets (BLK-136)', () => {
  it('passes a name on until stopped; nothing in a browser or an older app', async () => {
    let fire;
    const remove = vi.fn();
    const capacitor = app({ AppActions: { addListener: (_n, fn) => { fire = fn; return Promise.resolve({ remove }); } } });
    const cb = vi.fn();
    const stop = onAppAction(cb, { capacitor });
    fire({ name: 'photo' }); fire({});
    expect(cb.mock.calls).toEqual([['photo']]);
    stop();
    fire({ name: 'photo' });
    expect(cb).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(remove).toHaveBeenCalled());
    // A tap that waited: a listener stopped before it came leaves it for the next, which gets it once.
    let pending = { id: 'x1', name: 'scan' };
    const AppActions = { addListener: (_n, fn) => { fire = fn; return Promise.resolve({ remove }); }, take: async () => ({ action: pending }), done: vi.fn(async () => { pending = undefined; }) };
    const first = vi.fn(), second = vi.fn();
    onAppAction(first, { capacitor: app({ AppActions }) })();
    onAppAction(second, { capacitor: app({ AppActions }) });
    fire({ id: 'x1', name: 'scan' });
    await waitFor(() => expect(AppActions.done).toHaveBeenCalledWith({ id: 'x1' }));
    await Promise.resolve();
    expect(first).not.toHaveBeenCalled();
    expect(second.mock.calls).toEqual([['scan']]);
    for (const c of [browser, app({})]) expect(() => onAppAction(cb, { capacitor: c })()).not.toThrow();
  });
});

describe('the camera without a file input (BLK-136)', () => {
  const camera = (over) => ({
    take: vi.fn(async () => ({ photo: { key: 'k', size: 5, takenAt: Date.UTC(2026, 11, 24, 12) } })),
    left: vi.fn(async () => ({ photos: [] })),
    read: vi.fn(async ({ offset, length }) => ({ data: btoa('hello'.slice(offset, offset + length)) })),
    done: vi.fn(async () => {}), ...over,
  });
  it('hands over the photo, and lets go of the app\'s copy only once it is saved', async () => {
    const AppCamera = camera();
    let saved, key;
    const order = [];
    AppCamera.done.mockImplementation(async () => { order.push('done'); });
    const file = await takePhoto(async (f, p) => { await Promise.resolve(); saved = f; key = p.key; order.push('saved'); }, { capacitor: app({ AppCamera }) });
    expect(saved).toBe(file);
    expect(key).toBe('k');
    expect(file.type).toBe('image/jpeg');
    expect(file.name).toMatch(/^Photo 2026-12-24 [\d.]+\.jpg$/);
    expect(file.size).toBe(5);
    expect(order).toEqual(['saved', 'done']);
  });
  it('keeps the photo when saving it failed', async () => {
    const AppCamera = camera();
    await expect(takePhoto(async () => { throw new Error('full'); }, { capacitor: app({ AppCamera }) })).rejects.toThrow('full');
    expect(AppCamera.done).not.toHaveBeenCalled();
  });
  it('hands over every photo left behind, oldest first, past one that fails', async () => {
    const AppCamera = camera({ left: async () => ({ photos: ['a', 'b', 'c'].map((key) => ({ key, size: 5, takenAt: 1 })) }) });
    const seen = [];
    await expect(leftPhoto(async (_f, p) => { seen.push([p.key, p.last]); if (p.key === 'a') throw new Error('full'); }, { capacitor: app({ AppCamera }) })).rejects.toThrow('full');
    expect(seen).toEqual([['a', false], ['b', false], ['c', true]]);
    expect(AppCamera.done.mock.calls.map(([d]) => d.key)).toEqual(['b', 'c']);
  });
  it('closing the camera is not an error; a browser has none', async () => {
    const cb = vi.fn();
    expect(await takePhoto(cb, { capacitor: app({ AppCamera: camera({ take: async () => ({ photo: null }) }) }) })).toBeNull();
    expect(await leftPhoto(cb, { capacitor: app({ AppCamera: camera() }) })).toEqual([]);
    expect(await leftPhoto(cb, { capacitor: browser })).toEqual([]);
    expect(cb).not.toHaveBeenCalled();
    expect(canTakePhoto(browser)).toBe(false);
    await expect(takePhoto(cb, { capacitor: browser })).rejects.toThrow(/no camera/);
  });
});

describe('AppLockSwitch (BLK-136)', () => {
  const lock = (state, set) => ({ status: async () => ({ ...state }), set: vi.fn(set ?? (async ({ on }) => { state.on = on; return { ...state }; })) });
  it('switches the lock on, and shows nothing in a browser', async () => {
    const AppLock = lock({ available: true, on: false });
    render(<AppLockSwitch capacitor={app({ AppLock })} />);
    fireEvent.click(await screen.findByRole('switch', { name: /Lock this app/ }));
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked') ?? String(screen.getByRole('switch').checked)).toBe('true'));
    expect(AppLock.set).toHaveBeenCalledWith({ on: true });
    cleanup();
    const { container } = render(<AppLockSwitch capacitor={browser} />);
    await appLockStatus({ capacitor: browser });
    expect(container.textContent).toBe('');
  });
  it('stays off after a cancel, says why it failed, and needs a screen lock', async () => {
    const fail = (code, message) => lock({ available: true, on: false }, async () => { throw Object.assign(new Error(message), { code }); });
    render(<AppLockSwitch capacitor={app({ AppLock: fail('cancelled', 'Cancelled') })} />);
    fireEvent.click(await screen.findByRole('switch'));
    await waitFor(() => expect(screen.getByRole('switch').disabled).toBe(false));
    expect(screen.queryByText('Cancelled')).toBeNull();
    cleanup();
    render(<AppLockSwitch capacitor={app({ AppLock: fail('failed', 'Too many tries') })} />);
    fireEvent.click(await screen.findByRole('switch'));
    expect(await screen.findByText('Too many tries')).toBeTruthy();
    cleanup();
    render(<AppLockSwitch capacitor={app({ AppLock: lock({ available: false, on: false }) })} />);
    expect((await screen.findByRole('switch')).disabled).toBe(true);
    expect(screen.getByText(/Set a screen lock/)).toBeTruthy();
  });
});

describe('AppSignInPage (BLK-136)', () => {
  function chrome(answer, hash = '#state=s1&nonce=n1') {
    window.history.replaceState(null, '', `/app-sign-in${hash}`);
    const google = {};
    window.google = { accounts: { id: { initialize: vi.fn((o) => { google.options = o; }), renderButton: vi.fn(), prompt: vi.fn(), cancel: vi.fn() } } };
    const posts = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (url.endsWith('/config')) return { ok: true, status: 200, json: async () => ({ google: 'cid' }) };
      posts.push([url, JSON.parse(init.body)]);
      return { ok: true, status: 200, json: async () => answer };
    }));
    return { google, posts };
  }
  it('asks Google with the nonce, sends the token with the state, and goes back to the app', async () => {
    const { google, posts } = chrome({ to: 'com.example.app://login?ticket=t1' });
    const go = vi.fn();
    render(<AppSignInPage appName="Papers" go={go} />);
    await waitFor(() => expect(google.options?.nonce).toBe('n1'));
    expect(window.location.hash).toBe('');
    expect(window.google.accounts.id.prompt).not.toHaveBeenCalled();
    google.options.callback({ credential: 'tok' });
    await waitFor(() => expect(go).toHaveBeenCalledWith('com.example.app://login?ticket=t1'));
    expect(posts).toEqual([['/api/auth/google/app/page', { credential: 'tok', state: 's1' }]]);
    expect((await screen.findByRole('link', { name: 'Open Papers' })).getAttribute('href')).toBe('com.example.app://login?ticket=t1');
  });
  it('follows only an app link, lets the app take over an answer, and explains a bare visit', async () => {
    const bad = chrome({ to: 'javascript://login?x' });
    const go = vi.fn();
    render(<AppSignInPage go={go} />);
    await waitFor(() => expect(bad.google.options).toBeTruthy());
    bad.google.options.callback({ credential: 'tok' });
    expect(await screen.findByText(/didn’t finish/)).toBeTruthy();
    expect(go).not.toHaveBeenCalled();
    cleanup();
    const other = chrome({ hub: 'https://hub.example.com' });
    const onAnswer = vi.fn(() => true);
    render(<AppSignInPage go={go} onAnswer={onAnswer} />);
    await waitFor(() => expect(other.google.options).toBeTruthy());
    other.google.options.callback({ credential: 'tok' });
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith({ hub: 'https://hub.example.com' }));
    expect(go).not.toHaveBeenCalled();
    cleanup();
    chrome({}, '');
    render(<AppSignInPage appName="Papers" />);
    expect(screen.getByText(/Open Papers on your phone/)).toBeTruthy();
  });
});
