/*
 * <MarketplaceManager>: the whole Facebook Marketplace page (promoted from AutoDealer's Marketplace
 * tab and Project Hub's FB items). Lists everything that can be listed (the router's items plus the
 * app's own kinds, e.g. cars) with each one's Facebook state and figures; List on Facebook, Relist,
 * Take down and Sync run in this Chrome through the extension, with this Chrome's Facebook login. It
 * fills forms and never publishes or deletes; this page records only what Facebook showed or what
 * the person confirms.
 *
 * Several Facebook accounts are profiles: "Acting as" says which one this Chrome is signed in to, and
 * every listing, take-down and sync is done as that profile.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '../Badge.jsx';
import { Button } from '../Button.jsx';
import { CopyButton } from '../CopyButton.jsx';
import { Field, Input, SearchInput, Select, Textarea } from '../Inputs.jsx';
import { StatCard, StatGrid, Segmented } from '../Layout.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { Modal, useConfirm, useToast } from '../Overlay.jsx';
import { Banner, EmptyState, Skeleton } from '../States.jsx';
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from '../icons.jsx';
import { checkFiles } from '../Attachments.jsx';
import { cx } from '../cx.js';
import { marketplaceClient } from './client.js';
import { fbExtension, photoData } from './extension.js';
import { buildReview, listJob, syncJob, takeDownJob, takeDownManyJob } from './jobs.js';
import './marketplace.css';

export const ITEM_CONDITIONS = ['New', 'Used - Like New', 'Used - Good', 'Used - Fair'];
export const ITEM_STATUSES = ['Available', 'Pending', 'Sold'];
const MAX_PHOTOS = 20;
const TONE = { posted: 'success', 'price-changed': 'warning', 'take-down': 'warning', unconfirmed: 'info', running: 'info', removed: 'neutral', 'not-posted': 'neutral' };

/** The states the filter offers, and which rows each one keeps. */
export const MARKETPLACE_FILTERS = [
  { value: 'all', label: 'Everything', keep: () => true },
  { value: 'attention', label: 'Needs you', keep: (r) => !!r.state?.warn || r.state?.key === 'unconfirmed' },
  { value: 'live', label: 'Live on Facebook', keep: (r) => !!r.listing?.posted_at && !r.listing.removed_at },
  { value: 'unlisted', label: 'Not on Facebook', keep: (r) => r.status !== 'Sold' && (!r.state || ['removed', 'not-posted'].includes(r.state.key)) },
  { value: 'stale', label: 'Stale', keep: (r) => !!r.metrics?.stale },
  { value: 'renew', label: 'Renew due', keep: (r) => !!r.metrics?.renewDue },
  { value: 'sold', label: 'Sold', keep: (r) => r.status === 'Sold' },
];

