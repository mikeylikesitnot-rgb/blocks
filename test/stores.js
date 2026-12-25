/*
 * Runs one set of store tests on every database a store supports. Postgres runs when BLOCKS_PG_URL is set, e.g.
 *   docker run --rm -d --name blocks-pg -e POSTGRES_PASSWORD=pw -p 127.0.0.1:5499:5432 postgres:16-alpine
 *   BLOCKS_PG_URL=postgres://postgres:pw@127.0.0.1:5499/postgres npx vitest run
 */
import { createRequire } from 'node:module';
import { afterAll, describe } from 'vitest';

const URL = process.env.BLOCKS_PG_URL;
const require = createRequire(import.meta.url);

/** each({ memory, sqlite(db), pg(pool), schema, tables }, (make, name) => { it(…) }) ; make() -> an empty store */
export function onEveryStore({ memory, sqlite, pg, schema, tables }, body) {
  describe('memory', () => body(async () => memory(), 'memory'));
  describe('sqlite', () => {
    const Database = require('better-sqlite3');
    body(async () => sqlite(new Database(':memory:')), 'sqlite');
  });
  describe.skipIf(!URL)('postgres', () => {
    let pool;
    afterAll(async () => { await pool?.query(`DROP TABLE IF EXISTS ${tables.join(', ')}`); await pool?.end(); });
    body(async () => {
      if (!pool) { const { default: lib } = await import('pg'); pool = new lib.Pool({ connectionString: URL }); }
      await pool.query(`DROP TABLE IF EXISTS ${tables.join(', ')}`);
      await pool.query(schema);
      await pool.query(schema); // idempotent
      return pg(pool);
    }, 'postgres');
  });
}
