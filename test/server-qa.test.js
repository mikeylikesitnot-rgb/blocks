import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { qaRouter, memoryQaStore as memoryStore, qaSchemaSql, pgQaStore, sqliteQaStore, qaSqliteSchemaSql, normalizeTag, QA_LIMITS, cleanQaMeta } from '../server/qa.js';

// Every router test runs on each store, so the stores can't drift apart.
const STORES = [
  ['memory', (o) => memoryStore(o)],
  ['sqlite', (o) => { const db = new Database(':memory:'); db.pragma('foreign_keys = ON'); return sqliteQaStore(db, o); }],
];
let memoryQaStore = STORES[0][1];
import * as serverEntry from '../server/index.js';

const USERS = {
  ana: { id: 1, name: 'Ana', role: 'user' },
  ben: { id: 2, name: 'Ben', role: 'user' },
  mod: { id: 9, name: 'Mo', role: 'admin' },
};

function makeApp({ storeOpts, ...opts } = {}) {
  const store = memoryQaStore(storeOpts);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USERS[req.get('x-user')]; next(); });
  app.use('/qa', qaRouter({ store, limiter: false, onError: () => {}, ...opts }));
  const as = (who) => ({
    get: (p) => request(app).get(`/qa${p}`).set('x-user', who || ''),
    post: (p, body) => request(app).post(`/qa${p}`).set('x-user', who || '').send(body),
    patch: (p, body) => request(app).patch(`/qa${p}`).set('x-user', who || '').send(body),
    del: (p) => request(app).delete(`/qa${p}`).set('x-user', who || ''),
  });
  return { app, store, as };
}

const Q = { title: 'How do I reset the admin password?', body: '<p>I lost it and the email never comes.</p>', tags: ['Auth', 'email'] };
const A = { body: '<p>Use the emailed code sign-in instead.</p>' };

async function seed(as) {
  const q = (await as('ana').post('/questions', Q)).body;
  return q;
}

