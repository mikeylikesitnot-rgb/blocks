import { useMemo } from 'react';
import { PageHeader } from '../src/index.js';
import { Drive } from '../src/drive/index.js';
import { fakeDriveClient, seedDrive } from './driveFake.js';

/* The real Drive on an in-browser stand-in for driveRouter. Uploads stay in this tab. */
export function DriveDemo() {
  const client = useMemo(() => {
    const c = fakeDriveClient({ delay: 150 });
    seedDrive(c);
    return c;
  }, []);
  return (
    <>
      <PageHeader title="Files" subtitle="Drive from @mn/blocks/drive: upload, drag or paste files; ⋯ → Share link… makes a link only signed-in people can open." />
      <Drive client={client} appName="the demo" />
    </>
  );
}
