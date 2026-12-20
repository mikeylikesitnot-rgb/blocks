import { cx } from '../cx.js';
import { Accordion } from '../Disclosure.jsx';

/**
 * Questions and answers that fold, on Accordion (native <details>: works without script,
 * find-in-page opens a match). Questions are headings (`level`, 3) so they show in the outline.
 *   <Section title="Questions" width="narrow"><Faq items={[{ q: 'Can I cancel any time?', a: 'Yes…' }]} /></Section>
 * `single` keeps one open at a time.
 */
export function Faq({ items = [], level = 3, single = false, className }) {
  return (
    <Accordion
      className={cx('mk-site-faq', className)}
      look="plain"
      single={single}
      level={level}
      items={items.map((it, i) => ({ id: it.id ?? `q${i}`, title: it.q, content: typeof it.a === 'string' ? <p>{it.a}</p> : it.a }))}
    />
  );
}