describe.each(STORES)('%s store', (_name, factory) => {
beforeAll(() => { memoryQaStore = factory; });

describe('qaRouter: questions', () => {
  let ctx;
  beforeEach(() => { ctx = makeApp(); });

  it('needs sign-in to post, not to read', async () => {
    expect((await ctx.as().post('/questions', Q)).status).toBe(401);
    expect((await ctx.as().get('/questions')).status).toBe(200);
  });

  it('creates a question with cleaned body and normalized tags', async () => {
    const res = await ctx.as('ana').post('/questions', { ...Q, body: '<p onclick="x()">Hi there, this is a long enough body<script>alert(1)</script></p>' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: Q.title, tags: ['auth', 'email'], authorId: '1', authorName: 'Ana', score: 0, answers: [] });
    expect(res.body.body).toBe('<p>Hi there, this is a long enough body</p>');
    expect(res.body.viewer).toEqual({ id: '1', name: 'Ana', moderator: false });
  });

  it('returns field errors', async () => {
    const res = await ctx.as('ana').post('/questions', { title: 'short', body: '<p>x</p>', tags: [] });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.errors).sort()).toEqual(['body', 'tags', 'title']);
    const many = await ctx.as('ana').post('/questions', { ...Q, tags: ['a', 'b', 'c', 'd', 'e', 'f'] });
    expect(many.body.errors.tags).toMatch(/at most 5/);
    const bad = await ctx.as('ana').post('/questions', { ...Q, tags: ['ok', '<script>'] });
    expect(bad.body.errors.tags).toMatch(/can't be a tag/);
  });

  it('only the author or a moderator edits; edits set editedAt', async () => {
    const q = await seed(ctx.as);
    expect((await ctx.as('ben').patch(`/questions/${q.id}`, { title: 'Ben rewrote this title fully' })).status).toBe(403);
    const own = await ctx.as('ana').patch(`/questions/${q.id}`, { title: 'How do I reset my admin password?' });
    expect(own.status).toBe(200);
    expect(own.body.editedAt).toBeTruthy();
    expect((await ctx.as('mod').patch(`/questions/${q.id}`, { tags: ['auth'] })).body.tags).toEqual(['auth']);
  });

  it('only moderators close; closed questions take no answers', async () => {
    const q = await seed(ctx.as);
    expect((await ctx.as('ana').patch(`/questions/${q.id}`, { closed: true })).status).toBe(403);
    const closed = await ctx.as('mod').patch(`/questions/${q.id}`, { closed: true });
    expect(closed.body.closed).toBe(true);
    expect(closed.body.editedAt).toBeNull();
    expect((await ctx.as('ben').post(`/questions/${q.id}/answers`, A)).status).toBe(409);
  });

  it('an author deletes an unanswered question; with answers only a moderator can', async () => {
    const q = await seed(ctx.as);
    await ctx.as('ben').post(`/questions/${q.id}/answers`, A);
    expect((await ctx.as('ben').del(`/questions/${q.id}`)).status).toBe(403);
    expect((await ctx.as('ana').del(`/questions/${q.id}`)).status).toBe(409);
    expect((await ctx.as('mod').del(`/questions/${q.id}`)).status).toBe(200);
    expect((await ctx.as('ana').get(`/questions/${q.id}`)).status).toBe(404);
    const q2 = await seed(ctx.as);
    expect((await ctx.as('ana').del(`/questions/${q2.id}`)).status).toBe(200);
  });

  it('counts one view per person, not the author', async () => {
    const q = await seed(ctx.as);
    await ctx.as('ana').get(`/questions/${q.id}`);
    expect((await ctx.as('ben').get(`/questions/${q.id}`)).body.views).toBe(1);
    expect((await ctx.as('ben').get(`/questions/${q.id}`)).body.views).toBe(1);
    expect((await ctx.as().get(`/questions/${q.id}`)).body.views).toBe(1);
  });

  it('404s bad ids and keeps boards apart', async () => {
    expect((await ctx.as('ana').get('/questions/abc')).status).toBe(404);
    const store = memoryQaStore();
    const mk = (board) => {
      const app = express();
      app.use(express.json());
      app.use((req, _r, n) => { req.user = USERS.ana; n(); });
      app.use('/qa', qaRouter({ store, board, limiter: false }));
      return app;
    };
    const created = await request(mk('one')).post('/qa/questions').send(Q);
    expect((await request(mk('two')).get(`/qa/questions/${created.body.id}`)).status).toBe(404);
    expect((await request(mk('two')).get('/qa/questions')).body.total).toBe(0);
  });
});

describe('qaRouter: answers, votes, accept, comments', () => {
  let ctx; let q;
  beforeEach(async () => { ctx = makeApp(); q = await seed(ctx.as); });

  it('answers, edits and deletes with ownership checks', async () => {
    const res = await ctx.as('ben').post(`/questions/${q.id}/answers`, A);
    expect(res.body.answerCount).toBe(1);
    const a = res.body.answers[0];
    expect((await ctx.as('ana').patch(`/answers/${a.id}`, { body: '<p>Ana edits Ben answer</p>' })).status).toBe(403);
    expect((await ctx.as('ben').patch(`/answers/${a.id}`, { body: '<p>short</p>' })).status).toBe(400);
    const edited = await ctx.as('ben').patch(`/answers/${a.id}`, { body: '<p>Edited answer text here</p>' });
    expect(edited.body.answers[0].editedAt).toBeTruthy();
    expect((await ctx.as('ben').del(`/answers/${a.id}`)).body.answerCount).toBe(0);
  });

  it('votes once per person, toggles off with 0, never on your own post', async () => {
    expect((await ctx.as('ana').post(`/questions/${q.id}/vote`, { value: 1 })).status).toBe(403);
    expect((await ctx.as('ben').post(`/questions/${q.id}/vote`, { value: 1 })).body).toEqual({ score: 1, myVote: 1 });
    expect((await ctx.as('ben').post(`/questions/${q.id}/vote`, { value: 1 })).body.score).toBe(1);
    expect((await ctx.as('mod').post(`/questions/${q.id}/vote`, { value: -1 })).body.score).toBe(0);
    expect((await ctx.as('ben').post(`/questions/${q.id}/vote`, { value: 0 })).body.score).toBe(-1);
    expect((await ctx.as('ben').post(`/questions/${q.id}/vote`, { value: 5 })).status).toBe(400);
    const a = (await ctx.as('ben').post(`/questions/${q.id}/answers`, A)).body.answers[0];
    await ctx.as('ana').post(`/answers/${a.id}/vote`, { value: 1 });
    const view = await ctx.as('ana').get(`/questions/${q.id}`);
    expect(view.body.answers[0]).toMatchObject({ score: 1, myVote: 1 });
    expect(view.body.myVote).toBe(0);
  });

  it('only the asker accepts; accepted answer comes first and clears on delete', async () => {
    const a1 = (await ctx.as('ben').post(`/questions/${q.id}/answers`, A)).body.answers[0];
    const res2 = await ctx.as('mod').post(`/questions/${q.id}/answers`, { body: '<p>Second answer by the moderator</p>' });
    const a2 = res2.body.answers.find((x) => x.id !== a1.id);
    await ctx.as('ana').post(`/answers/${a1.id}/vote`, { value: 1 });
    expect((await ctx.as('ben').post(`/questions/${q.id}/accept`, { answerId: a2.id })).status).toBe(403);
    expect((await ctx.as('ana').post(`/questions/${q.id}/accept`, { answerId: 999 })).status).toBe(400);
    const acc = await ctx.as('ana').post(`/questions/${q.id}/accept`, { answerId: a2.id });
    expect(acc.body.acceptedAnswerId).toBe(a2.id);
    expect(acc.body.answers[0]).toMatchObject({ id: a2.id, accepted: true });
    const list = await ctx.as().get('/questions');
    expect(list.body.items[0].accepted).toBe(true);
    const cleared = await ctx.as('mod').del(`/answers/${a2.id}`);
    expect(cleared.body.acceptedAnswerId).toBeNull();
    const un = await ctx.as('ana').post(`/questions/${q.id}/accept`, { answerId: null });
    expect(un.body.acceptedAnswerId).toBeNull();
  });

  it('comments are plain text with a length limit; owners or moderators delete', async () => {
    expect((await ctx.as('ben').post(`/questions/${q.id}/comments`, { body: 'x' })).status).toBe(400);
    expect((await ctx.as('ben').post(`/questions/${q.id}/comments`, { body: 'y'.repeat(QA_LIMITS.commentMax + 1) })).status).toBe(400);
    const c = (await ctx.as('ben').post(`/questions/${q.id}/comments`, { body: '  Which   app? <b>x</b> ' })).body;
    expect(c).toMatchObject({ body: 'Which app? <b>x</b>', authorName: 'Ben' });
    const a = (await ctx.as('ben').post(`/questions/${q.id}/answers`, A)).body.answers[0];
    await ctx.as('ana').post(`/answers/${a.id}/comments`, { body: 'Thanks, that worked' });
    const view = (await ctx.as('ana').get(`/questions/${q.id}`)).body;
    expect(view.comments).toHaveLength(1);
    expect(view.answers[0].comments[0].body).toBe('Thanks, that worked');
    expect((await ctx.as('ana').del(`/comments/${c.id}`)).status).toBe(403);
    expect((await ctx.as('mod').del(`/comments/${c.id}`)).status).toBe(200);
  });

  it('fires onEvent after writes and survives a throwing handler', async () => {
    const events = [];
    const onError = vi.fn();
    const c2 = makeApp({ onEvent: (type, data) => { events.push([type, data]); if (type === 'answer') throw new Error('mail down'); }, onError });
    const q2 = (await c2.as('ana').post('/questions', Q)).body;
    const res = await c2.as('ben').post(`/questions/${q2.id}/answers`, A);
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 0));
    expect(events.map((e) => e[0])).toEqual(['question', 'answer']);
    expect(events[1][1].answer.authorName).toBe('Ben');
    expect(onError).toHaveBeenCalled();
  });
});

