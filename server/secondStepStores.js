/*
 * Where the second step keeps its data (createAuth's secondStep.store). Every method takes the user's id.
 *   get(user)                              -> { secret, lastStep } ; secret null = off
 *   turnOn(user, { secret, step, was })    -> true, or false when the stored secret is no longer `was`
 *   turnOff(user)
 *   spendStep(user, step)                  -> true once: the step must be newer than the last one accepted
 *   addTry(user, place, at) -> id ; tries(user, place, since) -> [at] ; dropTry(id) ; clearTries(user, place?)
 *   setRecovery(user, codes) ; recovery(user) -> [{ id, code }] unused ; spendRecovery(id) -> true once
 *   addDevice(user, hash, expiresAt) ; devices(user, now) -> [hash] ; forgetDevices(user)
 */
import { randomUUID } from 'node:crypto';
import { ident, pgRunner, sqliteRunner } from './sqlKit.js';

const DAY = 24 * 60 * 60 * 1000;

/** CREATE TABLE for Postgres and SQLite. Idempotent. Tables are <prefix>codes, tries, recovery and devices. */
export function secondStepSchemaSql({ prefix = 'second_step_' } = {}) {
  const p = ident(prefix);
  return `
CREATE TABLE IF NOT EXISTS ${p}codes (
  user_id TEXT PRIMARY KEY,
  secret TEXT,
  last_step BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ${p}tries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  place TEXT NOT NULL,
  at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_${p}tries_user ON ${p}tries (user_id, place);
CREATE TABLE IF NOT EXISTS ${p}recovery (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code TEXT NOT NULL,
  used_at BIGINT
);
CREATE INDEX IF NOT EXISTS ix_${p}recovery_user ON ${p}recovery (user_id);
CREATE TABLE IF NOT EXISTS ${p}devices (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_${p}devices_user ON ${p}devices (user_id);
`;
}

function sqlSecondStepStore(q, { prefix = 'second_step_' } = {}) {
  const p = ident(prefix);
  const uid = (u) => String(u);
  return {
    async get(u) {
      const [r] = await q(`SELECT secret, last_step FROM ${p}codes WHERE user_id = $1`, [uid(u)]);
      return { secret: r?.secret ?? null, lastStep: Number(r?.last_step ?? 0) };
    },
    async turnOn(u, { secret, step, was }) {
      const rows = await q(
        `INSERT INTO ${p}codes (user_id, secret, last_step) VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE SET secret = excluded.secret, last_step = excluded.last_step
         WHERE COALESCE(${p}codes.secret, '') = $4 RETURNING user_id`, [uid(u), secret, step, was ?? '']);
      return rows.length === 1;
    },
    // The row stays, with no secret: turnOn compares against it.
    async turnOff(u) { await q(`UPDATE ${p}codes SET secret = NULL, last_step = 0 WHERE user_id = $1`, [uid(u)]); },
    async spendStep(u, step) {
      return (await q(`UPDATE ${p}codes SET last_step = $2 WHERE user_id = $1 AND last_step < $2 RETURNING user_id`, [uid(u), step])).length === 1;
    },
    async addTry(u, place, at) {
      const id = randomUUID();
      await q(`DELETE FROM ${p}tries WHERE at < $1`, [at - DAY]);
      await q(`INSERT INTO ${p}tries (id, user_id, place, at) VALUES ($1, $2, $3, $4)`, [id, uid(u), place, at]);
      return id;
    },
    async tries(u, place, since) { return (await q(`SELECT at FROM ${p}tries WHERE user_id = $1 AND place = $2 AND at > $3`, [uid(u), place, since])).map((r) => Number(r.at)); },
    async dropTry(id) { await q(`DELETE FROM ${p}tries WHERE id = $1`, [id]); },
    async clearTries(u, place) {
      if (place) await q(`DELETE FROM ${p}tries WHERE user_id = $1 AND place = $2`, [uid(u), place]);
      else await q(`DELETE FROM ${p}tries WHERE user_id = $1`, [uid(u)]);
    },
    async setRecovery(u, codes) {
      await q(`DELETE FROM ${p}recovery WHERE user_id = $1`, [uid(u)]);
      for (const code of codes) await q(`INSERT INTO ${p}recovery (id, user_id, code) VALUES ($1, $2, $3)`, [randomUUID(), uid(u), code]);
    },
    async recovery(u) { return q(`SELECT id, code FROM ${p}recovery WHERE user_id = $1 AND used_at IS NULL`, [uid(u)]); },
    async spendRecovery(id) { return (await q(`UPDATE ${p}recovery SET used_at = $2 WHERE id = $1 AND used_at IS NULL RETURNING id`, [id, Date.now()])).length === 1; },
    async addDevice(u, hash, expiresAt) {
      await q(`DELETE FROM ${p}devices WHERE expires_at < $1`, [Date.now()]);
      await q(`INSERT INTO ${p}devices (hash, user_id, expires_at) VALUES ($1, $2, $3)`, [hash, uid(u), expiresAt]);
    },
    async devices(u, now) { return (await q(`SELECT hash FROM ${p}devices WHERE user_id = $1 AND expires_at > $2`, [uid(u), now])).map((r) => r.hash); },
    async forgetDevices(u) { await q(`DELETE FROM ${p}devices WHERE user_id = $1`, [uid(u)]); },
  };
}

