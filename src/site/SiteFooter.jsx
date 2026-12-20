import { useId, useState } from 'react';
import { cx } from '../cx.js';
import { ChevronDownIcon } from '../icons.jsx';
import { useMatchMedia } from '../media.js';
import { SiteLink } from './Section.jsx';

/**
 * The bottom of a public page: brand and a line about it, link columns, social links and
 * small print. On phones the columns fold (tap a title to open it); without script, or on
 * a wider screen, they are all open.
 *   <SiteFooter brand={<Logo />} blurb="Dealer software for small lots." columns={[
 *     { title: 'Product', links: [{ label: 'Pricing', href: '/pricing' }] },
 *   ]} social={[{ label: 'Facebook', href: '…', icon: <FacebookMark /> }]} legal="© 2026 Lotbook LLC" />
 * `legal` and `bottom` (more small links) sit along the bottom row.
 */
export function SiteFooter({ brand, blurb, columns = [], social = [], legal, bottom = [], onNavigate, label = 'Footer', className }) {
  const phone = useMatchMedia('(max-width: 639px)');
  const [opened, setOpened] = useState(() => new Set());
  const base = useId();
  return (
    <footer className={cx('mk-site-footer', className)}>
      <div className="mk-site-wrap">
        <div className="mk-site-footer-top">
          {(brand || blurb || social.length > 0) && (
            <div className="mk-site-footer-brand">
              {brand && <div className="mk-site-footer-logo">{brand}</div>}
              {blurb && <p className="mk-site-footer-blurb">{blurb}</p>}
              {social.length > 0 && (
                <ul className="mk-site-social">
                  {social.map((s, si) => (
                    <li key={si}>
                      <a href={s.href} aria-label={s.icon ? `${s.label} (opens in a new tab)` : undefined} title={s.icon ? s.label : undefined} rel="noopener noreferrer" target="_blank">
                        {s.icon || s.label}
                        {!s.icon && <span className="mk-sr-only"> (opens in a new tab)</span>}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {columns.length > 0 && (
            <nav className="mk-site-footer-cols" aria-label={label}>
              {columns.map((c, i) => {
                const open = !phone || opened.has(i);
                const listId = `${base}-c${i}`;
                return (
                  <div key={c.title ?? i} className={cx('mk-site-footer-col', open && 'mk-site-footer-col-open')}>
                    {phone ? (
                      <h2 className="mk-site-footer-title">
                        <button type="button" aria-expanded={open} aria-controls={listId}
                          onClick={() => setOpened((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; })}>
                          {c.title}<ChevronDownIcon aria-hidden />
                        </button>
                      </h2>
                    ) : (
                      <h2 className="mk-site-footer-title">{c.title}</h2>
                    )}
                    <ul id={listId} hidden={!open}>
                      {(c.links || []).map((l, li) => (
                        <li key={li}><SiteLink href={l.href} onNavigate={onNavigate}>{l.label}</SiteLink></li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </nav>
          )}
        </div>
        {(legal || bottom.length > 0) && (
          <div className="mk-site-footer-bottom">
            {legal && <p className="mk-site-legal">{legal}</p>}
            {bottom.length > 0 && (
              <ul className="mk-site-footer-small">
                {bottom.map((l, li) => <li key={li}><SiteLink href={l.href} onNavigate={onNavigate}>{l.label}</SiteLink></li>)}
              </ul>
            )}
          </div>
        )}
      </div>
    </footer>
  );
}
