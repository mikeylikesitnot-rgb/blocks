import { cx } from '../cx.js';

/**
 * "Trusted by" logos in a row that wraps, quiet (greyed) until hovered.
 *   <LogoStrip label="Trusted by 400 dealers" items={[{ name: 'Northline Motors', logo: '/logos/northline.svg', href: '…' }]} />
 * `logo` is an image URL or a node (an inline SVG); without one the name shows as a text mark.
 * Each logo's name is its alt text.
 */
export function LogoStrip({ label, items = [], className }) {
  return (
    <div className={cx('mk-site-logos', className)}>
      {label && <p className="mk-site-logos-label">{label}</p>}
      <ul className="mk-site-logos-list">
        {items.map((it, i) => {
          const mark = typeof it.logo === 'string'
            ? <img src={it.logo} alt={it.name} loading="lazy" decoding="async" />
            : it.logo
              ? <span role="img" aria-label={it.name}>{it.logo}</span>
              : <span className="mk-site-logo-text">{it.name}</span>;
          return (
            <li key={it.name ?? i} className="mk-site-logo">
              {it.href ? <a href={it.href}>{mark}</a> : mark}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
