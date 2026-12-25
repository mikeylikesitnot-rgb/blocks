/*
 * GET /api/health for a deploy script and an uptime monitor (BLK-104).
 *
 *   import { healthRouter } from '@mn/blocks/server/health';
 *   app.use('/api/health', healthRouter({ info: { commit, builtAt }, checks: { database: () => pool.query('SELECT 1') },
 *     jobs: [sweep, digest], details: (req) => req.user?.role === 'admin' }));
 *
 *   -> 200 { ok: true, commit, builtAt, checks: { database: 'ok' } }
 *   -> 503 when a check throws or takes longer than timeoutMs
 *
 * - The answer is public, so it says which check failed and not why. `details(req)` true adds each check's
 *   time and error, and the jobs' status.
 * - A check is a function that throws when something is wrong; { run, critical: false } is reported and never a 503
 *   (a mail server that is down is no reason to roll a deploy back). Jobs never turn it into a 503 either.
 * - Answers are shared for cacheMs, so a busy monitor or a stranger can't hammer the database with it.
 * Needs express.
 */
import express from 'express';

const within = (work, ms) => {
  let timer;
  return Promise.race([
    Promise.resolve().then(work),
    new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${ms} ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
};

/**
 * @param {{checks?: Record<string, (() => any) | {run: () => any, critical?: boolean}>, info?: Record<string, any>, jobs?: any[], details?: (req: any) => any, timeoutMs?: number, cacheMs?: number, now?: () => number}} [options]
 */
export function healthRouter({ checks = {}, info = {}, jobs = [], details = null, timeoutMs = 5000, cacheMs = 2000, now = () => Date.now() } = {}) {
  let last = null;
  let running = null;

  async function look() {
    const results = {};
    await Promise.all(Object.entries(checks).map(async ([name, check]) => {
      const run = typeof check === 'function' ? check : check.run;
      const critical = typeof check === 'function' || check.critical !== false;
      const t0 = now();
      try {
        await within(run, timeoutMs);
        results[name] = { ok: true, critical, ms: now() - t0 };
      } catch (err) {
        results[name] = { ok: false, critical, ms: now() - t0, error: String(err?.message || err).slice(0, 300) };
      }
    }));
    last = { at: now(), ok: Object.values(results).every((r) => r.ok || !r.critical), results };
    return last;
  }

  const router = express.Router();
  router.get('/', async (req, res) => {
    let report = last;
    if (!report || now() - report.at >= cacheMs) {
      running ??= look().finally(() => { running = null; });
      report = await running;
    }
    let full = false;
    try { full = Boolean(details && await details(req)); } catch { /* not allowed to see more */ }
    const names = Object.keys(checks);
    res.set('Cache-Control', 'no-store').status(report.ok ? 200 : 503).json({
      ...info,
      ok: report.ok,
      ...(names.length ? { checks: Object.fromEntries(names.map((n) => [n, full ? report.results[n] : report.results[n].ok ? 'ok' : 'failed'])) } : {}),
      ...(full && jobs.length ? { jobs: jobs.map((j) => j.status()) } : {}),
    });
  });
  return router;
}
