import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  driveRouter, purgeDriveTrash, cleanDriveName, memoryDriveStore, sqliteDriveStore, driveSchemaSql, driveSqliteSchemaSql,
} from '../server/drive.js';

// Every test runs on each store, so they can't drift apart.
const STORES = [
  ['memory', (o) => memoryDriveStore(o)],
  ['sqlite', (o) => { const db = new Database(':memory:'); db.pragma('foreign_keys = ON'); return sqliteDriveStore(db, o); }],
];

describe.each(STORES)('driveRouter on the %s store', (_name, makeStore) => {
  let dir; let store; let app; let clock;
  const as = (who = 'ana') => ({
    get: (p) => request(app).get(`/drive${p}`).set('x-user', who),
    post: (p, body) => request(app).post(`/drive${p}`).set('x-user', who).send(body),
    put: (p, body) => request(app).put(`/drive${p}`).set('x-user', who).send(body),
    del: (p) => request(app).delete(`/drive${p}`).set('x-user', who),
    upload: (name, bytes, type = 'text/plain', folderId) => request(app)
      .post(`/drive/files?name=${encodeURIComponent(name)}${folderId ? `&folderId=${folderId}` : ''}`)
      .set('x-user', who).set('Content-Type', 'application/octet-stream').set('X-File-Type', type)
      .send(Buffer.from(bytes)),
  });

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'drive-'));
    clock = new Date('2026-11-30T12:00:00Z');
    store = makeStore({ now: () => clock });
    app = express();
    app.use(express.json()); // an app-wide JSON parser must not eat uploads
    app.use((req, _res, next) => { const u = req.get('x-user'); req.user = u ? { name: u } : undefined; next(); });
    app.use('/drive', driveRouter({ store, filesDir: dir, maxBytes: 1024, now: () => clock, onError: (e) => { throw e; } }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('refuses anyone not signed in', async () => {
    const res = await request(app).get('/drive/');
    expect(res.status).toBe(401);
  });

  it('makes folders, uploads into them and lists them folders-first with usage', async () => {
    const f = (await as().post('/folders', { name: 'Titles', parentId: null })).body;
    expect(f).toMatchObject({ name: 'Titles', parentId: null, createdBy: 'ana', path: 'My Drive' });
    const up = await as().upload('scan.json', '{"a":1}', 'application/json', f.id);
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ name: 'scan.json', folderId: f.id, mimeType: 'application/json', size: 7, uploadedBy: 'ana', path: 'My Drive / Titles' });
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f-]{36}\.json$/);

    const root = (await as().get('/')).body;
    expect(root.folders.map((x) => x.name)).toEqual(['Titles']);
    expect(root.files).toEqual([]);
    expect(root.usage).toEqual({ fileCount: 1, totalBytes: 7, maxUploadBytes: 1024 });
    const inside = (await as().get(`/?folderId=${f.id}`)).body;
    expect(inside.breadcrumb).toEqual([{ id: f.id, name: 'Titles' }]);
    expect(inside.files.map((x) => x.name)).toEqual(['scan.json']);
  });

  it('searches the whole tree by name', async () => {
    const f = (await as().post('/folders', { name: 'Deep' })).body;
    await as().upload('Title scan.pdf', 'x', 'application/pdf', f.id);
    await as().upload('other.txt', 'y');
    const res = (await as().get('/?search=title')).body;
    expect(res.searching).toBe(true);
    expect(res.files.map((x) => x.name)).toEqual(['Title scan.pdf']);
    expect(res.files[0].path).toBe('My Drive / Deep');
  });

  it('rejects bad names, oversized uploads and empty uploads', async () => {
    expect((await as().post('/folders', { name: '../etc' })).status).toBe(400);
    expect((await as().post('/folders', { name: '  ' })).body.error).toBe('Name is required');
    const big = await as().upload('big.bin', 'x'.repeat(2048), 'application/octet-stream');
    expect(big.status).toBe(413);
    expect(big.body.error).toMatch(/larger than/);
    expect(readdirSync(dir)).toEqual([]);
    expect(cleanDriveName('a/b').error).toBeTruthy();
    expect(cleanDriveName(' ok.pdf ')).toEqual({ name: 'ok.pdf' });
  });

  it('renames and moves, and never into a folder\'s own subtree', async () => {
    const a = (await as().post('/folders', { name: 'A' })).body;
    const b = (await as().post('/folders', { name: 'B', parentId: a.id })).body;
    expect((await as().put(`/folders/${a.id}`, { parentId: b.id })).body.error).toBe("Can't move a folder into itself");
    const file = (await as().upload('x.txt', 'hi')).body;
    const moved = (await as().put(`/files/${file.id}`, { folderId: b.id, name: 'y.txt' })).body;
    expect(moved).toMatchObject({ name: 'y.txt', folderId: b.id, path: 'My Drive / A / B' });
    const folders = (await as().get('/folders')).body;
    expect(folders.map((f) => [f.name, f.depth])).toEqual([['A', 0], ['B', 1]]);
  });

  it('trashes a folder with its contents, restores it, and purges bytes', async () => {
    const a = (await as().post('/folders', { name: 'A' })).body;
    const file = (await as().upload('x.txt', 'hi', 'text/plain', a.id)).body;
    await as().del(`/folders/${a.id}`);
    let root = (await as().get('/')).body;
    expect(root.folders).toEqual([]);
    expect(root.usage.fileCount).toBe(0);
    expect(root.trashCount).toBe(1);
    expect((await as().get(`/?folderId=${a.id}`)).status).toBe(404);
    const t = (await as().get('/trash')).body;
    expect(t.folders.map((f) => f.name)).toEqual(['A']);
    expect(t.files).toEqual([]);

    expect((await as().post(`/trash/folder/${a.id}/restore`)).body).toEqual({ success: true, movedToRoot: false });
    root = (await as().get('/')).body;
    expect(root.usage.fileCount).toBe(1);

    await as().del(`/files/${file.id}`);
    expect((await as().del(`/trash/file/${file.id}`)).status).toBe(200);
    expect(readdirSync(dir)).toEqual([]);
    expect((await as().get(`/files/${file.id}/download`)).status).toBe(404);
  });

  it('restores to the root when the old folder is gone', async () => {
    const a = (await as().post('/folders', { name: 'A' })).body;
    const file = (await as().upload('x.txt', 'hi', 'text/plain', a.id)).body;
    await as().del(`/files/${file.id}`);
    await as().del(`/folders/${a.id}`);
    expect((await as().post(`/trash/file/${file.id}/restore`)).body.movedToRoot).toBe(true);
    expect((await as().get('/')).body.files.map((f) => f.name)).toEqual(['x.txt']);
  });

  it('downloads as an attachment and previews only safe types, sandboxed', async () => {
    const png = (await as().upload('pic.png', 'PNGDATA', 'image/png')).body;
    const svg = (await as().upload('evil.svg', '<svg onload="alert(1)"/>', 'image/svg+xml')).body;
    expect(png.previewable).toBe(true);
    expect(svg.previewable).toBe(false);
    const dl = await as().get(`/files/${svg.id}/download`);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment; filename="?evil\.svg"?$/);
    expect(dl.headers['content-type']).toBe('application/octet-stream');
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect((await as().get(`/files/${svg.id}/preview`)).status).toBe(415);
    const pv = await as().get(`/files/${png.id}/preview`);
    expect(pv.status).toBe(200);
    expect(pv.headers['content-type']).toMatch(/^image\/png/);
    expect(pv.headers['content-security-policy']).toMatch(/sandbox/);
  });

  it('serves files when filesDir sits under a dot folder', async () => {
    const dotDir = path.join(dir, '.config', 'files');
    const a2 = express();
    a2.use((req, _res, next) => { req.user = { name: 'ana' }; next(); });
    a2.use('/d', driveRouter({ store, filesDir: dotDir, onError: (e) => { throw e; } }));
    const f = (await request(a2).post('/d/files?name=x.png').set('Content-Type', 'application/octet-stream').set('X-File-Type', 'image/png').send(Buffer.from('PNG'))).body;
    expect((await request(a2).get(`/d/files/${f.id}/download`)).status).toBe(200);
    expect((await request(a2).get(`/d/files/${f.id}/preview`)).status).toBe(200);
  });

  it('caps a chunked upload while streaming and keeps nothing', async () => {
    const { Readable } = await import('node:stream');
    const res = await new Promise((resolve) => {
      const r = request(app).post('/drive/files?name=big.bin').set('x-user', 'ana').set('Content-Type', 'application/octet-stream');
      r.end((err, out) => resolve(out || err.response || { status: 'reset' }));
      // no Content-Length: written in chunks past the 1 KB cap
      for (let i = 0; i < 4; i++) r.write(Buffer.alloc(600, 1));
    }).catch((e) => ({ status: e.status || 'reset' }));
    expect([413, 'reset']).toContain(res.status);
    await new Promise((r) => setTimeout(r, 50));
    expect(readdirSync(dir)).toEqual([]);
    void Readable;
  });

  it('accepts an empty file, as AutoDealer did', async () => {
    const f = await as().upload('.keep', '');
    expect(f.status).toBe(201);
    expect(f.body.size).toBe(0);
  });

  it('lists by name whatever the store order, case-insensitively', async () => {
    await as().upload('zeta.txt', 'a');
    await as().upload('Alpha.txt', 'b');
    await as().upload('beta.txt', 'c');
    expect((await as().get('/')).body.files.map((f) => f.name)).toEqual(['Alpha.txt', 'beta.txt', 'zeta.txt']);
    expect((await as().get('/')).body.retentionDays).toBe(30);
  });

  it('says when a file row has lost its bytes', async () => {
    const f = (await as().upload('x.txt', 'hi')).body;
    for (const n of readdirSync(dir)) rmSync(path.join(dir, n));
    const res = await as().get(`/files/${f.id}/download`);
    expect(res.status).toBe(410);
    expect(res.body.error).toMatch(/missing/);
  });

  describe('share links', () => {
    it('makes a link that a signed-in person opens to the right folder', async () => {
      const a = (await as().post('/folders', { name: 'Deals' })).body;
      const file = (await as().upload('contract.pdf', 'pdf', 'application/pdf', a.id)).body;
      const s = (await as().post('/shares', { type: 'file', id: file.id, expiresInDays: 7 })).body;
      expect(s.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
      expect(s).toMatchObject({ type: 'file', itemId: file.id, createdBy: 'ana', expiresAt: '2026-12-07T12:00:00.000Z' });
      const opened = await as('ben').get(`/shares/open/${s.token}`);
      expect(opened.status).toBe(200);
      expect(opened.body).toMatchObject({ type: 'file', folderId: a.id, breadcrumb: [{ id: a.id, name: 'Deals' }] });
      expect(opened.body.item).toMatchObject({ id: file.id, name: 'contract.pdf', previewable: true });
      expect((await request(app).get(`/drive/shares/open/${s.token}`)).status).toBe(401);
      expect((await as().get(`/shares?type=file&id=${file.id}`)).body.map((x) => x.id)).toEqual([s.id]);
    });

    it('stops working when revoked, expired or trashed', async () => {
      const a = (await as().post('/folders', { name: 'A' })).body;
      const s1 = (await as().post('/shares', { type: 'folder', id: a.id })).body;
      expect(s1.expiresAt).toBeNull();
      const s2 = (await as().post('/shares', { type: 'folder', id: a.id, expiresInDays: 1 })).body;
      const s3 = (await as().post('/shares', { type: 'folder', id: a.id })).body;

      await as().del(`/shares/${s1.id}`);
      const gone = await as().get(`/shares/open/${s1.token}`);
      expect(gone.status).toBe(404);
      expect(gone.body.error).toMatch(/removed/);

      clock = new Date('2026-12-02T12:00:00Z');
      const expired = await as().get(`/shares/open/${s2.token}`);
      expect(expired.status).toBe(410);
      expect(expired.body.error).toMatch(/expired on Dec 1, 2026/);
      expect((await as().get(`/shares?type=folder&id=${a.id}`)).body.map((x) => x.id)).toEqual([s3.id]);

      await as().del(`/folders/${a.id}`);
      const trashed = await as().get(`/shares/open/${s3.token}`);
      expect(trashed.status).toBe(410);
      expect(trashed.body.error).toMatch(/trash/);
      expect((await as().get('/shares/open/not-a-token')).status).toBe(404);
    });

    it('refuses links to missing items and silly expiries', async () => {
      expect((await as().post('/shares', { type: 'file', id: 99 })).status).toBe(404);
      expect((await as().post('/shares', { type: 'disk', id: 1 })).status).toBe(404);
      const a = (await as().post('/folders', { name: 'A' })).body;
      expect((await as().post('/shares', { type: 'folder', id: a.id, expiresInDays: 9999 })).status).toBe(400);
    });

    it('drops an item\'s links when it is purged', async () => {
      const f = (await as().upload('x.txt', 'hi')).body;
      await as().post('/shares', { type: 'file', id: f.id });
      await as().del(`/files/${f.id}`);
      await as().del(`/trash/file/${f.id}`);
      expect(await store.listShares()).toEqual([]);
    });
  });

  it('purgeDriveTrash removes only trash older than the window', async () => {
    const old = (await as().upload('old.txt', 'a')).body;
    const fresh = (await as().upload('fresh.txt', 'b')).body;
    await as().del(`/files/${old.id}`);
    clock = new Date('2026-12-20T12:00:00Z');
    await as().del(`/files/${fresh.id}`);
    clock = new Date('2027-01-05T12:00:00Z');
    const out = await purgeDriveTrash({ store, filesDir: dir, now: () => clock, log: { warn() {} } });
    expect(out).toEqual({ folders: 0, files: 1 });
    expect((await as().get('/trash')).body.files.map((f) => f.name)).toEqual(['fresh.txt']);
    expect(readdirSync(dir)).toHaveLength(1);
  });
});

describe('drive schema SQL', () => {
  it('defaults to the table names AutoDealer already has and checks identifiers', () => {
    const sql = driveSchemaSql();
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS drive_folders/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS drive_files/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS drive_shares/);
    expect(driveSqliteSchemaSql({ prefix: 'hub_' })).toMatch(/hub_files/);
    expect(() => driveSchemaSql({ tables: { files: 'x; DROP' } })).toThrow(/Invalid SQL identifier/);
  });

  it('needs a store and a folder', () => {
    expect(() => driveRouter({ filesDir: '/tmp' })).toThrow(/store/);
    expect(() => driveRouter({ store: memoryDriveStore() })).toThrow(/filesDir/);
  });

  it('sqlite store keeps working when reopened on the same file', () => {
    const d = mkdtempSync(path.join(tmpdir(), 'drive-db-'));
    const file = path.join(d, 'x.db');
    const db1 = new Database(file); sqliteDriveStore(db1); db1.close();
    const db2 = new Database(file); expect(() => sqliteDriveStore(db2)).not.toThrow(); db2.close();
    writeFileSync(path.join(d, 'keep'), '');
    expect(existsSync(file)).toBe(true);
    rmSync(d, { recursive: true, force: true });
  });
});
