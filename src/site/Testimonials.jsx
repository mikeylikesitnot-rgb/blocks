import { cx } from '../cx.js';
import { initials } from '../Shell.jsx';
import { StarIcon } from '../icons.jsx';

/**
 * Quotes from customers as cards: the quote, then a photo (or initials), name and role.
 *   <Testimonials items={[{ quote: '…', name: 'Ana Lopez', role: 'Owner, Northline Motors', avatar: '/ana.jpg', rating: 5 }]} />
 * `rating` (1–5, whole stars; 4.5 shows as 5) shows stars, read out as "5 out of 5".
 */
export function Testimonials({ items = [], className }) {
  return (
    <ul className={cx('mk-site-quotes', className)}>
      {items.map((it, i) => (
        <li key={it.name ?? i} className="mk-site-quote">
          <figure>
            {it.rating > 0 && (
              <p className="mk-site-stars" role="img" aria-label={`${Math.min(5, Math.round(it.rating))} out of 5`}>
                {Array.from({ length: 5 }, (_, s) => <StarIcon key={s} className={cx(s < Math.round(it.rating) && 'mk-site-star-on')} aria-hidden />)}
              </p>
            )}
            <blockquote className="mk-site-quote-text"><p>{it.quote}</p></blockquote>
            <figcaption className="mk-site-quote-who">
              {it.avatar
                ? <img className="mk-site-avatar" src={it.avatar} alt="" loading="lazy" decoding="async" />
                : <span className="mk-site-avatar mk-site-avatar-initials" aria-hidden>{initials(it.name)}</span>}
              <span>
                <span className="mk-site-quote-name">{it.name}</span>
                {it.role && <span className="mk-site-quote-role">{it.role}</span>}
              </span>
            </figcaption>
          </figure>
        </li>
      ))}
    </ul>
  );
}
