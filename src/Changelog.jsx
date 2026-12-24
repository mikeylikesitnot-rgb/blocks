import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cx } from './cx.js';
import { Badge } from './Badge.jsx';
import { Button } from './Button.jsx';
import { Segmented, Toolbar } from './Layout.jsx';
import { SearchInput } from './Inputs.jsx';
import { FilterMenu } from './FilterMenu.jsx';
import { EmptyState, SkeletonRows } from './States.jsx';
import { Lightbox } from './Attachments.jsx';
import { Disclosure } from './Disclosure.jsx';
import { Modal } from './Overlay.jsx';
import { changelogLabels } from './changelogLabels.js';
import { startOfWeek } from './dates.js';
import { matchesQuery } from './search.js';
import { highlight } from './highlight.jsx';

/* ───────── Changelog ─────────
   What changed in an app, newest first: features, fixes and improvements,
   each with links (live page, commit, PR) and before/after screenshots.
   UI only: the app serves its changelog.json and the images.
     const raw = await fetch('/changelog.json').then((r) => r.json());
     <Changelog entries={raw} baseUrl="/changelog/" repoUrl="https://github.com/me/app" />
   Entry: { id, date: 'YYYY-MM-DD', type: 'feature'|'fix'|'improvement', title, summary,
            feature: 'F-089', links: { page, commit, pr }, shots: [{ label, before, after }],
            highlight: true (a card of its own when grouped by week), audience: 'staff' (staff see it
            too; a shot needs its own staff: true), project: 'Blocks' (lists that mix projects) } */

export const CHANGE_TYPES = {
  feature: { label: 'New', tone: 'success' },
  fix: { label: 'Fixed', tone: 'accent' },
  improvement: { label: 'Improved', tone: 'info' },
};

const TYPE_ALIASES = {
  feature: 'feature', feat: 'feature', new: 'feature', added: 'feature', add: 'feature',
  fix: 'fix', fixed: 'fix', bug: 'fix', bugfix: 'fix',
  improvement: 'improvement', improved: 'improvement', improve: 'improvement', change: 'improvement', changed: 'improvement', perf: 'improvement',
};

// A real calendar day: Date rolls 2026-02-30 over to March 2, so check the round trip.
const isDay = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const isAbsolute = (p) => /^([a-z][a-z0-9+.-]*:|\/)/i.test(p);

/** Resolve an image path against baseUrl ("/changelog/" + "a.webp"); absolute paths and URLs stay. */
function resolvePath(p, baseUrl) {
  const s = str(p);
  if (!s) return null;
  if (isAbsolute(s) || !baseUrl) return s;
  return `${baseUrl.replace(/\/+$/, '')}/${s.replace(/^\.?\/+/, '')}`;
}

