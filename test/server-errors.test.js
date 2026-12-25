// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createErrorReports, errorId, errorSchemaSql, memoryErrorStore, pgErrorStore, scrubError, sqliteErrorStore } from '../server/errors.js';
import { onEveryStore } from './stores.js';

const quiet = { error() {}, warn() {} };
function app(errors, { user, ...routerOptions } = {}) {
  const a = express();
  a.use((req, _res, next) => { if (user) req.user = user; next(); });
  const admin = (req, res, next) => (req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'no' }));
  a.use('/api/errors', errors.router({ admin, limiter: false, ...routerOptions }));
  a.get('/boom', () => { throw new Error('database exploded'); });
  a.get('/bad', () => { throw Object.assign(new Error('Pick a date'), { status: 400 }); });
  a.use(errors.handler());
  return a;
}

describe('scrubError', () => {
  it('blanks what must not be kept and leaves the rest readable', () => {
    expect(scrubError('GET https://x.com/a/b?token=abc&u=1#k failed')).toBe('GET https://x.com/a/b failed');
    expect(scrubError('no user ana.lopez@example.com')).toBe('no user [email]');
    expect(scrubError('Authorization: Bearer abc.def')).not.toMatch(/abc/);
    expect(scrubError('password=hunter2, next')).toBe('password=[hidden], next');
    expect(scrubError('{"apiKey":"k-123"}')).not.toMatch(/k-123/);
    expect(scrubError(`key ${'a1B2'.repeat(12)}`)).toBe('key [hidden]');
    expect(scrubError('postgres://me:pw@db/app refused')).not.toMatch(/pw/);
    expect(scrubError('Cannot read properties of undefined (reading \'map\')')).toBe('Cannot read properties of undefined (reading \'map\')');
    expect(scrubError('at AnExtremelyLongComponentNameThatIsJustAName (a.js:1:2)')).toMatch(/AnExtremelyLongComponentNameThatIsJustAName/);
  });
});

describe('errorId', () => {
  const at = (file) => `Error: x\n    at load (https://site.com/assets/${file})`;
  it('is the same across numbers, line numbers and builds, and differs by place and app', () => {
    const a = errorId({ app: 'A', kind: 'browser', message: 'Trip 12 not found', stack: at('index-Ab12Cd34.js:10:523') });
    expect(errorId({ app: 'A', kind: 'browser', message: 'Trip 98 not found', stack: at('index-Zz99Yy88.js:11:7') })).toBe(a);
    expect(errorId({ app: 'A', kind: 'browser', message: 'Trip 12 not found', stack: at('other.js:10:523') })).not.toBe(a);
    expect(errorId({ app: 'B', kind: 'browser', message: 'Trip 12 not found', stack: at('index-Ab12Cd34.js:10:523') })).not.toBe(a);
  });
});

