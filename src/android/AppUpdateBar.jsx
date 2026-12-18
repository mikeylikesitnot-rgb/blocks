import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner } from '../States.jsx';
import { Button } from '../Button.jsx';
import { installedApp } from './native.js';
import { CHECK_EVERY, dueForCheck, pickUpdate, readDismissed, saveDismissed, UPDATE_LATER_KEY } from './updates.js';

/**
 * Asks the server what is newest: on open, then at most hourly when the page comes back to the
 * front or back online. fetchVersion() resolves to { build, android } (appReleaseRouter's
 * GET /version, or the app's own endpoint with that shape). Offline or signed out: tries again
 * next time.
 */
export function useAppUpdate({ fetchVersion, build = '', storageKey = UPDATE_LATER_KEY, capacitor, every = CHECK_EVERY } = {}) {
  const [info, setInfo] = useState(null);
  const [installed, setInstalled] = useState(null);
  const [dismissed, setDismissed] = useState(() => readDismissed(storageKey));
  // Latest props in refs: an inline fetchVersion is a new function on every render, and must not
  // restart the checks (that would ask the server on every render, not hourly).
  const fetchRef = useRef(fetchVersion);
  const capRef = useRef(capacitor);
  fetchRef.current = fetchVersion;
  capRef.current = capacitor;
  const enabled = !!fetchVersion;
  useEffect(() => {
    if (!enabled) return undefined;
    let gone = false;
    let last = null;
    const check = async (force) => {
      const now = Date.now();
      if (!dueForCheck(last, now, force, every)) return;
      try {
        const [v, app] = await Promise.all([fetchRef.current(), installedApp(capRef.current)]);
        last = now;
        if (gone) return;
        setInfo(v);
        setInstalled(app);
      } catch {
        // Offline or signed out.
      }
    };
    void check(true);
    const onVisible = () => { if (document.visibilityState === 'visible') void check(false); };
    // A tab left in front all day still hears of a deploy within the hour.
    const timer = window.setInterval(onVisible, every);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      gone = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [enabled, every]);
  const update = info ? pickUpdate(info, installed?.code ?? null, build, dismissed) : null;
  const later = useCallback(() => {
    if (!update) return;
    const next = update.kind === 'app' ? { ...dismissed, app: update.release.versionCode } : { ...dismissed, web: update.build };
    saveDismissed(next, storageKey);
    setDismissed(next);
  }, [update, dismissed, storageKey]);
  return { info, installed, update, later };
}

/**
 * "A new version of the <app> app is ready" inside the Android app (Update downloads the APK;
 * Android then asks before installing), and "<app> was updated" with Reload wherever the page is
 * older than the server. Later hides that version. Renders nothing when there is no update.
 */
export function AppUpdateBar({ fetchVersion, downloadUrl, appName = 'The app', build = '', storageKey, capacitor, every, className }) {
  const { update, later } = useAppUpdate({ fetchVersion, build, storageKey, capacitor, every });
  const [downloading, setDownloading] = useState(false);
  if (!update) return null;
  if (update.kind === 'app') {
    const version = String(update.release.versionName || '').split(' ')[0];
    return (
      <Banner tone="info" className={className}>
        {downloading
          ? <><strong>Downloading the new app.</strong> Tap the download in your notifications, then Install.</>
          : <><strong>A new version of the {appName} app is ready</strong>{version ? ` (${version})` : ''}.</>}
        <span className="mk-update-bar-actions">
          {!downloading && downloadUrl && <Button size="sm" href={downloadUrl} onClick={() => setDownloading(true)}>Update</Button>}
          <Button size="sm" variant="ghost" onClick={later}>Later</Button>
        </span>
      </Banner>
    );
  }
  return (
    <Banner tone="info" className={className}>
      <strong>{appName} was updated.</strong> Reload to get the newest version.
      <span className="mk-update-bar-actions">
        <Button size="sm" onClick={() => window.location.reload()}>Reload</Button>
        <Button size="sm" variant="ghost" onClick={later}>Later</Button>
      </span>
    </Banner>
  );
}
