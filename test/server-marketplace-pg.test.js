/*
 * pgMarketplaceStore against a real Postgres, including AutoDealer's existing table shapes. Skipped
 * unless MARKETPLACE_PG_URL is set, e.g.
 *   docker run --rm -d --name blocks-mp-pg -e POSTGRES_PASSWORD=pw -p 127.0.0.1:5497:5432 postgres:16-alpine
 *   MARKETPLACE_PG_URL=postgres://postgres:pw@127.0.0.1:5497/postgres npx vitest run test/server-marketplace-pg.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { marketplaceRouter, pgMarketplaceStore, marketplaceSchemaSql } from '../server/marketplace.js';

const URL = process.env.MARKETPLACE_PG_URL;
const T = ['fb_t_profiles', 't_items', 't_listings', 't_listing_events', 't_listing_stats'];

describe.skipIf(!URL)('pgMarketplaceStore (real Postgres)', () => {
  let pool; let app; let dir;
  const cars = [{ id: 1, title: '2017 Nissan Versa', price: 6200, status: 'Available', images: [] }];
  beforeAll(async () => {
    const { default: pg } = await import('pg');
    pool = new pg.Pool({ connectionString: URL });
    await pool.query(`DROP TABLE IF EXISTS ${T.join(', ')} CASCADE`);
    // AutoDealer's tables as they are today: vehicle_id/item_id columns, owner NOT NULL with a default, no profiles.
    await pool.query(`
      CREATE TABLE t_listings (id SERIAL PRIMARY KEY, vehicle_id INT NULL, status VARCHAR(20) NOT NULL DEFAULT 'running', started_by VARCHAR(255) NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(), finished_at TIMESTAMPTZ NULL, exit_code INT NULL, item_id INT NULL, title VARCHAR(150) NULL);
      CREATE TABLE t_items (id SERIAL PRIMARY KEY, title VARCHAR(150) NOT NULL, price DECIMAL(10,2) NOT NULL, category VARCHAR(80) NULL,
        item_condition VARCHAR(30) NULL, description TEXT NULL, images TEXT NULL, owner VARCHAR(20) NOT NULL DEFAULT 'dealership',
        status VARCHAR(20) NOT NULL DEFAULT 'Available', notes TEXT NULL, sold_at DATE NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE fb_t_profiles (id SERIAL PRIMARY KEY, name VARCHAR(80) NOT NULL, hidden BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE UNIQUE INDEX ux_fb_t_profiles_name ON fb_t_profiles (lower(name));
      INSERT INTO fb_t_profiles (name, hidden) VALUES ('Old page', true);
      ALTER TABLE t_listings ADD COLUMN profile_id INT NULL;
      INSERT INTO t_listings (vehicle_id, status, title) VALUES (1, 'filled', '2017 Nissan Versa');`);
    const opts = { prefix: 't_', tables: { profiles: 'fb_t_profiles' }, subjects: { vehicle: 'vehicle_id' } };
    await pool.query(marketplaceSchemaSql(opts));
    await pool.query(marketplaceSchemaSql(opts)); // twice: idempotent
    dir = mkdtempSync(path.join(tmpdir(), 'mp-pg-'));
    app = express();
    app.use((req, _r, n) => { req.user = { name: 'ana' }; n(); });
    app.use('/m', marketplaceRouter({
      store: pgMarketplaceStore(pool, opts), photosDir: dir, onError: (e) => { throw e; },
      subjects: { vehicle: { label: 'Car', list: async () => cars, get: async (id) => cars.find((c) => c.id === id) || null, listing: async (c) => ({ title: c.title }) } },
    }));
  });
  afterAll(async () => { await pool?.query(`DROP TABLE IF EXISTS ${T.join(', ')} CASCADE`); await pool?.end(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('reads an existing AutoDealer row, and runs items, profiles, listings and a sync', async () => {
    let data = (await request(app).get('/m/').expect(200)).body;
    const old = data.rows.find((r) => r.key === 'vehicle:1').listing;
    expect(old).toMatchObject({ subject_type: 'vehicle', subject_id: 1, status: 'filled', profile_id: null });
    const item = (await request(app).post('/m/items').send({ title: 'Tires', price: 199.5, status: 'Sold' }).expect(201)).body;
    expect(item).toMatchObject({ owner: 'dealership', price: 199.5 }); // the column's own default
    expect(item.soldAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(data.profiles).toEqual([expect.objectContaining({ name: 'Old page', hidden: true, fb_user_id: null })]);
    await request(app).post('/m/profiles').send({ name: 'OLD PAGE' }).expect(409);
    const p = (await request(app).post('/m/profiles').send({ name: 'Dealership' }).expect(201)).body;
    expect((await request(app).put(`/m/profiles/${p.id}`).send({ hidden: true }).expect(200)).body.hidden).toBe(true);
    await request(app).put(`/m/profiles/${p.id}`).send({ hidden: false }).expect(200);
    await request(app).patch(`/m/listings/${old.id}/posted`).send({ url: 'https://www.facebook.com/marketplace/item/9/', price: 6200 }).expect(200);
    const s = (await request(app).post('/m/sync').send({ text: '2017 Nissan Versa\n$5,900\nActive · Listed on 11/1\nListed on Marketplace · 7 clicks on listing', links: [{ href: 'https://www.facebook.com/marketplace/item/9/', text: '2017 Nissan Versa' }], profileId: p.id }).expect(200)).body;
    expect(s).toMatchObject({ matched: 1, updated: 1 });
    data = (await request(app).get('/m/').expect(200)).body;
    const row = data.rows.find((r) => r.key === 'vehicle:1');
    expect(row.listing).toMatchObject({ profile_id: p.id, listed_price: 5900 });
    expect(row.metrics.clicks).toBe(7);
    const h = (await request(app).get(`/m/listings/${old.id}/history`).expect(200)).body;
    expect(h.metrics.snapshots[0]).toMatchObject({ fb_listed_on: '2026-11-01', renew_suggested: false, profile_id: p.id });
    expect(h.metrics.events.map((e) => e.kind)).toEqual(['posted', 'price']);
  });
});
