/*
 * pgDriveStore against a real Postgres. Skipped unless DRIVE_PG_URL is set, e.g.
 *   docker run --rm -d --name blocks-drive-pg -e POSTGRES_PASSWORD=pw -p 127.0.0.1:5498:5432 postgres:16-alpine
 *   DRIVE_PG_URL=postgres://postgres:pw@127.0.0.1:5498/postgres npx vitest run test/server-drive-pg.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { driveRouter, pgDriveStore, driveSchemaSql } from '../server/drive.js';

const URL = process.env.DRIVE_PG_URL;

describe.skipIf(!URL)('pgDriveStore (real Postgres)', () => {
  let pool; let app; let dir;
  beforeAll(async () => {
    const { default: pg } = await import('pg');
    pool = new pg.Pool({ connectionString: URL });
    await pool.query('DROP TABLE IF EXISTS t_shares, t_files, t_folders CASCADE');
    await pool.query(driveSchemaSql({ prefix: 't_' }));
    await pool.query(driveSchemaSql({ prefix: 't_' })); // twice: idempotent
    dir = mkdtempSync(path.join(tmpdir(), 'drive-pg-'));
    app = express();
    app.use(express.json());
    app.use((req, _r, n) => { req.user = { name: 'ana' }; n(); });
    app.use('/d', driveRouter({ store: pgDriveStore(pool, { prefix: 't_' }), filesDir: dir, onError: (e) => { throw e; } }));
  });
  afterAll(async () => { await pool?.query('DROP TABLE IF EXISTS t_shares, t_files, t_folders CASCADE'); await pool?.end(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('runs the whole flow: folder, upload, list, share, trash, restore, purge', async () => {
    const folder = (await request(app).post('/d/folders').send({ name: 'Titles' }).expect(201)).body;
    const file = (await request(app).post(`/d/files?name=t.pdf&folderId=${folder.id}`).set('Content-Type', 'application/octet-stream').set('X-File-Type', 'application/pdf').send(Buffer.from('%PDF')).expect(201)).body;
    expect(file).toMatchObject({ size: 4, folderId: folder.id, previewable: true });
    expect(typeof file.createdAt).toBe('string');
    const list = (await request(app).get(`/d/?folderId=${folder.id}`).expect(200)).body;
    expect(list.usage.totalBytes).toBe(4);
    const s = (await request(app).post('/d/shares').send({ type: 'file', id: file.id, expiresInDays: 1 }).expect(201)).body;
    expect((await request(app).get(`/d/shares/open/${s.token}`).expect(200)).body.folderId).toBe(folder.id);
    await request(app).delete(`/d/folders/${folder.id}`).expect(200);
    await request(app).get(`/d/shares/open/${s.token}`).expect(410);
    await request(app).post(`/d/trash/folder/${folder.id}/restore`).expect(200);
    await request(app).delete(`/d/files/${file.id}`).expect(200);
    await request(app).delete(`/d/trash/file/${file.id}`).expect(200);
    expect((await pool.query('SELECT count(*)::int AS n FROM t_shares')).rows[0].n).toBe(0);
  });
});
