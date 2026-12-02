import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { driveRouter, isDriveDoc, memoryDriveStore, purgeDriveTrash, sqliteDriveStore } from '../server/drive.js';

const STORES = [
  ['memory', (o) => memoryDriveStore(o)],
  ['sqlite', (o) => { const db = new Database(':memory:'); db.pragma('foreign_keys = ON'); return sqliteDriveStore(db, o); }],
];

describe.each(STORES)('driveRouter docs on the %s store', (_name, makeStore) => {
  let dir; let app;
  const as = () => ({
    get: (p) => request(app).get(`/drive${p}`).set('x-user', 'ana'),
    put: (p, body) => request(app).put(`/drive${p}`).set('x-user', 'ana').send(body),
    del: (p) => request(app).delete(`/drive${p}`).set('x-user', 'ana'),
    upload: (name, bytes, type = 'text/markdown') => request(app)
      .post(`/drive/files?name=${encodeURIComponent(name)}`)
      .set('x-user', 'ana').set('Content-Type', 'application/octet-stream').set('X-File-Type', type)
      .send(Buffer.from(bytes)),
  });
  const onDisk = () => readFileSync(path.join(dir, readdirSync(dir).find((f) => !f.endsWith('.tmp'))), 'utf8');

  let store;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'drive-docs-'));
    store = makeStore();
    app = express();
    app.use(express.json()); // an app-wide JSON parser (100 KB) must not cap a raw-text doc save
    app.use((req, _res, next) => { const u = req.get('x-user'); req.user = u ? { name: u } : undefined; next(); });
    app.use('/drive', driveRouter({ store, filesDir: dir, maxBytes: 4 * 1024 * 1024, onError: (e) => { throw e; } }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('marks .md files as docs and reads them as text with a version', async () => {
    const up = (await as().upload('Notes.md', '﻿# Hi\n')).body;
    expect(up.doc).toBe(true);
    const res = await as().get(`/files/${up.id}/text`);
    expect(res.status).toBe(200);
    expect(res.body.text).toBe('# Hi\n'); // BOM dropped
    expect(res.body.version).toMatch(/^\d+$/);
    expect(res.body.file).toMatchObject({ id: up.id, name: 'Notes.md', doc: true });
  });

  it('saves text, updates the size and returns a new version', async () => {
    const up = (await as().upload('Notes.md', '# Hi\n')).body;
    const { version } = (await as().get(`/files/${up.id}/text`)).body;
    const res = await as().put(`/files/${up.id}/text`, { text: '# Hello\n\n- [ ] todo\n', version });
    expect(res.status).toBe(200);
    expect(res.body.file.size).toBe(Buffer.byteLength('# Hello\n\n- [ ] todo\n'));
    expect(res.body.version).not.toBe(version);
    expect(onDisk()).toBe('# Hello\n\n- [ ] todo\n');
    expect(readdirSync(dir)).toHaveLength(1); // no temp file left behind
    expect((await as().get('/')).body.usage.totalBytes).toBe(res.body.file.size);
  });

  it('two saves in a row always get different versions', async () => {
    const up = (await as().upload('n.md', 'a')).body;
    let { version } = (await as().get(`/files/${up.id}/text`)).body;
    const seen = new Set([version]);
    for (const text of ['b', 'c', 'd']) {
      const res = await as().put(`/files/${up.id}/text`, { text, version });
      expect(res.status).toBe(200);
      ({ version } = res.body);
      expect(seen.has(version)).toBe(false);
      seen.add(version);
    }
  });

  it('refuses a save from a stale version with 409 and keeps the newer text', async () => {
    const up = (await as().upload('Notes.md', 'one')).body;
    const { version } = (await as().get(`/files/${up.id}/text`)).body;
    expect((await as().put(`/files/${up.id}/text`, { text: 'two', version })).status).toBe(200);
    const stale = await as().put(`/files/${up.id}/text`, { text: 'three', version });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/changed somewhere else/);
    expect(onDisk()).toBe('two');
  });

  it('only opens live .md files, UTF-8, within the size limit', async () => {
    const txt = (await as().upload('a.txt', 'plain', 'text/plain')).body;
    expect(txt.doc).toBe(false);
    expect((await as().get(`/files/${txt.id}/text`)).status).toBe(415);
    expect((await as().put(`/files/${txt.id}/text`, { text: 'x' })).status).toBe(415);

    const bin = (await as().upload('bin.md', Buffer.from([0xff, 0xfe, 0x00, 0xc3]))).body;
    expect((await as().get(`/files/${bin.id}/text`)).status).toBe(415);

    const md = (await as().upload('b.md', 'x')).body;
    expect((await as().put(`/files/${md.id}/text`, { text: 'y'.repeat(2.5 * 1024 * 1024) })).status).toBe(413); // over the 2 MB doc limit
    expect((await as().put(`/files/${md.id}/text`, { nope: 1 })).status).toBe(400);

    await as().del(`/files/${md.id}`);
    expect((await as().get(`/files/${md.id}/text`)).status).toBe(404);
    expect((await as().put(`/files/${md.id}/text`, { text: 'z' })).status).toBe(404);
  });

  it('takes the text as a raw body with X-Doc-Version, past an app-wide 100 KB JSON parser', async () => {
    const up = (await as().upload('big.md', 'x')).body;
    const { version } = (await as().get(`/files/${up.id}/text`)).body;
    const big = 'word '.repeat(300_000); // 1.5 MB
    const res = await request(app).put(`/drive/files/${up.id}/text`).set('x-user', 'ana')
      .set('Content-Type', 'text/markdown; charset=utf-8').set('X-Doc-Version', version).send(big);
    expect(res.status).toBe(200);
    expect(onDisk()).toBe(big);
    const stale = await request(app).put(`/drive/files/${up.id}/text`).set('x-user', 'ana')
      .set('Content-Type', 'text/markdown').set('X-Doc-Version', version).send('older');
    expect(stale.status).toBe(409);
  });

  it('two saves sent at once from the same version: one wins, the other gets 409', async () => {
    const up = (await as().upload('race.md', 'a')).body;
    const { version } = (await as().get(`/files/${up.id}/text`)).body;
    const [a, b] = await Promise.all([
      as().put(`/files/${up.id}/text`, { text: 'from tab A', version }),
      as().put(`/files/${up.id}/text`, { text: 'from tab B', version }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(onDisk()).toBe(a.status === 200 ? 'from tab A' : 'from tab B');
  });

  it('purgeDriveTrash removes temp files over a day old and keeps fresh ones', async () => {
    writeFileSync(path.join(dir, 'old.md.abc.tmp'), 'x');
    writeFileSync(path.join(dir, 'new.md.def.tmp'), 'y');
    const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    utimesSync(path.join(dir, 'old.md.abc.tmp'), old, old);
    await purgeDriveTrash({ store, filesDir: dir });
    expect(existsSync(path.join(dir, 'old.md.abc.tmp'))).toBe(false);
    expect(existsSync(path.join(dir, 'new.md.def.tmp'))).toBe(true);
  });

  it('refuses anyone not signed in', async () => {
    const up = (await as().upload('n.md', 'x')).body;
    expect((await request(app).get(`/drive/files/${up.id}/text`)).status).toBe(401);
    expect((await request(app).put(`/drive/files/${up.id}/text`).send({ text: 'hack' })).status).toBe(401);
  });
});

describe('isDriveDoc', () => {
  it('matches .md and .markdown only', () => {
    expect(isDriveDoc('a.md')).toBe(true);
    expect(isDriveDoc('A.MARKDOWN')).toBe(true);
    expect(isDriveDoc('a.md.txt')).toBe(false);
    expect(isDriveDoc('md')).toBe(false);
  });
});
