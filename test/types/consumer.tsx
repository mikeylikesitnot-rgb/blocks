// Type-checked by test/types.test.js (never run): Blocks used the way a TypeScript app uses it.
// A type error here means an app would get one too.
import { useRef } from 'react';
import {
  Button, Badge, Modal, EmptyState, DataTable, SortTh, useSort, Input, SearchInput, Select,
  useToast, useConfirm, SidebarLayout, NavMenu, money,
} from '@mn/blocks';
import { createAuth, createLimiter, createMailer, renderEmail } from '@mn/blocks/server';
import { startExtUpdate } from '@mn/blocks/ext-update';
import { saveCapture } from '@mn/blocks/server/capture';

type Row = { id: number; name: string; price: number };

export function Page({ rows }: { rows: Row[] }) {
  const toast = useToast();
  const confirm = useConfirm();
  const ref = useRef<HTMLInputElement>(null);
  const sort = useSort(rows, { values: { price: (r: Row) => r.price }, defaultSort: { key: 'price', dir: 'desc' } });

  async function remove() {
    if (await confirm({ title: 'Delete it?', danger: true })) toast.success('Deleted');
  }

  return (
    <SidebarLayout brand="Hub" sidebar={<NavMenu items={[]} value="home" onChange={() => {}} />}>
      <Button variant="secondary" size="sm" onClick={remove}>Delete</Button>
      <Button type="submit" loading>Save</Button>
      <Button href="/x" aria-label="Go">Go</Button>
      <Input ref={ref} invalid placeholder="Name" onChange={(e: any) => e.target.value} />
      <SearchInput value="" onChange={() => {}} />
      <Select value="a" onChange={() => {}}><option>a</option></Select>
      <Badge text="Open" tone="success" />
      {/* @ts-expect-error Badge has no `colour` prop: a wrong prop name is caught. */}
      <Badge text="Open" colour="red" />
      <Modal open onClose={() => {}} title="Edit">
        <EmptyState title="Nothing here" />
      </Modal>
      <table>
        <thead><tr><SortTh label="Price" col="price" sort={sort} /></tr></thead>
      </table>
      <DataTable columns={[{ key: 'name', label: 'Name' }]} data={sort.rows} rowKey={(r: Row) => r.id} />
      <span>{money(1234)}</span>
    </SidebarLayout>
  );
}

export function server() {
  const auth = createAuth({ appName: 'Hub', jwtSecret: 'x' });
  const limit = createLimiter({ minutes: 15, limit: 5 });
  const mailer = createMailer({ getConfig: async () => ({}) });
  const html = renderEmail({ title: 'Hi', paragraphs: ['Hello'] });
  startExtUpdate({ mode: 'auto' });
  saveCapture('/tmp/captures', 'fb', { body: 'x' });
  return { auth, limit, mailer, html };
}
