/*
 * Stores for qaRouter. The router checks permissions and input; a store only
 * reads and writes. Both stores return the same shapes:
 *
 *   list item  {id, title, excerpt, tags, authorId, authorName, createdAt, activityAt,
 *               score, answerCount, views, accepted, closed, archived, meta, waiting}   meta: object or null
 *   counts     {open, answered, stale, waiting, archived, mine}   (see QA_STATUSES in qa.js; mine only with authorId).
 *              Archived questions (BLK-155) count only as archived.
 *   listQuestions' `archived`: 'hide' (default) leaves archived questions out, 'only' lists just them,
 *              'include' lists both. setArchived(board, ids, archived) returns the ids it changed.
 *   question   list item fields + {body, editedAt, acceptedAnswerId, myVote, comments,
 *               answers: [{id, questionId, body, authorId, authorName, createdAt, editedAt,
 *                          score, myVote, accepted, comments}]}   accepted first, then votes
 *   comment    {id, body, authorId, authorName, createdAt}
 * Dates are ISO strings; ids are integers; authorId is a string.
 *
 * waiting: open, meta.blocking, and no answer that settles it. Any answer settles it unless the store
 * gets settles(answer, question) -> boolean, e.g. so a question back ("Which machine?") doesn't:
 *   answer    {id, authorId, authorName, body, bodyText, createdAt}
 *   question  {id, authorId, authorName, meta}
 * It runs on each read, over the open blocking questions that have answers: nothing is stored, so a
 * changed rule or an edited answer counts at once. Keep it quick, with no I/O.
 */

/** Of the open blocking questions with answers, the ids where no answer settles it. rows: one per answer. */
function unsettledIds(rows, settles) {
  const held = new Map();
  for (const { answer, question } of rows) {
    if (held.get(question.id) !== false) held.set(question.id, !settles(answer, question));
  }
  return new Set([...held].filter(([, unsettled]) => unsettled).map(([id]) => id));
}
/** " OR q.id IN (...)" for those ids (integers from the database), or nothing. */
const orHeld = (held) => (held.size ? ` OR q.id IN (${[...held].map(Number).join(', ')})` : '');

const EXCERPT = 200;
const excerpt = (text) => {
  const t = String(text || '');
  return t.length > EXCERPT ? `${t.slice(0, EXCERPT - 1).trimEnd()}…` : t;
};
const iso = (d) => (d instanceof Date ? d.toISOString() : d == null ? null : new Date(d).toISOString());
const byAnswerOrder = (a, b) => (b.accepted - a.accepted) || (b.score - a.score) || (a.createdAt < b.createdAt ? -1 : 1);

