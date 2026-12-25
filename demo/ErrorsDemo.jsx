import { useState } from 'react';
import { Button, Panel } from '../src/index.js';
import { ErrorBoundary, ErrorReports } from '../src/errors/index.js';

const ago = (min) => Date.now() - min * 60_000;
const seed = () => [
  { id: 'a1', kind: 'browser', status: 'open', message: "TypeError: Cannot read properties of undefined (reading 'price')", count: 14, firstSeen: ago(300), lastSeen: ago(4), url: 'https://example.com/admin/vehicles', build: 'dc42f3c', where: 'Inventory', userId: '3', agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X)', stack: "TypeError: Cannot read properties of undefined (reading 'price')\n    at PriceCell (/assets/Vehicles.js:1:4182)\n    at renderWithHooks (/assets/react.js:1:9120)" },
  { id: 'b2', kind: 'server', status: 'open', message: 'connect ECONNREFUSED 127.0.0.1:5432', count: 1, firstSeen: ago(70), lastSeen: ago(70), url: 'GET /api/leads', build: 'dc42f3c', where: null, stack: 'Error: connect ECONNREFUSED 127.0.0.1:5432\n    at TCPConnectWrap.afterConnect' },
  { id: 'c3', kind: 'browser', status: 'resolved', message: 'Failed to fetch', count: 3, firstSeen: ago(9000), lastSeen: ago(4000), url: 'https://example.com/admin/leads', build: '0157f62' },
];

/** An errorsClient over an array, for the demo and tests. */
export function fakeErrorsClient(rows = seed()) {
  return {
    rows,
    async list({ status }) {
      const counts = { open: 0, resolved: 0, ignored: 0 };
      rows.forEach((r) => { counts[r.status]++; });
      return { items: rows.filter((r) => r.status === status).map((r) => ({ ...r })), counts };
    },
    async setStatus(id, status) { rows.find((r) => r.id === id).status = status; },
  };
}

function Fragile({ broken }) {
  if (broken) throw new Error('The demo broke this on purpose');
  return <p>This part works.</p>;
}

export function ErrorsDemo() {
  const [client] = useState(() => fakeErrorsClient());
  const [broken, setBroken] = useState(false);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Panel title="Error reports" subtitle="What broke, once each, newest first"><ErrorReports client={client} /></Panel>
      <Panel title="ErrorBoundary" subtitle="One broken part doesn’t take the page with it"
        actions={<Button size="sm" variant="secondary" onClick={() => setBroken((b) => !b)}>{broken ? 'Mend it' : 'Break it'}</Button>}>
        <ErrorBoundary where="Demo" resetKey={broken} compact><Fragile broken={broken} /></ErrorBoundary>
      </Panel>
    </div>
  );
}
