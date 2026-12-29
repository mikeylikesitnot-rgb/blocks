/*
 * pgQaStore against a real Postgres. Skipped unless QA_PG_URL is set, e.g.
 *   docker run --rm -d --name blocks-qa-pg -e POSTGRES_PASSWORD=pw -p 127.0.0.1:5499:5432 postgres:16-alpine
 *   QA_PG_URL=postgres://postgres:pw@127.0.0.1:5499/postgres npx vitest run test/server-qa-pg.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { qaRouter, pgQaStore, qaSchemaSql } from '../server/qa.js';

const URL = process.env.QA_PG_URL;
const USERS = { ana: { id: 1, name: 'Ana' }, ben: { id: 2, name: 'Ben' }, mod: { id: 9, name: 'Mo', role: 'admin' } };

describe.skipIf(!URL)('pgQaStore (real Postgres)', () => {
  let pool; let as;
  beforeAll(async () => {
    const { default: pg } = await import('pg');
    pool = new pg.Pool({ connectionString: URL });
    await pool.query('DROP TABLE IF EXISTS t_views, t_votes, t_comments, t_answers, t_questions CASCADE');
    await pool.query(qaSchemaSql({ prefix: 't_' }));
    await pool.query(qaSchemaSql({ prefix: 't_' })); // twice: idempotent
    const app = express();
    app.use(express.json());
    app.use((req, _r, n) => { req.user = USERS[req.get('x-user')]; n(); });
    app.use('/qa', qaRouter({ store: pgQaStore(pool, { prefix: 't_' }), limiter: false, onError: (e) => { throw e; } }));
    as = (who) => ({
      get: (p) => request(app).get(`/qa${p}`).set('x-user', who || ''),
      post: (p, b) => request(app).post(`/qa${p}`).set('x-user', who || '').send(b),
      patch: (p, b) => request(app).patch(`/qa${p}`).set('x-user', who || '').send(b),
      del: (p) => request(app).delete(`/qa${p}`).set('x-user', who || ''),
    });
  });
  afterAll(async () => {
    await pool?.query('DROP TABLE IF EXISTS t_views, t_votes, t_comments, t_answers, t_questions CASCADE');
    await pool?.end();
  });

  it('runs the whole flow', async () => {
    const q = (await as('ana').post('/questions', { title: 'Invoices do not show the tax line', body: '<p>The PDF invoice is missing sales tax.</p>', tags: ['billing', 'pdf'] })).body;
    expect(q).toMatchObject({ id: expect.any(Number), tags: ['billing', 'pdf'], answerCount: 0, myVote: 0 });
    const q2 = (await as('ben').post('/questions', { title: 'Login code email takes ten minutes', body: '<p>The sign-in code arrives very late.</p>', tags: ['auth'] })).body;

    expect((await as('ben').get(`/questions/${q.id}`)).body.views).toBe(1);
    expect((await as('ben').get(`/questions/${q.id}`)).body.views).toBe(1);

    expect((await as('ben').post(`/questions/${q.id}/vote`, { value: 1 })).body.score).toBe(1);
    expect((await as('mod').post(`/questions/${q.id}/vote`, { value: 1 })).body.score).toBe(2);
    expect((await as('mod').post(`/questions/${q.id}/vote`, { value: -1 })).body.score).toBe(0);
    expect((await as('mod').post(`/questions/${q.id}/vote`, { value: 0 })).body.score).toBe(1);

    const withA = (await as('ben').post(`/questions/${q.id}/answers`, { body: '<p>Turn on tax in Settings first.</p>' })).body;
    const a1 = withA.answers[0];
    const a2 = (await as('mod').post(`/questions/${q.id}/answers`, { body: '<p>It is a known bug, fixed next week.</p>' })).body.answers.find((a) => a.id !== a1.id);
    await as('ana').post(`/answers/${a2.id}/vote`, { value: 1 });
    let view = (await as('ana').get(`/questions/${q.id}`)).body;
    expect(view.answerCount).toBe(2);
    expect(view.answers.map((a) => a.id)).toEqual([a2.id, a1.id]);
    expect(view.answers[0].myVote).toBe(1);

    view = (await as('ana').post(`/questions/${q.id}/accept`, { answerId: a1.id })).body;
    expect(view.answers[0]).toMatchObject({ id: a1.id, accepted: true });

    const c = (await as('ben').post(`/questions/${q.id}/comments`, { body: 'Which plan are you on?' })).body;
    await as('ana').post(`/answers/${a1.id}/comments`, { body: 'That fixed it, thanks' });
    view = (await as('ana').get(`/questions/${q.id}`)).body;
    expect(view.comments.map((x) => x.body)).toEqual(['Which plan are you on?']);
    expect(view.answers[0].comments.map((x) => x.body)).toEqual(['That fixed it, thanks']);
    expect((await as('ben').del(`/comments/${c.id}`)).status).toBe(200);

    const edited = (await as('ben').patch(`/answers/${a1.id}`, { body: '<p>Turn on sales tax in Settings, then reissue.</p>' })).body;
    expect(edited.answers[0].editedAt).toBeTruthy();
    const titled = (await as('ana').patch(`/questions/${q.id}`, { title: 'PDF invoices do not show the tax line', tags: ['billing'] })).body;
    expect(titled).toMatchObject({ title: 'PDF invoices do not show the tax line', tags: ['billing'] });

    const ids = async (qs) => (await as().get(`/questions?${qs}`)).body.items.map((x) => x.id);
    expect(await ids('sort=newest')).toEqual([q2.id, q.id]);
    expect(await ids('sort=active')).toEqual([q.id, q2.id]);
    expect(await ids('sort=votes')).toEqual([q.id, q2.id]);
    expect(await ids('sort=unanswered')).toEqual([q2.id]);
    expect(await ids('tag=billing')).toEqual([q.id]);
    expect(await ids('q=invoice')).toEqual([q.id]);
    expect(await ids('q=sign-in code')).toEqual([q2.id]);
    expect((await as().get('/tags')).body).toEqual([{ tag: 'auth', count: 1 }, { tag: 'billing', count: 1 }]);

    view = (await as('mod').del(`/answers/${a1.id}`)).body;
    expect(view).toMatchObject({ acceptedAnswerId: null, answerCount: 1 });
    expect((await as('mod').del(`/questions/${q.id}`)).status).toBe(200);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM t_votes WHERE kind = 'question' AND post_id = $1", [q.id]);
    expect(rows[0].n).toBe(0);
    expect((await as().get('/questions')).body.total).toBe(1);
  });

  it('filters by status, counts and keeps meta', async () => {
    const meta = { blocking: true, project: 'hub' };
    const app2 = express();
    app2.use(express.json());
    app2.use((req, _r, n) => { req.user = USERS[req.get('x-user')]; n(); });
    app2.use('/qa', qaRouter({ store: pgQaStore(pool, { prefix: 't_' }), board: 'agents', allowMeta: () => true, limiter: false, onError: (e) => { throw e; } }));
    const b = (who) => ({
      get: (p) => request(app2).get(`/qa${p}`).set('x-user', who || ''),
      post: (p, body) => request(app2).post(`/qa${p}`).set('x-user', who || '').send(body),
    });
    const q = (await b('ana').post('/questions', { title: 'Blocking question about the VM', body: '<p>Needs sudo to restart labadmin.</p>', tags: ['vm'], meta })).body;
    expect(q.meta).toEqual(meta);
    expect((await b().get('/counts')).body).toEqual({ open: 1, answered: 0, stale: 0, waiting: 1, archived: 0 });
    expect((await b().get('/questions?status=waiting')).body.total).toBe(1);
    await b('mod').post(`/questions/${q.id}/answers`, { body: '<p>Restarted it for you.</p>' });
    expect((await b().get('/counts')).body.waiting).toBe(0);
  });

  it('archives and unarchives, one and many (BLK-155)', async () => {
    const app3 = express();
    app3.use(express.json());
    app3.use((req, _r, n) => { req.user = USERS[req.get('x-user')]; n(); });
    app3.use('/qa', qaRouter({ store: pgQaStore(pool, { prefix: 't_' }), board: 'arc', limiter: false, onError: (e) => { throw e; } }));
    const c = (who) => ({
      get: (p) => request(app3).get(`/qa${p}`).set('x-user', who || ''),
      post: (p, body) => request(app3).post(`/qa${p}`).set('x-user', who || '').send(body),
      patch: (p, body) => request(app3).patch(`/qa${p}`).set('x-user', who || '').send(body),
    });
    const one = (await c('ana').post('/questions', { title: 'First question to archive here', body: '<p>Some words about the first one.</p>', tags: ['x'] })).body;
    const two = (await c('ana').post('/questions', { title: 'Second question to archive here', body: '<p>Some words about the second one.</p>', tags: ['x'] })).body;
    expect((await c('mod').patch(`/questions/${one.id}`, { archived: true })).body.archived).toBe(true);
    expect((await c('mod').post('/questions/archive', { ids: [one.id, two.id] })).body).toEqual({ ids: [two.id], archived: true });
    expect((await c().get('/counts')).body).toMatchObject({ open: 0, archived: 2 });
    expect((await c().get('/questions')).body.total).toBe(0);
    expect((await c().get('/questions?status=archived')).body.total).toBe(2);
    expect((await c().get('/questions?q=second')).body.items.map((i) => i.archived)).toEqual([true]);
    expect((await c('mod').post('/questions/archive', { ids: [one.id], archived: false })).body.ids).toEqual([one.id]);
    expect((await c().get('/questions')).body.total).toBe(1);
  });

  it('settles keeps a blocking question waiting until a real answer (BLK-151)', async () => {
    const store = pgQaStore(pool, { prefix: 't_', settles: (a) => !a.bodyText.endsWith('?') });
    const post = { authorId: '9', authorName: 'Mo' };
    const id = await store.createQuestion('settles', { title: 'Blocked on the VM', body: 'b', bodyText: 'b', tags: ['vm'], meta: { blocking: true }, ...post });
    const waiting = async () => {
      const { items } = await store.listQuestions('settles', { status: 'waiting' });
      expect((await store.counts('settles')).waiting).toBe(items.length);
      expect((await store.getQuestion('settles', id, null)).waiting).toBe(items.length === 1);
      return items.length === 1;
    };
    expect(await waiting()).toBe(true);
    const back = await store.createAnswer('settles', id, { body: 'Which one?', bodyText: 'Which one?', ...post });
    expect(await waiting()).toBe(true);
    const found = await store.listQuestions('settles', { status: 'waiting', tags: ['vm'], q: 'blocked', authorId: '9' });
    expect(found).toMatchObject({ total: 1, items: [{ id, answerCount: 1, waiting: true }] });
    await store.setAccepted('settles', id, back);
    expect(await waiting()).toBe(false);
    await store.setAccepted('settles', id, null);
    await store.updateQuestion('settles', id, { closed: true });
    expect(await waiting()).toBe(false);
    await store.updateQuestion('settles', id, { closed: false });
    expect(await waiting()).toBe(true);
    await store.createAnswer('settles', id, { body: 'Done.', bodyText: 'Done.', ...post });
    expect(await waiting()).toBe(false);
    expect((await pgQaStore(pool, { prefix: 't_' }).counts('settles')).waiting).toBe(0);
    await store.deleteQuestion('settles', id);
  });
});