/** In-memory store, for tests, the demo and prototypes. `now` can be faked in tests. settles: see the top of this file. */
export function memoryQaStore({ now = () => new Date(), settles = null } = {}) {
  const db = { questions: [], answers: [], comments: [], votes: new Map(), views: new Set(), seq: 0 };
  const nextId = () => ++db.seq;
  const stamp = () => now().toISOString();
  const findQ = (board, id) => db.questions.find((q) => q.id === id && q.board === board);
  const voteKey = (kind, id, userId) => `${kind}:${id}:${userId}`;
  const myVote = (kind, id, userId) => (userId == null ? 0 : db.votes.get(voteKey(kind, id, userId)) || 0);
  const commentsOf = (kind, id) => db.comments
    .filter((c) => c.kind === kind && c.postId === id)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id - b.id))
    .map(({ id: cid, body, authorId, authorName, createdAt }) => ({ id: cid, body, authorId, authorName, createdAt }));
  const answerCount = (qid) => db.answers.filter((a) => a.questionId === qid).length;
  const isOpen = (x) => x.acceptedAnswerId == null && !x.closed;
  const isWaiting = (x) => isOpen(x) && x.meta?.blocking === true && !db.answers.some((a) => a.questionId === x.id && (!settles
    || settles({ id: a.id, authorId: String(a.authorId), authorName: a.authorName, body: a.body, bodyText: a.bodyText, createdAt: a.createdAt },
      { id: x.id, authorId: String(x.authorId), authorName: x.authorName, meta: { ...x.meta } })));
  const item = (q) => ({
    id: q.id, title: q.title, excerpt: excerpt(q.bodyText), tags: [...q.tags], authorId: q.authorId, authorName: q.authorName,
    createdAt: q.createdAt, activityAt: q.activityAt, score: q.score, answerCount: answerCount(q.id), views: q.views,
    accepted: q.acceptedAnswerId != null, closed: q.closed, archived: q.archivedAt != null, meta: q.meta ? { ...q.meta } : null,
    waiting: isWaiting(q),
  });
  // One place for the status rules, so list filters and counts agree.
  const matchStatus = (x, status, staleBefore) => {
    if (status === 'open') return isOpen(x);
    if (status === 'answered') return x.acceptedAnswerId != null;
    if (status === 'stale') return isOpen(x) && Boolean(staleBefore) && x.activityAt < staleBefore;
    if (status === 'waiting') return isWaiting(x);
    return true;
  };
  const matchArchived = (x, archived) => (archived === 'include' ? true : archived === 'only' ? x.archivedAt != null : x.archivedAt == null); // anything else hides
  const dropVotes = (kind, id) => { for (const k of [...db.votes.keys()]) if (k.startsWith(`${kind}:${id}:`)) db.votes.delete(k); };
  const dropComments = (kind, id) => { db.comments = db.comments.filter((c) => !(c.kind === kind && c.postId === id)); };

  return {
    db,
    async listQuestions(board, { sort = 'active', status = null, staleBefore = null, tags = [], q = '', limit = 20, offset = 0, authorId = null, archived = 'hide' } = {}) {
      const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
      let rows = db.questions.filter((x) => x.board === board
        && matchArchived(x, archived)
        && matchStatus(x, status, staleBefore)
        && (authorId == null || x.authorId === String(authorId))
        && (!tags.length || tags.some((t) => x.tags.includes(t)))
        && words.every((w) => `${x.title} ${x.bodyText}`.toLowerCase().includes(w)));
      if (sort === 'unanswered') rows = rows.filter((x) => answerCount(x.id) === 0);
      const cmp = {
        newest: (a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id),
        unanswered: (a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id),
        votes: (a, b) => (b.score - a.score) || b.id - a.id,
        active: (a, b) => (a.activityAt < b.activityAt ? 1 : a.activityAt > b.activityAt ? -1 : b.id - a.id),
      }[sort] || (() => 0);
      rows = [...rows].sort(cmp);
      return { items: rows.slice(offset, offset + limit).map(item), total: rows.length };
    },
    async counts(board, { staleBefore = null, authorId = null } = {}) {
      const onBoard = db.questions.filter((x) => x.board === board);
      const live = onBoard.filter((x) => x.archivedAt == null);
      const n = (status) => live.filter((x) => matchStatus(x, status, staleBefore)).length;
      const out = { open: n('open'), answered: n('answered'), stale: n('stale'), waiting: n('waiting'), archived: onBoard.length - live.length };
      if (authorId != null) out.mine = live.filter((x) => x.authorId === String(authorId)).length;
      return out;
    },
    async tags(board) {
      const counts = new Map();
      for (const x of db.questions) if (x.board === board) for (const t of x.tags) counts.set(t, (counts.get(t) || 0) + 1);
      return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    },
    async getQuestion(board, id, userId) {
      const q = findQ(board, id);
      if (!q) return null;
      const answers = db.answers.filter((a) => a.questionId === id).map((a) => ({
        id: a.id, questionId: a.questionId, body: a.body, authorId: a.authorId, authorName: a.authorName,
        createdAt: a.createdAt, editedAt: a.editedAt, score: a.score, myVote: myVote('answer', a.id, userId),
        accepted: q.acceptedAnswerId === a.id, comments: commentsOf('answer', a.id),
      })).sort(byAnswerOrder);
      return {
        ...item(q), body: q.body, editedAt: q.editedAt, acceptedAnswerId: q.acceptedAnswerId,
        myVote: myVote('question', id, userId), comments: commentsOf('question', id), answers,
      };
    },
    async createQuestion(board, { title, body, bodyText, tags, meta = null, authorId, authorName }) {
      const t = stamp();
      const q = { id: nextId(), board, title, body, bodyText, tags: [...tags], meta: meta ? { ...meta } : null, authorId, authorName,
        createdAt: t, editedAt: null, activityAt: t, score: 0, views: 0, acceptedAnswerId: null, closed: false, archivedAt: null };
      db.questions.push(q);
      return q.id;
    },
    async updateQuestion(board, id, { edited, ...patch }) {
      const q = findQ(board, id);
      if (!q) return;
      Object.assign(q, patch);
      if (edited) { q.editedAt = stamp(); q.activityAt = q.editedAt; }
    },
    async setArchived(board, ids, archived) {
      const changed = [];
      for (const id of ids) {
        const q = findQ(board, id);
        if (!q || (q.archivedAt != null) === Boolean(archived)) continue;
        q.archivedAt = archived ? stamp() : null;
        changed.push(id);
      }
      return changed.sort((a, b) => a - b);
    },
    async deleteQuestion(board, id) {
      if (!findQ(board, id)) return;
      for (const a of db.answers.filter((x) => x.questionId === id)) { dropVotes('answer', a.id); dropComments('answer', a.id); }
      db.answers = db.answers.filter((a) => a.questionId !== id);
      dropVotes('question', id); dropComments('question', id);
      for (const k of [...db.views]) if (k.startsWith(`${id}:`)) db.views.delete(k);
      db.questions = db.questions.filter((q) => q.id !== id);
    },
    async addView(board, id, userId) {
      const k = `${id}:${userId}`;
      const q = findQ(board, id);
      if (!q || db.views.has(k)) return false;
      db.views.add(k);
      q.views += 1;
      return true;
    },
    async getAnswer(board, id) {
      const a = db.answers.find((x) => x.id === id);
      if (!a || !findQ(board, a.questionId)) return null;
      return { id: a.id, questionId: a.questionId, authorId: a.authorId };
    },
    async createAnswer(board, questionId, { body, bodyText, authorId, authorName }) {
      const q = findQ(board, questionId);
      const t = stamp();
      const a = { id: nextId(), questionId, body, bodyText, authorId, authorName, createdAt: t, editedAt: null, score: 0 };
      db.answers.push(a);
      q.activityAt = t;
      return a.id;
    },
    async updateAnswer(board, id, { body, bodyText }) {
      const a = db.answers.find((x) => x.id === id);
      const q = a && findQ(board, a.questionId);
      if (!q) return;
      Object.assign(a, { body, bodyText, editedAt: stamp() });
      q.activityAt = a.editedAt;
    },
    async deleteAnswer(board, id) {
      const a = db.answers.find((x) => x.id === id);
      const q = a && findQ(board, a.questionId);
      if (!q) return;
      if (q.acceptedAnswerId === id) q.acceptedAnswerId = null;
      dropVotes('answer', id); dropComments('answer', id);
      db.answers = db.answers.filter((x) => x.id !== id);
    },
    async setAccepted(board, questionId, answerId) {
      const q = findQ(board, questionId);
      if (q) q.acceptedAnswerId = answerId;
    },
    async setVote(board, kind, id, userId, value) {
      const post = kind === 'question' ? findQ(board, id) : db.answers.find((a) => a.id === id);
      if (!post) return 0;
      const k = voteKey(kind, id, userId);
      if (value === 0) db.votes.delete(k); else db.votes.set(k, value);
      let score = 0;
      for (const [key, v] of db.votes) if (key.startsWith(`${kind}:${id}:`)) score += v;
      post.score = score;
      return score;
    },
    async addComment(board, kind, postId, { body, authorId, authorName }) {
      const c = { id: nextId(), kind, postId, body, authorId, authorName, createdAt: stamp() };
      db.comments.push(c);
      return { id: c.id, body, authorId, authorName, createdAt: c.createdAt };
    },
    async getComment(board, id) {
      const c = db.comments.find((x) => x.id === id);
      if (!c) return null;
      const qid = c.kind === 'question' ? c.postId : db.answers.find((a) => a.id === c.postId)?.questionId;
      if (!findQ(board, qid)) return null;
      return { id: c.id, authorId: c.authorId };
    },
    async deleteComment(board, id) { db.comments = db.comments.filter((c) => c.id !== id); },
  };
}

// ---- Postgres ---------------------------------------------------------------

