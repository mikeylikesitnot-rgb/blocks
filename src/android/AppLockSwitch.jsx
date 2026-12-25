import { useCallback, useEffect, useState } from 'react';
import { Banner } from '../States.jsx';
import { isNativeApp } from './native.js';
import { SwitchRow } from './SwitchRow.jsx';

const lockPlugin = (capacitor) => (capacitor ?? globalThis.Capacitor)?.Plugins?.AppLock;

/** { available, on } for this phone's app lock; null in a browser, or in an app built before v0.131.0. */
export async function appLockStatus({ capacitor } = {}) {
  if (!isNativeApp(capacitor)) return null;
  try { return (await lockPlugin(capacitor)?.status?.()) ?? null; } catch { return null; }
}

/**
 * Settings switch for the app lock (AppLock.java): the app asks for the phone's fingerprint, face or
 * PIN when it opens and after 5 minutes away. For this phone only. Android asks for it once more to
 * switch it on or off. Shows nothing in a browser. onChange(on) after a change.
 */
export function AppLockSwitch({ capacitor, label = 'Lock this app', onChange }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(() => appLockStatus({ capacitor }).then(setStatus), [capacitor]);
  useEffect(() => { void load(); }, [load]);
  if (!status) return null;
  const toggle = async (on) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await lockPlugin(capacitor).set({ on }));
      onChange?.(on);
    } catch (e) {
      if (e?.code !== 'cancelled') setError(e?.message || 'Couldn\'t change the lock.');
      await load();
    }
    setBusy(false);
  };
  const hint = !status.available ? 'Set a screen lock in the phone\'s settings first.' : 'Asks for your fingerprint, face or PIN when it opens and after 5 minutes away.';
  return (
    <div className="mk-phone-alerts">
      <SwitchRow label={label} hint={hint} checked={status.on} disabled={busy || (!status.available && !status.on)} onChange={toggle} />
      {error && <Banner>{error}</Banner>}
    </div>
  );
}