const money = (n) => `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const errText = (e) => (e instanceof Error ? e.message : String(e));
const isLive = (l) => !!l?.posted_at && !l?.removed_at;

/** "Listed 4 days · 12 clicks · 3/day" from a listing's figures. */
export function figuresLine(m) {
  if (!m) return null;
  if (!m.live) return m.daysToSell != null ? `Sold in ${plural(m.daysToSell, 'day')}` : null;
  return [
    m.ageDays != null ? `Listed ${plural(m.ageDays, 'day')}` : null,
    m.clicks != null ? `${plural(m.clicks, 'click')}${m.clicksPerDay != null ? ` · ${m.clicksPerDay}/day` : ''}` : null,
    m.messages ? plural(m.messages, 'message') : null,
  ].filter(Boolean).join(' · ') || null;
}

const JOB_TITLE = { list: 'List on Facebook', relist: 'Relist on Facebook', takedown: 'Take down', bulk: 'Take down', stats: 'Sync with Facebook' };
const JOB_BADGE = { running: ['info', 'Running'], filled: ['success', 'Filled'], 'taken-down': ['success', 'Taken down'], unconfirmed: ['warning', 'Check Facebook'], done: ['success', 'Done'], error: ['danger', 'Stopped'] };

export function MarketplaceManager({
  client: clientProp,
  apiBase = '/api/marketplace',
  extension: extProp,
  photos: photosProp,
  beforeList,
  intro = 'Listing, take-down and sync run in this Chrome through the extension, with your Facebook login. It fills the form and never publishes.',
  profileKey = 'mn-marketplace-profile',
  onLoaded,
  className,
}) {
  const client = useMemo(() => clientProp || marketplaceClient(apiBase), [clientProp, apiBase]);
  const ext = useMemo(() => extProp || fbExtension(), [extProp]);
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [job, setJob] = useState(null);
  const [editing, setEditing] = useState(null); // item, 'new' or null
  const [posting, setPosting] = useState(null); // { row, listing } for "Is it live?"
  const [review, setReview] = useState(null);
  const [managing, setManaging] = useState(false);
  const [statsFor, setStatsFor] = useState(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [filter, setFilter] = useState('all');
  const [profileFilter, setProfileFilter] = useState('all');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [picked, setPicked] = useState(() => new Set());
  const [acting, setActingState] = useState(() => { try { return Number(localStorage.getItem(profileKey)) || null; } catch { return null; } });
  const run = useRef(0);

  const setActing = (id) => { setActingState(id); try { if (id) localStorage.setItem(profileKey, String(id)); else localStorage.removeItem(profileKey); } catch { /* private mode */ } };

  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;
  const load = useCallback(async () => {
    try { const d = await client.list(); setData(d); setError(''); loaded.current?.(d); return d; } catch (e) { setError(errText(e)); return null; }
  }, [client]);
  useEffect(() => { void load(); }, [load]);

  const profiles = data?.profiles ?? [];
  const pickable = profiles.filter((p) => !p.hidden);
  const profile = pickable.find((p) => p.id === acting) || (pickable.length === 1 ? pickable[0] : null);
  const mustPick = pickable.length > 1 && !profile;
  const kinds = data?.kinds ?? [];
  const kindLabel = (k) => kinds.find((x) => x.kind === k)?.label || k;
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const busy = job?.status === 'running' || review != null;

  /** One job at a time; a newer one (or Cancel) makes an older one's late answer a no-op. */
  const start = async (base, go) => {
    const mine = ++run.current;
    setJob({ ...base, status: 'running', log: [] });
    const deps = {
      api: client, ext, profile, profiles,
      photos: photosProp || ((urls) => photoData(urls)),
      cancelled: () => run.current !== mine,
      say: (log) => { if (run.current === mine) setJob((j) => (j ? { ...j, log } : j)); },
    };
    const result = await go(deps);
    if (result) void client.saveJobLog({ kind: base.kind, status: result.status, log: result.log, title: base.title || undefined, listingId: result.listingId ?? base.listingId, extVersion: ext.last?.version || undefined, reads: result.reads }).catch(() => {});
    if (!result || run.current !== mine) return;
    let review = [];
    if (result.reads?.length) {
      const fresh = await client.list().catch(() => null);
      if (run.current !== mine) return;
      if (fresh) { setData(fresh); review = buildReview(fresh.rows.filter((r) => r.kind === 'item').map((r) => r.item), result.reads); }
    }
    setJob((j) => ({ ...(j ?? base), ...base, status: result.status, log: result.log, listingId: result.listingId ?? base.listingId }));
    if (review.length) setReview(review);
    void load();
  };
  const cancel = () => { run.current += 1; setJob(null); void load(); };

  const listOn = async (row, { relistOf } = {}) => {
    let description;
    if (beforeList) {
      const pre = await beforeList(row);
      if (pre === false) return;
      description = pre?.description;
    }
    void start({ title: row.title, kind: relistOf ? 'relist' : 'list', rowKey: row.key }, (d) => listJob({ kind: row.kind, id: row.id, title: row.title, relistOf, description }, d));
  };
  const takeDown = (listing, title) => void start({ title, kind: 'takedown', listingId: listing.id }, (d) => takeDownJob(listing, d));
  const sync = () => void start({ title: profile?.name || '', kind: 'stats' }, (d) => syncJob(d));

  const record = async (fn, done) => {
    try { await fn(); if (done) toast.success(done); await load(); } catch (e) { toast.error(errText(e)); }
  };
  const removeItem = async (row) => {
    const ok = await confirm({
      title: `Delete “${row.title}”?`,
      body: isLive(row.listing) ? 'Its Facebook post is still up and stays up. It will show here, flagged, until you take it down.' : 'Its photos are deleted too.',
      confirmLabel: 'Delete item', danger: true,
    });
    if (ok) await record(() => client.removeItem(row.id), 'Deleted');
  };

  // ---- filters and selection
  const visible = useMemo(() => {
    const keep = MARKETPLACE_FILTERS.find((f) => f.value === filter)?.keep ?? (() => true);
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (kind === 'all' || r.kind === kind)
      && keep(r)
      && (profileFilter === 'all' || (profileFilter === 'none' ? r.listing?.profile_id == null : r.listing?.profile_id === Number(profileFilter)))
      && (ownerFilter === 'all' || r.owner === ownerFilter)
      && (!q || r.title.toLowerCase().includes(q)));
  }, [rows, kind, filter, query, profileFilter, ownerFilter]);
  const filtered = kind !== 'all' || filter !== 'all' || query || profileFilter !== 'all' || ownerFilter !== 'all';
  const clearFilters = () => { setKind('all'); setFilter('all'); setQuery(''); setProfileFilter('all'); setOwnerFilter('all'); };
  useEffect(() => {
    setPicked((p) => {
      const kept = [...p].filter((k) => rows.some((r) => r.key === k));
      return kept.length === p.size ? p : new Set(kept);
    });
  }, [rows]);
  const chosen = rows.filter((r) => picked.has(r.key));
  const toggle = (key) => setPicked((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const allPicked = visible.length > 0 && visible.every((r) => picked.has(r.key));
  const pickAll = () => setPicked(allPicked ? new Set() : new Set(visible.map((r) => r.key)));

  const liveChosen = chosen.filter((r) => isLive(r.listing));
  const priceChosen = chosen.filter((r) => r.state?.key === 'price-changed');
  const renewChosen = liveChosen.filter((r) => r.status !== 'Sold');
  const bulkRecord = async (action, list, word) => {
    try {
      const { results } = await client.bulk(action, list.map((r) => r.listing.id));
      const bad = results.filter((x) => !x.ok);
      if (bad.length) toast.error(`${results.length - bad.length} done. Not done: ${bad.map((b) => b.error).join('; ')}`);
      else toast.success(`${word} ${plural(results.length, 'listing')}`);
      setPicked(new Set());
      await load();
    } catch (e) { toast.error(errText(e)); }
  };
  const bulkTakeDown = () => {
    const list = liveChosen.map((r) => ({ ...r.listing, title: r.title }));
    setPicked(new Set());
    void start({ title: plural(list.length, 'listing'), kind: 'bulk' }, (d) => takeDownManyJob(list, d));
  };

  // ---- one row's buttons
  const actions = (row) => {
    const s = row.state?.key;
    const l = row.listing;
    const btn = (label, onClick, variant = 'secondary', needsChrome = false) => <Button size="sm" variant={variant} disabled={busy || (needsChrome && mustPick)} title={needsChrome && mustPick ? 'Pick “Acting as” first' : undefined} onClick={onClick}>{label}</Button>;
    const unlisted = !s || s === 'removed' || s === 'not-posted';
    const menu = [
      { label: 'Edit', hidden: row.kind !== 'item', onClick: () => setEditing(row.item) },
      { label: 'Relist (new post)', hidden: !l?.posted_at || row.status === 'Sold', disabled: busy || mustPick, onClick: () => void listOn(row, { relistOf: l.id }) },
      { label: 'Posted by hand…', hidden: !unlisted, onClick: () => setPosting({ row, listing: null }) },
      { label: 'Renewed today', hidden: !isLive(l) || row.status === 'Sold', onClick: () => void record(() => client.markRenewed(l.id), 'Marked renewed') },
      { label: 'Type in Facebook numbers…', hidden: !isLive(l), onClick: () => setStatsFor({ row, listing: l }) },
      { label: 'Taken down by hand', hidden: !isLive(l), onClick: () => void record(() => client.markRemoved(l.id), 'Marked as taken down') },
      { label: 'Reset (not filling)', hidden: s !== 'running' || busy, onClick: () => void record(() => client.finishRun(l.id, 'cancelled')) },
      'sep',
      { label: 'Delete item', danger: true, hidden: row.kind !== 'item', onClick: () => void removeItem(row) },
    ];
    return (
      <div className="mk-mp-actions">
        {unlisted && row.status !== 'Sold' && btn('List on Facebook', () => void listOn(row), 'primary', true)}
        {s === 'unconfirmed' && btn('Did you publish it?', () => setPosting({ row, listing: l }), 'primary')}
        {s === 'take-down' && btn('Take down', () => takeDown(l, row.title), 'primary', true)}
        {s === 'price-changed' && btn('I changed the FB price', () => setPosting({ row, listing: l }), 'primary')}
        {s === 'posted' && row.metrics?.renewDue && btn('Renewed', () => void record(() => client.markRenewed(l.id), 'Marked renewed'))}
        {(s === 'posted' || s === 'price-changed') && btn('Take down', () => takeDown(l, row.title), 'secondary', true)}
        <MenuButton label="More" ariaLabel={`More for ${row.title}`} items={menu} size="sm" variant="ghost" align="end" fixed />
      </div>
    );
  };

  const counts = useMemo(() => ({
    live: rows.filter((r) => isLive(r.listing)).length,
    needs: rows.filter((r) => r.state?.warn).length + (data?.attention?.length ?? 0),
    stale: rows.filter((r) => r.metrics?.stale).length,
  }), [rows, data]);
  const itemKind = kinds.find((k) => k.kind === 'item');

  return (
    <div className={cx('mk-mp', className)}>
      <div className="mk-mp-bar">
        <p className="mk-mp-intro">{intro}</p>
        <div className="mk-mp-bar-actions">
          {pickable.length > 0 && (
            <label className="mk-mp-acting">
              <span>Acting as</span>
              <Select value={profile?.id ?? ''} active={mustPick} onChange={(e) => setActing(Number(e.target.value) || null)} aria-label="Facebook profile this Chrome is signed in to">
                {pickable.length > 1 && <option value="">Pick a profile…</option>}
                {pickable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </label>
          )}
          <Button variant="ghost" onClick={() => setManaging(true)}>Profiles</Button>
          <Button variant="secondary" disabled={busy || mustPick} title={mustPick ? 'Pick “Acting as” first' : undefined} onClick={sync}>Sync with Facebook</Button>
          {itemKind && <Button variant="primary" icon={PlusIcon} onClick={() => setEditing('new')}>Add {itemKind.label.toLowerCase()}</Button>}
        </div>
      </div>

      {error && !data ? <EmptyState variant="error" title="Couldn't load the listings" body={error} onRetry={() => void load()} />
        : error ? <Banner onRetry={() => void load()}>{error}</Banner> : null}
      {!data && !error && <Skeleton className="mk-mp-skeleton" />}

      {data && (
        <StatGrid cols={3}>
          <StatCard label="Listed here" value={rows.length} sub={kinds.length > 1 ? kinds.map((k) => `${rows.filter((r) => r.kind === k.kind).length} ${k.plural.toLowerCase()}`).join(' · ') : `${rows.filter((r) => r.status === 'Sold').length} sold`} />
          <StatCard label="Live on Facebook" value={counts.live} sub={counts.stale ? `${counts.stale} stale` : undefined} onClick={() => setFilter('live')} />
          <StatCard label="Needs you" value={counts.needs} sub={counts.needs ? 'Take down or update a price' : 'Nothing to do'} onClick={() => setFilter('attention')} />
        </StatGrid>
      )}

      {job && (
        <section aria-label="Facebook job" className="mk-mp-job">
          <div className="mk-mp-job-head">
            <h2 className="mk-mp-job-title">{JOB_TITLE[job.kind]}{job.title ? `: ${job.title}` : ''}</h2>
            <Badge size="xs" tone={JOB_BADGE[job.status]?.[0]}>{JOB_BADGE[job.status]?.[1]}</Badge>
            <span className="mk-mp-grow" />
            {job.status === 'running' ? <Button size="sm" variant="secondary" onClick={cancel}>Cancel</Button>
              : <Button size="sm" variant="ghost" icon={XIcon} label="Close" onClick={() => setJob(null)} />}
          </div>
          <div className="mk-mp-log-wrap">
            <pre aria-live="polite" className="mk-mp-log">{job.log.length ? job.log.join('\n') : 'Starting…'}</pre>
            {job.log.length > 0 && <CopyButton text={job.log.join('\n')} label="Copy log" toast={false} className="mk-mp-log-copy" />}
          </div>
          {(job.kind === 'list' || job.kind === 'relist') && job.status === 'filled' && (
            <div className="mk-mp-ask">
              <span>Did you publish it?</span>
              <Button size="sm" variant="primary" onClick={() => { const row = rows.find((r) => r.key === job.rowKey); const listing = row && { id: job.listingId, removed_at: null, status: 'filled' }; if (row) setPosting({ row, listing }); }}>Yes, it's live</Button>
              <Button size="sm" variant="secondary" onClick={() => setJob(null)}>Not yet</Button>
            </div>
          )}
          {job.kind === 'takedown' && job.status === 'unconfirmed' && job.listingId != null && (
            <div className="mk-mp-ask">
              <span>Is it down on Facebook?</span>
              <Button size="sm" variant="primary" onClick={() => void record(() => client.markRemoved(job.listingId), 'Marked as taken down').then(() => setJob(null))}>Yes, it's down</Button>
              <Button size="sm" variant="secondary" onClick={() => setJob(null)}>No</Button>
            </div>
          )}
        </section>
      )}

      {data?.attention?.length > 0 && (
        <Banner tone="warning">
          <p className="mk-mp-banner-title">Still up on Facebook, but nothing here speaks for it</p>
          <ul className="mk-mp-banner-list">
            {data.attention.map((a) => (
              <li key={a.listing.id}>
                <span>{a.title}</span>
                <span className="mk-mp-muted">{a.reason === 'orphan' ? `${kindLabel(a.kind)} deleted here` : a.reason === 'profile' ? `${a.state.label} · ${profiles.find((p) => p.id === a.listing.profile_id)?.name ?? 'no profile'}` : 'Older post, after a relist'}</span>
                <Button size="xs" variant="secondary" disabled={busy} onClick={() => takeDown(a.listing, a.title)}>Take down</Button>
              </li>
            ))}
          </ul>
        </Banner>
      )}

      {data?.unmatched?.length > 0 && (
        <Banner tone="info">
          <p className="mk-mp-banner-title">On Facebook but not matched to anything here</p>
          <ul className="mk-mp-banner-list mk-mp-bullets">{data.unmatched.map((u) => <li key={u.fbItemId ?? u.title}>{u.title}{u.price != null ? ` · ${money(u.price)}` : ''}</li>)}</ul>
          <p className="mk-mp-muted">Add it here with the same title and sync again, and it attaches.</p>
        </Banner>
      )}

      {data && rows.length > 0 && (
        <div className="mk-mp-filters">
          <SearchInput value={query} onChange={setQuery} placeholder="Search titles" />
          {kinds.length > 1 && <Segmented label="Kind" value={kind} onChange={setKind} items={[{ value: 'all', label: 'All' }, ...kinds.map((k) => ({ value: k.kind, label: k.plural }))]} />}
          <Select aria-label="Show" value={filter} active={filter !== 'all'} onChange={(e) => setFilter(e.target.value)}>
            {MARKETPLACE_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </Select>
          {profiles.length > 0 && (
            <Select aria-label="Profile" value={profileFilter} active={profileFilter !== 'all'} onChange={(e) => setProfileFilter(e.target.value)}>
              <option value="all">All profiles</option>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              <option value="none">No profile</option>
            </Select>
          )}
          {data.owners?.length > 0 && (
            <Select aria-label="Owner" value={ownerFilter} active={ownerFilter !== 'all'} onChange={(e) => setOwnerFilter(e.target.value)}>
              <option value="all">Any owner</option>
              {data.owners.map((o) => <option key={o} value={o}>{o[0].toUpperCase() + o.slice(1)}</option>)}
            </Select>
          )}
        </div>
      )}

      {chosen.length > 0 && (
        <div className="mk-mp-bulk" role="region" aria-label="Selected listings">
          <strong>{chosen.length} selected</strong>
          <Button size="sm" variant="primary" disabled={busy || mustPick || !liveChosen.length} onClick={bulkTakeDown}>Take down on Facebook ({liveChosen.length})</Button>
          <Button size="sm" variant="secondary" disabled={busy || !priceChosen.length} onClick={() => void bulkRecord('price', priceChosen, 'Updated the price on')}>FB price updated ({priceChosen.length})</Button>
          <Button size="sm" variant="secondary" disabled={busy || !renewChosen.length} onClick={() => void bulkRecord('renewed', renewChosen, 'Renewed')}>Renewed ({renewChosen.length})</Button>
          <Button size="sm" variant="secondary" disabled={busy || !liveChosen.length} onClick={() => void bulkRecord('removed', liveChosen, 'Marked taken down:')}>Taken down by hand ({liveChosen.length})</Button>
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
        </div>
      )}

      {data && rows.length === 0 && (
        <EmptyState title="Nothing to list yet" body={itemKind ? `Add a ${itemKind.label.toLowerCase()} to list it on Facebook Marketplace.` : 'Nothing here can be listed yet.'}
          action={itemKind && <Button variant="primary" icon={PlusIcon} onClick={() => setEditing('new')}>Add {itemKind.label.toLowerCase()}</Button>} />
      )}
      {data && rows.length > 0 && visible.length === 0 && <EmptyState variant="filtered" title="Nothing matches" onClear={clearFilters} />}

      {visible.length > 0 && (
        <>
          <label className="mk-mp-pickall"><input type="checkbox" checked={allPicked} onChange={pickAll} /> Select all {visible.length}</label>
          <ul className="mk-mp-list">
            {visible.map((row) => {
              const p = row.listing?.profile_id != null ? profiles.find((x) => x.id === row.listing.profile_id) : null;
              return (
                <li key={row.key} className={cx('mk-mp-row', picked.has(row.key) && 'is-picked')}>
                  <input type="checkbox" className="mk-mp-check" checked={picked.has(row.key)} onChange={() => toggle(row.key)} aria-label={`Select ${row.title}`} />
                  <div className="mk-mp-cover">{row.cover && <img src={client.photoUrl(row.cover)} alt="" loading="lazy" />}</div>
                  <div className="mk-mp-body">
                    <div className="mk-mp-line">
                      <h3 className="mk-mp-title">{row.title}</h3>
                      <span className="mk-mp-price">{money(row.price)}</span>
                      {kinds.length > 1 && <Badge size="xs" tone="neutral">{kindLabel(row.kind)}</Badge>}
                      {row.status !== 'Available' && <Badge size="xs" tone={row.status === 'Sold' ? 'neutral' : 'info'}>{row.status}</Badge>}
                      {row.state && <Badge size="xs" tone={TONE[row.state.key]}>{row.state.label}</Badge>}
                      {row.metrics?.stale && <Badge size="xs" tone="warning" title="Listed two weeks with few clicks: cut the price, retake the photos, or relist">Stale</Badge>}
                      {row.metrics?.renewDue && <Badge size="xs" tone="info">Renew due</Badge>}
                      {profiles.length > 1 && p && <Badge size="xs" tone="neutral">{p.name}</Badge>}
                    </div>
                    {figuresLine(row.metrics) && <p className="mk-mp-figures">{figuresLine(row.metrics)}</p>}
                    {row.posts?.length > 1 && <p className="mk-mp-figures">On {row.posts.length} profiles: {row.posts.map((x) => `${profiles.find((pp) => pp.id === x.listing.profile_id)?.name ?? 'no profile'} (${x.state?.label ?? '—'})`).join(' · ')}</p>}
                    {row.listing?.listing_url && <a className="mk-mp-link" href={row.listing.listing_url} target="_blank" rel="noopener noreferrer">Open on Facebook ↗</a>}
                    {actions(row)}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <ItemForm open={editing != null} item={editing === 'new' ? null : editing} client={client} owners={data?.owners ?? []} label={itemKind?.label || 'Item'} onClose={() => setEditing(null)} onSaved={() => void load()} />
      <PostedModal target={posting} client={client} profileId={profile?.id ?? null} onClose={() => setPosting(null)} onDone={() => { setPosting(null); setJob(null); void load(); }} />
      <SyncReview review={review} client={client} onClose={() => setReview(null)} onDone={() => { setReview(null); void load(); }} />
      <ProfilesModal open={managing} profiles={profiles} client={client} ext={ext} onClose={() => setManaging(false)} onChanged={() => void load()} />
      <StatsModal target={statsFor} client={client} onClose={() => setStatsFor(null)} onDone={() => { setStatsFor(null); void load(); }} />
    </div>
  );
}

/** Add or edit one item: title, price, status, category, condition, photos (in order, the first is the cover), description, owner, notes. */
function ItemForm({ open, item, client, owners, label, onClose, onSaved }) {
  const toast = useToast();
  const blank = { title: '', category: '', condition: '', description: '', images: [], status: 'Available', notes: '', owner: owners[0] ?? null };
  const [draft, setDraft] = useState(blank);
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const file = useRef(null);
  const id = item?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setDraft(item ? { title: item.title, category: item.category ?? '', condition: item.condition ?? '', description: item.description ?? '', images: item.images, status: item.status, notes: item.notes ?? '', owner: item.owner } : blank);
    setPrice(item ? String(item.price) : '');
  }, [open, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const addPhotos = async (files) => {
    if (!files?.length) return;
    const { ok, rejected } = checkFiles([...files], { accept: 'image/jpeg,image/png,image/webp', maxSize: 5 * 1024 * 1024 });
    if (rejected.length) toast.error(rejected.map((r) => r.reason).join(' '));
    if (!ok.length) { if (file.current) file.current.value = ''; return; }
    setUploading(true);
    const names = [];
    try { for (const f of ok.slice(0, MAX_PHOTOS - draft.images.length)) names.push(await client.uploadPhoto(f)); } catch (e) { toast.error(errText(e)); } finally {
      setUploading(false);
      if (file.current) file.current.value = '';
    }
    if (names.length) setDraft((d) => ({ ...d, images: [...d.images, ...names].slice(0, MAX_PHOTOS) }));
  };
  const move = (i, by) => setDraft((d) => {
    const images = [...d.images];
    const j = i + by;
    if (j < 0 || j >= images.length) return d;
    [images[i], images[j]] = [images[j], images[i]];
    return { ...d, images };
  });
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...draft, price: Number(price), condition: draft.condition || null, owner: owners.length ? draft.owner : undefined };
      const saved = item ? await client.saveItem(item.id, body) : await client.addItem(body);
      onSaved(saved);
      toast.success(item ? 'Saved' : `${label} added`);
      onClose();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const canSave = draft.title.trim() !== '' && price.trim() !== '' && Number.isFinite(Number(price)) && !uploading;
  return (
    <Modal open={open} onClose={onClose} size="lg" title={item ? `Edit ${label.toLowerCase()}` : `Add ${label.toLowerCase()}`}
      footer={<div className="mk-mp-foot"><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} disabled={!canSave} onClick={() => void save()}>{item ? 'Save' : `Add ${label.toLowerCase()}`}</Button></div>}>
      <div className="mk-mp-form">
        <Field label="Title" htmlFor="mp-title"><Input id="mp-title" maxLength={150} value={draft.title} onChange={(e) => set('title', e.target.value)} data-autofocus /></Field>
        <div className="mk-mp-grid2">
          <Field label="Price" htmlFor="mp-price"><Input id="mp-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} placeholder="$" /></Field>
          <Field label="Status" htmlFor="mp-status"><Select id="mp-status" value={draft.status} onChange={(e) => set('status', e.target.value)}>{ITEM_STATUSES.map((s) => <option key={s}>{s}</option>)}</Select></Field>
          <Field label="Category" htmlFor="mp-category" hint="As Facebook names it, e.g. Tools, Furniture."><Input id="mp-category" maxLength={80} value={draft.category} onChange={(e) => set('category', e.target.value)} /></Field>
          <Field label="Condition" htmlFor="mp-condition"><Select id="mp-condition" value={draft.condition} onChange={(e) => set('condition', e.target.value)}><option value="">Not set</option>{ITEM_CONDITIONS.map((c) => <option key={c}>{c}</option>)}</Select></Field>
          {owners.length > 0 && <Field label="Owner" htmlFor="mp-owner"><Select id="mp-owner" value={draft.owner ?? owners[0]} onChange={(e) => set('owner', e.target.value)}>{owners.map((o) => <option key={o} value={o}>{o[0].toUpperCase() + o.slice(1)}</option>)}</Select></Field>}
        </div>
        <div className="mk-form mk-mp-stack">
          <Field label={`Photos (${draft.images.length}/${MAX_PHOTOS})`} hint="The first is the cover. Facebook takes at most 20.">
            <div className="mk-mp-photos">
              {draft.images.map((name, i) => (
                <div key={name} className="mk-mp-photo">
                  <img src={client.photoUrl(name)} alt={`Photo ${i + 1}`} />
                  <div className="mk-mp-photo-bar">
                    <Button size="xs" variant="ghost" icon={ArrowUpIcon} label={`Move photo ${i + 1} earlier`} disabled={i === 0} onClick={() => move(i, -1)} />
                    <Button size="xs" variant="ghost" icon={ArrowDownIcon} label={`Move photo ${i + 1} later`} disabled={i === draft.images.length - 1} onClick={() => move(i, 1)} />
                    <Button size="xs" variant="ghost" icon={XIcon} label={`Remove photo ${i + 1}`} onClick={() => set('images', draft.images.filter((n) => n !== name))} />
                  </div>
                </div>
              ))}
              {draft.images.length < MAX_PHOTOS && <Button variant="secondary" icon={PlusIcon} loading={uploading} onClick={() => file.current?.click()}>Add photos</Button>}
            </div>
            <input ref={file} type="file" multiple accept="image/jpeg,image/png,image/webp" className="mk-sr-only" aria-label="Add photos" onChange={(e) => void addPhotos(e.target.files)} />
          </Field>
          <Field label="Description" htmlFor="mp-description"><Textarea id="mp-description" rows={5} maxLength={5000} value={draft.description} onChange={(e) => set('description', e.target.value)} /></Field>
          <Field label="Notes (only you see these)" htmlFor="mp-notes"><Textarea id="mp-notes" rows={2} maxLength={5000} value={draft.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}

/** "Is it live?": the Facebook link and the price it went up at. Also a post made by hand, and a price brought back in line. */
function PostedModal({ target, client, profileId, onClose, onDone }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const key = target ? `${target.row.key}:${target.listing?.id ?? 'new'}` : null;
  useEffect(() => { if (target) { setUrl(target.listing?.listing_url ?? target.row.listing?.listing_url ?? ''); setPrice(String(target.row.price)); } }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!target) return null;
  const { row, listing } = target;
  const reuse = !!listing && !listing.removed_at && listing.status !== 'error' && listing.status !== 'cancelled';
  const save = async () => {
    setBusy(true);
    try {
      if (reuse) await client.markPosted(listing.id, url.trim(), Number(price));
      else await client.recordManual({ kind: row.kind, id: row.id, url: url.trim(), price: Number(price), profileId });
      toast.success('Recorded as posted');
      onDone();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} size="sm" title={reuse ? 'Is it live on Facebook?' : 'Posted by hand'} subtitle={row.title}
      footer={<div className="mk-mp-foot"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={price.trim() === '' || !Number.isFinite(Number(price))} onClick={() => void save()}>Yes, it's live</Button></div>}>
      <div className="mk-mp-form mk-form mk-mp-stack">
        <Field label="Facebook link" htmlFor="mp-post-url" hint="From the listing's page. Take-down and sync find the post by it."><Input id="mp-post-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.facebook.com/marketplace/item/…" data-autofocus /></Field>
        <Field label="Price it is listed at" htmlFor="mp-post-price"><Input id="mp-post-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
      </div>
    </Modal>
  );
}

/** Numbers read off Facebook's insights by hand (when no sync can run, e.g. on a phone). */
function StatsModal({ target, client, onClose, onDone }) {
  const toast = useToast();
  const [v, setV] = useState({ clicks: '', saves: '', shares: '', messages: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (target) setV({ clicks: '', saves: '', shares: '', messages: '' }); }, [target]);
  if (!target) return null;
  const save = async () => {
    setBusy(true);
    try { await client.saveStats(target.listing.id, v); toast.success('Saved'); onDone(); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} size="sm" title="Facebook numbers" subtitle={target.row.title}
      footer={<div className="mk-mp-foot"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={Object.values(v).every((x) => x === '')} onClick={() => void save()}>Save</Button></div>}>
      <div className="mk-mp-grid2">
        {Object.keys(v).map((k) => (
          <Field key={k} label={k[0].toUpperCase() + k.slice(1)} htmlFor={`mp-stat-${k}`}><Input id={`mp-stat-${k}`} inputMode="numeric" value={v[k]} onChange={(e) => setV((o) => ({ ...o, [k]: e.target.value.replace(/\D/g, '') }))} /></Field>
        ))}
      </div>
    </Modal>
  );
}

/** A sync's review: per item, what Facebook shows that differs, with a checkbox. Nothing is saved until Apply. */
function SyncReview({ review, client, onClose, onDone }) {
  const toast = useToast();
  const [picked, setPicked] = useState(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPicked(new Set((review ?? []).filter((r) => r.selected).map((r) => r.itemId))); }, [review]);
  if (!review) return null;
  const toggle = (id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const apply = async () => {
    setBusy(true);
    let done = 0; let misses = 0;
    const failed = [];
    for (const r of review.filter((x) => picked.has(x.itemId))) {
      try { const out = await client.savePulled(r.itemId, r.data, true); done += 1; misses += out.photosFailed ?? 0; } catch (e) { failed.push(`${r.title}: ${errText(e)}`); }
    }
    setBusy(false);
    const missText = misses ? ` ${plural(misses, 'photo')} couldn't be downloaded from Facebook.` : '';
    if (failed.length) toast.error(`${done} applied. Not applied: ${failed.join('; ')}.${missText}`);
    else if (misses) toast.error(`Applied to ${plural(done, 'item')}.${missText}`);
    else toast.success(`Applied to ${plural(done, 'item')}`);
    onDone();
  };
  return (
    <Modal open onClose={onClose} size="lg" title="Review what Facebook shows" subtitle="Tick the items to update from Facebook. Unticked items stay as they are."
      footer={<div className="mk-mp-foot"><Button variant="secondary" onClick={onClose}>Skip all</Button><Button variant="primary" loading={busy} disabled={picked.size === 0} onClick={() => void apply()}>Apply to {plural(picked.size, 'item')}</Button></div>}>
      <ul className="mk-mp-review">
        {review.map((r) => (
          <li key={r.itemId}>
            <label>
              <input type="checkbox" checked={picked.has(r.itemId)} onChange={() => toggle(r.itemId)} aria-label={`Apply to ${r.title}`} />
              <span className="mk-mp-review-body">
                <strong>{r.title}</strong>
                {r.rows.map((x) => (
                  <span key={x.field} className="mk-mp-review-row">
                    <Badge size="xs" tone={x.replaces ? 'warning' : 'success'}>{x.field}{x.replaces ? ' · replaces' : ' · fills blank'}</Badge>
                    {x.have && <s className="mk-mp-muted">{x.have}</s>}
                    <span>{x.fb}</span>
                  </span>
                ))}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/** Facebook profiles: one per Facebook account (each used from its own Chrome profile). Linking one to this Chrome's account lets jobs refuse the wrong login. */
function ProfilesModal({ open, profiles, client, ext, onClose, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (fn, done) => {
    setBusy(true);
    try { await fn(); if (done) toast.success(done); onChanged(); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const link = (p) => act(async () => {
    const { account } = await ext.version();
    if (!account) throw new Error(`The ${ext.name} in this Chrome can't tell which Facebook account is signed in yet.`);
    await client.saveProfile(p.id, { fbUserId: account.id, fbName: account.name });
  }, `Linked ${p.name} to this Chrome's Facebook account`);
  const remove = async (p) => {
    if (await confirm({ title: `Remove “${p.name}”?`, body: 'Only a profile with no listings can be removed; hide one that has some.', confirmLabel: 'Remove', danger: true })) await act(() => client.removeProfile(p.id), 'Removed');
  };
  return (
    <Modal open={open} onClose={onClose} title="Facebook profiles" subtitle="One per Facebook account you sell from. Pick the one this Chrome is signed in to under “Acting as”.">
      <div className="mk-mp-form">
        {profiles.length === 0 && <p className="mk-mp-muted">No profiles yet: everything is done as whoever this Chrome is signed in to. Add one per account once you sell from more than one.</p>}
        <ul className="mk-mp-profiles">
          {profiles.map((p) => (
            <li key={p.id}>
              <span className="mk-mp-grow"><strong>{p.name}</strong>{p.hidden && <span className="mk-mp-muted"> · hidden</span>}{p.fb_user_id ? <span className="mk-mp-muted"> · linked to {p.fb_name || `Facebook ${p.fb_user_id}`}</span> : <span className="mk-mp-muted"> · not linked</span>}</span>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void link(p)}>Use this Chrome's account</Button>
              <MenuButton label="More" ariaLabel={`More for profile ${p.name}`} size="sm" variant="ghost" align="end" items={[
                { label: p.hidden ? 'Show in Acting as' : 'Hide', onClick: () => void act(() => client.saveProfile(p.id, { hidden: !p.hidden }), p.hidden ? 'Shown' : 'Hidden') },
                { label: 'Remove', danger: true, onClick: () => void remove(p) },
              ]} />
            </li>
          ))}
        </ul>
        <form className="mk-mp-add-profile" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void act(() => client.addProfile({ name: name.trim() }), 'Profile added').then(() => setName('')); }}>
          <Input aria-label="New profile name" placeholder="e.g. Dealership page, Personal" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Add profile</Button>
        </form>
      </div>
    </Modal>
  );
}
