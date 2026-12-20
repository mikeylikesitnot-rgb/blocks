import { cx } from '../cx.js';
import { heading } from './Section.jsx';

/**
 * A short band that asks for the next step, usually near the end of the page.
 *   <CtaBand title="Ready to run your lot from one screen?" lead="Start free for 14 days."
 *     actions={<><Button href="/signup" size="lg">Start free</Button><Button href="/demo" variant="secondary" size="lg">Book a demo</Button></>} />
 * tone: 'primary' (brand colour; primary and secondary buttons inside are turned to suit it) | 'tint'.
 */
export function CtaBand({ title, lead, actions, tone = 'primary', level = 2, className }) {
  const Title = heading(level);
  return (
    <section className={cx('mk-site-cta', `mk-site-cta-${tone === 'tint' ? 'tint' : 'primary'}`, className)}>
      <div className="mk-site-wrap">
        <div className="mk-site-cta-inner">
          <div className="mk-site-cta-text">
            <Title className="mk-site-cta-title">{title}</Title>
            {lead && <p className="mk-site-cta-lead">{lead}</p>}
          </div>
          {actions && <div className="mk-site-actions">{actions}</div>}
        </div>
      </div>
    </section>
  );
}
