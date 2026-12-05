/*
 * Ported from Project Hub's fbitems-ph266.test.ts: one card whose page carries two ids (the real Dec 5
 * Your listings read) stays on the listing the person kept; plus the captured-page scrubbing and the
 * narrow-window status lines that read carries.
 */
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marketplaceRouter, memoryMarketplaceStore, scrubPageData, parseSellingText, attachItemIds } from '../server/marketplace.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sync = JSON.parse(readFileSync(path.join(HERE, 'fixtures', 'marketplace', 'fb-sync-washer-two-ids.json'), 'utf8')).data;
const WASHER = 'Samsung 4.5 Cu. Ft. Steam Washer — NOT WORKING / Parts or Repair';
const KEPT = 'https://www.facebook.com/marketplace/item/28684363064596275/';
const OTHER = 'https://www.facebook.com/marketplace/item/29163982846588204/';

function setup() {
  const store = memoryMarketplaceStore();
  const app = express();
  app.use('/m', marketplaceRouter({ store, onError: (e) => { throw e; } }));
  return { api: request(app), store };
}
async function washer() {
  const c = setup();
  const item = (await c.api.post('/m/items').send({ title: WASHER, price: 50 }).expect(201)).body;
  const row = (await c.api.post('/m/listings/manual').send({ kind: 'item', id: item.id, url: KEPT, price: 50 }).expect(201)).body;
  return { ...c, item, row };
}
const pullFor = (body, itemId) => body.pull.find((p) => p.itemId === itemId)?.url;
const rowsFor = (store, itemId) => store.db.listings.filter((l) => l.subject_id === itemId).map((l) => ({ id: l.id, listing_url: l.listing_url, removed_at: l.removed_at }));

describe('the real Dec 5 read', () => {
  it('parses every card, including statuses split over lines by a narrow window', () => {
    const cards = attachItemIds(parseSellingText(sync.text, new Date('2026-12-05T15:00:00Z')), sync.links);
    expect(cards).toHaveLength(15);
    expect(cards[0]).toMatchObject({ title: WASHER, price: 50, originalPrice: 70, status: 'Active', listedOn: '2026-11-05', clicks: 142 });
    expect(cards.find((c) => c.title.startsWith('2016 Nissan Versa Sedan')).status).toBe('Out of Stock');
  });
});

describe('one card, two ids on the page', () => {
  it('keeps the listing the person kept and reads its page; no second listing is recorded', async () => {
    const { api, store, item, row } = await washer();
    const r = (await api.post('/m/sync').send(sync).expect(200)).body;
    expect(pullFor(r, item.id)).toBe(KEPT);
    expect(rowsFor(store, item.id)).toEqual([{ id: row.id, listing_url: KEPT, removed_at: null }]);
  });

  it('an older copy that was recorded and since marked removed stays removed, and the kept one is read', async () => {
    const { api, store, item, row } = await washer();
    store.db.listings.find((l) => l.id === row.id).started_at = '2026-12-01T00:00:00.000Z';
    const other = (await api.post('/m/listings/manual').send({ kind: 'item', id: item.id, url: OTHER, price: 50 }).expect(201)).body;
    await api.patch(`/m/listings/${other.id}/removed`).expect(200);
    const r = (await api.post('/m/sync').send(sync).expect(200)).body;
    expect(pullFor(r, item.id)).toBe(KEPT);
    expect(store.db.listings.find((l) => l.id === other.id).removed_at).not.toBeNull();
    expect((await api.get('/m/')).body.rows.find((x) => x.id === item.id).listing.id).toBe(row.id);
  });

  it('an old Sold card never moves onto the live listing (and never takes it down)', async () => {
    const { api, store, item, row } = await washer();
    const sold = { text: `Your listings\n${WASHER}\n$60\nSold · Listed on 10/1\n9 clicks on listing`, links: [{ href: KEPT, text: '' }, { href: OTHER, text: WASHER }] };
    await api.post('/m/sync').send(sold).expect(200);
    const l = store.db.listings.find((x) => x.id === row.id);
    expect([l.removed_at, l.listed_price]).toEqual([null, 50]);
    expect((await api.get('/m/')).body.rows.find((x) => x.id === item.id).state.key).toBe('posted');
  });

  it("a second live post whose title only contains the item's keeps its own listing", async () => {
    const { api, store, item } = await washer();
    const two = { text: `Your listings\n${WASHER} (2)\n$50\nActive · Listed on 11/20\n1 click on listing\n${WASHER}\n$50\nActive · Listed on 11/5\n3 clicks on listing`, links: [{ href: KEPT, text: '' }, { href: OTHER, text: `${WASHER} (2)` }] };
    await api.post('/m/sync').send(two).expect(200);
    expect(rowsFor(store, item.id).map((x) => x.listing_url).sort()).toEqual([KEPT, OTHER].sort());
  });

  it('two cards of one title still keep their own listings', async () => {
    const { api, store, item } = await washer();
    const twice = { text: `Your listings\n${WASHER}\n$50\nActive · Listed on 11/5\n3 clicks on listing\n${WASHER}\n$50\nActive · Listed on 11/20\n1 click on listing`, links: [{ href: KEPT, text: '' }, { href: OTHER, text: WASHER }] };
    await api.post('/m/sync').send(twice).expect(200);
    expect(rowsFor(store, item.id).map((x) => x.listing_url).sort()).toEqual([KEPT, OTHER].sort());
  });
});

describe('listing pages kept as captures', () => {
  it('blanks sign-in secrets in the page data and keeps the listing data', () => {
    const blob = '["DTSGInitialData",[],{"token":"AbC:1"},258],["LSD",[],{"token":"zz9"},323],{"fb_dtsg":"NAc","access_token":"EAAB","xs":"q1","c_user":"100"}'
      + ' /ajax?fb_dtsg=NAc&jazoest=2&x=1 {\\"accessToken\\":\\"abc\\"} {"marketplace_listing_title":"Washer","max_size":"2","listing_price":{"amount":"50.00"}}';
    const out = scrubPageData(blob);
    for (const secret of ['AbC:1', 'zz9', 'NAc', 'EAAB', 'q1', '"100"', 'jazoest=2', 'abc']) expect(out).not.toContain(secret);
    expect(out).toContain('"marketplace_listing_title":"Washer"');
    expect(out).toContain('"max_size":"2"');
    expect(out).toContain('"amount":"50.00"');
  });

  it('blanks tokens in escaped and URL-encoded query strings, and escaped quotes inside a value', () => {
    const out = scrubPageData('"u":"/a?x=1\\u0026fb_dtsg=SECRETQ\\u0026y=2" q=a%26fb_dtsg%3DSECRETP%26b=1 {"token":"a\\"bSECRETR"} {\\"fb_dtsg\\":\\"SECRETS\\"}');
    for (const secret of ['SECRETQ', 'SECRETP', 'SECRETR', 'SECRETS']) expect(out).not.toContain(secret);
    expect(out).toContain('y=2');
  });
});

describe('attachItemIds', () => {
  it("never gives the 'Desk lamp' card's id to 'Desk'", () => {
    const cards = [{ title: 'Desk lamp', fbItemId: null }, { title: 'Desk', fbItemId: null }];
    const out = attachItemIds(cards, [{ href: 'https://www.facebook.com/marketplace/item/1/', text: 'Desk lamp' }, { href: 'https://www.facebook.com/marketplace/item/2/', text: 'Oak Desk' }]);
    expect(out.map((c) => c.fbItemId)).toEqual(['1', '2']);
  });
});