const IDENT = /^[a-z_][a-z0-9_]*$/i;
const ident = (name) => {
  if (!IDENT.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return name;
};
const tables = (prefix) => {
  const p = ident(prefix);
  return { q: `${p}questions`, a: `${p}answers`, c: `${p}comments`, v: `${p}votes`, w: `${p}views` };
};

/** Postgres SQL for the board's tables (idempotent). Tables are `<prefix>questions` etc. */
export function qaSchemaSql({ prefix = 'qa_' } = {}) {
  const t = tables(prefix);
  return `
CREATE TABLE IF NOT EXISTS ${t.q} (
  id                 SERIAL PRIMARY KEY,
  board              TEXT NOT NULL DEFAULT 'main',
  title              TEXT NOT NULL,
  body               TEXT,
  body_text          TEXT NOT NULL DEFAULT '',
  tags               TEXT[] NOT NULL DEFAULT '{}',
  author_id          TEXT NOT NULL,
  author_name        TEXT NOT NULL,
  score              INTEGER NOT NULL DEFAULT 0,
  answer_count       INTEGER NOT NULL DEFAULT 0,
  views              INTEGER NOT NULL DEFAULT 0,
  accepted_answer_id INTEGER,
  closed             BOOLEAN NOT NULL DEFAULT false,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at          TIMESTAMPTZ,
  activity_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ${t.q} ADD COLUMN IF NOT EXISTS meta JSONB;
ALTER TABLE ${t.q} ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS ${t.q}_board_activity ON ${t.q} (board, activity_at DESC);
CREATE INDEX IF NOT EXISTS ${t.q}_tags ON ${t.q} USING GIN (tags);
CREATE INDEX IF NOT EXISTS ${t.q}_search ON ${t.q} USING GIN (to_tsvector('english', title || ' ' || body_text));
CREATE TABLE IF NOT EXISTS ${t.a} (
  id          SERIAL PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES ${t.q}(id) ON DELETE CASCADE,
  body        TEXT,
  body_text   TEXT NOT NULL DEFAULT '',
  author_id   TEXT NOT NULL,
  author_name TEXT NOT NULL,
  score       INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ${t.a}_question ON ${t.a} (question_id);
CREATE TABLE IF NOT EXISTS ${t.c} (
  id          SERIAL PRIMARY KEY,
  question_id INTEGER REFERENCES ${t.q}(id) ON DELETE CASCADE,
  answer_id   INTEGER REFERENCES ${t.a}(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  author_id   TEXT NOT NULL,
  author_name TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((question_id IS NULL) <> (answer_id IS NULL))
);
CREATE INDEX IF NOT EXISTS ${t.c}_question ON ${t.c} (question_id);
CREATE INDEX IF NOT EXISTS ${t.c}_answer ON ${t.c} (answer_id);
CREATE TABLE IF NOT EXISTS ${t.v} (
  kind    TEXT NOT NULL CHECK (kind IN ('question', 'answer')),
  post_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  value   SMALLINT NOT NULL CHECK (value IN (-1, 1)),
  PRIMARY KEY (kind, post_id, user_id)
);
CREATE TABLE IF NOT EXISTS ${t.w} (
  question_id INTEGER NOT NULL REFERENCES ${t.q}(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL,
  PRIMARY KEY (question_id, user_id)
);`;
}

/** Postgres store on a pg Pool (run qaSchemaSql on every start-up: it is idempotent and adds newer columns). settles: see the top of this file. */
export function pgQaStore(pool, { prefix = 'qa_', settles = null } = {}) {
  const t = tables(prefix);
  const LIST_COLS = `q.id, q.title, q.body_text, q.tags, q.author_id, q.author_name, q.created_at, q.activity_at,
    q.score, q.answer_count, q.views, q.accepted_answer_id, q.closed, q.archived_at, q.meta`;
  const item = (r, held) => ({
    id: r.id, title: r.title, excerpt: excerpt(r.body_text), tags: r.tags || [], authorId: r.author_id, authorName: r.author_name,
    createdAt: iso(r.created_at), activityAt: iso(r.activity_at), score: r.score, answerCount: r.answer_count, views: r.views,
    accepted: r.accepted_answer_id != null, closed: r.closed, archived: r.archived_at != null, meta: r.meta || null,
    waiting: r.accepted_answer_id == null && !r.closed && r.meta?.blocking === true && (r.answer_count === 0 || held.has(r.id)),
  });
  // SQL for each status; $s is replaced with the staleBefore parameter's number.
  const OPEN = 'q.accepted_answer_id IS NULL AND NOT q.closed';
  const STATUS_SQL = {
    open: OPEN,
    answered: 'q.accepted_answer_id IS NOT NULL',
    stale: `${OPEN} AND q.activity_at < $s::timestamptz`,
  };
  const BLOCKING = `q.meta @> '{"blocking": true}'::jsonb`;
  const waitingSql = (held) => `${OPEN} AND ${BLOCKING} AND (q.answer_count = 0${orHeld(held)})`;
  /** Ids of the waiting questions that do have answers. qid: only look at that one. */
  const heldIds = async (board, qid = null) => {
    if (!settles) return new Set();
    const { rows } = await pool.query(`SELECT a.id, a.body, a.body_text, a.author_id, a.author_name, a.created_at,
      q.id AS q_id, q.author_id AS q_author_id, q.author_name AS q_author_name, q.meta
      FROM ${t.a} a JOIN ${t.q} q ON q.id = a.question_id WHERE q.board = $1 AND ${OPEN} AND ${BLOCKING}${qid == null ? '' : ' AND q.id = $2'}`, qid == null ? [board] : [board, qid]);
    return unsettledIds(rows.map((r) => ({
      answer: { id: r.id, authorId: r.author_id, authorName: r.author_name, body: r.body, bodyText: r.body_text, createdAt: iso(r.created_at) },
      question: { id: r.q_id, authorId: r.q_author_id, authorName: r.q_author_name, meta: r.meta },
    })), settles);
  };
  const ARCHIVED_SQL = { hide: 'q.archived_at IS NULL', only: 'q.archived_at IS NOT NULL', include: null };
  const LIVE = 'q.archived_at IS NULL';
  const comment = (r) => ({ id: r.id, body: r.body, authorId: r.author_id, authorName: r.author_name, createdAt: iso(r.created_at) });
  const recountAnswers = (db, qid) => db.query(
    `UPDATE ${t.q} SET answer_count = (SELECT count(*) FROM ${t.a} WHERE question_id = $1) WHERE id = $1`, [qid]);
  // Counts are recounted inside a transaction that first locks the post's row, so two
  // writes landing together queue up instead of each recounting a stale picture.
  const tx = async (fn) => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      throw err;
    } finally { c.release(); }
  };

  return {
    async listQuestions(board, { sort = 'active', status = null, staleBefore = null, tags = [], q = '', limit = 20, offset = 0, authorId = null, archived = 'hide' } = {}) {
      const where = ['q.board = $1'];
      const args = [board];
      const archivedSql = Object.hasOwn(ARCHIVED_SQL, archived) ? ARCHIVED_SQL[archived] : ARCHIVED_SQL.hide;
      if (archivedSql) where.push(archivedSql);
      const held = await heldIds(board);
      if (status === 'waiting') where.push(waitingSql(held));
      else if (status && STATUS_SQL[status]) {
        if (status === 'stale') args.push(staleBefore || new Date(0).toISOString());
        where.push(STATUS_SQL[status].replace('$s', `$${args.length}`));
      }
      if (authorId != null) { args.push(String(authorId)); where.push(`q.author_id = $${args.length}`); }
      if (tags.length) { args.push(tags); where.push(`q.tags && $${args.length}::text[]`); } // any ticked tag, like every FilterMenu
      if (q) { args.push(q); where.push(`to_tsvector('english', q.title || ' ' || q.body_text) @@ websearch_to_tsquery('english', $${args.length})`); }
      if (sort === 'unanswered') where.push('q.answer_count = 0');
      const order = {
        newest: 'q.created_at DESC, q.id DESC',
        unanswered: 'q.created_at DESC, q.id DESC',
        votes: 'q.score DESC, q.id DESC',
        active: 'q.activity_at DESC, q.id DESC',
      }[sort] || 'q.activity_at DESC, q.id DESC';
      const sqlWhere = where.join(' AND ');
      const [{ rows }, { rows: [{ n }] }] = await Promise.all([
        pool.query(`SELECT ${LIST_COLS} FROM ${t.q} q WHERE ${sqlWhere} ORDER BY ${order} LIMIT $${args.length + 1} OFFSET $${args.length + 2}`, [...args, limit, offset]),
        pool.query(`SELECT count(*)::int AS n FROM ${t.q} q WHERE ${sqlWhere}`, args),
      ]);
      return { items: rows.map((r) => item(r, held)), total: n };
    },
    async counts(board, { staleBefore = null, authorId = null } = {}) {
      const held = await heldIds(board);
      const { rows: [r] } = await pool.query(
        `SELECT count(*) FILTER (WHERE ${LIVE} AND ${STATUS_SQL.open})::int AS open,
                count(*) FILTER (WHERE ${LIVE} AND ${STATUS_SQL.answered})::int AS answered,
                count(*) FILTER (WHERE ${LIVE} AND ${STATUS_SQL.stale.replace('$s', '$2')})::int AS stale,
                count(*) FILTER (WHERE ${LIVE} AND ${waitingSql(held)})::int AS waiting,
                count(*) FILTER (WHERE NOT (${LIVE}))::int AS archived,
                count(*) FILTER (WHERE ${LIVE} AND q.author_id = $3)::int AS mine
         FROM ${t.q} q WHERE q.board = $1`, [board, staleBefore || new Date(0).toISOString(), authorId == null ? null : String(authorId)]);
      if (authorId == null) delete r.mine;
      return r;
    },
    async tags(board) {
      const { rows } = await pool.query(
        `SELECT tag, count(*)::int AS count FROM ${t.q}, unnest(tags) AS tag WHERE board = $1 GROUP BY tag ORDER BY count DESC, tag`, [board]);
      return rows;
    },
    async getQuestion(board, id, userId) {
      const { rows: [r] } = await pool.query(`SELECT ${LIST_COLS}, q.body, q.edited_at FROM ${t.q} q WHERE q.id = $1 AND q.board = $2`, [id, board]);
      if (!r) return null;
      const uid = userId == null ? null : String(userId);
      const [answers, comments, votes] = await Promise.all([
        pool.query(`SELECT id, question_id, body, author_id, author_name, created_at, edited_at, score FROM ${t.a} WHERE question_id = $1`, [id]),
        pool.query(`SELECT c.id, c.question_id, c.answer_id, c.body, c.author_id, c.author_name, c.created_at FROM ${t.c} c
                    LEFT JOIN ${t.a} a ON a.id = c.answer_id
                    WHERE c.question_id = $1 OR a.question_id = $1 ORDER BY c.created_at, c.id`, [id]),
        uid == null ? { rows: [] } : pool.query(
          `SELECT kind, post_id, value FROM ${t.v} WHERE user_id = $2 AND (
             (kind = 'question' AND post_id = $1) OR
             (kind = 'answer' AND post_id IN (SELECT id FROM ${t.a} WHERE question_id = $1)))`, [id, uid]),
      ]);
      const vote = (kind, pid) => votes.rows.find((v) => v.kind === kind && v.post_id === pid)?.value || 0;
      const commentsFor = (key, pid) => comments.rows.filter((c) => c[key] === pid).map(comment);
      return {
        ...item(r, await heldIds(board, id)), body: r.body, editedAt: iso(r.edited_at), acceptedAnswerId: r.accepted_answer_id,
        myVote: vote('question', id), comments: commentsFor('question_id', id),
        answers: answers.rows.map((a) => ({
          id: a.id, questionId: a.question_id, body: a.body, authorId: a.author_id, authorName: a.author_name,
          createdAt: iso(a.created_at), editedAt: iso(a.edited_at), score: a.score, myVote: vote('answer', a.id),
          accepted: r.accepted_answer_id === a.id, comments: commentsFor('answer_id', a.id),
        })).sort(byAnswerOrder),
      };
    },
    async createQuestion(board, { title, body, bodyText, tags, meta = null, authorId, authorName }) {
      const { rows: [r] } = await pool.query(
        `INSERT INTO ${t.q} (board, title, body, body_text, tags, author_id, author_name, meta) VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8::jsonb) RETURNING id`,
        [board, title, body, bodyText, tags, String(authorId), authorName, meta ? JSON.stringify(meta) : null]);
      return r.id;
    },
    async updateQuestion(board, id, { edited, ...patch }) {
      const cols = { title: 'title', body: 'body', bodyText: 'body_text', tags: 'tags', closed: 'closed' };
      const sets = [];
      const args = [id, board];
      for (const [k, col] of Object.entries(cols)) {
        if (!(k in patch)) continue;
        args.push(patch[k]);
        sets.push(`${col} = $${args.length}${k === 'tags' ? '::text[]' : ''}`);
      }
      if (edited) sets.push('edited_at = now()', 'activity_at = now()');
      if (!sets.length) return;
      await pool.query(`UPDATE ${t.q} SET ${sets.join(', ')} WHERE id = $1 AND board = $2`, args);
    },
    async setArchived(board, ids, archived) {
      if (!ids.length) return [];
      // Only rows whose state changes, so an archived question keeps the time it was first archived.
      const { rows } = await pool.query(
        `UPDATE ${t.q} SET archived_at = ${archived ? 'now()' : 'NULL'}
         WHERE board = $1 AND id = ANY($2::int[]) AND archived_at IS ${archived ? 'NULL' : 'NOT NULL'} RETURNING id`, [board, ids]);
      return rows.map((r) => r.id).sort((a, b) => a - b);
    },
    async deleteQuestion(board, id) {
      const { rows } = await pool.query(`DELETE FROM ${t.q} WHERE id = $1 AND board = $2 RETURNING id`, [id, board]);
      if (!rows.length) return;
      // Answers, comments and views go by ON DELETE CASCADE; votes have no foreign key.
      await pool.query(`DELETE FROM ${t.v} WHERE (kind = 'question' AND post_id = $1)
        OR (kind = 'answer' AND post_id NOT IN (SELECT id FROM ${t.a}))`, [id]);
    },
    async addView(board, id, userId) {
      const { rowCount } = await pool.query(
        `INSERT INTO ${t.w} (question_id, user_id) SELECT id, $2 FROM ${t.q} WHERE id = $1 AND board = $3 ON CONFLICT DO NOTHING`,
        [id, String(userId), board]);
      if (rowCount) await pool.query(`UPDATE ${t.q} SET views = views + 1 WHERE id = $1`, [id]);
      return rowCount > 0;
    },
    async getAnswer(board, id) {
      const { rows: [r] } = await pool.query(
        `SELECT a.id, a.question_id, a.author_id FROM ${t.a} a JOIN ${t.q} q ON q.id = a.question_id WHERE a.id = $1 AND q.board = $2`, [id, board]);
      return r ? { id: r.id, questionId: r.question_id, authorId: r.author_id } : null;
    },
    async createAnswer(board, questionId, { body, bodyText, authorId, authorName }) {
      return tx(async (c) => {
        const { rows: [q] } = await c.query(`SELECT id FROM ${t.q} WHERE id = $1 AND board = $2 FOR UPDATE`, [questionId, board]);
        if (!q) return null;
        const { rows: [r] } = await c.query(
          `INSERT INTO ${t.a} (question_id, body, body_text, author_id, author_name) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [questionId, body, bodyText, String(authorId), authorName]);
        await c.query(`UPDATE ${t.q} SET activity_at = now() WHERE id = $1`, [questionId]);
        await recountAnswers(c, questionId);
        return r.id;
      });
    },
    async updateAnswer(board, id, { body, bodyText }) {
      const { rows: [r] } = await pool.query(
        `UPDATE ${t.a} a SET body = $3, body_text = $4, edited_at = now() FROM ${t.q} q
         WHERE a.id = $1 AND q.id = a.question_id AND q.board = $2 RETURNING a.question_id`, [id, board, body, bodyText]);
      if (r) await pool.query(`UPDATE ${t.q} SET activity_at = now() WHERE id = $1`, [r.question_id]);
    },
    async deleteAnswer(board, id) {
      await tx(async (c) => {
        const { rows: [q] } = await c.query(
          `SELECT q.id FROM ${t.q} q JOIN ${t.a} a ON a.question_id = q.id WHERE a.id = $1 AND q.board = $2 FOR UPDATE OF q`, [id, board]);
        if (!q) return;
        await c.query(`DELETE FROM ${t.a} WHERE id = $1`, [id]);
        await c.query(`DELETE FROM ${t.v} WHERE kind = 'answer' AND post_id = $1`, [id]);
        await c.query(`UPDATE ${t.q} SET accepted_answer_id = NULL WHERE id = $1 AND accepted_answer_id = $2`, [q.id, id]);
        await recountAnswers(c, q.id);
      });
    },
    async setAccepted(board, questionId, answerId) {
      await pool.query(`UPDATE ${t.q} SET accepted_answer_id = $3 WHERE id = $1 AND board = $2`, [questionId, board, answerId]);
    },
    async setVote(board, kind, id, userId, value) {
      const uid = String(userId);
      const table = kind === 'question' ? t.q : t.a;
      return tx(async (c) => {
        const { rows: [post] } = await c.query(`SELECT id FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
        if (!post) return 0;
        if (value === 0) {
          await c.query(`DELETE FROM ${t.v} WHERE kind = $1 AND post_id = $2 AND user_id = $3`, [kind, id, uid]);
        } else {
          await c.query(
            `INSERT INTO ${t.v} (kind, post_id, user_id, value) VALUES ($1, $2, $3, $4)
             ON CONFLICT (kind, post_id, user_id) DO UPDATE SET value = excluded.value`, [kind, id, uid, value]);
        }
        // Recount rather than add a delta, under the row lock: the score always equals the votes.
        const { rows: [r] } = await c.query(
          `UPDATE ${table} SET score = (SELECT coalesce(sum(value), 0)::int FROM ${t.v} WHERE kind = $1 AND post_id = $2)
           WHERE id = $2 RETURNING score`, [kind, id]);
        return r.score;
      });
    },
    async addComment(board, kind, postId, { body, authorId, authorName }) {
      const col = kind === 'question' ? 'question_id' : 'answer_id';
      const { rows: [r] } = await pool.query(
        `INSERT INTO ${t.c} (${col}, body, author_id, author_name) VALUES ($1, $2, $3, $4)
         RETURNING id, body, author_id, author_name, created_at`, [postId, body, String(authorId), authorName]);
      return comment(r);
    },
    async getComment(board, id) {
      const { rows: [r] } = await pool.query(
        `SELECT c.id, c.author_id FROM ${t.c} c LEFT JOIN ${t.a} a ON a.id = c.answer_id
         JOIN ${t.q} q ON q.id = coalesce(c.question_id, a.question_id) WHERE c.id = $1 AND q.board = $2`, [id, board]);
      return r ? { id: r.id, authorId: r.author_id } : null;
    },
    async deleteComment(board, id) { await pool.query(`DELETE FROM ${t.c} WHERE id = $1`, [id]); },
  };
}

