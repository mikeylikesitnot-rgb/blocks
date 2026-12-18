import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import {
  alertsStatus, disableAlerts, enableAlerts, onAlertOpened, openAlertSettings, PhoneAlerts, pushClient, refreshAlerts, setAlertChannels,
} from '../src/android/index.js';

afterEach(cleanup);

/** The AppAlerts plugin as the bridge exposes it, faked. */
function fakeApp({ available = true, allowed = true, device = null, user = null, tokenChanged = false, blocked = false } = {}) {
  const state = { device, user, tokenChanged, channels: null, actionPath: null };
  const listeners = {};
  const AppAlerts = {
    status: vi.fn(async () => ({ available, allowed, device: state.device, user: state.user, tokenChanged: state.tokenChanged })),
    enable: vi.fn(async ({ prompt }) => {
      if (!available) throw Object.assign(new Error('Alerts aren\'t set up in this copy of the app yet.'), { code: 'unavailable' });
      if (blocked) throw Object.assign(new Error('Notifications are off for this app.'), { code: 'blocked' });
      return { token: 'fcm-new', key: 'k'.repeat(44), name: 'Google Pixel 8', prompt };
    }),
    saveDevice: vi.fn(async ({ id, user: u, actionPath }) => { Object.assign(state, { device: id, user: id ? u : null, actionPath: id ? actionPath : null, tokenChanged: false }); }),
    setChannels: vi.fn(async ({ channels }) => { state.channels = channels; }),
    openSettings: vi.fn(async () => {}),
    addListener: vi.fn((name, fn) => { listeners[name] = fn; return Promise.resolve({ remove: () => delete listeners[name] }); }),
  };
  return { cap: { isNativePlatform: () => true, Plugins: { AppAlerts } }, AppAlerts, state, listeners };
}

function fakeClient(devices = []) {
  let n = 0;
  return {
    actionPath: '/api/push/action',
    devices,
    register: vi.fn(async (body) => { const id = `dev-${++n}`; devices.push({ id, name: body.name, prefs: body.prefs || {} }); return { id }; }),
    list: vi.fn(async () => devices),
    update: vi.fn(async (id, prefs) => { const d = devices.find((x) => x.id === id); if (d) d.prefs = prefs; return { ok: true }; }),
    remove: vi.fn(async () => ({ ok: true })),
  };
}

const CHANNELS = [{ id: 'leads', name: 'NextGen Leads', description: 'New website leads' }, { id: 'tasks', name: 'Tasks' }];

describe('alerts in a browser', () => {
  it('do nothing', async () => {
    const browser = { isNativePlatform: () => false };
    expect(await alertsStatus({ capacitor: browser })).toEqual({ native: false, available: false, on: false });
    expect(await refreshAlerts({ capacitor: browser })).toBe('browser');
    await expect(enableAlerts({ capacitor: browser, client: fakeClient() })).rejects.toMatchObject({ code: 'unavailable' });
    expect(onAlertOpened(() => {}, { capacitor: browser })).toBeTypeOf('function');
    await disableAlerts({ capacitor: browser });
    await openAlertSettings({ capacitor: browser });
  });
});

describe('enableAlerts / disableAlerts / refreshAlerts', () => {
  it('switches on: channels, permission prompt, sign-up, then remembers phone, person and action path', async () => {
    const app = fakeApp();
    const client = fakeClient();
    const id = await enableAlerts({ client, user: 7, channels: CHANNELS, prefs: { channels: { leads: true } }, capacitor: app.cap });
    expect(id).toBe('dev-1');
    expect(app.AppAlerts.enable).toHaveBeenCalledWith({ prompt: true });
    expect(app.state.channels).toEqual([{ id: 'leads', name: 'NextGen Leads', description: 'New website leads' }, { id: 'tasks', name: 'Tasks', description: '' }]);
    expect(client.register).toHaveBeenCalledWith({ token: 'fcm-new', key: 'k'.repeat(44), name: 'Google Pixel 8', replaces: undefined, prefs: { channels: { leads: true } } });
    expect(app.state).toMatchObject({ device: 'dev-1', user: '7', actionPath: '/api/push/action' });
    expect(await alertsStatus({ capacitor: app.cap })).toMatchObject({ native: true, on: true, device: 'dev-1' });
  });

  it('passes Android\'s refusal on with its code', async () => {
    await expect(enableAlerts({ client: fakeClient(), user: 7, capacitor: fakeApp({ blocked: true }).cap })).rejects.toMatchObject({ code: 'blocked', message: /Notifications are off/ });
  });

  it('switches off on the server and the phone, even offline', async () => {
    const app = fakeApp({ device: 'dev-9', user: '7' });
    const client = fakeClient();
    client.remove.mockRejectedValueOnce(new Error('offline'));
    await disableAlerts({ client, capacitor: app.cap });
    expect(client.remove).toHaveBeenCalledWith('dev-9');
    expect(app.state.device).toBeNull();
  });

  it('refresh: off stays off; signed out switches off; new token or person signs up again without a prompt', async () => {
    expect(await refreshAlerts({ client: fakeClient(), user: 7, capacitor: fakeApp().cap })).toBe('off');
    const out = fakeApp({ device: 'dev-1', user: '7' });
    expect(await refreshAlerts({ client: fakeClient(), user: null, capacitor: out.cap })).toBe('off');
    expect(out.state.device).toBeNull();
    const same = fakeApp({ device: 'dev-1', user: '7' });
    const c1 = fakeClient();
    expect(await refreshAlerts({ client: c1, user: 7, channels: CHANNELS, capacitor: same.cap })).toBe('on');
    expect(c1.register).not.toHaveBeenCalled();
    expect(same.AppAlerts.setChannels).toHaveBeenCalled();
    const renewed = fakeApp({ device: 'dev-1', user: '7', tokenChanged: true });
    const c2 = fakeClient();
    expect(await refreshAlerts({ client: c2, user: 7, capacitor: renewed.cap })).toBe('on');
    expect(renewed.AppAlerts.enable).toHaveBeenCalledWith({ prompt: false });
    expect(c2.register).toHaveBeenCalledWith(expect.objectContaining({ replaces: 'dev-1' }));
    expect(c2.register.mock.calls[0][0]).not.toHaveProperty('prefs');
    const other = fakeApp({ device: 'dev-1', user: '7' });
    const c3 = fakeClient();
    await refreshAlerts({ client: c3, user: 9, capacitor: other.cap });
    expect(other.state.user).toBe('9');
  });

  it('a tapped alert reaches the page with what to open', async () => {
    const app = fakeApp();
    const cb = vi.fn();
    const stop = onAlertOpened(cb, { capacitor: app.cap });
    app.listeners.open({ tag: 'lead:42', channel: 'leads', open: { path: '/leads/42' } });
    expect(cb).toHaveBeenCalledWith({ path: '/leads/42' }, expect.objectContaining({ tag: 'lead:42' }));
    stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(app.listeners.open).toBeUndefined();
  });

  it('setAlertChannels names unnamed types by their id', async () => {
    const app = fakeApp();
    await setAlertChannels([{ id: 'mail' }], { capacitor: app.cap });
    expect(app.state.channels).toEqual([{ id: 'mail', name: 'mail', description: '' }]);
  });
});

