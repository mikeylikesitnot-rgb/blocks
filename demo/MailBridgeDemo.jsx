import { useMemo } from 'react';
import { PageHeader } from '../src/index.js';
import { MailBridge } from '../src/mail-bridge/index.js';
import { fakeMailBridgeClient } from './mailBridgeFake.js';

/* The real MailBridge on an in-browser stand-in for mailBridgeRouter: one working DreamHost mailbox, one Yahoo mailbox with a wrong password. */
export function MailBridgeDemo() {
  const client = useMemo(() => fakeMailBridgeClient({ delay: 150, now: () => new Date() }), []);
  return (
    <>
      <PageHeader title="Mail bridge" subtitle="MailBridge from @mn/blocks/mail-bridge: copies any IMAP mailbox into Gmail. Try Add mailbox, Check now, or More → Reply-from settings for Gmail." />
      <MailBridge client={client} search="" refreshMs={0} />
    </>
  );
}
