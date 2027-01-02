import { useState } from 'react';
import { Accordion, Badge, Disclosure, Field, Input, Panel, Select } from '../src/index.js';

const FAQ = [
  { id: 'returns', title: 'Can I return a car after I buy it?', content: <p>Yes, within 7 days or 300 miles, whichever comes first. Bring it back with the paperwork and we refund the price less the doc fee.</p> },
  { id: 'warranty', title: 'Is there a warranty?', content: <p>Every car comes with a 90-day powertrain warranty. Longer service contracts are offered at signing.</p> },
  { id: 'trade', title: 'Do you take trade-ins?', content: <p>Yes. Bring the title and both keys; the offer is good for 7 days.</p> },
  { id: 'finance', title: 'Can I get financing with no credit?', content: <p>Often, yes. Apply online and a finance manager calls you the same day.</p> },
];

const MAKES = ['Honda', 'Toyota', 'Ford', 'Chevrolet', 'Nissan'];

/** Accordion and Disclosure: an FAQ, a settings group, phone filters and an inline toggle. */
export function DisclosureDemo() {
  const [makes, setMakes] = useState(['Toyota']);
  const [maxPrice, setMaxPrice] = useState('15000');
  const [notify, setNotify] = useState('daily');
  const flip = (m) => setMakes((ms) => (ms.includes(m) ? ms.filter((x) => x !== m) : [...ms, m]));

  const filters = [
    { id: 'make', title: 'Make', meta: makes.length ? `${makes.length} picked` : 'Any', content: (
      <div style={{ display: 'grid', gap: 8 }}>
        {MAKES.map((m) => (
          <label key={m} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 32 }}>
            <input type="checkbox" checked={makes.includes(m)} onChange={() => flip(m)} /> {m}
          </label>
        ))}
      </div>
    ) },
    { id: 'price', title: 'Price', meta: maxPrice ? `Up to $${Number(maxPrice).toLocaleString()}` : 'Any', content: (
      <Field label="Most you'd pay" htmlFor="dd-price"><Input id="dd-price" inputMode="numeric" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value.replace(/\D/g, ''))} /></Field>
    ) },
    { id: 'body', title: 'Body style', meta: 'Any', content: <p style={{ margin: 0, color: 'var(--mk-muted)' }}>Sedan, SUV, truck, coupe.</p> },
    { id: 'awd', title: 'All-wheel drive', meta: <Badge tone="info">Soon</Badge>, disabled: true, content: null },
  ];

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Panel title="FAQ" subtitle="Card group, one open at a time (single), titles as h3. Find-in-page opens the right answer.">
        <Accordion items={FAQ} single level={3} defaultOpen={['returns']} />
      </Panel>

      <Panel title="Filters, phone style" subtitle="Plain rows; several open at once; remembered across reloads (saveKey).">
        <Accordion look="plain" items={filters} saveKey="demo.accordion.filters" defaultOpen={['make']} />
      </Panel>

      <Panel title="Settings" subtitle="Single Disclosure rows in a card (one with an inline toggle inside), and an inline toggle for rarely used fields.">
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="mk-accordion mk-accordion-card">
            <Disclosure look="card" summary="Notifications" meta={notify === 'off' ? 'Off' : notify === 'daily' ? 'Daily digest' : 'Right away'}>
              <Field label="Email me" htmlFor="dd-notify">
                <Select id="dd-notify" value={notify} onChange={(e) => setNotify(e.target.value)}>
                  <option value="now">Right away</option>
                  <option value="daily">Daily digest</option>
                  <option value="off">Never</option>
                </Select>
              </Field>
            </Disclosure>
            <Disclosure look="card" summary="Activity" meta="2 done">
              <Disclosure summary="Show the finished steps">
                <p style={{ margin: 0, color: 'var(--mk-muted)' }}>Picture zoom shipped. Deploy live.</p>
              </Disclosure>
            </Disclosure>
            <Disclosure look="card" summary="Danger zone">
              <p style={{ margin: 0, color: 'var(--mk-muted)' }}>Deleting the account removes every listing and lead. This can't be undone.</p>
            </Disclosure>
          </div>
          <Disclosure summary="Server settings">
            <div className="mk-form" style={{ gap: 'calc(var(--mk-space-3) + var(--mk-space-4))', maxWidth: 420 }}>
              <Field label="IMAP server" htmlFor="dd-host"><Input id="dd-host" placeholder="imap.example.com" /></Field>
              <Field label="Port" htmlFor="dd-port"><Input id="dd-port" inputMode="numeric" defaultValue="993" /></Field>
            </div>
          </Disclosure>
        </div>
      </Panel>
    </div>
  );
}
