/*
 * A Stack Overflow-style Q&A board for any app: questions, answers, votes, an
 * accepted answer, tags and comments, on the app's own sign-in and database.
 *
 *   import { qaRouter, pgQaStore, qaSchemaSql } from '@mn/blocks/server/qa';
 *   await pool.query(qaSchemaSql());
 *   app.use('/api/qa', express.json(), auth.optionalAuth, qaRouter({ store: pgQaStore(pool) }));
 *
 * Reading works for whoever the app lets through (mount behind requireAuth for a
 * private board, optionalAuth for a public one). Every write needs a signed-in
 * person (user(req) returns one) or gets a 401.
 *
 * The rules live here, not in the stores, so the Postgres and memory stores behave alike:
 *   - authors edit and delete their own posts; moderators (moderator(req)) any post
 *   - a question with answers can only be deleted by a moderator
 *   - one vote per person per post (+1 / -1; 0 removes it), never on your own post
 *   - only the person who asked picks (or clears) the accepted answer
 *   - a closed question takes no new answers; moderators close and reopen
 *   - moderators archive and unarchive (BLK-155): an archived question leaves every status list and
 *     count except `archived`, and shows up again in a search; nothing else about it changes
 * Bodies are cleaned with cleanRich (needs the optional peer sanitize-html); comments are plain text.
 *
 * Routes (JSON):
 *   GET    /questions?sort=newest|active|votes|unanswered&status=open|answered|stale|waiting|mine|archived&tag=a,b (any of them)&q=&page=1
 *                                                         -> {items, total, page, pageSize, viewer}
 *   GET    /counts                                        -> {open, answered, stale, waiting, archived, mine (signed in)}
 *   POST   /questions {title, body, tags, meta?}          -> question (meta kept only when allowMeta(req))
 *   POST   /questions/archive {ids | answered: true, archived = true} -> {ids (the ones that changed), archived}
 *   GET    /questions/:id                                 -> question with answers + comments (counts a view)
 *   PATCH  /questions/:id {title?, body?, tags?, closed?, archived?}  -> question
 *   DELETE /questions/:id
 *   POST   /questions/:id/answers {body}                  -> question
 *   PATCH  /answers/:id {body}                            -> question
 *   DELETE /answers/:id                                   -> question
 *   POST   /questions/:id/accept {answerId | null}        -> question
 *   POST   /questions/:id/vote, /answers/:id/vote {value} -> {score, myVote}
 *   POST   /questions/:id/comments, /answers/:id/comments {body} -> comment
 *   DELETE /comments/:id
 *   GET    /tags                                          -> [{tag, count}]
 *   GET    /me                                            -> {viewer}
 * A 400 carries {error, errors: {field: message}} for the form.
 */
import express from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { cleanRich, richToPlain, EDITOR_TAGS } from './richText.js';
import { createLimiter } from './rateLimit.js';
import { normalizeTag, QA_TAG_MAX } from '../src/qa/tags.js';

export { normalizeTag };

export const QA_SORTS = Object.freeze(['newest', 'active', 'votes', 'unanswered']);

/**
 * Status filters for GET /questions?status= (none = every question):
 *   open      no accepted answer and not closed
 *   answered  has an accepted answer
 *   stale     open, and no activity for staleDays
 *   waiting   open, meta.blocking (someone, e.g. an agent, is stuck on it), and no answer yet that settles it
 *             (any answer does, unless the store was given settles)
 *   mine      asked by the signed-in viewer (none when signed out)
 *   archived  archived by a moderator (BLK-155); every other status, and none, leaves these out, except a
 *             search (q), which finds them too (on any status tab, still filtered by that status)
 */
export const QA_STATUSES = Object.freeze(['open', 'answered', 'stale', 'waiting', 'mine', 'archived']);

/** Keys a question's meta may carry (anything else is dropped). */
export const QA_META_KEYS = Object.freeze(['askedBy', 'project', 'machine', 'story', 'sessionUrl', 'blocking']);

