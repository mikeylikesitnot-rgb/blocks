import { cx } from '../cx.js';
import { heading } from './Section.jsx';

/**
 * The top of a landing page: eyebrow, title, lead, buttons and a note, with an optional
 * picture or product shot beside (split) or below (center) it.
 *   <Hero eyebrow="New" title="Run your lot from one screen" lead="…"
 *     actions={<><Button href="/signup" size="lg">Start free</Button><Button href="#tour" variant="secondary" size="lg">Take the tour</Button></>}
 *     note="Free for 14 days. No card needed." media={<img src="/shot.png" alt="The Lotbook inventory page" />} />
 * layout: 'center' | 'split' (text left, media right; stacked on phones). The title is an h1 (`level`).
 */
export function Hero({ eyebrow, title, lead, actions, note, media, layout = 'center', level = 1, tone = 'plain', className }) {
  const Title = heading(level, 1);
  return (
    <section className={cx('mk-site-hero', `mk-site-hero-${layout === 'split' ? 'split' : 'center'}`, `mk-site-tone-${tone}`, className)}>
      <div className="mk-site-wrap mk-site-hero-inner">
        <div className="mk-site-hero-text">
          {eyebrow && <p className="mk-site-eyebrow">{eyebrow}</p>}
          <Title className="mk-site-hero-title">{title}</Title>
          {lead && <p className="mk-site-hero-lead">{lead}</p>}
          {actions && <div className="mk-site-actions">{actions}</div>}
          {note && <p className="mk-site-note">{note}</p>}
        </div>
        {media && <div className="mk-site-hero-media">{media}</div>}
      </div>
    </section>
  );
}