const repoBase = (repoUrl) => { const r = str(repoUrl).replace(/\/+$/, ''); return /^https?:\/\//i.test(r) ? r : ''; };
// An already-built { href, label } (from normalizeChangelog's own output) passes through if it is http(s).
const builtLink = (v) => (v && typeof v === 'object' && /^https?:\/\//i.test(str(v.href)) ? { href: str(v.href), label: str(v.label) || 'Link' } : null);

/** A commit hash or URL -> { href, label }. A bare hash needs repoUrl to become a link. */
function commitLink(v, repoUrl) {
  if (v && typeof v === 'object') return builtLink(v);
  const s = str(v);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) {
    const sha = s.match(/\/commit\/([0-9a-f]{7,40})/i)?.[1];
    return { href: s, label: sha ? `Commit ${sha.slice(0, 7)}` : 'Commit' };
  }
  if (!/^[0-9a-f]{7,40}$/i.test(s)) return null;
  const repo = repoBase(repoUrl);
  return repo ? { href: `${repo}/commit/${s}`, label: `Commit ${s.slice(0, 7)}` } : null;
}

/** A PR number ("12", 12, "#12") or URL -> { href, label }. */
function prLink(v, repoUrl) {
  if (v && typeof v === 'object') return builtLink(v);
  const s = str(v);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) {
    const n = s.match(/\/pull\/(\d+)/)?.[1];
    return { href: s, label: n ? `PR #${n}` : 'PR' };
  }
  const n = s.replace(/^#/, '');
  if (!/^\d+$/.test(n)) return null;
  const repo = repoBase(repoUrl);
  return repo ? { href: `${repo}/pull/${n}`, label: `PR #${n}` } : null;
}

/**
 * Clean up a changelog file: takes an array or { entries: [...] }, drops
 * entries without a title or a YYYY-MM-DD date, maps type words ("feat",
 * "bug", "changed") to feature | fix | improvement, turns commit hashes and
 * PR numbers into links (with repoUrl), resolves image paths against baseUrl,
 * and sorts newest first (same-day entries keep the file's order).
 * `undated: true` keeps entries without a real date, last, with date ''.
 */
const NORMALIZED = Symbol('mk-changelog');

export function normalizeChangelog(raw, { baseUrl = '', repoUrl = '', undated = false } = {}) {
  if (raw && raw[NORMALIZED]) return raw; // already clean: don't resolve image paths twice
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.entries) ? raw.entries : [];
  const seen = new Set();
  const out = [];
  list.forEach((e, i) => {
    if (!e || typeof e !== 'object') return;
    const title = str(e.title);
    const day = str(e.date).slice(0, 10);
    const date = isDay(day) ? day : '';
    if (!title || (!date && !undated)) return;
    let id = str(e.id) || `${date || 'undated'}-${i + 1}`;
    while (seen.has(id)) id = `${id}-${i + 1}`;
    seen.add(id);
    const links = e.links && typeof e.links === 'object' ? e.links : {};
    const page = str(links.page);
    const shots = (Array.isArray(e.shots) ? e.shots : [])
      .map((s) => (s && typeof s === 'object' ? {
        label: str(s.label),
        before: resolvePath(s.before, baseUrl),
        after: resolvePath(s.after, baseUrl),
        ...(s.staff === true ? { staff: true } : {}),
      } : null))
      .filter((s) => s && (s.before || s.after));
    out.push({
      id,
      date,
      type: TYPE_ALIASES[str(e.type).toLowerCase()] || 'improvement',
      title,
      summary: str(e.summary),
      feature: str(e.feature),
      links: {
        page: page && /^(https?:\/\/|\/(?![/\\]))/i.test(page) ? page : null,
        commit: commitLink(links.commit, repoUrl),
        pr: prLink(links.pr, repoUrl),
      },
      shots,
      highlight: e.highlight === true,
      audience: e.audience === 'staff' ? 'staff' : null,
      project: str(e.project),
      _order: i,
    });
  });
  out.sort((a, b) => (a.date === b.date ? a._order - b._order : a.date < b.date ? 1 : -1));
  const result = out.map(({ _order, ...e }) => e);
  Object.defineProperty(result, NORMALIZED, { value: true });
  return result;
}

