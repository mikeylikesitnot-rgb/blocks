import { cx } from '../cx.js';

/**
 * Big figures with what they count: "12,400 cars sold", "4.9 ★ rating".
 *   <Stats items={[{ value: '12,400', label: 'cars sold through Lotbook', note: 'since 2024' }]} />
 * A description list, so each figure is read with its label.
 */
export function Stats({ items = [], className }) {
  return (
    <dl className={cx('mk-site-stats', className)}>
      {items.map((it, i) => (
        <div key={it.label ?? i} className="mk-site-stat">
          <dt className="mk-site-stat-label">{it.label}</dt>
          <dd className="mk-site-stat-value">{it.value}</dd>
          {it.note && <dd className="mk-site-stat-note">{it.note}</dd>}
        </div>
      ))}
    </dl>
  );
}
