import { useMemo, useState } from 'react';
import { Button, PageHeader, Panel, Segmented } from '../src/index.js';
import { AppUpdateBar, UPDATE_LATER_KEY, releaseLine } from '../src/android/index.js';

const RELEASE = { versionCode: 312, versionName: '1.0.312 (4f2c9ab)', size: 6_142_311, sha256: 'a'.repeat(64), builtAt: '2026-12-16T15:20:00Z' };

/* A stand-in for the bridge Capacitor injects into the page inside the app: installed build 311. */
const inApp = { isNativePlatform: () => true, Plugins: { App: { getInfo: async () => ({ build: '311', version: '1.0.311 (9d1e0aa)' }) } } };

/* AppUpdateBar from @mn/blocks/android against a fake GET /version. */
export function AndroidDemo() {
  const [where, setWhere] = useState('app');
  const [round, setRound] = useState(0);
  const fetchVersion = useMemo(() => async () => ({ build: '4f2c9ab', android: RELEASE }), []);
  const again = () => { localStorage.removeItem(`${UPDATE_LATER_KEY}-demo`); setRound((r) => r + 1); };
  return (
    <>
      <PageHeader title="Android app" subtitle="AppUpdateBar from @mn/blocks/android. ops/android-app.mjs makes the app; @mn/blocks/server/app-release serves the APK." />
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
        <Panel title="Postbox on your phone">
          <p style={{ margin: 0 }}>Newest: {RELEASE.versionName.split(' ')[0]} · {releaseLine(RELEASE)}</p>
        </Panel>
      </div>
    </>
  );
}
