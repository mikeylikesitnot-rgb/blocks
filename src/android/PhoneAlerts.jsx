import { useCallback, useEffect, useRef, useState } from 'react';
import { Panel } from '../Layout.jsx';
import { Banner } from '../States.jsx';
import { Button } from '../Button.jsx';
import { alertsStatus, disableAlerts, enableAlerts, openAlertSettings } from './alerts.js';

/** One labelled on/off switch (a native checkbox with role="switch"). */
function SwitchRow({ label, hint, checked, disabled, onChange }) {
  return (
    <label className="mk-switch-row">
      <span className="mk-switch-text">
        <span className="mk-switch-label">{label}</span>
        {hint && <span className="mk-switch-hint">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="mk-switch" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/**
 * Settings row for alerts on this phone: the on/off switch (Android asks its permission once),
 * a switch per notification type ("Alert me for"), and Change sounds. In a browser it shows
 * browserNote (default nothing).
 */
export function PhoneAlerts({ client, user, channels = [], actionPath, capacitor, title = 'Notifications on this phone', browserNote = null, className }) {
  const [status, setStatus] = useState(null);
  const [prefs, setPrefs] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // A ref, so an app passing pushClient(...) inline doesn't reload the list on every render.
  const clientRef = useRef(client);
  clientRef.current = client;

  const load = useCallback(async () => {
    const s = await alertsStatus({ capacitor });
    setStatus(s);
    const c = clientRef.current;
    if (s.on && c) {
      try {
        const mine = (await c.list()).find((d) => d.id === s.device);
        setPrefs(mine?.prefs || {});
      } catch { /* offline: switches show their defaults */ }
    }
  }, [capacitor]);
  useEffect(() => { void load(); }, [load]);

  if (!status) return null;
  if (!status.native) return browserNote;

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError({ message: e.message, code: e.code }); }
    await load();
    setBusy(false);
  };
  const toggle = (on) => run(async () => {
    if (on) {
      const all = Object.fromEntries(channels.map((c) => [c.id, true]));
      await enableAlerts({ client, user, channels, actionPath, capacitor, prefs: channels.length ? { channels: all } : undefined });
    } else {
      await disableAlerts({ client, capacitor });
    }
  });
  const pick = (id, on) => run(async () => {
    const next = { ...prefs, channels: { ...(prefs.channels || {}), [id]: on } };
    setPrefs(next);
    await client.update(status.device, next);
  });

  const hint = !status.available
    ? 'Alerts aren\'t set up in this copy of the app yet.'
    : status.on ? 'On. Alerts come even when the app is closed.' : 'Off. Switch on to get alerts when the app is closed.';
  return (
    <Panel title={title} className={className}>
      <div className="mk-phone-alerts">
        <SwitchRow label="Alerts" hint={hint} checked={status.on} disabled={busy || !status.available} onChange={toggle} />
        {error && (
          <Banner tone={error.code === 'blocked' ? 'warning' : 'danger'}>
            {error.message}
            {error.code === 'blocked' && (
              <span className="mk-update-bar-actions"><Button size="sm" variant="secondary" onClick={() => openAlertSettings({ capacitor })}>Open settings</Button></span>
            )}
          </Banner>
        )}
        {status.on && channels.length > 1 && (
          <fieldset className="mk-phone-alerts-types" disabled={busy}>
            <legend className="mk-eyebrow">Alert me for</legend>
            {channels.map((c) => (
              <SwitchRow key={c.id} label={c.name || c.id} hint={c.description} checked={prefs.channels?.[c.id] !== false} onChange={(on) => pick(c.id, on)} />
            ))}
          </fieldset>
        )}
        {status.on && (
          <div><Button size="sm" variant="secondary" onClick={() => openAlertSettings({ capacitor })}>Change sounds</Button></div>
        )}
      </div>
    </Panel>
  );
}
