import { lazy, useMemo } from 'react';
import { PageHeader } from '../src/index.js';
import { Drive } from '../src/drive/index.js';
import { fakeDriveClient, seedDoc, seedDrive } from './driveFake.js';

// Loaded on first use, as an app would: Drive alone never pulls in Tiptap.
const MarkdownEditor = lazy(() => import('../src/editor/markdown.js').then((m) => ({ default: m.MarkdownEditor })));

/* The real Drive on an in-browser stand-in for driveRouter. Uploads stay in this tab. */
export function DriveDemo() {
  const client = useMemo(() => {
    const c = fakeDriveClient({ delay: 150 });
    seedDrive(c);
    seedDoc(c);
    return c;
  }, []);
  return (
    <>
      <PageHeader title="Files" subtitle="Drive from @mn/blocks/drive: upload, drag or paste files; New doc or paste text for a Markdown doc; ⋯ → Share link… makes a link only signed-in people can open." />
      <Drive client={client} appName="the demo" docEditor={MarkdownEditor} />
    </>
  );
}
