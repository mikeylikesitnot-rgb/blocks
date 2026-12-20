import { useId } from 'react';
import { cx } from '../cx.js';

const H = ['h1', 'h2', 'h3', 'h4'];
export const heading = (level, fallback = 2) => H[Math.min(4, Math.max(1, Number(level) || fallback)) - 1];

/**
 * One band of a public page: the width, the spacing above and below, an optional tinted
 * background, and the heading block every section shares (eyebrow, title, lead).
 *   <Section id="features" eyebrow="Why Lotbook" title="Everything in one place" lead="…">
 *     <FeatureGrid items={…} />
 *   </Section>
 * tone: 'plain' | 'tint'. width: 'wide' (the page) | 'narrow' (reading width, for Faq).
 * align: 'center' | 'start' for the heading block. `level` is the title's heading level (2).
 */
export function Section({
  id, eyebrow, title, lead, children, tone = 'plain', width = 'wide', align = 'center', level = 2,
  as: Tag = 'section', className,
}) {
  const auto = useId();
  const titleId = title ? `${id || auto}-title` : undefined;
  const Title = heading(level);
  return (
    <Tag id={id} className={cx('mk-site-section', `mk-site-tone-${tone}`, className)} aria-labelledby={titleId}>
      <div className={cx('mk-site-wrap', width === 'narrow' && 'mk-site-wrap-narrow')}>
        {(eyebrow || title || lead) && (
          <div className={cx('mk-site-head', align === 'start' && 'mk-site-head-start')}>
            {eyebrow && <p className="mk-site-eyebrow">{eyebrow}</p>}
            {title && <Title id={titleId} className="mk-site-title">{title}</Title>}
            {lead && <p className="mk-site-lead">{lead}</p>}
          </div>
        )}
        {children}
      </div>
    </Tag>
  );
}

/** A link that hands its click to the app's router first (onNavigate may preventDefault). */
export function SiteLink({ href, onNavigate, className, children, ...rest }) {
  return (
    <a href={href} className={className} {...rest}
      onClick={(e) => { rest.onClick?.(e); if (!e.defaultPrevented && onNavigate && href) onNavigate(e, href); }}>
      {children}
    </a>
  );
}