describe('pushClient', () => {
  it('talks to pushRouter and knows where buttons post', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ id: 'd1' }) }));
    const c = pushClient('/api/push/', { fetch });
    expect(c.actionPath).toBe('/api/push/action');
    expect(pushClient('https://app.example.com/api/push').actionPath).toBe('/api/push/action');
    await c.register({ token: 't' });
    expect(fetch).toHaveBeenCalledWith('/api/push/devices', expect.objectContaining({ method: 'POST', credentials: 'include', body: '{"token":"t"}' }));
    await c.update('a/b', { x: 1 });
    expect(fetch.mock.calls[1][0]).toBe('/api/push/devices/a%2Fb');
    const bad = pushClient('/api/push', { fetch: async () => ({ ok: false, status: 401, json: async () => ({ error: 'Sign in first.' }) }) });
    await expect(bad.list()).rejects.toMatchObject({ status: 401, message: 'Sign in first.' });
  });
});

describe('PhoneAlerts', () => {
  it('shows nothing (or your note) in a browser', async () => {
    const { container } = render(<PhoneAlerts client={fakeClient()} capacitor={{ isNativePlatform: () => false }} browserNote={<p>Install the Android app for alerts.</p>} />);
    expect(await screen.findByText('Install the Android app for alerts.')).toBeTruthy();
    expect(container.querySelector('[role=switch]')).toBeNull();
  });

  it('says when this build has no alerts and keeps the switch off', async () => {
    render(<PhoneAlerts client={fakeClient()} capacitor={fakeApp({ available: false }).cap} />);
    expect(await screen.findByText(/aren't set up in this copy/)).toBeTruthy();
    expect(screen.getByRole('switch', { name: /Alerts/ }).disabled).toBe(true);
  });

  it('switches on with every type ticked, then a type off, Change sounds, then off', async () => {
    const app = fakeApp();
    const client = fakeClient();
    render(<PhoneAlerts client={client} user={7} channels={CHANNELS} capacitor={app.cap} />);
    const main = await screen.findByRole('switch', { name: /^Alerts/ });
    expect(main.checked).toBe(false);
    fireEvent.click(main);
    await waitFor(() => expect(screen.getByRole('switch', { name: /^Alerts/ }).checked).toBe(true));
    expect(client.register).toHaveBeenCalledWith(expect.objectContaining({ prefs: { channels: { leads: true, tasks: true } } }));
    expect(screen.getByText('Alert me for')).toBeTruthy();
    const tasks = screen.getByRole('switch', { name: /^Tasks/ });
    expect(tasks.checked).toBe(true);
    fireEvent.click(tasks);
    await waitFor(() => expect(client.update).toHaveBeenCalledWith('dev-1', { channels: { leads: true, tasks: false } }));
    await waitFor(() => expect(screen.getByRole('switch', { name: /^Tasks/ }).checked).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Change sounds' }));
    expect(app.AppAlerts.openSettings).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('switch', { name: /^Alerts/ }));
    await waitFor(() => expect(screen.getByRole('switch', { name: /^Alerts/ }).checked).toBe(false));
    expect(client.remove).toHaveBeenCalledWith('dev-1');
    expect(screen.queryByText('Alert me for')).toBeNull();
  });

  it('explains a refusal from Android and offers its settings', async () => {
    const app = fakeApp({ blocked: true });
    render(<PhoneAlerts client={fakeClient()} user={7} capacitor={app.cap} />);
    fireEvent.click(await screen.findByRole('switch', { name: /^Alerts/ }));
    expect(await screen.findByText(/Notifications are off for this app/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(app.AppAlerts.openSettings).toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: /^Alerts/ }).checked).toBe(false);
  });
});