describe('qaRouter: list', () => {
  it('sorts, filters by tag, searches and pages', async () => {
    let t = Date.parse('2026-11-01T00:00:00Z');
    const store = memoryQaStore({ now: () => new Date((t += 60000)) });
    const ctx = makeApp({ store });
    const make = (title, tags) => ctx.as('ana').post('/questions', { title, body: `<p>${title} has a body long enough</p>`, tags });
    const q1 = (await make('First question about payments', ['billing'])).body;
    const q2 = (await make('Second question about the login screen', ['auth'])).body;
    const q3 = (await make('Third question about invoices and billing', ['billing', 'pdf'])).body;
    await ctx.as('ben').post(`/questions/${q1.id}/answers`, A);
    await ctx.as('ben').post(`/questions/${q2.id}/vote`, { value: 1 });

    const ids = async (qs) => (await ctx.as().get(`/questions?${qs}`)).body.items.map((x) => x.id);
    expect(await ids('sort=newest')).toEqual([q3.id, q2.id, q1.id]);
    expect(await ids('sort=active')).toEqual([q1.id, q3.id, q2.id]);
    expect((await ids('sort=votes'))[0]).toBe(q2.id);
    expect(await ids('sort=unanswered')).toEqual([q3.id, q2.id]);
    expect(await ids('tag=billing')).toEqual([q1.id, q3.id]);
    expect(await ids('tag=auth,pdf')).toEqual([q3.id, q2.id]); // any ticked tag, like FilterMenu everywhere
    expect(await ids('q=invoices')).toEqual([q3.id]);
    const list = (await ctx.as().get('/questions?sort=bogus')).body;
    expect(list).toMatchObject({ total: 3, page: 1, pageSize: QA_LIMITS.pageSize, viewer: null });
    expect(list.items[0]).toHaveProperty('excerpt');
    expect(list.items[0]).not.toHaveProperty('body');
    expect((await ctx.as().get('/tags')).body).toEqual([{ tag: 'billing', count: 2 }, { tag: 'auth', count: 1 }, { tag: 'pdf', count: 1 }]);
  });
});