/** "Fri, Nov 20, 2026" for a YYYY-MM-DD day, in UTC so it never shifts a day. */
export function changelogDay(day) {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Before/after screenshots. Slider (drag, or arrow keys on the handle) or
 * side by side; either image opens full size in a Lightbox. With only one
 * image it shows that one.
 *   <CompareImages before="/c/a-before.webp" after="/c/a-after.webp" label="Leads list" />
 * To remember the view between images (e.g. a gallery), pass defaultMode/defaultPos and listen with
 * onModeChange('slider' | 'side') and onPosChange(0-100). locale="es" puts its words in Spanish.
 */
export function CompareImages({
  before, after, label = '', beforeLabel: beforeProp, afterLabel: afterProp, defaultMode = 'slider', defaultPos = 50,
  onModeChange, onPosChange, locale, className = '',
}) {
  const L = changelogLabels(locale);
  const beforeLabel = beforeProp ?? L.before;
  const afterLabel = afterProp ?? L.after;
  const [mode, setModeState] = useState(defaultMode === 'side' ? 'side' : 'slider');
  const startPos = Number.isFinite(Number(defaultPos)) ? Math.min(100, Math.max(0, Math.round(Number(defaultPos)))) : 50;
  const [pos, setPosState] = useState(startPos);
  const setMode = (m) => { setModeState(m); onModeChange?.(m); };
  const setPos = (p) => { setPosState(p); onPosChange?.(p); };
  const [open, setOpen] = useState(null); // 'before' | 'after'
  const sliderId = useId();
  const box = useRef(null);
  const dragging = useRef(false);
  // Pointer drag sets the line exactly under the finger; the hidden range input is for keyboard and screen readers.
  const moveTo = (clientX) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !r.width || !Number.isFinite(clientX)) return;
    setPos(Math.round(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100))));
  };
  const pointer = {
    onPointerDown: (e) => { dragging.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); moveTo(e.clientX); },
    onPointerMove: (e) => { if (dragging.current) moveTo(e.clientX); },
    onPointerUp: () => { dragging.current = false; },
    onPointerCancel: () => { dragging.current = false; },
  };
  const name = label ? `${label}: ` : '';
  const srcs = { before, after };
  const tags = { before: beforeLabel, after: afterLabel };
  const both = Boolean(before && after);
  useEffect(() => { if (open && !srcs[open]) setOpen(null); }, [open, before, after]); // eslint-disable-line react-hooks/exhaustive-deps

  const thumb = (which) => (
    <figure className="mk-compare-fig">
      <button type="button" className="mk-compare-img-btn" onClick={() => setOpen(which)} aria-label={L.openFull(name, tags[which])}>
        <img src={srcs[which]} alt={`${name}${tags[which]}`} loading="lazy" />
      </button>
      <figcaption className="mk-compare-tag">{tags[which]}</figcaption>
    </figure>
  );

  return (
    <div className={cx('mk-compare', className)}>
      {(label || both) && (
        <div className="mk-compare-head">
          {label && <span className="mk-compare-label">{label}</span>}
          {both && (
            <Segmented label={`${name}${L.compareView}`} value={mode} onChange={setMode}
              items={[{ value: 'slider', label: L.slider }, { value: 'side', label: L.side }]} />
          )}
        </div>
      )}

      {!both && thumb(before ? 'before' : 'after')}

      {both && mode === 'side' && (
        <div className="mk-compare-side">{thumb('before')}{thumb('after')}</div>
      )}

      {both && mode === 'slider' && (
        <>
          <div ref={box} className="mk-compare-slider" style={{ '--mk-compare-pos': `${pos}%` }} {...pointer}>
            <img className="mk-compare-after" src={after} alt={L.both(name, beforeLabel, afterLabel)} loading="lazy" draggable="false" />
            <img className="mk-compare-before" src={before} alt="" loading="lazy" draggable="false" />
            <span className="mk-compare-line" aria-hidden />
            <span className="mk-compare-tag mk-compare-tag-l" aria-hidden>{beforeLabel}</span>
            <span className="mk-compare-tag mk-compare-tag-r" aria-hidden>{afterLabel}</span>
            <label htmlFor={sliderId} className="mk-sr-only">{L.drag(name, beforeLabel, afterLabel)}</label>
            <input
              id={sliderId}
              type="range"
              min="0"
              max="100"
              step="1"
              value={pos}
              onChange={(e) => setPos(Number(e.target.value))}
              aria-valuetext={`${pos}% ${beforeLabel.toLowerCase()}, ${100 - pos}% ${afterLabel.toLowerCase()}`}
              className="mk-compare-range mk-sr-only"
            />
          </div>
          <div className="mk-compare-open">
            <Button variant="ghost" size="xs" onClick={() => setOpen('before')}>{L.openShot(beforeLabel)}</Button>
            <Button variant="ghost" size="xs" onClick={() => setOpen('after')}>{L.openShot(afterLabel)}</Button>
          </div>
        </>
      )}

      <Lightbox
        open={Boolean(open)}
        onClose={() => setOpen(null)}
        src={open ? srcs[open] : null}
        alt={open ? `${name}${tags[open]}` : ''}
        footer={both && open ? (
          <Button variant="secondary" size="sm" onClick={() => setOpen(open === 'before' ? 'after' : 'before')}>
            {L.showShot(open === 'before' ? afterLabel : beforeLabel)}
          </Button>
        ) : null}
      />
    </div>
  );
}

