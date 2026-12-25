// @vitest-environment node
import express from 'express';
import http from 'node:http';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimSchemaSql, createBeat, localTime, memoryClaims, pgClaims, sqliteClaims } from '../server/jobs.js';
import { healthRouter } from '../server/health.js';
import { openSse } from '../server/live.js';
import { onEveryStore } from './stores.js';

const quiet = { error() {}, warn() {} };
afterEach(() => vi.useRealTimers());
const chicago = (s) => Date.parse(`${s}-06:00`);

describe('createBeat', () => {
  it('never overlaps itself, and keeps a status', async () => {
    let finish;
    const run = vi.fn(() => new Promise((r) => { finish = r; }));
    const b = createBeat({ name: 'slow', run, logger: quiet });
    const first = b.tick();
    expect(b.status().running).toBe(true);
    expect(await b.tick()).toEqual({ ran: false, why: 'running' });
    finish('done');
    expect(await first).toEqual({ ran: true, ok: true, result: 'done' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(b.status()).toMatchObject({ name: 'slow', running: false, runs: 1, failures: 0, lastError: null });
  });
  it('a run that throws is logged and reported, and the next beat still comes', async () => {
    vi.useFakeTimers();
    let n = 0;
    const onError = vi.fn();
    const b = createBeat({ name: 'j', every: 1000, run: () => { n++; if (n === 1) throw new Error('nope'); }, onError, logger: quiet }).start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(b.status()).toMatchObject({ failures: 1, lastError: 'nope', started: true });
    expect(onError).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(b.status()).toMatchObject({ runs: 2, failures: 1, lastError: null });
    await b.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(n).toBe(2);
  });
  it('stop waits for the run in progress; timeoutMs aborts its signal', async () => {
    const b = createBeat({ name: 't', timeoutMs: 20, logger: quiet, run: ({ signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))) });
    const running = b.tick();
    await b.stop();
    expect((await running).error).toMatch(/longer than 20 ms/);
  });
  it('refuses a wait longer than Node can time', () => {
    expect(() => createBeat({ run() {}, every: 30 * 86_400_000 })).toThrow(/24 days/);
  });
  it('refuses a bad time or time zone when it is made', () => {
    expect(() => createBeat({ run() {}, at: '7:00' })).toThrow(/HH:MM/);
    expect(() => createBeat({ run() {}, at: '07:00', timeZone: 'Dallas' })).toThrow();
    expect(() => createBeat({})).toThrow(/run is required/);
  });

  onEveryStore({ memory: memoryClaims, sqlite: sqliteClaims, pg: pgClaims, schema: claimSchemaSql(), tables: ['job_days'] }, (make) => {
    it('at: once a day, inside the window, in the time zone, across restarts and processes', async () => {
      const claims = await make();
      let t = chicago('2026-12-25T06:59:00');
      const run = vi.fn();
      const make1 = () => createBeat({ name: 'digest', at: '07:00', timeZone: 'America/Chicago', lateMinutes: 120, claims, run, now: () => t, logger: quiet });
      const a = make1(); const b = make1(); // two processes
      expect((await a.tick()).why).toBe('not_yet');
      t = chicago('2026-12-25T07:00:30');
      const both = await Promise.all([a.tick(), b.tick()]);
      expect(both.filter((r) => r.ran)).toHaveLength(1);
      expect(run.mock.calls[0][0]).toMatchObject({ name: 'digest', day: '2026-12-25' });
      expect((await make1().tick()).why).toBe('done_today'); // a restart
      t = chicago('2026-12-26T10:00:00');
      expect((await a.tick()).why).toBe('not_yet'); // too late for that day
      t = chicago('2026-12-27T08:59:00');
      expect((await a.tick()).ran).toBe(true);
      expect(run).toHaveBeenCalledTimes(2);
    });
    it('a day that throws is tried again up to maxTries, then left', async () => {
      const claims = await make();
      const run = vi.fn(() => { throw new Error('mail is down'); });
      const b = createBeat({ name: 'm', at: '07:00', timeZone: 'America/Chicago', claims, run, maxTries: 2, now: () => chicago('2026-12-25T07:05:00'), logger: quiet });
      expect((await b.tick()).ok).toBe(false);
      expect((await b.tick()).ok).toBe(false);
      expect((await b.tick()).why).toBe('gave_up');
      expect(await claims.claim('m', '2026-12-25')).toBe(false);
      expect((await b.runNow()).ran).toBe(true);
      expect(run).toHaveBeenCalledTimes(3);
    });
  });
  it('a late evening job still belongs to yesterday after midnight; days limits the weekdays', async () => {
    let t = chicago('2026-12-26T00:30:00'); // Saturday
    const run = vi.fn();
    const b = createBeat({ at: '23:30', timeZone: 'America/Chicago', days: [5], run, now: () => t, logger: quiet });
    expect((await b.tick()).ran).toBe(true);
    expect(run.mock.calls[0][0].day).toBe('2026-12-25');
    t = chicago('2026-12-26T23:40:00');
    expect((await b.tick()).why).toBe('not_today');
  });
  it('a database that is away skips the beat and says so', async () => {
    const b = createBeat({ at: '07:00', timeZone: 'America/Chicago', claims: { claim: async () => { throw new Error('no db'); } }, run: vi.fn(), now: () => chicago('2026-12-25T07:05:00'), logger: quiet });
    expect(await b.tick()).toMatchObject({ ran: false, why: 'error', error: 'no db' });
    expect(b.status().lastError).toBe('no db');
  });
  it('localTime reads a clock, summer time included', () => {
    expect(localTime(Date.parse('2026-07-04T05:00:00Z'), 'America/Chicago')).toEqual({ day: '2026-07-04', minutes: 0, weekday: 6 });
  });
});

describe('healthRouter', () => {
  const app = (o) => { const a = express(); a.use('/api/health', healthRouter({ cacheMs: 0, ...o })); return a; };
  it('200 with the version when all is well', async () => {
    const res = await request(app({ info: { commit: 'abc' }, checks: { database: async () => {} } })).get('/api/health').expect(200);
    expect(res.body).toEqual({ commit: 'abc', ok: true, checks: { database: 'ok' } });
  });
  it('503 when a check fails or hangs, without saying why; details() sees why', async () => {
    const checks = { database: () => { throw new Error('password rejected for app_user'); }, hub: () => new Promise(() => {}) };
    const res = await request(app({ checks, timeoutMs: 20 })).get('/api/health').expect(503);
    expect(res.body).toEqual({ ok: false, checks: { database: 'failed', hub: 'failed' } });
    const job = createBeat({ name: 'j', run() {} });
    const full = await request(app({ checks, timeoutMs: 20, jobs: [job], details: () => true })).get('/api/health').expect(503);
    expect(full.body.checks.database.error).toMatch(/password rejected/);
    expect(full.body.jobs[0].name).toBe('j');
  });
  it('a check that is not critical is reported and stays 200', async () => {
    const res = await request(app({ checks: { mail: { critical: false, run: () => { throw new Error('x'); } } } })).get('/api/health').expect(200);
    expect(res.body).toEqual({ ok: true, checks: { mail: 'failed' } });
  });
  it('shares one look between requests', async () => {
    const run = vi.fn(async () => {});
    const a = app({ checks: { database: run }, cacheMs: 5000 });
    await Promise.all([1, 2, 3].map(() => request(a).get('/api/health')));
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('openSse', () => {
  const serve = (handler) => new Promise((resolve) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` })); });
  it('sends events, pings, and tidies up when the page goes', async () => {
    let live; const off = vi.fn();
    const { s, url } = await serve((_q, res) => { live = openSse(res, { pingMs: 15 }); live.onClose(off); live.send({ a: 1 }, { event: 'task', id: '7\nx' }); });
    const abort = new AbortController();
    const res = await fetch(url, { signal: abort.signal });
    expect(res.headers.get('content-type')).toMatch(/event-stream/);
    const reader = res.body.getReader(); let text = '';
    while (!text.includes(': ping')) text += new TextDecoder().decode((await reader.read()).value);
    expect(text).toContain('retry: 2000\n\n');
    expect(text).toContain('event: task\nid: 7 x\ndata: {"a":1}\n\n');
    abort.abort();
    await vi.waitFor(() => expect(off).toHaveBeenCalledTimes(1));
    expect(live.closed).toBe(true);
    expect(live.send({})).toBe(false);
    s.close();
  });
  it('ends by itself after maxMinutes, so the browser signs in again', async () => {
    const { s, url } = await serve((_q, res) => { openSse(res, { maxMinutes: 0.0005 }); });
    const text = await (await fetch(url)).text();
    expect(text).toContain('retry');
    s.close();
  });
});