describe('qaRouter: limits, names, /me', () => {
  it('counts each kind of write per person: votes never block posting, one person never blocks another', async () => {
    const ctx = makeApp({ limiter: undefined, limits: { votes: 2, posts: 5 } });
    const q = (await ctx.as('ana').post('/questions', Q)).body;
    expect((await ctx.as('ben').post(`/questions/${q.id}/vote`, { value: 1 })).status).toBe(200);
    expect((await ctx.as('ben').post(`/questions/${q.id}/vote`, { value: 0 })).status).toBe(200);
    expect((await ctx.as('ben').post(`/questions/${q.id}/vote`, { value: 1 })).status).toBe(429);
    expect((await ctx.as('ben').post(`/questions/${q.id}/answers`, A)).status).toBe(200);
    expect((await ctx.as('mod').post(`/questions/${q.id}/vote`, { value: 1 })).status).toBe(200);
  });
  it('signed-out writes get 401 without spending the budget', async () => {
    const ctx = makeApp({ limiter: undefined, limits: { posts: 1 } });
    for (let i = 0; i < 3; i += 1) expect((await ctx.as().post('/questions', Q)).status).toBe(401);
    expect((await ctx.as('ana').post('/questions', Q)).status).toBe(200);
  });
  it('never shows an email as the author name', async () => {
    const store = memoryQaStore();
    const app = express();
    app.use(express.json());
    app.use((req, _r, n) => { req.user = { id: 5, email: 'private@example.com' }; n(); });
    app.use('/qa', qaRouter({ store, limiter: false }));
    const res = await request(app).post('/qa/questions').send(Q);
    expect(res.body.authorName).toBe('Someone');
    expect(JSON.stringify(res.body)).not.toContain('private@example.com');
  });
  it('/me says who is signed in', async () => {
    const ctx = makeApp();
    expect((await ctx.as('mod').get('/me')).body).toEqual({ viewer: { id: '9', name: 'Mo', moderator: true } });
    expect((await ctx.as().get('/me')).body).toEqual({ viewer: null });
  });
});