function Entry({ e, query = '', anchor, isNew = false, showDate = false, showAudience = false, L, locale }) {
  const { page, commit, pr } = e.links;
  return (
    <article className={cx('mk-cl-entry', isNew && 'mk-cl-entry-new')} id={anchor}>
      <div className="mk-cl-meta">
        <Badge tone={CHANGE_TYPES[e.type].tone}>{L.types[e.type]}</Badge>
        {isNew && <Badge tone="info" dot>{L.newToYou}</Badge>}
        {showAudience && e.audience === 'staff' && <Badge tone="neutral" title={L.staffNote}>{L.staff}</Badge>}
        {e.project && <span className="mk-cl-project">{highlight(e.project, query)}</span>}
        {e.feature && <span className="mk-cl-id">{highlight(e.feature, query)}</span>}
        {showDate && e.date && <time className="mk-cl-date" dateTime={e.date}>{L.day(e.date)}</time>}
      </div>
      <h3 className="mk-cl-title">{highlight(e.title, query)}</h3>
      {e.summary && <p className="mk-cl-summary">{highlight(e.summary, query)}</p>}
      {(page || commit || pr) && (
        <div className="mk-cl-links">
          {page && <Button variant="soft" size="xs" href={page} target="_blank" rel="noopener noreferrer">{L.openPage}</Button>}
          {commit && <Button variant="ghost" size="xs" href={commit.href} target="_blank" rel="noopener noreferrer">{commit.label}</Button>}
          {pr && <Button variant="ghost" size="xs" href={pr.href} target="_blank" rel="noopener noreferrer">{pr.label}</Button>}
        </div>
      )}
      {e.shots.length > 0 && (
        <div className="mk-cl-shots">
          {e.shots.map((s, i) => (
            <CompareImages key={`${s.before}|${s.after}|${i}`} before={s.before} after={s.after} locale={locale}
              label={s.label || (e.shots.length > 1 ? L.screen(i + 1) : '')} />
          ))}
        </div>
      )}
    </article>
  );
}

const EMPTY_SET = new Set();
const asSet = (v) => (v instanceof Set ? v : Array.isArray(v) ? new Set(v) : EMPTY_SET);

