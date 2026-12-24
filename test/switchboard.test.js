// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { createSwitchboard, memoryOutboxStore, sqliteOutboxStore, pgOutboxStore, outboxSchemaSql, OUTBOX_MAX_AGE } from '../server/switchboard.js';
import { memoryPushStore, pushSender } from '../server/push.js';
import { encrypt } from '../server/crypto.js';

const secret = 'x'.repeat(40);
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const quiet = { warn() {}, error() {} };
const PG = process.env.SWITCHBOARD_PG_URL;

function setup(answers, over = {}) {
  const calls = [];
  const fetch = vi.fn(async (url, init) => {
    calls.push({ url, key: init.headers['Idempotency-Key'], auth: init.headers.Authorization, body: JSON.parse(init.body) });
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a instanceof Error) throw a;
    return json(...a);
  });
  let t = 1_000_000;
  const store = memoryOutboxStore();
  const sb = createSwitchboard({ url: 'https://sb.test/', token: 'tok', secret, store, fetch, now: () => t, logger: quiet, ...over });
  return { sb, store, calls, tick: (ms) => { t += ms; } };
}

describe('createSwitchboard', () => {
  it('sends with the token and a key', async () => {
    const { sb, calls, store } = setup([[200, { status: 'sent', id: '1' }]]);
    expect(await sb.email({ to: 'a@b.co', subject: 'Hi', text: 'x', attachments: [{ filename: 'a.pdf', content: Buffer.from('pdf') }] })).toMatchObject({ status: 'sent' });
    expect(calls[0].url).toBe('https://sb.test/v1/email');
    expect(calls[0].auth).toBe('Bearer tok');
    expect(calls[0].key).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[0].body.attachments[0].content).toBe(Buffer.from('pdf').toString('base64'));
    expect(store.rows.size).toBe(0);
  });

  it('waits while Switchboard is away, encrypted, then goes with the same key', async () => {
    const { sb, calls, store, tick } = setup([new Error('ECONNREFUSED'), new Error('ECONNREFUSED'), [200, { status: 'sent' }]]);
    expect((await sb.slack({ text: 'private words' })).status).toBe('waiting');
    expect([...store.rows.values()][0].body).not.toContain('private');
    expect(await sb.flush()).toEqual({ sent: 0, dropped: 0, waiting: 0 }); // not due yet
    tick(31_000);
    expect(await sb.flush()).toEqual({ sent: 0, dropped: 0, waiting: 1 });
    tick(10 * 60_000);
    expect(await sb.flush()).toEqual({ sent: 1, dropped: 0, waiting: 0 });
    expect(new Set(calls.map((c) => c.key)).size).toBe(1);
    expect(store.rows.size).toBe(0);
  });

  it('gives up after 24 hours, and at once on a refusal', async () => {
    const a = setup([[503, { error: 'down' }]]);
    await a.sb.slack({ text: 'x' });
    a.tick(OUTBOX_MAX_AGE + 1);
    expect((await a.sb.flush()).dropped).toBe(1);
    const b = setup([[403, { error: 'No texts for this app', code: 'not_allowed' }]]);
    await expect(b.sb.sms({ to: '+1', body: 'x' })).rejects.toMatchObject({ code: 'not_allowed', status: 403 });
    expect(b.store.rows.size).toBe(0);
  });

  it('waits on a refused token (it may be being replaced) but not on a final failure', async () => {
    const a = setup([[401, { error: 'Unknown token' }]]);
    expect((await a.sb.slack({ text: 'x' })).status).toBe('waiting');
    const b = setup([[502, { error: 'Mail server refused', final: true }]]);
    await expect(b.sb.email({ to: 'a@b.co' })).rejects.toMatchObject({ retry: false });
    expect(b.store.rows.size).toBe(0);
  });

  it('never queues a sign-in code', async () => {
    const { sb, store, calls } = setup([new Error('down')]);
    await expect(sb.mailer().send({ to: 'a@b.co', subject: '123456 is your code' })).rejects.toThrow(/can't be reached/);
    await expect(sb.email({ to: 'a@b.co' }, { sensitive: true })).rejects.toThrow();
    expect(store.rows.size).toBe(0);
    expect(calls[0].body).toMatchObject({ queue: false, sensitive: true });
  });

  it('drops what it cannot read instead of getting stuck on it', async () => {
    const { sb, store } = setup([[200, { status: 'sent' }]]);
    await store.add({ id: 'bad', kind: 'slack', body: encrypt('{}', 'another-secret', 'x'), createdAt: 0, nextAt: 0 });
    expect(await sb.flush()).toEqual({ sent: 0, dropped: 1, waiting: 0 });
  });

  it('says when it is not set up', async () => {
    const sb = createSwitchboard({});
    expect(sb.configured).toBe(false);
    await expect(sb.slack({ text: 'x' })).rejects.toMatchObject({ code: 'not_configured' });
    expect(() => createSwitchboard({ url: 'https://x', token: 't', store: memoryOutboxStore() })).toThrow(/secret/);
  });

  it('delivers pushSender alerts, still sealed', async () => {
    const { sb, calls } = setup([[200, { status: 'sent' }], [200, { status: 'gone' }]]);
    const store = memoryPushStore();
    const phone = { token: 'T'.repeat(30), key: Buffer.alloc(32, 1).toString('base64') };
    await store.saveDevice({ userId: '1', tokenHash: 'h', payload: encrypt(JSON.stringify(phone), secret, 'mn-push-device'), name: 'P' });
    const push = pushSender({ store, secret, deliver: sb.androidPush });
    expect(push.configured).toBe(true);
    expect(await push.send('1', { title: 'Secret title' }, { key: 'a' })).toMatchObject({ sent: 1, off: false });
    expect(JSON.stringify(calls[0].body)).not.toContain('Secret title');
    expect(await push.send('1', { title: 'x' }, { key: 'b' })).toMatchObject({ gone: 1 });
    expect(await store.listDevices('1')).toEqual([]);
  });
});

const stores = [['memory', async () => memoryOutboxStore()], ['sqlite', async () => sqliteOutboxStore(new Database(':memory:'))]];
if (PG) {
  stores.push(['postgres', async () => {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: PG });
    await pool.query('DROP TABLE IF EXISTS sb_test');
    await pool.query(outboxSchemaSql({ table: 'sb_test' }));
    await pool.query(outboxSchemaSql({ table: 'sb_test' }));
    return pgOutboxStore(pool, { table: 'sb_test' });
  }]);
}
describe.each(stores)('%s outbox', (_n, make) => {
  it('claims each message once, oldest first, and again after its lease', async () => {
    const s = await make();
    await s.add({ id: 'b', kind: 'slack', body: 'B', createdAt: 5, nextAt: 20 });
    await s.add({ id: 'a', kind: 'email', body: 'A', createdAt: 5, nextAt: 10 });
    await s.add({ id: 'a', kind: 'email', body: 'again', createdAt: 5, nextAt: 10 });
    const got = await Promise.all([s.claim(30, 100), s.claim(30, 100), s.claim(30, 100)]);
    expect(got.filter(Boolean).map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(got.find((r) => r?.id === 'a')).toEqual({ id: 'a', kind: 'email', body: 'A', attempts: 1, createdAt: 5 });
    await s.later('a', 50);
    expect(await s.claim(60, 200)).toMatchObject({ id: 'a', attempts: 2 });
    await s.remove('a'); await s.remove('b');
    expect(await s.claim(1e9, 2e9)).toBeNull();
  });
});