/** Postgres store on a pg Pool. Create the tables first with secondStepSchemaSql(). */
export const pgSecondStepStore = (pool, options) => sqlSecondStepStore(pgRunner(pool), options);

/** SQLite store on a better-sqlite3 Database; makes its tables. */
export function sqliteSecondStepStore(db, options) {
  db.exec(secondStepSchemaSql(options));
  return sqlSecondStepStore(sqliteRunner(db), options);
}

/** In-memory store, for tests and prototypes: a restart forgets everyone's codes. */
export function memorySecondStepStore() {
  const codes = new Map(); let tries = []; let recovery = []; let devices = [];
  const k = String;
  return {
    async get(u) { return { secret: null, lastStep: 0, ...codes.get(k(u)) }; },
    async turnOn(u, { secret, step, was }) {
      if ((codes.get(k(u))?.secret ?? '') !== (was ?? '')) return false;
      codes.set(k(u), { secret, lastStep: step });
      return true;
    },
    async turnOff(u) { codes.set(k(u), { secret: null, lastStep: 0 }); },
    async spendStep(u, step) { const c = codes.get(k(u)); if (!c || c.lastStep >= step) return false; c.lastStep = step; return true; },
    async addTry(u, place, at) { const id = randomUUID(); tries = tries.filter((t) => t.at >= at - DAY); tries.push({ id, u: k(u), place, at }); return id; },
    async tries(u, place, since) { return tries.filter((t) => t.u === k(u) && t.place === place && t.at > since).map((t) => t.at); },
    async dropTry(id) { tries = tries.filter((t) => t.id !== id); },
    async clearTries(u, place) { tries = tries.filter((t) => t.u !== k(u) || (place && t.place !== place)); },
    async setRecovery(u, list) { recovery = [...recovery.filter((r) => r.u !== k(u)), ...list.map((code) => ({ id: randomUUID(), u: k(u), code, used: false }))]; },
    async recovery(u) { return recovery.filter((r) => r.u === k(u) && !r.used).map(({ id, code }) => ({ id, code })); },
    async spendRecovery(id) { const r = recovery.find((x) => x.id === id); if (!r || r.used) return false; r.used = true; return true; },
    async addDevice(u, hash, expiresAt) { devices.push({ u: k(u), hash, expiresAt }); },
    async devices(u, now) { return devices.filter((d) => d.u === k(u) && d.expiresAt > now).map((d) => d.hash); },
    async forgetDevices(u) { devices = devices.filter((d) => d.u !== k(u)); },
  };
}