/** One week: its highlights as cards, everything else folded into one line (or one per `foldBy` value). */
function Week({ week, list, filtered, query, news, foldBy, foldState, onFold, openEntry, entryProps, L }) {
  const title = week ? L.week(week) : L.undated;
  const draw = (e) => <Entry key={e.id} e={e} query={query} isNew={news.has(e.id)} {...entryProps(e)} />;
  const big = filtered ? list : list.filter((e) => e.highlight);
  const folds = useMemo(() => {
    const m = new Map();
    if (!filtered) {
      for (const e of list) {
        if (e.highlight) continue;
        const k = foldBy ? String(foldBy(e) ?? '') : '';
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(e);
      }
    }
    return [...m];
  }, [list, filtered, foldBy]);
  return (
    <section className="mk-cl-day" aria-label={title}>
      <h2 className="mk-eyebrow mk-cl-day-title">{week ? <time dateTime={week}>{title}</time> : title}</h2>
      {big.length > 0 && <div className="mk-cl-list">{big.map(draw)}</div>}
      {folds.length > 0 && (
        <div className="mk-cl-folds">
          {folds.map(([k, items]) => {
            const id = `${week}|${k}`;
            const fresh = items.filter((e) => news.has(e.id)).length;
            const open = foldState[id] ?? (fresh > 0 || items.some((e) => e.id === openEntry));
            return (
              <Disclosure key={id} look="card" open={open} onToggle={(o) => onFold(id, o)}
                summary={k || L.smaller(items.length)}
                meta={[k && L.changes(items.length), fresh > 0 && L.newCount(fresh)].filter(Boolean).join(' · ') || undefined}>
                {/* Drawn when opened: a busy week can hold a hundred. */}
                {open && <div className="mk-cl-list">{items.map(draw)}</div>}
              </Disclosure>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * The changelog page body: type filter + search over a day-grouped list.
 * `entries` is the raw file (normalized here) or normalizeChangelog's output.
 * Filters are internal unless you pass query/onQueryChange and
 * types/onTypesChange (e.g. from useSavedFilters or useUrlList).
 * toolbar={false} hides the built-in search + Type filter so the app can use
 * its own filter row (still pass query/types so the list follows it).
 *
 * group="week" groups by week (Monday to Sunday): entries with highlight: true show as
 * cards, the rest fold into one line ("4 smaller changes"), or one line per project with
 * foldBy={(e) => e.project}. A fold starts open when it holds something in `newIds` or
 * the `openEntry` (an id a link points at). Search or a type shows every match unfolded.
 * `weeks` is how many show before "Show older changes".
 * newIds (from useChangelogUnread) marks entries "New to you"; showAudience adds a Staff
 * label for admins; locale="es" (or labels) sets the words; undated keeps entries with no date.
 */
export function Changelog({
  entries, baseUrl, repoUrl, loading = false, error = null, onRetry,
  query: queryProp, onQueryChange, types: typesProp, onTypesChange,
  empty, toolbar = true, toolbarRight, anchorPrefix, className = '',
  group = 'day', foldBy, weeks: weeksShown = 8, openEntry, newIds, showAudience = false, locale, labels, undated = false,
}) {
  const [qState, setQState] = useState('');
  const [tState, setTState] = useState([]);
  const [foldState, setFoldState] = useState({});
  const [older, setOlder] = useState(0);
  // Following a link to an entry opens its fold, even one closed by hand before.
  useEffect(() => { if (openEntry) setFoldState({}); }, [openEntry]);
  const query = queryProp ?? qState;
  const types = typesProp ?? tState;
  const setQuery = onQueryChange || setQState;
  const setTypes = onTypesChange || setTState;
  const L = changelogLabels(locale, labels);
  const news = asSet(newIds);
  const byWeek = group === 'week';

  const all = useMemo(() => normalizeChangelog(entries, { baseUrl, repoUrl, undated }), [entries, baseUrl, repoUrl, undated]);
  const shown = useMemo(() => all.filter((e) => (!types.length || types.includes(e.type))
    && matchesQuery(query, [e.title, e.summary, e.feature, e.project])), [all, types, query]);
  const groups = useMemo(() => {
    const m = new Map();
    for (const e of shown) {
      const k = byWeek && e.date ? startOfWeek(e.date, 1) : e.date;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(e);
    }
    return [...m];
  }, [shown, byWeek]);
  const options = Object.keys(CHANGE_TYPES).map((value) => ({ value, label: L.types[value], count: all.filter((e) => e.type === value).length }));
  const filtered = Boolean(String(query).trim()) || types.length > 0;
  const clear = () => { setQuery(''); setTypes([]); };
  const entryProps = (e) => ({ L, locale, showAudience, showDate: byWeek, anchor: anchorPrefix ? `${anchorPrefix}${e.id}` : undefined });

  let body;
  if (loading && !all.length) body = <SkeletonRows rows={4} cols={2} label={L.loading} />;
  else if (error && !all.length) body = <EmptyState variant="error" title={L.errorTitle} body={typeof error === 'string' ? error : error.message} onRetry={onRetry} retryLabel={L.retry} />;
  else if (!all.length) body = <EmptyState title={empty?.title || L.emptyTitle} body={empty?.body || L.emptyBody} />;
  else if (!shown.length) body = <EmptyState variant="filtered" title={L.filteredTitle} onClear={clear} clearLabel={L.clearFilters} />;
  else if (byWeek) {
    // A linked entry's week always shows, however old it is.
    const linked = openEntry ? groups.findIndex(([, list]) => list.some((e) => e.id === openEntry)) + 1 : 0;
    const limit = filtered || !weeksShown ? groups.length : Math.max(weeksShown * (older + 1), linked);
    body = (
      <>
        {groups.slice(0, limit).map(([week, list]) => (
          <Week key={week || 'undated'} week={week} list={list} filtered={filtered} query={query} news={news} foldBy={foldBy}
            foldState={foldState} onFold={(id, o) => setFoldState((s) => ({ ...s, [id]: o }))}
            openEntry={openEntry} entryProps={entryProps} L={L} />
        ))}
        {groups.length > limit && <div><Button variant="secondary" size="sm" onClick={() => setOlder(Math.ceil(limit / weeksShown))}>{L.older}</Button></div>}
      </>
    );
  } else {
    const dayTitle = (day) => (day ? L.fullDay(day) : L.undated);
    body = groups.map(([day, list]) => (
      <section key={day || 'undated'} className="mk-cl-day" aria-label={dayTitle(day)}>
        <h2 className="mk-eyebrow mk-cl-day-title">{day ? <time dateTime={day}>{dayTitle(day)}</time> : dayTitle(day)}</h2>
        <div className="mk-cl-list">{list.map((e) => <Entry key={e.id} e={e} query={query} isNew={news.has(e.id)} {...entryProps(e)} />)}</div>
      </section>
    ));
  }

  return (
    <div className={cx('mk-cl', className)}>
      {toolbar && (
        <Toolbar right={toolbarRight ?? (all.length ? L.shown(shown.length, all.length) : null)}>
          <SearchInput value={query} onChange={setQuery} placeholder={L.search} />
          <FilterMenu label={L.type} allLabel={L.allTypes} options={options} value={types} onChange={setTypes} />
        </Toolbar>
      )}
      {body}
    </div>
  );
}

/**
 * The latest few changes in a dialog (a bottom sheet on phones), opened from the menu.
 *   <ChangelogPopup open={open} onClose={close} entries={entries} newIds={news.newIds} baseUrl="/api/whats-new/img/" onSeeAll={goToPage} />
 * Highlights show their picture and summary, the rest just their title. The footer button
 * (onSeeAll) says how many more are new. Never opens by itself.
 */
export function ChangelogPopup({
  open = false, onClose, entries, baseUrl, newIds, loading = false, error = null, onRetry, onSeeAll,
  limit = 5, showAudience = false, locale, labels, empty, className = '',
}) {
  const L = changelogLabels(locale, labels);
  const news = asSet(newIds);
  const all = useMemo(() => normalizeChangelog(entries, { baseUrl }), [entries, baseUrl]);
  const latest = all.slice(0, limit);
  const fresh = all.filter((e) => news.has(e.id)).length;
  const more = all.slice(limit).filter((e) => news.has(e.id)).length;

  let body;
  if (loading && !all.length) body = <SkeletonRows rows={3} cols={2} label={L.loading} />;
  else if (error && !all.length) body = <EmptyState compact variant="error" title={L.errorTitle} body={typeof error === 'string' ? error : error.message} onRetry={onRetry} retryLabel={L.retry} />;
  else if (!all.length) body = <EmptyState compact title={empty?.title || L.emptyTitle} body={empty?.body || L.emptyBody} />;
  else {
    body = (
      <ul className="mk-cl-pop" aria-label={L.whatsNew}>
        {latest.map((e) => {
          const shot = e.highlight ? e.shots.map((s) => s.after || s.before).find(Boolean) : null;
          return (
            <li key={e.id} className={cx('mk-cl-pop-item', shot && 'mk-cl-pop-has-img')}>
              <div className="mk-cl-pop-text">
                <div className="mk-cl-meta">
                  <Badge tone={CHANGE_TYPES[e.type].tone}>{L.types[e.type]}</Badge>
                  {news.has(e.id) && <Badge tone="info" dot>{L.newToYou}</Badge>}
                  {showAudience && e.audience === 'staff' && <Badge tone="neutral" title={L.staffNote}>{L.staff}</Badge>}
                  <time className="mk-cl-date" dateTime={e.date}>{L.day(e.date)}</time>
                </div>
                <h3 className="mk-cl-title">{e.title}</h3>
                {e.highlight && e.summary && <p className="mk-cl-summary mk-cl-pop-summary">{e.summary}</p>}
              </div>
              {shot && <img className="mk-cl-pop-img" src={shot} alt={L.screenshot(e.title)} loading="lazy" />}
            </li>
          );
        })}
      </ul>
    );
  }
  const seeAll = `${L.seeAll}${more ? ` (${L.moreNew(more)})` : ''}`;
  return (
    <Modal open={open} onClose={onClose} closeLabel={L.close} title={L.whatsNew} subtitle={fresh ? L.sinceLastVisit(fresh) : undefined}
      className={cx('mk-cl-popup', className)}
      footer={onSeeAll ? <Button variant="secondary" onClick={onSeeAll}>{seeAll}</Button> : undefined}>
      {/* Focus starts here, not on a picture or the footer button, also while the list is loading. */}
      <div className="mk-cl-pop-body" tabIndex={-1} data-autofocus>{body}</div>
    </Modal>
  );
}
