import { useMemo, useState } from 'react';
import { Button, PageHeader, Panel, Segmented, useToast } from '../src/index.js';
import { AppUpdateBar, PhoneAlerts, UPDATE_LATER_KEY, releaseLine } from '../src/android/index.js';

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
  const fetchVersion = useMemo(() => async () => ({ build: '4f2c9ab', android: RELEASE }), []);
  const again = () => { localStorage.removeItem(`${UPDATE_LATER_KEY}-demo`); setRound((r) => r + 1); };
  return (
    <>
      <PageHeader title="Android app" subtitle="AppUpdateBar and PhoneAlerts from @mn/blocks/android. ops/android-app.mjs makes the app; @mn/blocks/server/app-release serves the APK and @mn/blocks/server/push sends alerts." />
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
        <Panel title="Postbox on your phone">
          <p style={{ margin: 0 }}>Newest: {RELEASE.versionName.split(' ')[0]} · {releaseLine(RELEASE)}</p>
        </Panel>
      </div>
    </>
  );
}
