import { useMemo } from 'react';
import { PageHeader } from '../src/index.js';
import { MarketplaceManager } from '../src/marketplace/index.js';
import { fakeFbExtension, fakeMarketplaceClient } from './marketplaceFake.js';

/* The real MarketplaceManager on an in-browser stand-in for marketplaceRouter and a pretend extension (fills and takes down instantly, signed in as Dealership). */
export function MarketplaceDemo() {
  const client = useMemo(() => fakeMarketplaceClient({ delay: 120 }), []);
  const ext = useMemo(() => fakeFbExtension(), []);
  return (
    <>
      <PageHeader title="Marketplace" subtitle="MarketplaceManager from @mn/blocks/marketplace: cars from the app plus items, Facebook state per row, bulk actions, relist and profiles. Pick “Acting as: Dealership” to run jobs." />
      <MarketplaceManager client={client} extension={ext} photos={async (u) => u} />
    </>
  );
}