/**
 * Who asked and from where, for boards where agents post (allowMeta). Plain strings only,
 * each short; sessionUrl must be http(s) since the board shows it as a link. Returns null
 * when nothing is left, so an ordinary question stores no meta.
 */
export function cleanQaMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  const text = (v, max) => {
    const t = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/\s+/g, ' ');
    return t ? t.slice(0, max) : null;
  };
  if (raw.askedBy === 'agent' || raw.askedBy === 'person') out.askedBy = raw.askedBy;
  for (const k of ['project', 'machine', 'story']) {
    const t = text(raw[k], 80);
    if (t) out[k] = t;
  }
  if (raw.sessionUrl != null) {
    try {
      const u = new URL(String(raw.sessionUrl));
      if ((u.protocol === 'https:' || u.protocol === 'http:') && u.href.length <= 1000) out.sessionUrl = u.href;
    } catch { /* not a URL: dropped */ }
  }
  if (raw.blocking === true) out.blocking = true;
  return Object.keys(out).length ? out : null;
}

/** Lengths the router enforces (and the screens show as hints). */
export const QA_LIMITS = Object.freeze({
  titleMin: 15, titleMax: 150, bodyMin: 20, answerMin: 10, bodyMax: 20000,
  commentMin: 2, commentMax: 600, tagsMin: 1, tagsMax: 5, tagMax: QA_TAG_MAX, pageSize: 20, archiveMax: 500,
});

class QaError extends Error {
  constructor(status, message, errors) { super(message); this.status = status; this.errors = errors; }
}
const fail = (status, message, errors) => { throw new QaError(status, message, errors); };

function checkTitle(title, errors) {
  const t = String(title ?? '').trim().replace(/\s+/g, ' ');
  if (t.length < QA_LIMITS.titleMin) errors.title = `Make the title at least ${QA_LIMITS.titleMin} characters`;
  else if (t.length > QA_LIMITS.titleMax) errors.title = `Keep the title under ${QA_LIMITS.titleMax} characters`;
  return t;
}

function checkBody(body, min, errors) {
  const { value, tooLong } = cleanRich(body ?? null, { tags: EDITOR_TAGS, maxLength: QA_LIMITS.bodyMax });
  const text = richToPlain(value || '');
  if (tooLong) errors.body = 'That is too long';
  else if (text.length < min) errors.body = `Write at least ${min} characters`;
  return { body: value, bodyText: text };
}

function checkTags(tags, errors) {
  const list = Array.isArray(tags) ? tags : String(tags ?? '').split(',');
  const out = [];
  for (const raw of list) {
    if (String(raw ?? '').trim() === '') continue;
    const t = normalizeTag(raw);
    if (!t) { errors.tags = `"${String(raw).slice(0, 30)}" can't be a tag (letters, digits, - . + #)`; return out; }
    if (!out.includes(t)) out.push(t);
  }
  if (out.length < QA_LIMITS.tagsMin) errors.tags = 'Add at least one tag';
  else if (out.length > QA_LIMITS.tagsMax) errors.tags = `Use at most ${QA_LIMITS.tagsMax} tags`;
  return out;
}

const positiveId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : null;
};

/**
 * Express router for the board. Mount after express.json().
 *   store          pgQaStore(pool) or memoryQaStore() (required)
 *   user           (req) -> {id, name} | null   (default: req.user's id and name; never the email,
 *                  which a public board would show on every post: no name -> "Someone")
 *   moderator      (req) -> boolean            (default: req.user.role in moderatorRoles)
 *   moderatorRoles roles that moderate (['admin'])
 *   board          'main' or (req) -> string; one app can run several boards
 *   limits         per-person write budgets per 15 min, each its own counter:
 *                  {posts 20 (questions, answers, edits, deletes, accept, close), votes 60, comments 30}
 *   rateLimitKey   (req) -> client id for signed-out callers behind a proxy (as createAuth's); signed-in
 *                  people are always counted by their id
 *   limiter        one express middleware for every write instead of `limits`; false for no limits
 *   onEvent        (type, data, req) -> void after a write: 'question' | 'answer' | 'comment' | 'accept' |
 *                  'archive' ({ids, archived, user}: the questions that changed, one or many)
 *                  (send a notificationEmail from here); data.question carries its meta; errors are
 *                  logged, never fail the request
 *   allowMeta      (req) -> boolean: keep the body's meta (cleanQaMeta) on a new question. Default
 *                  false, so a public board never shows a link a guest typed as a session link.
 *   staleDays      days without activity before an open question counts as stale (7)
 *   moderatorsAccept  true lets moderators accept an answer on any question, not just the asker
 *                  (for boards where an agent asks and the owner answers and accepts); default false
 *   onError        (err, req) -> void for 500s (console.error)
 */