describe('createErrorReports', () => {
  onEveryStore({ memory: memoryErrorStore, sqlite: sqliteErrorStore, pg: pgErrorStore, schema: errorSchemaSql(), tables: ['error_reports'] }, (make) => {
    it('groups repeats, tells once, brings a resolved one back, keeps an ignored one quiet', async () => {
      const store = await make();
      const notify = vi.fn();
      const errors = createErrorReports({ app: 'T', build: 'abc', store, notify, logger: quiet });
      const err = new Error('Trip 1 broke');
      expect((await errors.capture(err, { where: 'sync' })).event).toBe('new');
      expect((await errors.capture(err)).event).toBe('again');
      expect(notify).toHaveBeenCalledTimes(1);
      const [item] = await store.list({ status: 'open' });
      expect(item).toMatchObject({ app: 'T', kind: 'server', message: 'Trip 1 broke', count: 2, build: 'abc', status: 'open' });
      expect(item.lastSeen).toBeGreaterThanOrEqual(item.firstSeen);

      expect(await store.setStatus(item.id, 'resolved')).toBe(true);
      expect(await store.counts()).toEqual({ open: 0, resolved: 1, ignored: 0 });
      expect((await errors.capture(err)).event).toBe('back');
      expect(notify).toHaveBeenCalledTimes(2);
      expect(notify.mock.calls[1][0].title).toBe('T: an error came back');

      await store.setStatus(item.id, 'ignored');
      await errors.capture(err);
      expect(notify).toHaveBeenCalledTimes(2);
      expect((await store.list({ status: 'ignored' }))[0].count).toBe(4);
      expect(await store.setStatus('nope', 'open')).toBe(false);
    });
    it('prunes old rows, and over the limit drops one-offs before repeats', async () => {
      const store = await make();
      const rec = (id, at) => store.record({ id, app: 'T', kind: id.startsWith('srv') ? 'server' : 'browser', message: id, stack: null, url: null, place: null, build: null, agent: null, userId: null, at });
      await rec('old', 10); await rec('often', 100); await rec('often', 101); await rec('junk1', 200); await rec('junk2', 201);
      await store.prune({ before: 50, maxRows: 2 });
      expect((await store.list({ status: null })).map((r) => r.id).sort()).toEqual(['junk2', 'often']);
    });
  });

  it('a page report: anyone may send, only an admin may read', async () => {
    const store = memoryErrorStore();
    const errors = createErrorReports({ app: 'T', store, logger: quiet });
    const guest = app(errors);
    await request(guest).post('/api/errors').send({ message: 'x is not a function', stack: 'Error\n at a (https://s.com/a.js:1:1)', url: 'https://s.com/page?email=a@b.co', build: 'v1' }).expect(204);
    await request(guest).post('/api/errors').send({ message: 42 }).expect(400);
    await request(guest).post('/api/errors').send({ message: 'x'.repeat(40_000) }).expect(413);
    await request(guest).get('/api/errors').expect(403);
    const boss = app(errors, { user: { id: 1, role: 'admin' } });
    const { body } = await request(boss).get('/api/errors').expect(200);
    expect(body.counts.open).toBe(1);
    expect(body.items[0]).toMatchObject({ kind: 'browser', url: 'https://s.com/page', build: 'v1' });
    await request(guest).patch(`/api/errors/${body.items[0].id}`).send({ status: 'resolved' }).expect(403);
    await request(boss).patch(`/api/errors/${body.items[0].id}`).send({ status: 'gone' }).expect(400);
    await request(boss).patch(`/api/errors/${body.items[0].id}`).send({ status: 'resolved' }).expect(200);
    await request(boss).patch('/api/errors/zzz').send({ status: 'resolved' }).expect(404);
  });
  it('without `admin` the list does not exist', async () => {
    const errors = createErrorReports({ store: memoryErrorStore(), logger: quiet });
    await request(app(errors, { admin: null })).get('/api/errors').expect(404);
  });
  it('handler: a crash is saved and answered with no detail; a 400 keeps its message and is not saved', async () => {
    const store = memoryErrorStore();
    const a = app(createErrorReports({ store, logger: quiet }));
    const res = await request(a).get('/boom?secret=1').expect(500);
    expect(res.body.error).toBe('Something went wrong. Please try again.');
    expect((await store.list())[0]).toMatchObject({ id: res.body.id, message: 'database exploded', url: 'GET /boom' });
    expect((await request(a).get('/bad').expect(400)).body).toEqual({ error: 'Pick a date' });
    expect(store.rows.size).toBe(1);
  });
  it('alerts stop at notifyPerHour and start again an hour later', async () => {
    let t = 1e12;
    const notify = vi.fn();
    const errors = createErrorReports({ store: memoryErrorStore(), notify, notifyPerHour: 3, now: () => t, logger: quiet });
    const words = ['ant', 'bee', 'cat', 'dog', 'eel'];
    for (const w of words) await errors.capture(new Error(w));
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify.mock.calls[2][0].text).toMatch(/No more alerts/);
    t += 61 * 60_000;
    await errors.capture(new Error('fox'));
    expect(notify).toHaveBeenCalledTimes(4);
  });
  it('a database that is down never breaks the page or the request', async () => {
    const store = { record: async () => { throw new Error('down'); }, prune() {}, list() {}, counts() {}, setStatus() {} };
    const a = app(createErrorReports({ store, logger: quiet }));
    await request(a).post('/api/errors').send({ message: 'x' }).expect(204);
    expect((await request(a).get('/boom').expect(500)).body).toEqual({ error: 'Something went wrong. Please try again.' });
  });
  it('page reports are rate limited', async () => {
    const a = app(createErrorReports({ store: memoryErrorStore(), logger: quiet }), { limiter: undefined });
    const codes = [];
    for (let i = 0; i < 61; i++) codes.push((await request(a).post('/api/errors').send({ message: 'x' })).status);
    expect(codes.filter((c) => c === 204)).toHaveLength(60);
    expect(codes[60]).toBe(429);
  });
});

describe('a stranger, or a slow helper, can not do harm', () => {
  it('?query goes from bare paths too', () => {
    expect(scrubError('GET /orders?phone=2145551234 failed')).toBe('GET /orders failed');
    expect(scrubError('is it ok? yes')).toBe('is it ok? yes');
  });
  it('junk made to be slow is not', () => {
    for (const bit of ['a', 'a.', 'a-', 'a1-', 'a://', 'token ', '@a', 'a@', '?a', '-a1b2c3d4']) {
      const junk = bit.repeat(Math.ceil(16_000 / bit.length));
      const t0 = performance.now();
      errorId({ message: scrubError(junk, 500), stack: scrubError(`at ${junk}`) });
      expect(performance.now() - t0, bit).toBeLessThan(150);
    }
  });
  it('page errors can not use up the server\'s alerts, and one held back alerts when it happens again', async () => {
    let now = 0; const notify = vi.fn();
    const errors = createErrorReports({ store: memoryErrorStore(), notify, notifyPerHour: 2, now: () => now, logger: quiet });
    const a = app(errors);
    for (const m of ['one', 'two', 'three']) await request(a).post('/api/errors').send({ message: m });
    expect(notify).toHaveBeenCalledTimes(2);
    await errors.capture(new Error('payments are down'));
    expect(notify).toHaveBeenCalledTimes(3);
    now += 61 * 60_000;
    await request(a).post('/api/errors').send({ message: 'three' });
    await request(a).post('/api/errors').send({ message: 'three' });
    expect(notify).toHaveBeenCalledTimes(4);
  });
  it('an alert or a database that never answers does not hold up the page', async () => {
    const never = () => new Promise(() => {});
    const slowAlert = createErrorReports({ store: memoryErrorStore(), notify: never, logger: quiet });
    expect((await request(app(slowAlert)).get('/boom')).status).toBe(500);
    const slowStore = createErrorReports({ store: { ...memoryErrorStore(), record: never }, logger: quiet });
    expect((await request(app(slowStore)).get('/boom')).status).toBe(500);
  }, 4000);
});
