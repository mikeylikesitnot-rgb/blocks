/*
 * marketplaceRouter over memory and SQLite stores: items, runs, the listing life cycle, profiles,
 * relist, bulk actions, the stats sync (ported from AutoDealer's and Project Hub's sync tests) and
 * details read off a listing page.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { marketplaceRouter, memoryMarketplaceStore, sqliteMarketplaceStore, carFit } from '../server/marketplace.js';

const cars = [
  { id: 4, year: 2008, make: 'Chevrolet', model: 'Silverado 1500', price: 7495, status: 'Available', images: ['/uploads/a.jpg'] },
  { id: 5, year: 2013, make: 'GMC', model: 'Sierra 2500HD', price: 7995, status: 'Available', images: [] },
  { id: 6, year: 2017, make: 'Nissan', model: 'Versa', price: 6200, status: 'Available', images: [] },
].map((c) => ({ ...c, title: `${c.year} ${c.make} ${c.model}`, soldAt: null }));

const vehicleSubject = {
  label: 'Car', plural: 'Cars',
  list: async () => cars,
  get: async (id) => cars.find((c) => c.id === id) || null,
  listing: async (c, { description }) => ({ year: c.year, make: c.make, model: c.model, price: c.price, description: description ?? 'built by the app' }),
  fit: carFit,
};

let clock = new Date('2026-11-05T12:00:00Z');
const now = () => clock;

for (const kind of ['memory', 'sqlite']) {
  describe(`marketplaceRouter (${kind} store)`, () => {
    let app; let dir; let db; let fetched;
    const make = (opts = {}) => {
      const store = kind === 'memory'
        ? memoryMarketplaceStore({ now })
        : sqliteMarketplaceStore((db = new Database(':memory:')), { now, subjects: { vehicle: 'vehicle_id' } });
      fetched = [];
      const fakeFetch = async (url) => {
        fetched.push(url);
        if (url.includes('bad')) return new Response('nope', { status: 403 });
        return new Response(Buffer.from('JPEGDATA'), { status: 200, headers: { 'content-type': 'image/jpeg' } });
      };
      app = express();
      app.use((req, _r, n) => { req.user = { name: 'ana' }; n(); });
      app.use('/m', marketplaceRouter({ store, photosDir: path.join(dir, 'photos'), debugDir: path.join(dir, 'debug'), subjects: { vehicle: vehicleSubject }, owners: ['dealership', 'personal'], fetch: fakeFetch, now, onError: (e) => { throw e; }, ...opts }));
    };
    beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'mp-')); clock = new Date('2026-11-05T12:00:00Z'); make(); });
    afterEach(() => { db?.close(); db = null; rmSync(dir, { recursive: true, force: true }); });

    const get = async () => (await request(app).get('/m/').expect(200)).body;
    const rowFor = async (k) => (await get()).rows.find((r) => r.key === k);

    it('adds, edits and deletes items with photos; the photo file goes with them', async () => {
      const name = (await request(app).post('/m/photos').set('Content-Type', 'image/png').send(Buffer.from('PNG')).expect(201)).body.name;
      await request(app).post('/m/photos').set('Content-Type', 'image/png').send(Buffer.alloc(0)).expect(400);
      await request(app).get(`/m/photos/${name}`).expect(200);
      await request(app).get('/m/photos/..%2Fsecret').expect(404);
      await request(app).post('/m/items').send({ title: '' }).expect(400);
      const item = (await request(app).post('/m/items').send({ title: 'Desk', price: 40, images: [name], owner: 'personal' }).expect(201)).body;
      expect(item).toMatchObject({ title: 'Desk', owner: 'personal', images: [name], status: 'Available' });
      const sold = (await request(app).put(`/m/items/${item.id}`).send({ ...item, status: 'Sold', images: [] }).expect(200)).body;
      expect(sold.soldAt).toBe('2026-11-05');
      expect(readdirSync(path.join(dir, 'photos'))).toEqual([]);
      const data = await get();
      expect(data.kinds.map((k) => k.kind)).toEqual(['vehicle', 'item']);
      expect(data.rows.map((r) => r.key)).toEqual(['vehicle:4', 'vehicle:5', 'vehicle:6', `item:${item.id}`]);
      await request(app).delete(`/m/items/${item.id}`).expect(200);
      await request(app).delete(`/m/items/${item.id}`).expect(404);
    });

    it('runs a listing: running → filled → posted → price → taken down, with events', async () => {
      const run = (await request(app).post('/m/runs').send({ kind: 'vehicle', id: 4, description: 'edited text' }).expect(201)).body;
      expect(run).toMatchObject({ kind: 'vehicle', subjectId: 4, title: '2008 Chevrolet Silverado 1500', listing: { description: 'edited text' }, photos: ['/uploads/a.jpg'] });
      expect((await rowFor('vehicle:4')).state.key).toBe('running');
      await request(app).patch(`/m/listings/${run.listingId}/run`).send({ status: 'nope' }).expect(400);
      await request(app).patch(`/m/listings/${run.listingId}/run`).send({ status: 'filled' }).expect(200);
      await request(app).patch(`/m/listings/${run.listingId}/run`).send({ status: 'filled' }).expect(409);
      expect((await rowFor('vehicle:4')).state.key).toBe('unconfirmed');
      await request(app).patch(`/m/listings/${run.listingId}/removed`).expect(409);
      await request(app).patch(`/m/listings/${run.listingId}/posted`).send({ url: 'javascript:x', price: 7495 }).expect(400);
      await request(app).patch(`/m/listings/${run.listingId}/posted`).send({ url: 'https://www.facebook.com/marketplace/item/4001/', price: 7495 }).expect(200);
      expect((await rowFor('vehicle:4')).state.key).toBe('posted');
      cars[0].price = 6995;
      try {
        expect((await rowFor('vehicle:4')).state.key).toBe('price-changed');
        await request(app).post('/m/listings/bulk').send({ action: 'price', ids: [run.listingId] }).expect(200);
        expect((await rowFor('vehicle:4')).state.key).toBe('posted');
      } finally { cars[0].price = 7495; }
      await request(app).patch(`/m/listings/${run.listingId}/renewed`).expect(200);
      await request(app).post(`/m/listings/${run.listingId}/stats`).send({ clicks: 12 }).expect(201);
      const info = (await request(app).post(`/m/listings/${run.listingId}/takedown`).expect(200)).body;
      expect(info).toMatchObject({ title: '2008 Chevrolet Silverado 1500', url: 'https://www.facebook.com/marketplace/item/4001/' });
      await request(app).patch(`/m/listings/${run.listingId}/removed`).expect(200);
      await request(app).post(`/m/listings/${run.listingId}/takedown`).expect(409);
      await request(app).patch(`/m/listings/${run.listingId}/renewed`).expect(409);
      const h = (await request(app).get(`/m/listings/${run.listingId}/history`).expect(200)).body;
      expect(h.metrics.events.map((e) => e.kind)).toEqual(['posted', 'price', 'renewed', 'removed']);
      expect(h.metrics.events.every((e) => e.created_by === 'ana')).toBe(true);
      expect(h.metrics.clicks).toBe(12);
    });

    it('refuses unknown kinds, ids and profiles', async () => {
      await request(app).post('/m/runs').send({ kind: 'boat', id: 1 }).expect(400);
      await request(app).post('/m/runs').send({ kind: 'vehicle', id: 99 }).expect(404);
      await request(app).post('/m/runs').send({ kind: 'vehicle', id: 'x' }).expect(400);
      await request(app).post('/m/runs').send({ kind: 'vehicle', id: 4, profileId: 77 }).expect(400);
      await request(app).patch('/m/listings/abc/removed').expect(400);
      await request(app).patch('/m/listings/999/removed').expect(404);
    });

    it('relists: a new run linked to the old post, and an old post still up is flagged', async () => {
      const first = (await request(app).post('/m/listings/manual').send({ kind: 'vehicle', id: 5, url: 'https://www.facebook.com/marketplace/item/5001/' }).expect(201)).body;
      expect(first).toMatchObject({ status: 'manual', listed_price: 7995 });
      const again = (await request(app).post(`/m/listings/${first.id}/relist`).send({}).expect(201)).body;
      await request(app).patch(`/m/listings/${again.listingId}/run`).send({ status: 'filled' }).expect(200);
      // The old post is still live, so it still speaks for the car until the new one is live.
      expect((await rowFor('vehicle:5')).listing.id).toBe(first.id);
      clock = new Date('2026-11-06T12:00:00Z');
      await request(app).patch(`/m/listings/${again.listingId}/posted`).send({ url: 'https://www.facebook.com/marketplace/item/5002/', price: 7995 }).expect(200);
      const data = await get();
      expect(data.rows.find((r) => r.key === 'vehicle:5').listing.id).toBe(again.listingId);
      expect(data.attention).toEqual([expect.objectContaining({ reason: 'superseded', listing: expect.objectContaining({ id: first.id }) })]);
      await request(app).post('/m/listings/bulk').send({ action: 'removed', ids: [first.id, 9999] }).expect(200).then((r) => {
        expect(r.body.results).toEqual([{ id: first.id, ok: true }, { id: 9999, ok: false, error: 'Listing not found' }]);
      });
      expect((await get()).attention).toEqual([]);
      await request(app).post('/m/listings/bulk').send({ action: 'explode', ids: [1] }).expect(400);
      await request(app).post('/m/listings/bulk').send({ action: 'removed', ids: [] }).expect(400);
    });

    it('flags a live post of a deleted item until it is taken down', async () => {
      const item = (await request(app).post('/m/items').send({ title: 'Lamp', price: 10 }).expect(201)).body;
      const l = (await request(app).post('/m/listings/manual').send({ kind: 'item', id: item.id }).expect(201)).body;
      await request(app).delete(`/m/items/${item.id}`).expect(200);
      expect((await get()).attention).toEqual([expect.objectContaining({ reason: 'orphan', title: 'Lamp', listing: expect.objectContaining({ id: l.id }) })]);
    });

    it('syncs: records unrecorded cars, matches known ones, follows price changes, renewals and sold', async () => {
      const run = (await request(app).post('/m/listings/manual').send({ kind: 'vehicle', id: 5 }).expect(201)).body;
      const page = (cards) => cards.map((c) => `${c.title}\n$${c.price.toLocaleString('en-US')}\n${c.status} · Listed on ${c.listed}\nListed on Marketplace · ${c.clicks} clicks on listing`).join('\n');
      const a = cars[0];
      const r1 = (await request(app).post('/m/sync').send({
        text: page([
          { title: `${a.title} Clean title`, price: a.price, status: 'Active', listed: '11/1', clicks: 10 },
          { title: cars[1].title, price: cars[1].price, status: 'Active', listed: '10/1', clicks: 30 },
          { title: 'Something we never had', price: 100, status: 'Active', listed: '11/2', clicks: 2 },
        ]),
        links: [{ href: 'https://www.facebook.com/marketplace/item/4001/', text: `${a.title} Clean title` }, { href: 'https://www.facebook.com/marketplace/item/4999/', text: 'Something we never had' }],
      }).expect(200)).body;
      expect(r1).toMatchObject({ captured: 3, recorded: 1, matched: 1, unmatched: ['Something we never had'] });
      let data = await get();
      const la = data.rows.find((r) => r.key === 'vehicle:4').listing;
      expect(la).toMatchObject({ status: 'manual', listing_url: 'https://www.facebook.com/marketplace/item/4001/' });
      expect(la.posted_at.slice(0, 10)).toBe('2026-11-01');
      expect(data.rows.find((r) => r.key === 'vehicle:5').listing.id).toBe(run.id);
      expect(data.unmatched).toEqual([expect.objectContaining({ title: 'Something we never had', fbItemId: '4999' })]);

      clock = new Date('2026-11-12T12:00:00Z');
      await request(app).post('/m/sync').send({ text: page([{ title: `${a.title} Clean title`, price: a.price - 500, status: 'Active', listed: '11/8', clicks: 25 }]), links: [{ href: 'https://www.facebook.com/marketplace/item/4001/', text: `${a.title} Clean title` }] }).expect(200);
      data = await get();
      expect(data.rows.find((r) => r.key === 'vehicle:4').listing.listed_price).toBe(a.price - 500);
      const h = (await request(app).get(`/m/listings/${la.id}/history`).expect(200)).body;
      expect(h.metrics.events.map((e) => e.kind)).toEqual(['posted', 'renewed', 'price']);
      expect(data.unmatched).toEqual([]);

      clock = new Date('2026-11-13T12:00:00Z');
      await request(app).post('/m/sync').send({ text: page([{ title: `${a.title} Clean title`, price: a.price - 500, status: 'Sold', listed: '11/8', clicks: 31 }]), links: [{ href: 'https://www.facebook.com/marketplace/item/4001/', text: `${a.title} Clean title` }] }).expect(200);
      expect((await rowFor('vehicle:4')).listing.removed_at).toBeTruthy();
      expect(readdirSync(path.join(dir, 'debug')).some((f) => f.startsWith('fb-sync'))).toBe(true);
    });

    it("an old Sold post and an unrecorded repost of the same car don't flip it on every sync", async () => {
      const c = cars[2];
      const line = (card) => `${c.title}\n$6,200\n${card.status} · Listed on ${card.listed}\nListed on Marketplace · ${card.clicks} clicks on listing`;
      const send = (cards, ids) => request(app).post('/m/sync').send({ text: cards.map(line).join('\n'), links: ids.map((id) => ({ href: `https://www.facebook.com/marketplace/item/${id}/`, text: c.title })) });
      // Links can't tell two cards with one title apart, so the ids ride on the cards: one card per sync here.
      clock = new Date('2026-10-02T12:00:00Z');
      await send([{ status: 'Active', listed: '10/1', clicks: 40 }], ['6001']).expect(200);
      const old = (await rowFor('vehicle:6')).listing;
      expect(old.listing_url).toContain('/6001/');
      for (let i = 0; i < 4; i++) {
        clock = new Date(`2026-11-0${4 + i}T12:00:00Z`);
        const order = i % 2 ? [['6002', { status: 'Active', listed: '11/3', clicks: 4 }], ['6001', { status: 'Sold', listed: '10/1', clicks: 55 }]]
          : [['6001', { status: 'Sold', listed: '10/1', clicks: 55 }], ['6002', { status: 'Active', listed: '11/3', clicks: 4 }]];
        for (const [id, card] of order) expect((await send([card], [id]).expect(200)).body.unmatched).toEqual([]);
      }
      const cur = (await rowFor('vehicle:6')).listing;
      expect(cur.id).not.toBe(old.id);
      expect(cur).toMatchObject({ status: 'manual', listing_url: 'https://www.facebook.com/marketplace/item/6002/', removed_at: null });
      const oldH = (await request(app).get(`/m/listings/${old.id}/history`).expect(200)).body;
      expect(oldH.metrics.events.map((e) => e.kind)).toEqual(['posted', 'removed']);
    });

    it('refuses no text, bad links, and a page with no listings on it', async () => {
      await request(app).post('/m/sync').send({}).expect(400);
      await request(app).post('/m/sync').send({ text: 'x', links: 'no' }).expect(400);
      const r = await request(app).post('/m/sync').send({ text: 'Log in to Facebook\nEmail', links: [] }).expect(422);
      expect(r.body.error).toMatch(/Log in to Facebook/);
    });

    it('profiles: titles match only this profile, an item id finds its listing on any profile, and a used profile is hidden, not removed', async () => {
      await request(app).post('/m/profiles').send({ name: '' }).expect(400);
      const dealer = (await request(app).post('/m/profiles').send({ name: 'Dealership', fbUserId: '100' }).expect(201)).body;
      await request(app).post('/m/profiles').send({ name: ' dealership ' }).expect(409);
      const mine = (await request(app).post('/m/profiles').send({ name: 'Personal' }).expect(201)).body;
      const legacy = (await request(app).post('/m/listings/manual').send({ kind: 'vehicle', id: 4, url: 'https://www.facebook.com/marketplace/item/4001/' }).expect(201)).body;
      const other = (await request(app).post('/m/listings/manual').send({ kind: 'vehicle', id: 5, profileId: mine.id }).expect(201)).body;
      const text = `${cars[0].title}\n$7,495\nActive · Listed on 11/1\n${cars[1].title}\n$7,995\nActive · Listed on 11/1`;
      // 4001 has no profile yet: Dealership's read adopts it. Personal's post of car 5 has no link, so Dealership's
      // read of a car-5 card can't be it by id, and a title never matches another profile's listing: recorded as Dealership's own.
      const s1 = (await request(app).post('/m/sync').send({ text, links: [{ href: 'https://www.facebook.com/marketplace/item/4001/', text: cars[0].title }, { href: 'https://www.facebook.com/marketplace/item/5002/', text: cars[1].title }], profileId: dealer.id }).expect(200)).body;
      expect(s1).toMatchObject({ matched: 1, recorded: 1, otherProfile: [] });
      let data = await get();
      expect(data.rows.find((r) => r.key === 'vehicle:4').listing).toMatchObject({ id: legacy.id, profile_id: dealer.id });
      const car5 = data.rows.find((r) => r.key === 'vehicle:5');
      expect(car5.posts.map((p) => p.listing.profile_id).sort()).toEqual([dealer.id, mine.id].sort()); // live on two profiles = two posts
      expect(data.attention).toEqual([]);
      // Synced as Personal by mistake: 4001 is still Dealership's (found by id, never moved), and the log can say so.
      const s2 = (await request(app).post('/m/sync').send({ text: `${cars[0].title}\n$7,495\nActive · Listed on 11/1`, links: [{ href: 'https://www.facebook.com/marketplace/item/4001/', text: cars[0].title }], profileId: mine.id }).expect(200)).body;
      expect(s2).toMatchObject({ matched: 1, recorded: 0, otherProfile: [cars[0].title] });
      expect((await rowFor('vehicle:4')).listing.profile_id).toBe(dealer.id);
      // Sold: both profiles' posts need taking down; the one that doesn't speak for the car is flagged too.
      cars[1].status = 'Sold';
      try {
        data = await get();
        expect(data.rows.find((r) => r.key === 'vehicle:5').state.key).toBe('take-down');
        expect(data.attention).toEqual([expect.objectContaining({ reason: 'profile', title: cars[1].title, state: expect.objectContaining({ key: 'take-down' }) })]);
      } finally { cars[1].status = 'Available'; }
      await request(app).put(`/m/profiles/${mine.id}`).send({ name: 'Me' }).expect(200);
      await request(app).put(`/m/profiles/${dealer.id}`).send({ name: 'Me' }).expect(409);
      expect((await request(app).put(`/m/profiles/${dealer.id}`).send({ hidden: true }).expect(200)).body).toMatchObject({ name: 'Dealership', fb_user_id: '100', hidden: true });
      await request(app).delete(`/m/profiles/${mine.id}`).expect(409);
      const spare = (await request(app).post('/m/profiles').send({ name: 'Spare' }).expect(201)).body;
      await request(app).delete(`/m/profiles/${spare.id}`).expect(200);
      expect(other.profile_id).toBe(mine.id);
    });

    it('with no profile picked, a thing posted on several profiles is left unmatched by title', async () => {
      const a = (await request(app).post('/m/profiles').send({ name: 'A' }).expect(201)).body;
      const b = (await request(app).post('/m/profiles').send({ name: 'B' }).expect(201)).body;
      await request(app).post('/m/listings/manual').send({ kind: 'vehicle', id: 6, profileId: a.id }).expect(201);
      await request(app).post('/m/listings/manual').send({ kind: 'vehicle', id: 6, profileId: b.id }).expect(201);
      const s = (await request(app).post('/m/sync').send({ text: `${cars[2].title}\n$6,200\nActive · Listed on 11/1`, links: [] }).expect(200)).body;
      expect(s).toMatchObject({ matched: 0, recorded: 0, unmatched: [cars[2].title] });
    });

    it('records a link the extension read after Publish once, and assigns a listing to a profile', async () => {
      const p = (await request(app).post('/m/profiles').send({ name: 'A' }).expect(201)).body;
      const run = (await request(app).post('/m/runs').send({ kind: 'vehicle', id: 6 }).expect(201)).body;
      await request(app).patch(`/m/listings/${run.listingId}/published`).send({}).expect(400);
      const l = (await request(app).patch(`/m/listings/${run.listingId}/published`).send({ url: 'https://www.facebook.com/marketplace/item/6100/' }).expect(200)).body;
      expect(l).toMatchObject({ listed_price: 6200, listing_url: 'https://www.facebook.com/marketplace/item/6100/' });
      await request(app).patch(`/m/listings/${run.listingId}/published`).send({ url: 'https://www.facebook.com/marketplace/item/6101/' }).expect(409);
      expect((await request(app).patch(`/m/listings/${run.listingId}/profile`).send({ profileId: p.id }).expect(200)).body.profile_id).toBe(p.id);
      await request(app).patch(`/m/listings/${run.listingId}/profile`).send({ profileId: 999 }).expect(400);
      expect((await request(app).patch(`/m/listings/${run.listingId}/profile`).send({ profileId: null }).expect(200)).body.profile_id).toBeNull();
    });

    it('keeps a listing page with its sign-in tokens blanked', async () => {
      await request(app).post('/m/capture/page').send({ itemId: 1 }).expect(400);
      const page = { blob: `{"fb_dtsg":"SECRET1","marketplace_listing_title":"Washer"}${'x'.repeat(1_500_000)}`, text: 'Washer\n$50', ogTitle: 'Washer', ogDescription: '', ogImage: '' };
      expect((await request(app).post('/m/capture/page').send({ itemId: 1, url: 'https://www.facebook.com/marketplace/item/1/', page }).expect(200)).body).toEqual({ saved: true });
      const { readCapture } = await import('../server/capture.js');
      const saved = readCapture(path.join(dir, 'debug'), 'fb-page').data;
      expect(saved.page.blob).toContain('"fb_dtsg":"[redacted]"');
      expect(saved.page.blob).not.toContain('SECRET1');
    });

    it('adds unmatched live cards as items when asked, and reads item pages for details', async () => {
      make({ addUnmatched: true, followItemPrice: true });
      const item = (await request(app).post('/m/items').send({ title: 'Oak desk', price: 80, description: 'Mine' }).expect(201)).body;
      const text = 'Oak desk\n$75\nActive · Listed on 11/1\nRocking chair\n$30\nIn stock · Listed on 11/2';
      const s = (await request(app).post('/m/sync').send({ text, links: [{ href: 'https://www.facebook.com/marketplace/item/700/', text: 'Oak desk' }] }).expect(200)).body;
      expect(s).toMatchObject({ captured: 2, recorded: 2, added: 1, pull: [expect.objectContaining({ itemId: item.id, url: 'https://www.facebook.com/marketplace/item/700/' })], noAddress: ['Rocking chair'] });
      const rows = (await get()).rows.filter((r) => r.kind === 'item');
      expect(rows.map((r) => r.title).sort()).toEqual(['Oak desk', 'Rocking chair']);
      expect(rows.find((r) => r.id === item.id).price).toBe(75); // Facebook's price wins for an item

      const chair = rows.find((r) => r.title === 'Rocking chair');
      expect((await request(app).post(`/m/items/${chair.id}/fbpage`).send({}).expect(200)).body.url).toBeNull();
      await request(app).post(`/m/items/${chair.id}/fbpage`).send({ url: 'https://evil.com/marketplace/item/1/' }).expect(422);
      expect((await request(app).post(`/m/items/${chair.id}/fbpage`).send({ url: 'https://www.facebook.com/marketplace/item/701/?x=1' }).expect(200)).body.url).toBe('https://www.facebook.com/marketplace/item/701/');

      await request(app).post(`/m/items/${item.id}/pulled`).send({}).expect(422);
      const blanks = (await request(app).post(`/m/items/${item.id}/pulled`).send({ description: 'From FB', category: 'Furniture', photos: ['https://scontent.fbcdn.net/1.jpg', 'https://scontent.fbcdn.net/bad.jpg', 'https://evil.com/x.jpg'] }).expect(200)).body;
      expect(blanks).toMatchObject({ filled: ['category', '1 photo'], photosSaved: 1, photosFailed: 1 });
      expect(blanks.item.description).toBe('Mine'); // blanks only
      expect(fetched).toEqual(['https://scontent.fbcdn.net/1.jpg', 'https://scontent.fbcdn.net/bad.jpg']);
      const over = (await request(app).post(`/m/items/${item.id}/pulled`).send({ description: 'From FB', photos: ['https://scontent.fbcdn.net/2.jpg'], overwrite: true }).expect(200)).body;
      expect(over.item.description).toBe('From FB');
      expect(over.item.images).toHaveLength(1);
      expect(readdirSync(path.join(dir, 'photos'))).toHaveLength(1); // the replaced photo was deleted
    });

    it('keeps job logs in debugDir', async () => {
      await request(app).post('/m/joblog').send({ kind: 'list', status: 'filled' }).expect(400);
      expect((await request(app).post('/m/joblog').send({ kind: 'list', status: 'filled', log: ['ok'] }).expect(200)).body.saved).toBe(true);
    });
  });
}