// ---- SQLite (better-sqlite3) ----------------------------------------------------

/** SQLite SQL for the board's tables (idempotent). sqliteQaStore runs it for you. */
export function qaSqliteSchemaSql({ prefix = 'qa_' } = {}) {
  const t = tables(prefix);
  return `
CREATE TABLE IF NOT EXISTS ${t.q} (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  board              TEXT NOT NULL DEFAULT 'main',
  title              TEXT NOT NULL,
  body               TEXT,
  body_text          TEXT NOT NULL DEFAULT '',
  tags               TEXT NOT NULL DEFAULT '[]',
  author_id          TEXT NOT NULL,
  author_name        TEXT NOT NULL,
  score              INTEGER NOT NULL DEFAULT 0,
  answer_count       INTEGER NOT NULL DEFAULT 0,
  views              INTEGER NOT NULL DEFAULT 0,
  accepted_answer_id INTEGER,
  closed             INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  edited_at          TEXT,
  activity_at        TEXT NOT NULL,
  meta               TEXT,
  archived_at        TEXT
);
CREATE INDEX IF NOT EXISTS ${t.q}_board_activity ON ${t.q} (board, activity_at DESC);
CREATE TABLE IF NOT EXISTS ${t.a} (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES ${t.q}(id) ON DELETE CASCADE,
  body        TEXT,
  body_text   TEXT NOT NULL DEFAULT '',
  author_id   TEXT NOT NULL,
  author_name TEXT NOT NULL,
  score       INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  edited_at   TEXT
);
CREATE INDEX IF NOT EXISTS ${t.a}_question ON ${t.a} (question_id);
CREATE TABLE IF NOT EXISTS ${t.c} (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER REFERENCES ${t.q}(id) ON DELETE CASCADE,
  answer_id   INTEGER REFERENCES ${t.a}(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  author_id   TEXT NOT NULL,
  author_name TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  CHECK ((question_id IS NULL) <> (answer_id IS NULL))
);
CREATE INDEX IF NOT EXISTS ${t.c}_question ON ${t.c} (question_id);
CREATE INDEX IF NOT EXISTS ${t.c}_answer ON ${t.c} (answer_id);
CREATE TABLE IF NOT EXISTS ${t.v} (
  kind    TEXT NOT NULL CHECK (kind IN ('question', 'answer')),
  post_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  value   INTEGER NOT NULL CHECK (value IN (-1, 1)),
  PRIMARY KEY (kind, post_id, user_id)
);
CREATE TABLE IF NOT EXISTS ${t.w} (
  question_id INTEGER NOT NULL REFERENCES ${t.q}(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL,
  PRIMARY KEY (question_id, user_id)
);`;
}

