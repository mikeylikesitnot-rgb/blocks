import { cx } from './cx.js';
import { MenuButton } from './MenuButton.jsx';
import { ChevronLeftIcon } from './icons.jsx';

const go = (href) => { if (href) window.location.assign(href); };

function Crumb({ it }) {
  if (it.href) return <a className="mk-crumbs-link" href={it.href} onClick={it.onClick}>{it.label}</a>;
  if (it.onClick) return <button type="button" className="mk-crumbs-link" onClick={it.onClick}>{it.label}</button>;
  return <span className="mk-crumbs-text">{it.label}</span>;
}

/**
 * Where a deep page sits: Inventory › 2019 Camry › Photos. The last item is the
 * current page; the others are links (href) or buttons (onClick).
 *   <Breadcrumbs items={[{ label: 'Inventory', href: '/cars' }, { label: '2019 Camry', onClick: openCar }, { label: 'Photos' }]} />
 * With more than `max` (4) items the middle folds into a … menu. On phones only
 * "‹ Parent" shows: a back link to the item before the current page.
 * PageHeader takes the same list as `breadcrumbs`.
 */
export function Breadcrumbs({ items, max = 4, label = 'Breadcrumb', className = '' }) {
  const list = (items || []).filter(Boolean);
  if (list.length < 2) return null;
  const current = list[list.length - 1];
  const parent = list[list.length - 2];
  const fold = list.length > Math.max(3, max);
  const shown = fold
    ? [{ it: list[0], i: 0 }, { more: list.slice(1, list.length - 2) }, ...list.slice(-2).map((it, k) => ({ it, i: list.length - 2 + k }))]
    : list.map((it, i) => ({ it, i }));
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
                variant="ghost"
                align="start"
                className="mk-crumbs-link mk-crumbs-more"
                items={c.more.map((it) => ({ label: it.label, onClick: it.onClick || (() => go(it.href)) }))}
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
      <div className="mk-crumbs-back">
        {parent.href || parent.onClick ? (
          parent.href
            ? <a className="mk-crumbs-link" href={parent.href} onClick={parent.onClick}><ChevronLeftIcon aria-hidden /><span>{parent.label}</span></a>
            : <button type="button" className="mk-crumbs-link" onClick={parent.onClick}><ChevronLeftIcon aria-hidden /><span>{parent.label}</span></button>
        ) : <span className="mk-crumbs-text">{parent.label}</span>}
      </div>
    </nav>
  );
}
