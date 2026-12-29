import { useEffect, useMemo, useState } from 'react';
import { Button, Segmented, Toolbar, useToast } from '../src/index.js';
import { QaBoard, QA_STATUS_ITEMS } from '../src/qa/index.js';
import { memoryQaStore } from '../server/qaStores.js';
import { fakeQaClient, seedQa, seedAgentQa, seedLongQa, demoClock } from './qaFake.js';

const PEOPLE = {
  ana: { id: 'u1', name: 'Ana Lopez', moderator: false },
  ben: { id: 'u2', name: 'Ben Carter', moderator: false },
  mod: { id: 'u9', name: 'Mo (moderator)', moderator: true, acceptAny: true },
  out: null,
};

/* Status tabs with Mine (the viewer's own questions) after Waiting on you. */
const STATUSES = [QA_STATUS_ITEMS[0], { value: 'mine', label: 'Mine' }, ...QA_STATUS_ITEMS.slice(1), { value: 'archived', label: 'Archived' }];

/* The real board on an in-browser store. Switch who is signed in to try the permissions. */
export function QaDemo() {
  const [who, setWho] = useState('ana');
  const [compact, setCompact] = useState(true);
  const [ready, setReady] = useState(false);
  const [rev, setRev] = useState(0);
  const { clock, store } = useMemo(() => {
    const c = demoClock();
    return { clock: c, store: memoryQaStore({ now: c.now }) };
  }, []);
  const toast = useToast();
  const live = useMemo(() => fakeQaClient({ store, getViewer: () => PEOPLE[who], delay: 250 }), [store, who]);
  useEffect(() => {
    // StrictMode runs effects twice in dev; seed once per store.
    if (!store.seeding) store.seeding = seedQa(store, clock).then(() => seedAgentQa(store, clock)).then(() => seedLongQa(store));
    store.seeding.then(() => setReady(true));
  }, [store, clock]);

  return (
    <>
      <Toolbar right="Demo data lives in this tab only">
        <span className="mk-label" style={{ margin: 0 }}>Signed in as</span>
        <Segmented
          label="Signed in as"
          value={who}
          onChange={(v) => { setWho(v); setRev((r) => r + 1); }}
          items={[{ value: 'ana', label: 'Ana' }, { value: 'ben', label: 'Ben' }, { value: 'mod', label: 'Moderator' }, { value: 'out', label: 'Signed out' }]}
        />
        <Segmented label="List" value={compact ? 'compact' : 'full'} onChange={(v) => setCompact(v === 'compact')} items={[{ value: 'compact', label: 'Compact list' }, { value: 'full', label: 'Full list' }]} />
      </Toolbar>
      {ready && <QaBoard key={rev} client={live} statuses={STATUSES} formatPosts collapseAnswered compact={compact} archivable
        actions={<Button variant="secondary" onClick={() => toast('An app opens its own ask flow here')}>Ask with a helper</Button>}
        answerExtra={(a) => (a.accepted ? <span>Sources: the team wiki (an app’s answerExtra)</span> : null)}
        questionExtra={(q, { reload }) => (!q.answers?.length ? <Button variant="ghost" size="sm" onClick={reload}>Check for answers (an app’s questionExtra)</Button> : null)}
        title="Questions" subtitle="Ask the team. Vote up what helped. A Claude session’s question shows who asked and links back to it. Sign in as Moderator to archive." onSignIn={() => { setWho('ana'); setRev((r) => r + 1); }} />}
    </>
  );
}