describe('qaRouter: status, counts and meta', () => {
  const META = { askedBy: 'agent', project: 'projecthub', machine: 'mini24', story: 'PH-330', sessionUrl: 'https://mini.example/?folder=x', blocking: true, extra: 'dropped' };
  const agentApp = (opts = {}) => makeApp({ allowMeta: (req) => req.get('x-user') === 'ana', moderatorsAccept: true, ...opts });
  const titles = (res) => res.body.items.map((i) => i.title).sort();

  it('keeps cleaned meta only when allowMeta says so', async () => {
    const { as } = agentApp();
    const q = (await as('ana').post('/questions', { ...Q, meta: META })).body;
    expect(q.meta).toEqual({ askedBy: 'agent', project: 'projecthub', machine: 'mini24', story: 'PH-330', sessionUrl: 'https://mini.example/?folder=x', blocking: true });
    const guest = (await as('ben').post('/questions', { ...Q, meta: META })).body;
    expect(guest.meta).toBeNull();
    expect((await as().get('/questions')).body.items.find((i) => i.id === q.id).meta.blocking).toBe(true);
  });

  it('drops a session link that is not http(s), and empty meta', async () => {
    const { as } = agentApp();
    const bad = (await as('ana').post('/questions', { ...Q, meta: { sessionUrl: 'javascript:alert(1)', project: '  ' } })).body;
    expect(bad.meta).toBeNull();
  });

  it('filters by status and counts the same way', async () => {
    const { as } = agentApp();
    const blocking = (await as('ana').post('/questions', { ...Q, title: 'Blocking question about the VM', meta: { blocking: true } })).body;
    const plain = (await as('ana').post('/questions', { ...Q, title: 'Plain open question with no meta' })).body;
    const done = (await as('ana').post('/questions', { ...Q, title: 'Question that gets answered fully' })).body;
    const ans = (await as('ben').post(`/questions/${done.id}/answers`, A)).body.answers[0];
    expect((await as('ana').post(`/questions/${done.id}/accept`, { answerId: ans.id })).status).toBe(200);
    const closed = (await as('ana').post('/questions', { ...Q, title: 'Closed question nobody answers' })).body;
    await as('mod').patch(`/questions/${closed.id}`, { closed: true });

    expect(titles(await as().get('/questions?status=open'))).toEqual([blocking.title, plain.title].sort());
    expect(titles(await as().get('/questions?status=answered'))).toEqual([done.title]);
    expect(titles(await as().get('/questions?status=waiting'))).toEqual([blocking.title]);
    expect((await as().get('/questions?status=bogus')).body.total).toBe(4);
    expect((await as().get('/counts')).body).toEqual({ open: 2, answered: 1, stale: 0, waiting: 1, archived: 0 });

    // An answer takes a blocking question off "waiting", though it stays open until accepted.
    await as('mod').post(`/questions/${blocking.id}/answers`, A);
    expect((await as().get('/counts')).body).toMatchObject({ open: 2, waiting: 0 });
  });

  it('settles: only an answer that settles it takes a blocking question off waiting (BLK-151)', async () => {
    const seen = [];
    const settles = (answer, question) => { seen.push({ answer, question }); return !answer.bodyText.trim().endsWith('?'); };
    const { as } = agentApp({ storeOpts: { settles } });
    const q = (await as('ana').post('/questions', { ...Q, title: 'Blocking question about the VM', meta: { blocking: true } })).body;
    const plain = (await as('ana').post('/questions', { ...Q, title: 'Plain open question with no meta' })).body;
    const waiting = async () => {
      const list = (await as().get('/questions')).body.items.find((i) => i.id === q.id).waiting;
      expect((await as().get(`/questions/${q.id}`)).body.waiting).toBe(list);
      expect((await as().get('/questions?status=waiting')).body.total).toBe(list ? 1 : 0);
      expect((await as().get('/counts')).body.waiting).toBe(list ? 1 : 0);
      return list;
    };
    expect(await waiting()).toBe(true);

    // A question back, on both: the blocking one still waits, the plain one never did.
    const back = (await as('mod').post(`/questions/${q.id}/answers`, { body: '<p>Is this done already?</p>' })).body.answers[0];
    await as('mod').post(`/questions/${plain.id}/answers`, { body: '<p>Is this done already?</p>' });
    expect(await waiting()).toBe(true);
    expect((await as().get(`/questions/${plain.id}`)).body.waiting).toBe(false);
    expect(seen.at(-1)).toEqual({
      answer: { id: back.id, authorId: '9', authorName: 'Mo', body: '<p>Is this done already?</p>', bodyText: 'Is this done already?', createdAt: back.createdAt },
      question: { id: q.id, authorId: '1', authorName: 'Ana', meta: { blocking: true } },
    });

    // Editing it into a real answer counts at once, and so does editing it back.
    await as('mod').patch(`/answers/${back.id}`, { body: '<p>I restarted it for you.</p>' });
    expect(await waiting()).toBe(false);
    await as('mod').patch(`/answers/${back.id}`, { body: '<p>Which machine is that?</p>' });
    expect(await waiting()).toBe(true);

    // One real answer beside it is enough; without it, it waits again.
    const real = (await as('ben').post(`/questions/${q.id}/answers`, A)).body.answers.find((a) => a.id !== back.id);
    expect(await waiting()).toBe(false);
    await as('ben').del(`/answers/${real.id}`);
    expect(await waiting()).toBe(true);

    // Accepting any answer, or closing the question, ends it.
    await as('mod').post(`/questions/${q.id}/accept`, { answerId: back.id });
    expect(await waiting()).toBe(false);
    await as('mod').post(`/questions/${q.id}/accept`, { answerId: null });
    expect(await waiting()).toBe(true);
    await as('mod').patch(`/questions/${q.id}`, { closed: true });
    expect(await waiting()).toBe(false);
  });

  it('mine lists and counts the viewer\'s own questions; signed out it is empty (BLK-102)', async () => {
    const { as } = agentApp();
    const own = (await as('ana').post('/questions', { ...Q, title: 'A question Ana asked herself' })).body;
    await as('ben').post('/questions', { ...Q, title: 'A question that Ben asked instead' });
    expect(titles(await as('ana').get('/questions?status=mine'))).toEqual([own.title]);
    expect((await as('ana').get('/counts')).body.mine).toBe(1);
    expect((await as().get('/questions?status=mine')).body.total).toBe(0);
    expect((await as().get('/counts')).body.mine).toBeUndefined();
  });

  it('counts open questions with no recent activity as stale', async () => {
    const { as } = agentApp({ staleDays: 0 });
    await as('ana').post('/questions', Q);
    await new Promise((r) => setTimeout(r, 5));
    expect((await as().get('/counts')).body.stale).toBe(1);
    expect((await as().get('/questions?status=stale')).body.total).toBe(1);
    const fresh = agentApp({ staleDays: 7 });
    await fresh.as('ana').post('/questions', Q);
    expect((await fresh.as().get('/counts')).body.stale).toBe(0);
  });

  it('lets a moderator accept on someone else\'s question only with moderatorsAccept', async () => {
    const on = agentApp();
    const q = (await on.as('ana').post('/questions', Q)).body;
    const a = (await on.as('mod').post(`/questions/${q.id}/answers`, A)).body.answers[0];
    expect((await on.as('mod').get(`/questions/${q.id}`)).body.viewer.acceptAny).toBe(true);
    expect((await on.as('ben').post(`/questions/${q.id}/accept`, { answerId: a.id })).status).toBe(403);
    expect((await on.as('mod').post(`/questions/${q.id}/accept`, { answerId: a.id })).body.accepted).toBe(true);

    const off = makeApp();
    const q2 = (await off.as('ana').post('/questions', Q)).body;
    const a2 = (await off.as('ben').post(`/questions/${q2.id}/answers`, A)).body.answers[0];
    expect((await off.as('mod').post(`/questions/${q2.id}/accept`, { answerId: a2.id })).status).toBe(403);
    expect((await off.as('mod').get(`/questions/${q2.id}`)).body.viewer.acceptAny).toBeUndefined();
  });

  it('archived questions leave every status and count but archived; a search on no status finds them (BLK-155)', async () => {
    const { as } = agentApp();
    const blocking = (await as('ana').post('/questions', { ...Q, title: 'Blocking question about the VM', meta: { blocking: true } })).body;
    const plain = (await as('ana').post('/questions', { ...Q, title: 'Plain open question with no meta' })).body;
    const done = (await as('ana').post('/questions', { ...Q, title: 'Question that gets answered fully' })).body;
    const ans = (await as('ben').post(`/questions/${done.id}/answers`, A)).body.answers[0];
    await as('ana').post(`/questions/${done.id}/accept`, { answerId: ans.id });

    const res = await as('mod').patch(`/questions/${blocking.id}`, { archived: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ archived: true, title: blocking.title, editedAt: null });
    await as('mod').patch(`/questions/${done.id}`, { archived: true });

    expect(titles(await as().get('/questions'))).toEqual([plain.title]);
    expect(titles(await as().get('/questions?status=open'))).toEqual([plain.title]);
    expect((await as().get('/questions?status=answered')).body.total).toBe(0);
    expect((await as().get('/questions?status=waiting')).body.total).toBe(0);
    expect((await as('ana').get('/questions?status=mine')).body.total).toBe(1);
    expect(titles(await as().get('/questions?status=archived'))).toEqual([blocking.title, done.title].sort());
    expect((await as('ana').get('/counts')).body).toEqual({ open: 1, answered: 0, stale: 0, waiting: 0, archived: 2, mine: 1 });
    // A search finds archived ones (marked), on All and within a tab's status; not outside it.
    const found = (await as().get('/questions?q=blocking')).body.items;
    expect(found.map((i) => [i.title, i.archived])).toEqual([[blocking.title, true]]);
    expect((await as().get('/questions?q=blocking&status=open')).body.total).toBe(1);
    expect((await as().get('/questions?q=blocking&status=answered')).body.total).toBe(0);

    // Unarchive puts it back exactly as it was: the accepted answer stays.
    const back = (await as('mod').patch(`/questions/${done.id}`, { archived: false })).body;
    expect(back).toMatchObject({ archived: false, accepted: true, answerCount: 1 });
    expect(titles(await as().get('/questions?status=answered'))).toEqual([done.title]);
  });

  it('only moderators archive, one or many; archiving answered takes only accepted ones (BLK-155)', async () => {
    const events = [];
    const { as } = agentApp({ onEvent: (type, data) => events.push([type, data]) });
    const a = (await as('ana').post('/questions', { ...Q, title: 'First question for bulk archive' })).body;
    const b = (await as('ana').post('/questions', { ...Q, title: 'Second question for bulk archive' })).body;
    const c = (await as('ana').post('/questions', { ...Q, title: 'Third question, answered and accepted' })).body;
    const ans = (await as('ben').post(`/questions/${c.id}/answers`, A)).body.answers[0];
    await as('ana').post(`/questions/${c.id}/accept`, { answerId: ans.id });
    await as('mod').post(`/questions/${b.id}/answers`, A); // has an answer, not accepted

    expect((await as('ana').patch(`/questions/${a.id}`, { archived: true })).status).toBe(403);
    expect((await as('ana').post('/questions/archive', { ids: [a.id] })).status).toBe(403);
    expect((await as().post('/questions/archive', { ids: [a.id] })).status).toBe(401);
    expect((await as('mod').post('/questions/archive', { ids: [] })).status).toBe(400);
    expect((await as('mod').post('/questions/archive', { ids: ['x'] })).status).toBe(400);
    expect((await as('mod').post('/questions/archive', { ids: Array.from({ length: 501 }, (_, i) => i + 1) })).status).toBe(400);

    const bulk = (await as('mod').post('/questions/archive', { ids: [a.id, b.id, a.id, 99999] })).body;
    expect(bulk).toEqual({ ids: [a.id, b.id], archived: true });
    // Again: nothing changes, so nothing is reported.
    expect((await as('mod').post('/questions/archive', { ids: [a.id] })).body.ids).toEqual([]);
    expect((await as('mod').post('/questions/archive', { ids: [a.id], archived: false })).body).toEqual({ ids: [a.id], archived: false });

    const answered = (await as('mod').post('/questions/archive', { answered: true })).body;
    expect(answered).toEqual({ ids: [c.id], archived: true });
    expect((await as('mod').post('/questions/archive', { answered: true, archived: false })).status).toBe(400);
    // archived must be a real boolean: "false" or 0 would otherwise archive.
    expect((await as('mod').post('/questions/archive', { ids: [a.id], archived: 'false' })).status).toBe(400);
    expect((await as('mod').patch(`/questions/${a.id}`, { archived: 0 })).status).toBe(400);
    expect((await as().get('/counts')).body).toMatchObject({ archived: 2, open: 1, answered: 0 });

    await new Promise((r) => setTimeout(r, 0));
    const archives = events.filter(([t]) => t === 'archive').map(([, d]) => [d.ids, d.archived, d.user.id]);
    expect(archives).toEqual([[[a.id, b.id], true, '9'], [[a.id], false, '9'], [[c.id], true, '9']]);
  });

  it('archive answered takes every answered question, past one page (BLK-155)', async () => {
    const { as, store } = agentApp({});
    const ids = [];
    const n = QA_LIMITS.archiveMax + 2;
    for (let i = 0; i < n; i += 1) {
      const id = await store.createQuestion('main', { title: `Answered question number ${i}`, body: '<p>x</p>', bodyText: 'x', tags: ['t'], authorId: '1', authorName: 'Ana' });
      const aid = await store.createAnswer('main', id, { body: '<p>y</p>', bodyText: 'y', authorId: '2', authorName: 'Ben' });
      await store.setAccepted('main', id, aid);
      ids.push(id);
    }
    expect((await as('mod').post('/questions/archive', { answered: true })).body.ids).toEqual(ids);
    expect((await as().get('/counts')).body).toMatchObject({ answered: 0, archived: n });
  });

  it('stores ignore an unknown archived option instead of breaking the query (BLK-155)', async () => {
    const { as, store } = agentApp();
    await as('ana').post('/questions', Q);
    expect((await store.listQuestions('main', { archived: 'toString' })).total).toBe(1);
  });

  it('an archived question still takes answers and keeps them (BLK-155)', async () => {
    const { as } = agentApp();
    const q = (await as('ana').post('/questions', Q)).body;
    await as('mod').patch(`/questions/${q.id}`, { archived: true });
    expect((await as('ben').post(`/questions/${q.id}/answers`, A)).body).toMatchObject({ archived: true, answerCount: 1 });
    expect((await as('mod').patch(`/questions/${q.id}`, { archived: true, title: 'A new title for this question' })).body)
      .toMatchObject({ archived: true, title: 'A new title for this question' });
  });

  it('passes the question meta to onEvent on an answer', async () => {
    const events = [];
    const { as } = agentApp({ onEvent: (type, data) => events.push([type, data]) });
    const q = (await as('ana').post('/questions', { ...Q, meta: { blocking: true, project: 'hub' } })).body;
    await as('mod').post(`/questions/${q.id}/answers`, A);
    await new Promise((r) => setTimeout(r, 0));
    const answer = events.find(([t]) => t === 'answer');
    expect(answer[1].question.meta).toEqual({ blocking: true, project: 'hub' });
    expect(answer[1].answer.authorName).toBe('Mo');
  });
});

});

