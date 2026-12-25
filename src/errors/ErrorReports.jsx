import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '../Badge.jsx';
import { Button } from '../Button.jsx';
import { Disclosure } from '../Disclosure.jsx';
import { Tabs } from '../Layout.jsx';
import { useToast } from '../Overlay.jsx';
import { Banner, EmptyState, SkeletonRows } from '../States.jsx';
import { Ago } from '../time.jsx';
import { errorsClient } from './report.js';

const EMPTY = { open: ['No open errors', 'New ones show up here by themselves.'], resolved: ['Nothing resolved yet'], ignored: ['Nothing ignored'] };

/**
 * The list of what broke, for an admin page: Open, Resolved and Ignored, each error once with how often and when,
 * and its details on a click. Resolved ones come back to Open if they happen again; ignored ones stay quiet.
 *   <ErrorReports apiBase="/api/errors" />        (inside OverlayProvider)
 */
export function ErrorReports({ apiBase = '/api/errors', client: clientProp }) {
  const client = useMemo(() => clientProp || errorsClient(apiBase), [clientProp, apiBase]);
  const [status, setStatus] = useState('open');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const toast = useToast();
  const asked = useRef(0);

  const load = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const d = await client.list({ status });
      if (mine === asked.current) { setData({ ...d, status }); setError(null); }
    } catch (e) { if (mine === asked.current) setError(e.message); }
  }, [client, status]);
  useEffect(() => { load(); return () => { asked.current++; }; }, [load]);

  const move = async (item, to) => {
    setBusy(item.id);
    try {
      await client.setStatus(item.id, to);
      await load();
      toast(to === 'open' ? 'Moved to Open' : to === 'resolved' ? 'Resolved. It comes back if it happens again.' : 'Ignored');
    } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };
  const counts = data?.counts || {};
  const items = data?.status === status ? data.items : null;

  return (
    <div className="mk-errors">
      <Tabs label="Errors" value={status} onChange={setStatus} items={[
        { value: 'open', label: 'Open', count: counts.open }, { value: 'resolved', label: 'Resolved', count: counts.resolved }, { value: 'ignored', label: 'Ignored', count: counts.ignored }]} />
      {error && items && <Banner onRetry={load}>{error}</Banner>}
      {error && !items ? <EmptyState variant="error" body={error} onRetry={load} />
        : !items ? <SkeletonRows rows={4} cols={3} />
          : !items.length ? <EmptyState title={EMPTY[status][0]} body={EMPTY[status][1]} />
            : (
              <ul className="mk-errors-list">
                {items.map((i) => (
                  <li key={i.id} className="mk-errors-item">
                    <p className="mk-errors-message">{i.message}</p>
                    <p className="mk-errors-meta">
                      <Badge tone={i.kind === 'server' ? 'accent' : 'info'}>{i.kind === 'server' ? 'Server' : 'Page'}</Badge>
                      <span>{i.count === 1 ? 'Once' : `${i.count.toLocaleString('en-US')} times`}</span>
                      <Ago value={i.lastSeen} prefix="last " />
                      {i.where && <span>{i.where}</span>}
                    </p>
                    <Disclosure summary="Details">
                      <dl className="mk-errors-facts">
                        {[['Where', i.url], ['First seen', new Date(i.firstSeen).toLocaleString()], ['Version', i.build], ['Person', i.userId], ['Browser', i.agent]]
                          .filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                      </dl>
                      {i.stack && <pre className="mk-errors-stack" tabIndex={0} aria-label="Stack trace">{i.stack}</pre>}
                    </Disclosure>
                    <div className="mk-errors-actions">
                      {status === 'open' ? (
                        <>
                          <Button size="sm" variant="secondary" loading={busy === i.id} disabled={!!busy} onClick={() => move(i, 'resolved')}>Resolve</Button>
                          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => move(i, 'ignored')}>Ignore</Button>
                        </>
                      ) : <Button size="sm" variant="secondary" loading={busy === i.id} disabled={!!busy} onClick={() => move(i, 'open')}>Reopen</Button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
    </div>
  );
}
