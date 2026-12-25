/*
 * Timed jobs inside the app's own process (BLK-104): one way to run something every few minutes or once
 * a day, instead of a setInterval per file.
 *
 *   import { createBeat, pgClaims, claimSchemaSql } from '@mn/blocks/server/jobs';
 *   const sweep = createBeat({ name: 'follow-ups', every: 5 * 60_000, run: sweepFollowUps }).start();
 *   await pool.query(claimSchemaSql());
 *   const digest = createBeat({ name: 'digest', at: '07:00', timeZone: 'America/Chicago', claims: pgClaims(pool), run: sendDigest }).start();
 *   app.use('/api/health', healthRouter({ jobs: [sweep, digest], … }));      // @mn/blocks/server/health
 *
 * - A run never overlaps itself: a beat that comes while the last run is still going is skipped.
 * - A run that throws is logged and kept in status(); the next beat still comes.
 * - `at`: once a day, from that time to `lateMinutes` after (a restart at 7:10 still sends the 7:00 one, a
 *   restart in the evening doesn't). The day is claimed in the database before the run, so a restart or a
 *   second process can't do it twice. A run that throws gives the day back, up to `maxTries` times.
 *   If the process dies in the middle of a run, that day is not tried again.
 * - Interval jobs are per process: two copies of the app each run them.
 * No dependencies. For queues, retries across machines or long work, use a real queue (pg-boss).
 */
import { ident, pgRunner, sqliteRunner } from './sqlKit.js';

const MAX_TIMER = 24 * 86_400_000;
const AT = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The calendar day, minutes since midnight and weekday (0 = Sunday) in a time zone. */
export function localTime(ms, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  return { day, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: new Date(`${day}T00:00:00Z`).getUTCDay() };
}
const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * @param {{name?: string, run?: (ctx: {name: string, day: string | null, signal: AbortSignal}) => any, every?: number, at?: string | null, timeZone?: string, lateMinutes?: number, days?: number[] | null, claims?: any, maxTries?: number, timeoutMs?: number, runAtStart?: boolean, onError?: (err: any, status: any) => any, now?: () => number, logger?: any}} [options]
 */
