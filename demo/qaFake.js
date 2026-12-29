/*
 * A browser-only stand-in for qaRouter, on memoryQaStore, so the demo (and the UI
 * tests) run with no server. It follows the router's main rules loosely; the real
 * rules and their tests live in server/qa.js.
 */
import { memoryQaStore } from '../server/qaStores.js';
import { htmlToText } from '../src/editor/value.js';
import { normalizeTag } from '../src/qa/tags.js';

const err = (status, message, errors) => Object.assign(new Error(message), { status, errors: errors || null });

export function fakeQaClient({ store = memoryQaStore(), getViewer = () => null, delay = 0 } = {}) {
  const board = 'main';
  const staleBefore = () => new Date(Date.now() - 7 * 86400000).toISOString();
  const wait = () => (delay ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  const me = () => getViewer();
  const need = () => me() || (() => { throw err(401, 'Sign in first'); })();
  const full = async (id) => {
    const v = me();
    const q = await store.getQuestion(board, id, v?.id ?? null);
    if (!q) throw err(404, 'That question is gone');
    return { ...q, viewer: v };
  };
  const checkQ = ({ title = '', body = '', tags = [] }) => {
    const errors = {};
    if (title.trim().length < 15) errors.title = 'Make the title at least 15 characters';
    if (htmlToText(body).length < 20) errors.body = 'Write at least 20 characters';
    const clean = [...new Set(tags.map(normalizeTag).filter(Boolean))];
    if (!clean.length) errors.tags = 'Add at least one tag';
    if (Object.keys(errors).length) throw err(400, 'Check the highlighted fields', errors);
    return { title: title.trim(), body, bodyText: htmlToText(body), tags: clean };
  };

  return {
    store,
    async list({ sort = 'active', status = null, tags = [], q = '', page = 1 } = {}) {
      await wait();
      // Same rule as qaRouter: mine is an author filter, empty when signed out.
      const viewer = me();
      if (status === 'mine' && !viewer) return { items: [], total: 0, page, pageSize: 20, viewer };
      const mine = status === 'mine';
      const archived = status === 'archived' ? 'only' : q ? 'include' : 'hide';
      const { items, total } = await store.listQuestions(board, { sort, status: mine || status === 'archived' ? null : status, authorId: mine ? viewer.id : null, staleBefore: staleBefore(), tags, q, limit: 20, offset: (page - 1) * 20, archived });
      return { items, total, page, pageSize: 20, viewer: me() };
    },
    async tags() { return store.tags(board); },
    async counts() { return store.counts(board, { staleBefore: staleBefore(), authorId: me()?.id ?? null }); },
    async me() { return { viewer: me() }; },
    async get(id) {
      await wait();
      const v = me();
      const q = await full(id);
      if (v && v.id !== q.authorId) await store.addView(board, id, v.id);
      return full(id);
    },
    async ask(data) {
      const v = need();
      const id = await store.createQuestion(board, { ...checkQ(data), meta: data.meta || null, authorId: v.id, authorName: v.name });
      return full(id);
    },
    async archive(ids, archived = true) {
      if (!need().moderator) throw err(403, 'Only a moderator can archive questions');
      await wait();
      return { ids: await store.setArchived(board, ids, archived), archived };
    },
    async archiveAnswered() {
      if (!need().moderator) throw err(403, 'Only a moderator can archive questions');
      const { items } = await store.listQuestions(board, { status: 'answered', limit: 500 });
      return { ids: await store.setArchived(board, items.map((i) => i.id), true), archived: true };
    },
    async update(id, patch) {
      need();
      const { archived, ...rest } = patch;
      if (archived !== undefined) {
        await store.setArchived(board, [id], archived);
        if (!Object.keys(rest).length) return full(id);
      }
      patch = rest;
      const out = { ...patch };
      if ('title' in patch || 'body' in patch || 'tags' in patch) Object.assign(out, checkQ({ ...(await full(id)), ...patch }), { edited: true });
      await store.updateQuestion(board, id, out);
      return full(id);
    },
    async remove(id) { need(); await store.deleteQuestion(board, id); return { ok: true }; },
    async answer(qid, body) {
      const v = need();
      if (htmlToText(body).length < 10) throw err(400, 'Check your answer', { body: 'Write at least 10 characters' });
      await store.createAnswer(board, qid, { body, bodyText: htmlToText(body), authorId: v.id, authorName: v.name });
      return full(qid);
    },
    async updateAnswer(id, body) {
      need();
      const a = await store.getAnswer(board, id);
      await store.updateAnswer(board, id, { body, bodyText: htmlToText(body) });
      return full(a.questionId);
    },
    async removeAnswer(id) {
      need();
      const a = await store.getAnswer(board, id);
      await store.deleteAnswer(board, id);
      return full(a.questionId);
    },
    async accept(qid, answerId) { need(); await store.setAccepted(board, qid, answerId); return full(qid); },
    async vote(kind, id, value) {
      const v = need();
      return { score: await store.setVote(board, kind, id, v.id, value), myVote: value };
    },
    async comment(kind, id, body) {
      const v = need();
      return store.addComment(board, kind, id, { body, authorId: v.id, authorName: v.name });
    },
    async removeComment(id) { need(); await store.deleteComment(board, id); return { ok: true }; },
  };
}

/** An agent's blocking question (qaRouter allowMeta boards), for the status tabs and the meta strip. */
export async function seedAgentQa(store, clock) {
  clock?.set(new Date(Date.now() - 12 * 60000));
  const body = '<p>The PH-330 change is on the VM, but labadmin has to restart first. <code>sudo</code> asks for a password, so I can’t restart it.</p>';
  const id = await store.createQuestion('main', {
    title: 'labadmin restart needs sudo on the docker VM', body, bodyText: htmlToText(body), tags: ['docker-vm', 'sudo'],
    meta: { askedBy: 'agent', project: 'projecthub', machine: 'mini24', story: 'PH-330', sessionUrl: 'https://example.com/session', blocking: true },
    authorId: 'agent', authorName: 'Claude · projecthub · mini24',
  });
  clock?.release();
  return id;
}

/** A clock the demo store reads, so seeded posts get spread-out times. */
export function demoClock() {
  let fixed = null;
  return { now: () => fixed || new Date(), set: (d) => { fixed = d; }, release: () => { fixed = null; } };
}

/** A few believable questions for the demo. Pass the store's demoClock to spread their times. */
export async function seedQa(store, clock) {
  const start = Date.now() - 9 * 86400000;
  let step = 0;
  const tick = () => clock?.set(new Date(start + (step++) * 7 * 3600000));
  const orig = store;
  const q = (title, body, tags, authorId, authorName) => { tick(); return orig.createQuestion('main', { title, body, bodyText: htmlToText(body), tags, authorId, authorName }); };
  const a = (qid, body, authorId, authorName) => { tick(); return orig.createAnswer('main', qid, { body, bodyText: htmlToText(body), authorId, authorName }); };
  const q1 = await q('How do I export last month’s trips to a spreadsheet?',
    '<p>I need every trip from October with the guest, car and total so I can send it to my accountant. Is there a CSV export, or do I copy the table?</p>',
    ['export', 'reports'], 'u2', 'Ben Carter');
  const a1 = await a(q1, '<p>Open <strong>Trips</strong>, set the date filter to October, then use <code>Export → CSV</code> at the top right. It keeps your filters.</p>', 'u3', 'Chris Wu');
  await a(q1, '<p>If you need it every month, the Reports page can email it to you on the 1st.</p>', 'u1', 'Ana Lopez');
  await orig.setAccepted('main', q1, a1);
  await orig.setVote('main', 'question', q1, 'u1', 1);
  await orig.setVote('main', 'question', q1, 'u3', 1);
  await orig.setVote('main', 'answer', a1, 'u1', 1);
  await orig.setVote('main', 'answer', a1, 'u2', 1);
  tick();
  await orig.addComment('main', 'answer', a1, { body: 'That worked, thanks. The CSV opens fine in Excel.', authorId: 'u2', authorName: 'Ben Carter' });

  const q2 = await q('Sign-in code email takes ten minutes to arrive',
    '<p>When I choose <em>Email me a code</em>, the email shows up long after the code has expired. Password sign-in works. Is this on our side?</p>',
    ['sign-in', 'email'], 'u1', 'Ana Lopez');
  tick();
  await orig.addComment('main', 'question', q2, { body: 'Which email provider are you on? Outlook delays some senders.', authorId: 'u3', authorName: 'Chris Wu' });
  await orig.setVote('main', 'question', q2, 'u2', 1);

  const q3 = await q('Can two people edit the same car listing at once?',
    '<p>My partner and I both had the Edit Vehicle page open and one of our price changes disappeared. What happens when two people save?</p>',
    ['listings', 'autosave'], 'u3', 'Chris Wu');
  await a(q3, '<p>Each field saves on its own, so you only overwrite each other when you change the <em>same</em> field. The last save wins for that field.</p>', 'u1', 'Ana Lopez');

  await q('What does the red number next to Leads mean?',
    '<p>The sidebar shows a red <strong>3</strong> beside Leads. Hovering says “waiting over 2 hours”. Does it go away once I open them?</p>',
    ['leads', 'sidebar'], 'u2', 'Ben Carter');
  clock?.release();
  return { q1, q2, q3 };
}

/** A long, typed-out question and answer (plain lines in <p> with <br>s, as an AI or a session writes them), for formatPosts and collapseAnswered. */
export const LONG_QUESTION = '<p>I need to change the clock spring on the steering wheel of my car.</p>'
  + '<p>Vehicle: 2014 Volvo XC90<br>Mileage: 118,000</p>'
  + '<p>What a good answer must cover:<br>- Step-by-step removal and replacement<br>- Airbag safety, such as how long to wait after the battery is off<br>- Any tools or parts needed<br>- Whether a reset is needed afterwards</p>'
  + '<p>Symptoms and what was tried: not given yet.</p>'
  + '<p>1. Do you have a specific problem, like an airbag light?<br>airbag light</p>'
  + '<p>2. Does the car have steering wheel paddles?<br>No.</p>'
  + '<p>is the battery already disconnected?<br>Yes</p>';
export const LONG_ANSWER = '<p>Short answer: order the part by VIN, leave the battery off for 10 minutes, and never turn the wheel once the clock spring is out.</p>'
  + '<p>Part number: give a parts counter the VIN. Don\'t buy by model year alone.</p>'
  + '<p>Safety:<br>- Leave the battery off at least 10 minutes.<br>- **Never** work with the airbag facing you.</p>'
  + '<p>Steps (typical for this platform):<br>1. Put the wheels straight ahead and lock the column.<br>2. Remove the driver airbag.<br>- Release the clips through the holes in the wheel\'s back.<br>- Unplug the airbag connector.<br>3. Unplug the wheel switch connectors.</p>'
  + '<p>4. Read the codes with:</p><pre><code>- not a list: `scan`</code></pre><p>5. Clear them and check the light.</p>';

export async function seedLongQa(store) {
  const id = await store.createQuestion('main', {
    title: 'How do I replace the clock spring on a 2014 Volvo XC90?', body: LONG_QUESTION, bodyText: 'I need to change the clock spring on the steering wheel of my car.',
    tags: ['volvo', 'airbag'], authorId: 'u1', authorName: 'Ana Lopez',
  });
  await store.createAnswer('main', id, { body: LONG_ANSWER, bodyText: 'Order the part by VIN.', authorId: 'claude', authorName: 'Claude' });
  return id;
}
