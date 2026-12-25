import { useState } from 'react';
import { Button, DataTable, Field, NumberInput, Panel, downloadCsv, fmtDate, fmtDateTime, fmtMoney, fmtNumber } from '../src/index.js';

const ROWS = [
  { stock: '0042', car: '2015 Toyota Camry', price: 8995, cost: '6120.50', miles: 121450, bought: '2026-11-03', sold: '2026-12-19 16:20:00' },
  { stock: '0043', car: '2012 Honda Accord', price: 7495, cost: '7710.00', miles: 98210, bought: '2026-10-28', sold: null },
  { stock: '0044', car: '2008 Lexus ES 350', price: 9250, cost: '6890.25', miles: 143002, bought: '2025-12-30', sold: '2026-12-22 11:05:00' },
];
const profit = (r) => r.price - Number(r.cost);
const COLS = [
  { key: 'stock', label: 'Stock #', mobile: 'subtitle', text: true },
  { key: 'car', label: 'Car', mobile: 'title' },
  { key: 'miles', label: 'Miles', render: (v) => fmtNumber(v) },
  { key: 'price', label: 'Price', render: (v) => fmtMoney(v, { cents: 'auto' }) },
  { key: 'cost', label: 'Cost', render: (v) => fmtMoney(v), align: 'right' },
  { key: 'profit', label: 'Profit', render: (_, r) => fmtMoney(profit(r)), value: profit, sortValue: profit, align: 'right' },
  { key: 'bought', label: 'Bought', render: (v) => fmtDate(v, { year: 'auto' }) },
  { key: 'sold', label: 'Sold', render: (v) => fmtDateTime(v) },
];

export function FormatDemo() {
  const [price, setPrice] = useState('8995');
  const [miles, setMiles] = useState('121450');
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Panel title="Money, dates and CSV" subtitle="The same columns draw the table and make the file"
        actions={<Button size="sm" variant="secondary" onClick={() => downloadCsv('inventory', ROWS, COLS)}>Export CSV</Button>}>
        <DataTable columns={COLS} data={ROWS} rowKey={(r) => r.stock} />
      </Panel>
      <Panel title="NumberInput" subtitle="Commas when you’re not typing; the app gets plain digits">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, alignItems: 'start' }}>
          <Field label="Price" hint={`The app has “${price}”`}><NumberInput prefix="$" min={0} decimals={2} value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <div><Field label="Mileage" hint={`The app has “${miles}”`}><NumberInput suffix="mi" min={0} decimals={0} value={miles} onChange={(e) => setMiles(e.target.value)} /></Field></div>
        </div>
      </Panel>
    </div>
  );
}
