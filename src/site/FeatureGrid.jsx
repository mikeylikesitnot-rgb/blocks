import { cx } from '../cx.js';
import { ChevronRightIcon } from '../icons.jsx';
import { heading, SiteLink } from './Section.jsx';

/**
 * Features in a grid of 2, 3 or 4 columns (one on phones): icon, title, text and an optional link.
 *   <FeatureGrid cols={3} items={[{ icon: <CarIcon />, title: 'Inventory', text: '…', href: '/inventory' }]} />
 * Titles are h3 (`level`). `linkLabel` is the link text when an item has href ("Learn more").
 */
export function FeatureGrid({ items = [], cols = 3, level = 3, linkLabel = 'Learn more', onNavigate, className }) {
  const Title = heading(level, 3);
  return (
    <ul className={cx('mk-site-features', `mk-site-cols-${Math.min(4, Math.max(2, cols))}`, className)}>
      {items.map((it, i) => (
        <li key={it.id ?? i} className="mk-site-feature">
          {it.icon && <span className="mk-site-feature-icon" aria-hidden>{it.icon}</span>}
          <Title className="mk-site-feature-title">{it.title}</Title>
          {it.text && <p className="mk-site-feature-text">{it.text}</p>}
          {it.href && (
            <SiteLink href={it.href} onNavigate={onNavigate} className="mk-site-more">
              {it.linkLabel ?? linkLabel}<span className="mk-sr-only">: {typeof it.title === 'string' ? it.title : ''}</span>
              <ChevronRightIcon aria-hidden />
            </SiteLink>
          )}
        </li>
      ))}
    </ul>
  );
}