/**
 * SQLite store on a better-sqlite3 Database (creates its tables on first use). Tags are a
 * JSON array; search matches every word anywhere in the title or body (no FTS needed at
 * board sizes). Turn on `PRAGMA foreign_keys = ON` so deletes cascade. settles: see the top of this file.
 */
export function sqliteQaStore(db, { prefix = 'qa_', now = () => new Date(), settles = null } = {}) {
  if (!db || typeof db.prepare !== 'function' || typeof db.transaction !== 'function') {
    throw new Error('sqliteQaStore needs a better-sqlite3 Database');
  }
  const t = tables(prefix);
  db.exec(qaSqliteSchemaSql({ prefix }));
  // Boards made before meta existed (Blocks < 0.96) get the column here.
  const cols = db.prepare(`PRAGMA table_info(${t.q})`).all().map((c) => c.name);
  if (!cols.includes('meta')) db.exec(`ALTER TABLE ${t.q} ADD COLUMN meta TEXT`);
  // And those made before archiving (Blocks < 0.141) get archived_at.
  if (!cols.includes('archived_at')) db.exec(`ALTER TABLE ${t.q} ADD COLUMN archived_at TEXT`);
  const stamp = () => now().toISOString();
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const LIST_COLS = `q.id, q.title, q.body_text, q.tags, q.author_id, q.author_name, q.created_at, q.activity_at,
    q.score, q.answer_count, q.views, q.accepted_answer_id, q.closed, q.archived_at, q.meta`;
  const parseMeta = (v) => { try { const m = v ? JSON.parse(v) : null; return m && typeof m === 'object' ? m : null; } catch { return null; } };
  const item = (r, held) => ({
    id: r.id, title: r.title, excerpt: excerpt(r.body_text), tags: JSON.parse(r.tags || '[]'), authorId: r.author_id, authorName: r.author_name,
    createdAt: r.created_at, activityAt: r.activity_at, score: r.score, answerCount: r.answer_count, views: r.views,
    accepted: r.accepted_answer_id != null, closed: Boolean(r.closed), archived: r.archived_at != null, meta: parseMeta(r.meta),
    waiting: r.accepted_answer_id == null && !r.closed && parseMeta(r.meta)?.blocking === true && (r.answer_count === 0 || held.has(r.id)),
  });
  // SQL for each status; the stale one takes staleBefore as its one parameter.
  const OPEN = 'q.accepted_answer_id IS NULL AND q.closed = 0';
  const STATUS_SQL = {
    open: OPEN,
    answered: 'q.accepted_answer_id IS NOT NULL',
    stale: `${OPEN} AND q.activity_at < ?`,
  };
  const BLOCKING = "json_extract(q.meta, '$.blocking') = 1";
  const waitingSql = (held) => `${OPEN} AND ${BLOCKING} AND (q.answer_count = 0${orHeld(held)})`;
  /** Ids of the waiting questions that do have answers. qid: only look at that one. */
  const heldIds = (board, qid = null) => {
    if (!settles) return new Set();
    const rows = all(`SELECT a.id, a.body, a.body_text, a.author_id, a.author_name, a.created_at,
      q.id AS q_id, q.author_id AS q_author_id, q.author_name AS q_author_name, q.meta
      FROM ${t.a} a JOIN ${t.q} q ON q.id = a.question_id WHERE q.board = ? AND ${OPEN} AND ${BLOCKING}${qid == null ? '' : ' AND q.id = ?'}`, ...(qid == null ? [board] : [board, qid]));
    return unsettledIds(rows.map((r) => ({
      answer: { id: r.id, authorId: r.author_id, authorName: r.author_name, body: r.body, bodyText: r.body_text, createdAt: r.created_at },
      question: { id: r.q_id, authorId: r.q_author_id, authorName: r.q_author_name, meta: parseMeta(r.meta) },
    })), settles);
  };
  const ARCHIVED_SQL = { hide: 'q.archived_at IS NULL', only: 'q.archived_at IS NOT NULL', include: null };
  const LIVE = 'q.archived_at IS NULL';
  const comment = (r) => ({ id: r.id, body: r.body, authorId: r.author_id, authorName: r.author_name, createdAt: r.created_at });
  const recountAnswers = (qid) => run(`UPDATE ${t.q} SET answer_count = (SELECT count(*) FROM ${t.a} WHERE question_id = ?) WHERE id = ?`, qid, qid);
  const answerOf = (board, id) => {
    const r = one(`SELECT a.id, a.question_id, a.author_id FROM ${t.a} a JOIN ${t.q} q ON q.id = a.question_id WHERE a.id = ? AND q.board = ?`, id, board);
    return r ? { id: r.id, questionId: r.question_id, authorId: r.author_id } : null;
  };
  const like = (w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

  return {
    async listQuestions(board, { sort = 'active', status = null, staleBefore = null, tags = [], q = '', limit = 20, offset = 0, authorId = null, archived = 'hide' } = {}) {
      const where = ['q.board = ?'];
      const args = [board];
      const archivedSql = Object.hasOwn(ARCHIVED_SQL, archived) ? ARCHIVED_SQL[archived] : ARCHIVED_SQL.hide;
      if (archivedSql) where.push(archivedSql);
      const held = heldIds(board);
      if (status === 'waiting') where.push(waitingSql(held));
      else if (status && STATUS_SQL[status]) {
        where.push(STATUS_SQL[status]);
        if (status === 'stale') args.push(staleBefore || new Date(0).toISOString());
      }
      if (authorId != null) { where.push('q.author_id = ?'); args.push(String(authorId)); }
      if (tags.length) {
        where.push(`EXISTS (SELECT 1 FROM json_each(q.tags) j WHERE j.value IN (${tags.map(() => '?').join(', ')}))`);
        args.push(...tags);
      }
      for (const w of String(q).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10)) {
        where.push(`lower(q.title || ' ' || q.body_text) LIKE ? ESCAPE '\\'`);
        args.push(like(w));
      }
      if (sort === 'unanswered') where.push('q.answer_count = 0');
      const order = {
        newest: 'q.created_at DESC, q.id DESC',
        unanswered: 'q.created_at DESC, q.id DESC',
        votes: 'q.score DESC, q.id DESC',
        active: 'q.activity_at DESC, q.id DESC',
      }[sort] || 'q.activity_at DESC, q.id DESC';
      const sqlWhere = where.join(' AND ');
      const rows = all(`SELECT ${LIST_COLS} FROM ${t.q} q WHERE ${sqlWhere} ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, limit, offset);
      const { n } = one(`SELECT count(*) AS n FROM ${t.q} q WHERE ${sqlWhere}`, ...args);
      return { items: rows.map((r) => item(r, held)), total: n };
    },
    async counts(board, { staleBefore = null, authorId = null } = {}) {
      const held = heldIds(board);
      const r = one(`SELECT coalesce(sum(CASE WHEN ${LIVE} AND ${STATUS_SQL.open} THEN 1 ELSE 0 END), 0) AS open,
        coalesce(sum(CASE WHEN ${LIVE} AND ${STATUS_SQL.answered} THEN 1 ELSE 0 END), 0) AS answered,
        coalesce(sum(CASE WHEN ${LIVE} AND ${STATUS_SQL.stale} THEN 1 ELSE 0 END), 0) AS stale,
        coalesce(sum(CASE WHEN ${LIVE} AND ${waitingSql(held)} THEN 1 ELSE 0 END), 0) AS waiting,
        coalesce(sum(CASE WHEN ${LIVE} THEN 0 ELSE 1 END), 0) AS archived,
        coalesce(sum(CASE WHEN ${LIVE} AND q.author_id = ? THEN 1 ELSE 0 END), 0) AS mine
        FROM ${t.q} q WHERE q.board = ?`, staleBefore || new Date(0).toISOString(), authorId == null ? null : String(authorId), board);
      const out = { open: r.open, answered: r.answered, stale: r.stale, waiting: r.waiting, archived: r.archived };
      if (authorId != null) out.mine = r.mine;
      return out;
    },
    async tags(board) {
      return all(`SELECT j.value AS tag, count(*) AS count FROM ${t.q} q, json_each(q.tags) j WHERE q.board = ?
        GROUP BY j.value ORDER BY count DESC, tag`, board);
    },
    async getQuestion(board, id, userId) {
      const r = one(`SELECT ${LIST_COLS}, q.body, q.edited_at FROM ${t.q} q WHERE q.id = ? AND q.board = ?`, id, board);
      if (!r) return null;
      const uid = userId == null ? null : String(userId);
      const answers = all(`SELECT id, question_id, body, author_id, author_name, created_at, edited_at, score FROM ${t.a} WHERE question_id = ?`, id);
      const comments = all(`SELECT c.id, c.question_id, c.answer_id, c.body, c.author_id, c.author_name, c.created_at FROM ${t.c} c
        LEFT JOIN ${t.a} a ON a.id = c.answer_id WHERE c.question_id = ? OR a.question_id = ? ORDER BY c.created_at, c.id`, id, id);
      const votes = uid == null ? [] : all(`SELECT kind, post_id, value FROM ${t.v} WHERE user_id = ? AND (
        (kind = 'question' AND post_id = ?) OR (kind = 'answer' AND post_id IN (SELECT id FROM ${t.a} WHERE question_id = ?)))`, uid, id, id);
      const vote = (kind, pid) => votes.find((v) => v.kind === kind && v.post_id === pid)?.value || 0;
      const commentsFor = (key, pid) => comments.filter((c) => c[key] === pid).map(comment);
      return {
        ...item(r, heldIds(board, id)), body: r.body, editedAt: r.edited_at, acceptedAnswerId: r.accepted_answer_id,
        myVote: vote('question', id), comments: commentsFor('question_id', id),
        answers: answers.map((a) => ({
          id: a.id, questionId: a.question_id, body: a.body, authorId: a.author_id, authorName: a.author_name,
          createdAt: a.created_at, editedAt: a.edited_at, score: a.score, myVote: vote('answer', a.id),
          accepted: r.accepted_answer_id === a.id, comments: commentsFor('answer_id', a.id),
        })).sort(byAnswerOrder),
      };
    },
    async createQuestion(board, { title, body, bodyText, tags, meta = null, authorId, authorName }) {
      const at = stamp();
      return Number(run(`INSERT INTO ${t.q} (board, title, body, body_text, tags, author_id, author_name, created_at, activity_at, meta)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, board, title, body, bodyText, JSON.stringify(tags), String(authorId), authorName, at, at,
        meta ? JSON.stringify(meta) : null).lastInsertRowid);
    },
    async updateQuestion(board, id, { edited, ...patch }) {
      const cols = { title: 'title', body: 'body', bodyText: 'body_text', tags: 'tags', closed: 'closed' };
      const sets = [];
      const args = [];
      for (const [k, col] of Object.entries(cols)) {
        if (!(k in patch)) continue;
        sets.push(`${col} = ?`);
        args.push(k === 'tags' ? JSON.stringify(patch[k]) : k === 'closed' ? (patch[k] ? 1 : 0) : patch[k]);
      }
      if (edited) { const at = stamp(); sets.push('edited_at = ?', 'activity_at = ?'); args.push(at, at); }
      if (!sets.length) return;
      run(`UPDATE ${t.q} SET ${sets.join(', ')} WHERE id = ? AND board = ?`, ...args, id, board);
    },
    async setArchived(board, ids, archived) {
      const at = stamp();
      return db.transaction(() => ids.filter((id) => run(
        `UPDATE ${t.q} SET archived_at = ? WHERE id = ? AND board = ? AND archived_at IS ${archived ? 'NULL' : 'NOT NULL'}`,
        archived ? at : null, id, board).changes > 0))().sort((a, b) => a - b);
    },
    async deleteQuestion(board, id) {
      db.transaction(() => {
        const answerIds = all(`SELECT a.id FROM ${t.a} a JOIN ${t.q} q ON q.id = a.question_id WHERE q.id = ? AND q.board = ?`, id, board).map((r) => r.id);
        if (!run(`DELETE FROM ${t.q} WHERE id = ? AND board = ?`, id, board).changes) return;
        // Votes have no foreign key; without foreign_keys ON, answers, comments and views go here too.
        run(`DELETE FROM ${t.v} WHERE kind = 'question' AND post_id = ?`, id);
        for (const aid of answerIds) {
          run(`DELETE FROM ${t.v} WHERE kind = 'answer' AND post_id = ?`, aid);
          run(`DELETE FROM ${t.c} WHERE answer_id = ?`, aid);
        }
        run(`DELETE FROM ${t.a} WHERE question_id = ?`, id);
        run(`DELETE FROM ${t.c} WHERE question_id = ?`, id);
        run(`DELETE FROM ${t.w} WHERE question_id = ?`, id);
      })();
    },
    async addView(board, id, userId) {
      return db.transaction(() => {
        if (!one(`SELECT id FROM ${t.q} WHERE id = ? AND board = ?`, id, board)) return false;
        if (!run(`INSERT OR IGNORE INTO ${t.w} (question_id, user_id) VALUES (?, ?)`, id, String(userId)).changes) return false;
        run(`UPDATE ${t.q} SET views = views + 1 WHERE id = ?`, id);
        return true;
      })();
    },
    async getAnswer(board, id) { return answerOf(board, id); },
    async createAnswer(board, questionId, { body, bodyText, authorId, authorName }) {
      return db.transaction(() => {
        if (!one(`SELECT id FROM ${t.q} WHERE id = ? AND board = ?`, questionId, board)) return null;
        const at = stamp();
        const id = Number(run(`INSERT INTO ${t.a} (question_id, body, body_text, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
          questionId, body, bodyText, String(authorId), authorName, at).lastInsertRowid);
        run(`UPDATE ${t.q} SET activity_at = ? WHERE id = ?`, at, questionId);
        recountAnswers(questionId);
        return id;
      })();
    },
    async updateAnswer(board, id, { body, bodyText }) {
      const a = answerOf(board, id);
      if (!a) return;
      const at = stamp();
      db.transaction(() => {
        run(`UPDATE ${t.a} SET body = ?, body_text = ?, edited_at = ? WHERE id = ?`, body, bodyText, at, id);
        run(`UPDATE ${t.q} SET activity_at = ? WHERE id = ?`, at, a.questionId);
      })();
    },
    async deleteAnswer(board, id) {
      const a = answerOf(board, id);
      if (!a) return;
      db.transaction(() => {
        run(`DELETE FROM ${t.c} WHERE answer_id = ?`, id);
        run(`DELETE FROM ${t.a} WHERE id = ?`, id);
        run(`DELETE FROM ${t.v} WHERE kind = 'answer' AND post_id = ?`, id);
        run(`UPDATE ${t.q} SET accepted_answer_id = NULL WHERE id = ? AND accepted_answer_id = ?`, a.questionId, id);
        recountAnswers(a.questionId);
      })();
    },
    async setAccepted(board, questionId, answerId) {
      run(`UPDATE ${t.q} SET accepted_answer_id = ? WHERE id = ? AND board = ?`, answerId, questionId, board);
    },
    async setVote(board, kind, id, userId, value) {
      const table = kind === 'question' ? t.q : t.a;
      return db.transaction(() => {
        if (!one(`SELECT id FROM ${table} WHERE id = ?`, id)) return 0;
        if (value === 0) run(`DELETE FROM ${t.v} WHERE kind = ? AND post_id = ? AND user_id = ?`, kind, id, String(userId));
        else {
          run(`INSERT INTO ${t.v} (kind, post_id, user_id, value) VALUES (?, ?, ?, ?)
            ON CONFLICT (kind, post_id, user_id) DO UPDATE SET value = excluded.value`, kind, id, String(userId), value);
        }
        const { s } = one(`SELECT coalesce(sum(value), 0) AS s FROM ${t.v} WHERE kind = ? AND post_id = ?`, kind, id);
        run(`UPDATE ${table} SET score = ? WHERE id = ?`, s, id);
        return s;
      })();
    },
    async addComment(board, kind, postId, { body, authorId, authorName }) {
      const col = kind === 'question' ? 'question_id' : 'answer_id';
      const at = stamp();
      const id = Number(run(`INSERT INTO ${t.c} (${col}, body, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)`,
        postId, body, String(authorId), authorName, at).lastInsertRowid);
      return { id, body, authorId: String(authorId), authorName, createdAt: at };
    },
    async getComment(board, id) {
      const r = one(`SELECT c.id, c.author_id FROM ${t.c} c LEFT JOIN ${t.a} a ON a.id = c.answer_id
        JOIN ${t.q} q ON q.id = coalesce(c.question_id, a.question_id) WHERE c.id = ? AND q.board = ?`, id, board);
      return r ? { id: r.id, authorId: r.author_id } : null;
    },
    async deleteComment(board, id) { run(`DELETE FROM ${t.c} WHERE id = ?`, id); },
  };
}
