/*
 * pgPushStore against a real Postgres. Skipped unless PUSH_PG_URL is set, e.g.
 *   docker run --rm -d --name blocks-push-pg -e POSTGRES_PASSWORD=pw -p 127.0.0.1:5497:5432 postgres:16-alpine
 *   PUSH_PG_URL=postgres://postgres:pw@127.0.0.1:5497/postgres npx vitest run test/push-pg.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pgPushStore, pushSchemaSql } from '../server/push.js';

const URL = process.env.PUSH_PG_URL;

describe.skipIf(!URL)('pgPushStore (real Postgres)', () => {
  let pool; let store;
  beforeAll(async () => {
    const { default: pg } = await import('pg');
    pool = new pg.Pool({ connectionString: URL });
    await pool.query('DROP TABLE IF EXISTS tp_devices, tp_sent');
    await pool.query(pushSchemaSql({ prefix: 'tp_' }));
    await pool.query(pushSchemaSql({ prefix: 'tp_' })); // twice: idempotent
    store = pgPushStore(pool, { prefix: 'tp_' });
  });
  afterAll(async () => { await pool?.query('DROP TABLE IF EXISTS tp_devices, tp_sent'); await pool?.end(); });

  it('one row per token, prefs kept unless given, replaces, moves between people', async () => {
    const a = await store.saveDevice({ userId: 7, tokenHash: 'h1', payload: 'p', name: 'Pixel', prefs: { channels: { mail: false } }, now: 1000 });
    expect(await store.saveDevice({ userId: 7, tokenHash: 'h1', payload: 'p2', name: 'Pixel', now: 2000 })).toBe(a);
    expect((await store.getDevice(a)).prefs).toEqual({ channels: { mail: false } });
    expect((await store.getDevice(a)).seenAt).toBe(new Date(2000).toISOString());
    const b = await store.saveDevice({ userId: 7, tokenHash: 'h2', payload: 'p', name: 'Pixel', replaces: a, now: 3000 });
    expect((await store.listDevices('7')).map((d) => d.id)).toEqual([b]);
    await store.updatePrefs(b, { y: 1 });
    await store.saveDevice({ userId: 9, tokenHash: 'h2', payload: 'p', name: 'Pixel', now: 4000 });
    expect(await store.listDevices('7')).toEqual([]);
    expect((await store.getDevice(b)).prefs).toEqual({});
    await store.updatePrefs(b, { x: 1 });
    expect((await store.getDevice(b)).prefs).toEqual({ x: 1 });
  });

  it('sent once, claimed once, released, pruned, removed with the phone', async () => {
    expect(await store.markSent('d', 'k', 100)).toBe(true);
    expect(await store.markSent('d', 'k', 100)).toBe(false);
    expect(await store.claimSent('d', 'k', 200)).toBe('claimed');
    expect(await store.claimSent('d', 'k', 200)).toBe('used');
    await store.releaseSent('d', 'k');
    expect(await store.claimSent('d', 'k', 300)).toBe('claimed');
    await store.unmarkSent('d', 'k');
    expect(await store.claimSent('d', 'k', 300)).toBe('missing');
    await store.pruneSent(150);
    expect(await store.markSent('d', 'k', 400)).toBe(true);
    await store.removeDevice('d');
    expect(await store.markSent('d', 'k', 500)).toBe(true);
  });
});
