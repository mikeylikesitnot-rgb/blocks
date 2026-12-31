import { useState } from 'react';
import {
  Panel, Field, Badge, DatePicker, DateRangePicker, DateRangeFilter, useUrlState, patchUrl,
  dateRangeParam, dateRangeValue, dateRangeSummary, inDateRange, addDays, toDay, fmtDay,
} from '../src/index.js';

const today = toDay();
const LEADS = [
  ['Ana Lopez', 0], ['Marcus Reed', -1], ['Priya Shah', -3], ['Daniel Kim', -6], ['Sofia Martinez', -12],
  ['James O’Neil', -25], ['Lena Park', -40], ['Omar Haddad', -70],
].map(([name, n]) => ({ name, day: addDays(today, n) }));

const weekend = (d) => [0, 6].includes(new Date(`${d}T12:00`).getDay());

export function DateDemo() {
  const [due, setDue] = useState(addDays(today, 3));
  const [delivery, setDelivery] = useState(null);
  const [span, setSpan] = useState({ preset: '30d' });
  // The filter keeps its state in this page's URL, the way a list page does.
  const [from] = useUrlState('from');
  const [to] = useUrlState('to');
  const [when] = useUrlState('when');
  const created = dateRangeParam({ from, to, when });
  const shown = LEADS.filter((l) => inDateRange(l.day, created));

  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))' }}>
      <Panel title="DatePicker" subtitle="Type a date (3/14, 3/14/26, today) or pick it">
        <div className="mk-form">
          <Field label="Due date" hint="Any day. ↓ opens the calendar.">
            <DatePicker value={due} onChange={setDue} />
          </Field>
          <Field label="Delivery date" hint="Weekdays from today on; weekends can't be picked.">
            <DatePicker value={delivery} onChange={setDelivery} min={today} isDisabled={weekend} />
          </Field>
        </div>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--mk-muted)' }}>
          Value: <Badge>{String(due)}</Badge> <Badge>{String(delivery)}</Badge>
        </p>
      </Panel>

      <Panel title="DateRangeFilter" subtitle="In a filter bar; a preset stays rolling in the URL (?when=7d)">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <DateRangeFilter label="Created" value={created} onChange={(v) => patchUrl(dateRangeValue(v))} />
          <span style={{ fontSize: 14, color: 'var(--mk-muted)' }}>{shown.length} of {LEADS.length} leads</span>
        </div>
        <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 4, fontSize: 14 }}>
          {shown.map((l) => (
            <li key={l.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>{l.name}</span><span style={{ color: 'var(--mk-muted)' }}>{fmtDay(l.day)}</span>
            </li>
          ))}
          {!shown.length && <li style={{ color: 'var(--mk-muted)' }}>No leads in that span.</li>}
        </ul>
      </Panel>

      <Panel title="DateRangePicker" subtitle="Inline: presets, From and To, two clicks in the calendar" style={{ gridColumn: '1 / -1' }}>
        <div style={{ overflowX: 'auto' }}>
          <DateRangePicker value={span} onChange={(v) => setSpan(v)} />
        </div>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--mk-muted)' }}>
          {dateRangeSummary(span)} · <code>{JSON.stringify(span)}</code>
        </p>
      </Panel>
    </div>
  );
}