export function qaRouter({
  store,
  user = (req) => (req.user?.id != null ? { id: String(req.user.id), name: req.user.name || 'Someone' } : null),
  moderatorRoles = ['admin'],
  moderator = (req) => Boolean(req.user && moderatorRoles.includes(req.user.role)),
  board = 'main',
  limits = {},
  rateLimitKey = null,
  limiter,
  onEvent,
  allowMeta = () => false,
  staleDays = 7,
  moderatorsAccept = false,
  onError = (err) => console.error('[qa]', err),
} = {}) {
  if (!store || typeof store.listQuestions !== 'function') throw new Error('qaRouter needs a store (pgQaStore or memoryQaStore)');
  const router = express.Router();
  const boardOf = (req) => (typeof board === 'function' ? board(req) : board) || 'main';
  const viewerOf = (req) => {
    const u = user(req);
    if (!u || u.id == null || u.id === '') return null;
    const mod = Boolean(moderator(req));
    return { id: String(u.id), name: String(u.name || 'Someone'), moderator: mod, ...(mod && moderatorsAccept ? { acceptAny: true } : {}) };
  };
  const needViewer = (req) => viewerOf(req) || fail(401, 'Sign in first');

  // Writes: refuse signed-out callers first (so they spend no budget), then one counter per
  // kind of write, keyed on the person, so votes never block an answer and a shared proxy IP
  // never pools a whole office into one budget.
  const signedIn = (req, res, next) => (viewerOf(req) ? next() : res.status(401).json({ error: 'Sign in first' }));
  const keyGenerator = (req) => {
    const v = viewerOf(req);
    if (v) return `u:${v.id}`;
    return ipKeyGenerator(String((rateLimitKey && rateLimitKey(req)) || req.ip || req.socket?.remoteAddress || 'unknown'));
  };
  const budget = (limit, message) => createLimiter({ minutes: 15, limit, message, keyGenerator });
  const none = (_q, _s, next) => next();
  const shared = limiter === false ? none : limiter || null;
  const L = {
    posts: shared || budget(limits.posts ?? 20, 'You are posting too fast. Try again in a few minutes.'),
    votes: shared || budget(limits.votes ?? 60, 'Too many votes in a row. Try again in a few minutes.'),
    comments: shared || budget(limits.comments ?? 30, 'Too many comments in a row. Try again in a few minutes.'),
  };
  const write = (kind) => [signedIn, L[kind]];
  const emit = (type, data, req) => {
    if (!onEvent) return;
    Promise.resolve().then(() => onEvent(type, data, req)).catch((err) => { try { onError(err, req); } catch { /* ignore */ } });
  };

  const handle = (fn) => async (req, res) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (err) {
      if (err instanceof QaError) return res.status(err.status).json({ error: err.message, ...(err.errors ? { errors: err.errors } : {}) });
      try { onError(err, req); } catch { /* a broken logger must not hang the request */ }
      res.status(500).json({ error: 'Something went wrong. Try again.' });
    }
  };

  const idParam = (req) => positiveId(req.params.id) || fail(404, 'Not found');
  const loadQuestion = async (req, id, viewer) => (await store.getQuestion(boardOf(req), id, viewer?.id ?? null)) || fail(404, 'That question is gone');
  const loadAnswer = async (req, id) => (await store.getAnswer(boardOf(req), id)) || fail(404, 'That answer is gone');
  const canEdit = (viewer, authorId) => viewer.moderator || viewer.id === String(authorId);
  const shape = (q, viewer) => ({ ...q, viewer });
  const staleBefore = () => new Date(Date.now() - Math.max(0, Number(staleDays) || 0) * 86400000).toISOString();

  router.get('/questions', handle(async (req) => {
    const viewer = viewerOf(req);
    const sort = QA_SORTS.includes(req.query.sort) ? req.query.sort : 'active';
    const status = QA_STATUSES.includes(req.query.status) ? req.query.status : null;
    const page = positiveId(req.query.page) || 1;
    const tags = String(req.query.tag || '').split(',').map(normalizeTag).filter(Boolean).slice(0, 10);
    const q = String(req.query.q || '').trim().slice(0, 200);
    const pageSize = QA_LIMITS.pageSize;
    // mine is the viewer's own questions: an author filter, not a status the store knows. Signed out, it is empty.
    if (status === 'mine' && !viewer) return { items: [], total: 0, page, pageSize, viewer };
    // Archived ones stay findable: a search lists them with the rest (still within the tab's status).
    const archived = status === 'archived' ? 'only' : q ? 'include' : 'hide';
    const { items, total } = await store.listQuestions(boardOf(req), {
      sort, status: status === 'mine' || status === 'archived' ? null : status, authorId: status === 'mine' ? viewer.id : null,
      staleBefore: staleBefore(), tags, q, limit: pageSize, offset: (page - 1) * pageSize, archived,
    });
    return { items, total, page, pageSize, viewer };
  }));

  router.get('/counts', handle(async (req) => store.counts(boardOf(req), { staleBefore: staleBefore(), authorId: viewerOf(req)?.id ?? null })));

  router.get('/tags', handle(async (req) => store.tags(boardOf(req))));
  router.get('/me', handle(async (req) => ({ viewer: viewerOf(req) })));

  router.post('/questions', write('posts'), handle(async (req) => {
    const viewer = needViewer(req);
    const errors = {};
    const title = checkTitle(req.body?.title, errors);
    const { body, bodyText } = checkBody(req.body?.body, QA_LIMITS.bodyMin, errors);
    const tags = checkTags(req.body?.tags, errors);
    if (Object.keys(errors).length) fail(400, 'Check the highlighted fields', errors);
    const meta = allowMeta(req) ? cleanQaMeta(req.body?.meta) : null;
    const id = await store.createQuestion(boardOf(req), { title, body, bodyText, tags, meta, authorId: viewer.id, authorName: viewer.name });
    const q = await loadQuestion(req, id, viewer);
    emit('question', { question: q, user: viewer }, req);
    return shape(q, viewer);
  }));

  // Archive or unarchive many at once: the ids given, or every answered (accepted) question not archived yet.
  router.post('/questions/archive', write('posts'), handle(async (req) => {
    const viewer = needViewer(req);
    if (!viewer.moderator) fail(403, 'Only a moderator can archive questions');
    if (typeof store.setArchived !== 'function') fail(501, 'This board’s store can’t archive');
    const b = req.body || {};
    if ('archived' in b && typeof b.archived !== 'boolean') fail(400, 'archived must be true or false');
    const archived = b.archived !== false;
    let ids;
    if (b.answered === true) {
      if (!archived) fail(400, 'answered only archives');
      // Every answered one, a page at a time: each round archives what it found, so the next starts over at 0.
      const changed = [];
      for (;;) {
        const { items } = await store.listQuestions(boardOf(req), { status: 'answered', sort: 'newest', limit: QA_LIMITS.archiveMax, offset: 0 });
        if (!items.length) break;
        const done = await store.setArchived(boardOf(req), items.map((i) => i.id), true);
        changed.push(...done);
        if (!done.length) break; // nothing moved: don't spin
      }
      changed.sort((x, y) => x - y);
      if (changed.length) emit('archive', { ids: changed, archived: true, user: viewer }, req);
      return { ids: changed, archived: true };
    } else {
      if (!Array.isArray(b.ids) || !b.ids.length) fail(400, 'Pick at least one question');
      if (b.ids.length > QA_LIMITS.archiveMax) fail(400, `At most ${QA_LIMITS.archiveMax} at a time`);
      ids = [...new Set(b.ids.map(positiveId))];
      if (ids.includes(null)) fail(400, 'Those aren’t question numbers');
    }
    const changed = await store.setArchived(boardOf(req), ids, archived);
    if (changed.length) emit('archive', { ids: changed, archived, user: viewer }, req);
    return { ids: changed, archived };
  }));

  router.get('/questions/:id', handle(async (req) => {
    const viewer = viewerOf(req);
    const id = idParam(req);
    let q = await loadQuestion(req, id, viewer);
    if (viewer && viewer.id !== q.authorId && await store.addView(boardOf(req), id, viewer.id)) q = { ...q, views: q.views + 1 };
    return shape(q, viewer);
  }));

  router.patch('/questions/:id', write('posts'), handle(async (req) => {
    const viewer = needViewer(req);
    const id = idParam(req);
    const q = await loadQuestion(req, id, viewer);
    const b = req.body || {};
    const errors = {};
    const patch = {};
    if ('closed' in b) {
      if (!viewer.moderator) fail(403, 'Only a moderator can close or reopen a question');
      patch.closed = Boolean(b.closed);
    }
    const archiving = 'archived' in b;
    if (archiving) {
      if (typeof b.archived !== 'boolean') fail(400, 'archived must be true or false');
      if (!viewer.moderator) fail(403, 'Only a moderator can archive or unarchive a question');
      if (typeof store.setArchived !== 'function') fail(501, 'This board’s store can’t archive');
    }
    const editing = ['title', 'body', 'tags'].some((k) => k in b);
    if (editing && !canEdit(viewer, q.authorId)) fail(403, 'You can only edit your own question');
    if ('title' in b) patch.title = checkTitle(b.title, errors);
    if ('body' in b) Object.assign(patch, checkBody(b.body, QA_LIMITS.bodyMin, errors));
    if ('tags' in b) patch.tags = checkTags(b.tags, errors);
    if (Object.keys(errors).length) fail(400, 'Check the highlighted fields', errors);
    if (!Object.keys(patch).length && !archiving) fail(400, 'Nothing to change');
    if (Object.keys(patch).length) await store.updateQuestion(boardOf(req), id, { ...patch, edited: editing });
    if (archiving) {
      const archived = Boolean(b.archived);
      const changed = await store.setArchived(boardOf(req), [id], archived);
      if (changed.length) emit('archive', { ids: changed, archived, user: viewer }, req);
    }
    return shape(await loadQuestion(req, id, viewer), viewer);
  }));

  router.delete('/questions/:id', write('posts'), handle(async (req) => {
    const viewer = needViewer(req);
    const id = idParam(req);
    const q = await loadQuestion(req, id, viewer);
    if (!canEdit(viewer, q.authorId)) fail(403, 'You can only delete your own question');
    if (!viewer.moderator && q.answerCount > 0) fail(409, 'This question has answers, so only a moderator can delete it');
    await store.deleteQuestion(boardOf(req), id);
    return { ok: true };
  }));

  router.post('/questions/:id/answers', write('posts'), handle(async (req) => {
    const viewer = needViewer(req);
    const id = idParam(req);
    const q = await loadQuestion(req, id, viewer);
    if (q.closed) fail(409, 'This question is closed');
    const errors = {};
    const { body, bodyText } = checkBody(req.body?.body, QA_LIMITS.answerMin, errors);
    if (Object.keys(errors).length) fail(400, 'Check your answer', errors);
    const answerId = await store.createAnswer(boardOf(req), id, { body, bodyText, authorId: viewer.id, authorName: viewer.name });
    const out = await loadQuestion(req, id, viewer);
    emit('answer', { question: out, answer: out.answers.find((a) => a.id === answerId), user: viewer }, req);
    return shape(out, viewer);
  }));

  router.patch('/answers/:id', write('posts'), handle(async (req) => {
    const viewer = needViewer(req);
    const a = await loadAnswer(req, idParam(req));
    if (!canEdit(viewer, a.authorId)) fail(403, 'You can only edit your own answer');
    const errors = {};
    const { body, bodyText } = checkBody(req.body?.body, QA_LIMITS.answerMin, errors);
    if (Object.keys(errors).length) fail(400, 'Check your answer', errors);
    await store.updateAnswer(boardOf(req), a.id, { body, bodyText });
    return shape(await loadQuestion(req, a.questionId, viewer), viewer);
  }));

  router.delete('/answers/:id', write('posts'), handle(async (req) => {
    const viewer = needViewer(req);
    const a = await loadAnswer(req, idParam(req));
    if (!canEdit(viewer, a.authorId)) fail(403, 'You can only delete your own answer');
    await store.deleteAnswer(boardOf(req), a.id);
    return shape(await loadQuestion(req, a.questionId, viewer), viewer);
  }));

  router.post('/questions/:id/accept', write('posts'), handle(async (req) => {
    const viewer = needViewer(req);
    const id = idParam(req);
    const q = await loadQuestion(req, id, viewer);
    if (viewer.id !== q.authorId && !viewer.acceptAny) fail(403, 'Only the person who asked can accept an answer');
    const raw = req.body?.answerId;
    let answerId = null;
    if (raw != null) {
      answerId = positiveId(raw);
      if (!answerId || !q.answers.some((a) => a.id === answerId)) fail(400, 'That answer is not on this question');
    }
    await store.setAccepted(boardOf(req), id, answerId);
    const out = await loadQuestion(req, id, viewer);
    if (answerId) emit('accept', { question: out, answer: out.answers.find((a) => a.id === answerId), user: viewer }, req);
    return shape(out, viewer);
  }));

  const vote = (kind) => handle(async (req) => {
    const viewer = needViewer(req);
    const id = idParam(req);
    const value = Number(req.body?.value);
    if (![1, -1, 0].includes(value)) fail(400, 'value must be 1, -1 or 0');
    const post = kind === 'question' ? await loadQuestion(req, id, viewer) : await loadAnswer(req, id);
    if (post.authorId === viewer.id) fail(403, 'You can’t vote on your own post');
    const score = await store.setVote(boardOf(req), kind, id, viewer.id, value);
    return { score, myVote: value };
  });
  router.post('/questions/:id/vote', write('votes'), vote('question'));
  router.post('/answers/:id/vote', write('votes'), vote('answer'));

  const comment = (kind) => handle(async (req) => {
    const viewer = needViewer(req);
    const id = idParam(req);
    const body = String(req.body?.body ?? '').trim().replace(/\s+/g, ' ');
    if (body.length < QA_LIMITS.commentMin || body.length > QA_LIMITS.commentMax) {
      fail(400, 'Check your comment', { body: `Comments are ${QA_LIMITS.commentMin}–${QA_LIMITS.commentMax} characters` });
    }
    const question = kind === 'question' ? await loadQuestion(req, id, viewer) : null;
    const answer = kind === 'answer' ? await loadAnswer(req, id) : null;
    const c = await store.addComment(boardOf(req), kind, id, { body, authorId: viewer.id, authorName: viewer.name });
    emit('comment', { comment: c, kind, questionId: question?.id ?? answer.questionId, user: viewer }, req);
    return c;
  });
  router.post('/questions/:id/comments', write('comments'), comment('question'));
  router.post('/answers/:id/comments', write('comments'), comment('answer'));

  router.delete('/comments/:id', write('comments'), handle(async (req) => {
    const viewer = needViewer(req);
    const c = (await store.getComment(boardOf(req), idParam(req))) || fail(404, 'That comment is gone');
    if (!canEdit(viewer, c.authorId)) fail(403, 'You can only delete your own comment');
    await store.deleteComment(boardOf(req), c.id);
    return { ok: true };
  }));

  return router;
}

export { memoryQaStore, pgQaStore, qaSchemaSql, sqliteQaStore, qaSqliteSchemaSql } from './qaStores.js';
