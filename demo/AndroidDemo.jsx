import { useEffect, useMemo, useState } from 'react';
import { Button, PageHeader, Panel, Segmented, useToast } from '../src/index.js';
import { AppLockSwitch, AppUpdateBar, PhoneAlerts, UPDATE_LATER_KEY, onShared, releaseLine } from '../src/android/index.js';

const RELEASE = { versionCode: 312, versionName: '1.0.312 (4f2c9ab)', size: 6_142_311, sha256: 'a'.repeat(64), builtAt: '2026-12-16T15:20:00Z' };

/* A stand-in for the bridge Capacitor injects into the page inside the app: installed build 311. */
const inApp = { isNativePlatform: () => true, Plugins: { App: { getInfo: async () => ({ build: '311', version: '1.0.311 (9d1e0aa)' }) } } };

/* The app's AppAlerts plugin and pushRouter, faked in the page: switching on "asks" Android and signs up. */
function fakeAlerts(onSettings) {
  const phone = { device: null, user: null };
  const devices = [];
  const AppAlerts = {
    status: async () => ({ available: true, allowed: true, device: phone.device, user: phone.user, tokenChanged: false }),
    enable: async () => ({ token: 'demo-token', key: 'demo', name: 'Google Pixel 8' }),
    saveDevice: async ({ id, user }) => { phone.device = id; phone.user = id ? user : null; },
    setChannels: async () => {},
    openSettings: async () => onSettings(),
  };
  const client = {
    actionPath: '/api/push/action',
    register: async ({ prefs }) => { const id = `dev-${devices.length + 1}`; devices.push({ id, name: 'Google Pixel 8', prefs: prefs || {} }); return { id }; },
    list: async () => devices,
    update: async (id, prefs) => { const d = devices.find((x) => x.id === id); if (d) d.prefs = prefs; return { ok: true }; },
    remove: async (id) => { devices.splice(devices.findIndex((x) => x.id === id), 1); return { ok: true }; },
  };
  return { cap: { isNativePlatform: () => true, Plugins: { AppAlerts } }, client };
}
/* The app's AppShare plugin, faked: "Share" plays what Android hands over when a photo and a link are shared. */
function fakeShare() {
  const listeners = {};
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  let n = 0;
  const AppShare = {
    addListener: (name, fn) => { listeners[name] = fn; return Promise.resolve({ remove: () => { if (listeners[name] === fn) delete listeners[name]; } }); },
    take: async () => ({}),
    read: async () => ({ data: png }),
    done: async () => {},
  };
  const share = () => {
    n += 1;
    listeners.shared?.({ id: `demo-${n}`, text: 'https://www.nextgencarstrucks.com/inventory/2019-honda-civic', subject: '2019 Honda Civic', left: n > 1 ? 1 : 0,
      files: [{ key: 'x/0', name: 'IMG_2041.jpg', type: 'image/png', size: 68 }, { key: 'x/1', name: 'IMG_2042.jpg', type: 'image/png', size: 68 }] });
  };
  return { cap: { isNativePlatform: () => true, Plugins: { AppShare } }, share };
}

function SharedIn() {
  const fake = useMemo(fakeShare, []);
  const [got, setGot] = useState(null);
  useEffect(() => onShared(setGot, { capacitor: fake.cap }), [fake]);
  return (
    <Panel title="Shared into the app">
      <p style={{ margin: '0 0 12px' }}>Photos, files or text shared from another app arrive as one onShared event. The second share plays one item left out by the limits.</p>
      <Button size="sm" variant="secondary" onClick={fake.share}>Share 2 photos and a link</Button>
      {got && (
        <div style={{ marginTop: 12 }}>
          <p style={{ margin: '0 0 4px' }}><strong>{got.subject}</strong></p>
          <p style={{ margin: '0 0 4px', overflowWrap: 'anywhere' }}>{got.text}</p>
          <ul style={{ margin: 0, paddingLeft: 20 }}>{got.files.map((f, i) => <li key={i}>{f.name} · {f.type} · {f.size} bytes</li>)}</ul>
          {got.left > 0 && <p style={{ margin: '4px 0 0', color: 'var(--mk-muted)' }}>{got.left} item left out (too many, too big or unreadable).</p>}
        </div>
      )}
    </Panel>
  );
}

/* The app's AppLock plugin, faked: Android would ask for the fingerprint here. */
function fakeLock() {
  const state = { available: true, on: false };
  const AppLock = { status: async () => ({ ...state }), set: async ({ on }) => { state.on = on; return { ...state }; } };
  return { isNativePlatform: () => true, Plugins: { AppLock } };
}

const ALERT_TYPES = [
  { id: 'leads', name: 'NextGen Leads', description: 'New website leads and customers texting back' },
  { id: 'tasks', name: 'Tasks', description: 'Tasks assigned to you' },
];

/* AppUpdateBar from @mn/blocks/android against a fake GET /version. */
export function AndroidDemo() {
  const [where, setWhere] = useState('app');
  const [round, setRound] = useState(0);
  const toast = useToast();
  const alerts = useMemo(() => fakeAlerts(() => toast('Android would open its notification settings here.')), [toast]);
  const lock = useMemo(fakeLock, []);
  const fetchVersion = useMemo(() => async () => ({ build: '4f2c9ab', android: RELEASE }), []);
  const again = () => { localStorage.removeItem(`${UPDATE_LATER_KEY}-demo`); setRound((r) => r + 1); };
  return (
    <>
      <PageHeader title="Android app" subtitle="AppUpdateBar, PhoneAlerts, AppLockSwitch and onShared from @mn/blocks/android (LoginPage switches to Google through a Chrome tab inside the app). ops/android-app.mjs makes the app; @mn/blocks/server/app-release serves the APK and @mn/blocks/server/push sends alerts." />
      <div style={{ display: 'grid', gap: 16 }}>
        <Panel>
          <p style={{ margin: '0 0 8px' }}>Where the page is open: in the Android app (build 311 installed) or a browser tab loaded before the last deploy.</p>
          <Segmented label="Page open in" value={where} onChange={(v) => { setWhere(v); again(); }} items={[{ value: 'app', label: 'In the app' }, { value: 'web', label: 'In a browser' }]} />
          <div style={{ marginTop: 12 }}>
            <Button size="sm" variant="secondary" onClick={again}>Show again after Later</Button>
          </div>
        </Panel>
        <AppUpdateBar
          key={`${where}-${round}`}
          fetchVersion={fetchVersion}
          downloadUrl="#download"
          appName="Postbox"
          build={where === 'web' ? '0aa1b2c' : '4f2c9ab'}
          capacitor={where === 'app' ? inApp : null}
          storageKey={`${UPDATE_LATER_KEY}-demo`}
        />
        <PhoneAlerts client={alerts.client} user="demo@example.com" channels={ALERT_TYPES} capacitor={alerts.cap} />
        <Panel title="App lock"><AppLockSwitch capacitor={lock} /></Panel>
        <SharedIn />
        <Panel title="Postbox on your phone">
          <p style={{ margin: 0 }}>Newest: {RELEASE.versionName.split(' ')[0]} · {releaseLine(RELEASE)}</p>
        </Panel>
      </div>
    </>
  );
}
