/*
 * pgMcpStore against a real Postgres. Skipped unless MCP_PG_URL is set, e.g.
 *   docker run --rm -d --name blocks-mcp-pg -e POSTGRES_PASSWORD=pw -p 127.0.0.1:5496:5432 postgres:16-alpine
 *   MCP_PG_URL=postgres://postgres:pw@127.0.0.1:5496/postgres npx vitest run test/server-mcp-pg.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mcpSchemaSql, pgMcpStore } from '../server/mcp.js';

const URL = process.env.MCP_PG_URL;
const DROP = 'DROP TABLE IF EXISTS tm_tokens, tm_oauth_clients, tm_oauth_codes';

describe.skipIf(!URL)('pgMcpStore (real Postgres)', () => {
  let pool; let store;
  beforeAll(async () => {
    const { default: pg } = await import('pg');
    pool = new pg.Pool({ connectionString: URL });
    await pool.query(DROP);
    await pool.query(mcpSchemaSql({ prefix: 'tm_' }));
    await pool.query(mcpSchemaSql({ prefix: 'tm_' })); // twice: idempotent
    store = pgMcpStore(pool, { prefix: 'tm_' });
  });
  afterAll(async () => { await pool?.query(DROP); await pool?.end(); });

  it('BIGINT times come back as numbers; hashes are unique', async () => {
    const t = await store.addToken({ userId: 1, name: 'A', tokenHash: 'h1', prefix: 'mk_a', scope: 'read', expiresAt: 1_900_000_000_000, now: 1_800_000_000_000 });
    expect(t).toMatchObject({ userId: '1', expiresAt: 1_900_000_000_000, createdAt: 1_800_000_000_000 });
    await expect(store.addToken({ userId: 1, name: 'B', tokenHash: 'h1', prefix: 'mk_b', scope: 'read', expiresAt: null, now: 1 })).rejects.toThrow(/unique|duplicate/i);
  });

  it('of ten claims at once on one code, one wins; of ten rotations on one refresh, one wins', async () => {
    await store.addCode({ codeHash: 'k', clientId: 'c', userId: 1, scope: 'read', codeChallenge: 'x', redirectUri: 'http://localhost/cb', expiresAt: 5000 });
    const claims = await Promise.all(Array.from({ length: 10 }, () => store.claimCode('k', 100)));
    expect(claims.filter(Boolean).length).toBe(1);
    const row = await store.addToken({ userId: 1, name: 'C', tokenHash: 'h2', prefix: 'mk_c', scope: 'read', expiresAt: 10, clientId: 'c', refreshHash: 'r0', refreshExpiresAt: 10, now: 1 });
    const rotations = await Promise.all(Array.from({ length: 10 }, (_, i) => store.rotateToken(row.id, 'r0', {
      tokenHash: `a${i}`, prefix: 'mk_x', expiresAt: 20, refreshHash: `r${i + 1}`, refreshExpiresAt: 20,
    })));
    expect(rotations.filter(Boolean).length).toBe(1);
    expect((await store.tokenByPrevRefresh('r0')).id).toBe(row.id);
    await store.setCodeToken('k', row.id);
    expect((await store.getCode('k')).tokenId).toBe(row.id);
  });
});