describe('qa helpers', () => {
  it('normalizeTag', () => {
    expect(normalizeTag(' React JS ')).toBe('react-js');
    expect(normalizeTag('C++')).toBe('c++');
    expect(normalizeTag('<x>')).toBeNull();
    expect(normalizeTag('a'.repeat(26))).toBeNull();
  });
  it('sqliteQaStore: schema is idempotent, needs a database, keeps prefixes apart', () => {
    const db = new Database(':memory:');
    sqliteQaStore(db, { prefix: 'a_' });
    sqliteQaStore(db, { prefix: 'a_' });
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'a_%' ORDER BY name").all().map((r) => r.name))
      .toEqual(['a_answers', 'a_comments', 'a_questions', 'a_views', 'a_votes']);
    expect(qaSqliteSchemaSql()).toContain('CREATE TABLE IF NOT EXISTS qa_questions');
    expect(() => sqliteQaStore({})).toThrow(/better-sqlite3/);
    expect(() => sqliteQaStore(db, { prefix: 'x; drop' })).toThrow();
  });
  it('schema SQL is idempotent and refuses bad prefixes', () => {
    const sql = qaSchemaSql({ prefix: 'board_' });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS board_questions');
    expect(sql).not.toMatch(/CREATE TABLE (?!IF NOT EXISTS)/);
    expect(() => qaSchemaSql({ prefix: 'x; drop' })).toThrow();
    expect(() => pgQaStore({}, { prefix: 'bad-name' })).toThrow();
  });
  it('sqliteQaStore adds archived_at to a board made before it existed (BLK-155)', async () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE arc_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, board TEXT NOT NULL DEFAULT 'main', title TEXT NOT NULL, body TEXT,
      body_text TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', author_id TEXT NOT NULL, author_name TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0, answer_count INTEGER NOT NULL DEFAULT 0, views INTEGER NOT NULL DEFAULT 0,
      accepted_answer_id INTEGER, closed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, edited_at TEXT, activity_at TEXT NOT NULL, meta TEXT)`);
    db.exec(`INSERT INTO arc_questions (title, author_id, author_name, created_at, activity_at) VALUES ('Old question from before', '1', 'Ana', '2026-01-01', '2026-01-01')`);
    const store = sqliteQaStore(db, { prefix: 'arc_' });
    expect((await store.listQuestions('main')).items[0]).toMatchObject({ title: 'Old question from before', archived: false });
    expect(await store.setArchived('main', [1], true)).toEqual([1]);
    expect((await store.counts('main')).archived).toBe(1);
  });

  it('sqliteQaStore adds the meta column to a board made before it existed', () => {
    const db = new Database(':memory:');
    db.exec(qaSqliteSchemaSql({ prefix: 'old_' }).replace(/,\s*meta\s+TEXT/, ''));
    expect(db.prepare('PRAGMA table_info(old_questions)').all().some((c) => c.name === 'meta')).toBe(false);
    sqliteQaStore(db, { prefix: 'old_' });
    expect(db.prepare('PRAGMA table_info(old_questions)').all().some((c) => c.name === 'meta')).toBe(true);
  });
  it('cleanQaMeta keeps only known keys', () => {
    expect(cleanQaMeta({ askedBy: 'robot', blocking: 'yes', project: 'a\u0000b', x: 1 })).toEqual({ project: 'a b' });
    expect(cleanQaMeta('nope')).toBeNull();
    expect(cleanQaMeta({ sessionUrl: 'http://x.test/a' })).toEqual({ sessionUrl: 'http://x.test/a' });
  });
  it('the main /server entry does not load the board', () => {
    expect(serverEntry.qaRouter).toBeUndefined();
  });
});
