import { cx } from './cx.js';
import { MenuButton } from './MenuButton.jsx';
import { ChevronLeftIcon } from './icons.jsx';

const linked = (it) => !!(it && (it.href || it.onClick));

function Crumb({ it, children }) {
  const body = children ?? it.label;
  if (it.href) return <a className="mk-crumbs-link" href={it.href} onClick={it.onClick}>{body}</a>;
  if (it.onClick) return <button type="button" className="mk-crumbs-link" onClick={it.onClick}>{body}</button>;
  return <span className="mk-crumbs-text">{body}</span>;
}

/** A folded crumb picked from the … menu: its onClick, then its href unless onClick prevented it. */
function follow(it) {
  return (e) => {
    it.onClick?.(e);
    if (it.href && !e?.defaultPrevented) window.location.assign(it.href);
  };
}

/**
 * Where a deep page sits: Inventory › 2019 Camry › Photos. The last item is the
 * current page; the others are links (href) or buttons (onClick).
 *   <Breadcrumbs items={[{ label: 'Inventory', href: '/cars' }, { label: '2019 Camry', onClick: openCar }, { label: 'Photos' }]} />
 * With more than `max` (4, at least 3) items it shows the first, a … menu with the middle ones,
 * and the last max − 2. On phones only "‹ Parent" shows: a back link to the nearest item before
 * the current page that is a link. PageHeader takes the same list as `breadcrumbs`.
 */
export function Breadcrumbs({ items, max = 4, label = 'Breadcrumb', className = '' }) {
  const list = (items || []).filter(Boolean);
  if (list.length < 2) return null;
  const current = list[list.length - 1];
  const cap = Math.max(3, Math.floor(max) || 4);
  const fold = list.length > cap;
  const tail = cap - 2;
  const middle = fold ? list.slice(1, list.length - tail).filter(linked) : [];
  const shown = fold
    ? [{ it: list[0], i: 0 }, ...(middle.length ? [{ more: middle }] : []), ...list.slice(-tail).map((it, k) => ({ it, i: list.length - tail + k }))]
    : list.map((it, i) => ({ it, i }));
  // Phones: back to the nearest earlier page that can be opened.
  const back = [...list.slice(0, -1)].reverse().find(linked);
  return (
    <nav className={cx('mk-crumbs', className)} aria-label={label}>
      <ol className="mk-crumbs-list">
        {shown.map((c, k) => (
          <li key={c.more ? 'more' : c.i} className="mk-crumbs-item">
            {c.more ? (
              <MenuButton
                label="…"
                ariaLabel={`${c.more.length} more`}
                caret={false}
                align="start"
                unstyled
                className="mk-crumbs-link mk-crumbs-more"
                items={c.more.map((it) => ({ label: it.label, onClick: follow(it) }))}
              />
            ) : c.it === current ? (
              <span className="mk-crumbs-current" aria-current="page">{current.label}</span>
            ) : (
              <Crumb it={c.it} />
            )}
            {k < shown.length - 1 && <span className="mk-crumbs-sep" aria-hidden>/</span>}
          </li>
        ))}
      </ol>
      {back && (
        <div className="mk-crumbs-back">
          <Crumb it={back}><ChevronLeftIcon aria-hidden /><span>{back.label}</span></Crumb>
        </div>
      )}
    </nav>
  );
}
