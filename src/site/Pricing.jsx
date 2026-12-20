import { useId, useState } from 'react';
import { cx } from '../cx.js';
import { Button } from '../Button.jsx';
import { Segmented } from '../Layout.jsx';
import { CheckIcon, XIcon } from '../icons.jsx';
import { heading } from './Section.jsx';

export const PRICING_PERIODS = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
];

/**
 * Plans side by side (stacked on phones), with a Monthly / Yearly switch when prices differ.
 *   <Pricing per={{ monthly: '/month', yearly: '/month, billed yearly' }} plans={[
 *     { id: 'start', name: 'Starter', blurb: 'For one lot', price: { monthly: '$29', yearly: '$24' },
 *       features: ['Up to 50 cars', { text: 'Text messages', included: false }], cta: { label: 'Start free', href: '/signup?plan=start' } },
 *     { id: 'pro', name: 'Pro', highlight: true, badge: 'Most popular', price: { monthly: '$79', yearly: '$66' }, … },
 *   ]} />
 * Prices are text ('$29', 'Free', 'Talk to us'), so the app formats its own currency; a plain
 * string is the same for every period. `periods` names the periods (PRICING_PERIODS; add `note`:
 * 'Save 20%'); `period` + `onPeriodChange` control it, else `defaultPeriod`. `per` is the text
 * after a price, by period. cta: { label, href } or { label, onClick }.
 */
export function Pricing({
  plans = [], periods = PRICING_PERIODS, period, defaultPeriod, onPeriodChange, per = {}, level = 3,
  periodLabel = 'Billing period', className,
}) {
  const [own, setOwn] = useState(defaultPeriod ?? periods[0]?.value);
  const at = period ?? own;
  const setAt = (v) => { if (period === undefined) setOwn(v); onPeriodChange?.(v); };
  const varies = periods.length > 1 && plans.some((p) => p.price && typeof p.price === 'object');
  const Title = heading(level, 3);
  const base = useId();
  return (
    <div className={cx('mk-site-pricing', className)}>
      {varies && (
        <div className="mk-site-pricing-switch">
          <Segmented label={periodLabel} value={at} onChange={setAt}
            items={periods.map((p) => ({ value: p.value, label: p.note ? <>{p.label} <span className="mk-site-pricing-save">{p.note}</span></> : p.label }))} />
        </div>
      )}
      <ul className={cx('mk-site-plans', `mk-site-plans-${Math.min(4, plans.length)}`)}>
        {plans.map((p, i) => {
          const byPeriod = p.price != null && typeof p.price === 'object';
          const price = byPeriod ? p.price[at] : p.price;
          const after = price == null || price === '' ? null : p.per?.[at] ?? (byPeriod ? per[at] : p.per?.all ?? per.all);
          const titleId = `${base}-${i}`;
          return (
            <li key={p.id ?? i} className={cx('mk-site-plan', p.highlight && 'mk-site-plan-hot')}>
              {p.badge && <p className="mk-site-plan-badge">{p.badge}</p>}
              <Title id={titleId} className="mk-site-plan-name">{p.name}</Title>
              {p.blurb && <p className="mk-site-plan-blurb">{p.blurb}</p>}
              <p className="mk-site-plan-price">
                <span className="mk-site-plan-amount">{price}</span>
                {after && <span className="mk-site-plan-per">{after}</span>}
              </p>
              {p.cta && (
                <Button block variant={p.highlight ? 'primary' : 'secondary'} href={p.cta.href} onClick={p.cta.onClick} aria-describedby={titleId}>
                  {p.cta.label}
                </Button>
              )}
              {p.features?.length > 0 && (
                <ul className="mk-site-plan-features">
                  {p.features.map((f, k) => {
                    const item = typeof f === 'object' && f && !Array.isArray(f) && 'text' in f ? f : { text: f, included: true };
                    const no = item.included === false;
                    return (
                      <li key={k} className={cx(no && 'mk-site-plan-no')}>
                        {no ? <XIcon aria-hidden /> : <CheckIcon aria-hidden />}
                        {no && <span className="mk-sr-only">Not included: </span>}
                        <span>{item.text}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
