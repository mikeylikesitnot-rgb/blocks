import { useState } from 'react';
import { Panel, Field, Combobox, ChipInput, Badge } from '../src/index.js';

const CUSTOMERS = [
  ['c1', 'Ana Lopez', '(214) 555-2415'], ['c2', 'Marcus Reed', '(469) 555-0182'], ['c3', 'Priya Shah', '(972) 555-7731'],
  ['c4', 'Daniel Kim', '(214) 555-9020'], ['c5', 'Sofia Martinez', '(817) 555-3344'], ['c6', 'James O’Neil', '(469) 555-6612'],
].map(([value, label, detail]) => ({ value, label, detail, keywords: detail.replace(/\D/g, '') }));

const VEHICLES = [
  ['v1', '2019 Toyota Camry SE', 'Stock 4411'], ['v2', '2017 Honda Accord EX', 'Stock 4398'], ['v3', '2015 Volkswagen Jetta', 'Stock 4380'],
  ['v4', '2020 Ford F-150 XLT', 'Stock 4420'], ['v5', '2013 Hyundai Sonata', 'Stock 4302 · VIN …900007'],
].map(([value, label, detail]) => ({ value, label, detail, keywords: detail }));

const LABELS = ['Urgent', 'Waiting on parts', 'Customer called', 'Paid', 'Detail done'].map((l) => ({ value: l.toLowerCase(), label: l }));

const PEOPLE = [
  { value: 'ana@nextgen.example', label: 'Ana Lopez', detail: 'ana@nextgen.example' },
  { value: 'marcus@nextgen.example', label: 'Marcus Reed', detail: 'marcus@nextgen.example' },
  { value: 'sales@nextgen.example', label: 'Sales team', detail: '4 people' },
];
const EMAIL = (t) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? null : 'That isn’t an email address');

const wait = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); });
});

// A pretend server: 400ms, the way an app's /api/customers?q= would answer.
async function findCustomers(q, { signal }) {
  await wait(400, signal);
  const t = q.toLowerCase();
  return CUSTOMERS.filter((c) => c.label.toLowerCase().includes(t) || c.keywords.includes(t.replace(/\D/g, '') || '#'));
}
async function findPeople(q, { signal }) {
  await wait(250, signal);
  const t = q.toLowerCase();
  return PEOPLE.filter((p) => p.label.toLowerCase().includes(t) || p.value.includes(t));
}

export function ComboboxDemo() {
  const [customer, setCustomer] = useState('c1');
  const [made, setMade] = useState([]);
  const [vehicle, setVehicle] = useState(null);
  const [labels, setLabels] = useState(['urgent']);
  const [labelOptions, setLabelOptions] = useState(LABELS);
  const [to, setTo] = useState(['ana@nextgen.example']);
  const [tags, setTags] = useState(['spring sale']);

  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))' }}>
      <Panel title="Combobox" subtitle="Type to filter; the value is the picked option">
        <div className="mk-form">
          <Field label="Customer" hint="Searches the server after a pause. Type a new name to add one.">
            <Combobox
              value={customer}
              onChange={(v) => setCustomer(v)}
              search={findCustomers}
              selected={[...CUSTOMERS, ...made].find((c) => c.value === customer)}
              onCreate={async (name) => {
                await wait(500);
                if (/test/i.test(name)) throw new Error('names with “test” are refused (demo)');
                const c = { value: `n${Date.now()}`, label: name, detail: 'New customer' };
                setMade((m) => [...m, c]);
                return c;
              }}
              placeholder="Name or phone"
            />
          </Field>
          <Field label="Vehicle" hint="Filtered on the device: year, model, stock number or VIN digits.">
            <Combobox value={vehicle} onChange={setVehicle} options={VEHICLES} placeholder="None, type to search" />
          </Field>
        </div>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--mk-muted)' }}>
          Picked: <Badge>{customer ?? 'none'}</Badge> <Badge>{vehicle ?? 'none'}</Badge>
        </p>
      </Panel>

      <Panel title="ChipInput" subtitle="Several values as chips; Backspace removes the last">
        <div className="mk-form">
          <Field label="Labels" hint="Pick from the list or add a new label.">
            <ChipInput
              value={labels}
              onChange={setLabels}
              options={labelOptions}
              onCreate={async (t) => { const o = { value: t.toLowerCase(), label: t }; setLabelOptions((l) => [...l, o]); return o; }}
              placeholder="Add a label"
            />
          </Field>
          <Field label="To" hint="Pick a person, or type or paste addresses separated by commas.">
            <ChipInput value={to} onChange={setTo} search={findPeople} selected={PEOPLE} validate={EMAIL} placeholder="Name or email" />
          </Field>
          <Field label="Tags" hint="Free text: comma or Enter makes a chip. At most 5.">
            <ChipInput value={tags} onChange={setTags} max={5} placeholder="Add a tag" />
          </Field>
        </div>
      </Panel>
    </div>
  );
}