export function createBeat({
  name = 'job', run, every = 60_000, at = null, timeZone, lateMinutes = 240, days = null, claims = null,
  maxTries = 3, timeoutMs = 0, runAtStart = false, onError = null, now = () => Date.now(), logger = console,
} = {}) {
  if (typeof run !== 'function') throw new Error(`createBeat(${name}): run is required`);
  if (!(every > 0)) throw new Error(`createBeat(${name}): every is milliseconds, more than 0`);
  if (every > MAX_TIMER || timeoutMs > MAX_TIMER) throw new Error(`createBeat(${name}): at most 24 days; Node runs a longer timer nonstop. Use at with days instead`);
  if (at != null && !AT.test(at)) throw new Error(`createBeat(${name}): at is "HH:MM", 24-hour`);
  if (at != null) localTime(0, timeZone); // a wrong time zone throws here, not at 7 in the morning
  const due = at == null ? null : Number(at.slice(0, 2)) * 60 + Number(at.slice(3));
  const book = at == null ? null : claims || memoryClaims();

  const s = { running: false, runs: 0, failures: 0, lastStart: null, lastEnd: null, lastOk: null, lastError: null };
  const tries = { day: null, n: 0 };
  let timer = null;
  let current = null;

  /** The day this beat should run for, or why not. */
  function dayDue() {
    const t = localTime(now(), timeZone);
    let late = t.minutes - due;
    let { day, weekday } = t;
    // Just after midnight, a late evening job still belongs to yesterday.
    if (late < 0) { late += 1440; day = dayBefore(day); weekday = (weekday + 6) % 7; }
    if (late > lateMinutes) return { why: 'not_yet' };
    if (days && !days.includes(weekday)) return { why: 'not_today' };
    if (tries.day === day && tries.n >= maxTries) return { why: 'gave_up' };
    return { day };
  }

  async function go(day) {
    s.running = true;
    s.lastStart = now();
    const abort = new AbortController();
    const limit = timeoutMs > 0 ? setTimeout(() => abort.abort(new Error(`${name} took longer than ${timeoutMs} ms`)), timeoutMs) : null;
    try {
      const result = await run({ name, day, signal: abort.signal });
      s.lastOk = now();
      s.lastError = null;
      return { ran: true, ok: true, result };
    } catch (err) {
      s.failures++;
      s.lastError = String(err?.message || err).slice(0, 500);
      logger.error?.(`[${name}] ${s.lastError}`);
      try { await onError?.(err, status()); } catch { /* a broken reporter must not stop the job */ }
      return { ran: true, ok: false, error: s.lastError };
    } finally {
      clearTimeout(limit);
      s.runs++;
      s.lastEnd = now();
      s.running = false;
    }
  }

  async function beat() {
    if (at == null) return go(null);
    const { day, why } = dayDue();
    if (!day) return { ran: false, why };
    if (!(await book.claim(name, day))) return { ran: false, why: 'done_today' };
    const out = await go(day);
    if (!out.ok) {
      if (tries.day !== day) { tries.day = day; tries.n = 0; }
      tries.n++;
      if (tries.n < maxTries) await book.release(name, day);
      else logger.error?.(`[${name}] gave up for ${day} after ${tries.n} ${tries.n === 1 ? 'try' : 'tries'}`);
    }
    return out;
  }

  const once = (fn) => {
    if (current) return Promise.resolve({ ran: false, why: 'running' });
    current = fn().catch((err) => {
      // Only the claim itself can land here (the database is away): the next beat tries again.
      s.lastError = String(err?.message || err).slice(0, 500);
      logger.error?.(`[${name}] ${s.lastError}`);
      return { ran: false, why: 'error', error: s.lastError };
    }).finally(() => { current = null; });
    return current;
  };

  function status() {
    return { name, every, at, started: Boolean(timer), ...s };
  }

  const api = {
    /** One beat now: runs if it is due. -> {ran, ok, result} or {ran: false, why}. */
    tick: () => once(beat),
    /** Runs now whatever the time, without using up today's run. Still never overlaps. */
    runNow: () => once(() => go(null)),
    status,
    start() {
      if (timer) return api;
      timer = setInterval(() => { api.tick(); }, every);
      timer.unref?.();
      if (runAtStart || at != null) api.tick();
      return api;
    },
    /** Stops the beat; resolves when a run in progress has finished. */
    async stop() { clearInterval(timer); timer = null; await current; },
  };
  return api;
}

// ---- claims: claim(name, day) -> true for the one that got it, release(name, day) ---------

/** CREATE TABLE for Postgres and SQLite. Idempotent. */
export function claimSchemaSql({ table = 'job_days' } = {}) {
  return `
CREATE TABLE IF NOT EXISTS ${ident(table)} (
  name TEXT NOT NULL,
  day TEXT NOT NULL,
  claimed_at BIGINT NOT NULL,
  PRIMARY KEY (name, day)
);
`;
}

function sqlClaims(q, { table = 'job_days' } = {}) {
  const t = ident(table);
  return {
    async claim(name, day) {
      const got = await q(`INSERT INTO ${t} (name, day, claimed_at) VALUES ($1, $2, $3) ON CONFLICT (name, day) DO NOTHING RETURNING name`, [name, day, Date.now()]);
      if (got.length) await q(`DELETE FROM ${t} WHERE name = $1 AND claimed_at < $2`, [name, Date.now() - 90 * 86_400_000]);
      return got.length === 1;
    },
    async release(name, day) { await q(`DELETE FROM ${t} WHERE name = $1 AND day = $2`, [name, day]); },
  };
}

/** Postgres claims on a pg Pool. Create the table first with claimSchemaSql(). */
export const pgClaims = (pool, options) => sqlClaims(pgRunner(pool), options);

/** SQLite claims on a better-sqlite3 Database; makes its table. */
export function sqliteClaims(db, options) {
  db.exec(claimSchemaSql(options));
  return sqlClaims(sqliteRunner(db), options);
}

/** In-memory claims: forgotten on a restart, so a restart inside the window runs the job again. */
export function memoryClaims() {
  const got = new Set();
  return {
    async claim(name, day) { const k = `${name} ${day}`; if (got.has(k)) return false; got.add(k); return true; },
    async release(name, day) { got.delete(`${name} ${day}`); },
  };
}
