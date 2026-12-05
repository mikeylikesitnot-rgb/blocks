/*
 * A fake marketplaceClient and extension for the demo and the UI tests: everything in memory, with the
 * real rules (server/marketplaceRules.js is pure) deciding each row's state and figures.
 */
import { currentListings, isLive, listingMetrics, listingState } from '../server/marketplaceRules.js';

const DAY = 86_400_000;

export function fakeMarketplaceClient({ now = () => new Date('2026-12-05T15:00:00Z'), delay = 0 } = {}) {
  let seq = 100;
  const db = {
    profiles: [{ id: 1, name: 'Dealership', fb_user_id: '1001', fb_name: 'NextGen Cars', created_at: '2026-11-01T00:00:00Z' }, { id: 2, name: 'Personal', fb_user_id: null, fb_name: null, created_at: '2026-11-01T00:00:00Z' }],
    cars: [
      { id: 11, title: '2017 Nissan Versa SV', price: 6200, status: 'Available', soldAt: null, images: [] },
      { id: 12, title: '2013 GMC Sierra 2500 HD Crew Cab', price: 7495, status: 'Available', soldAt: null, images: [] },
      { id: 13, title: '2008 Chevrolet Silverado 1500 LTZ', price: 7995, status: 'Sold', soldAt: '2026-12-01', images: [] },
    ],
    items: [
      { id: 21, title: 'Set of 4 tires 225/65R17', price: 240, category: 'Auto parts', condition: 'Used - Good', description: 'Plenty of tread.', images: [], owner: 'dealership', status: 'Available', notes: null, soldAt: null },
      { id: 22, title: 'Oak desk', price: 80, category: 'Furniture', condition: 'Used - Like New', description: null, images: [], owner: 'personal', status: 'Available', notes: null, soldAt: null },
      { id: 23, title: 'Floor jack', price: 60, category: 'Tools', condition: null, description: null, images: [], owner: 'dealership', status: 'Available', notes: null, soldAt: null },
    ],
    listings: [],
    events: [],
    stats: [],
  };
  const at = (daysAgo) => new Date(now().getTime() - daysAgo * DAY).toISOString();
  const addListing = (row) => { const l = { id: ++seq, relist_of: null, started_by: 'demo', finished_at: null, posted_at: null, listing_url: null, listed_price: null, removed_at: null, profile_id: null, ...row }; db.listings.push(l); return l; };
  const event = (listing_id, kind, o = {}) => db.events.push({ id: ++seq, listing_id, kind, happened_at: o.at ?? now().toISOString(), old_price: o.oldPrice ?? null, new_price: o.newPrice ?? null });
  // Seed: a live car, a sold car still up, an item whose price changed, a stale item.
  const l1 = addListing({ subject_type: 'vehicle', subject_id: 11, profile_id: 1, title: db.cars[0].title, status: 'filled', started_at: at(9), posted_at: at(9), listing_url: 'https://www.facebook.com/marketplace/item/9001/', listed_price: 6200 });
  event(l1.id, 'posted', { at: at(9), newPrice: 6200 });
  db.stats.push({ id: ++seq, listing_id: l1.id, captured_at: at(1), clicks: 48, messages: 3, source: 'scraped' });
  const l2 = addListing({ subject_type: 'vehicle', subject_id: 13, profile_id: 1, title: db.cars[2].title, status: 'manual', started_at: at(20), posted_at: at(20), listing_url: 'https://www.facebook.com/marketplace/item/9003/', listed_price: 7995 });
  event(l2.id, 'posted', { at: at(20), newPrice: 7995 });
  const l3 = addListing({ subject_type: 'item', subject_id: 21, profile_id: 1, title: db.items[0].title, status: 'filled', started_at: at(5), posted_at: at(5), listing_url: 'https://www.facebook.com/marketplace/item/9021/', listed_price: 275 });
  event(l3.id, 'posted', { at: at(5), newPrice: 275 });
  const l4 = addListing({ subject_type: 'item', subject_id: 22, profile_id: 2, title: db.items[1].title, status: 'manual', started_at: at(18), posted_at: at(18), listing_url: 'https://www.facebook.com/marketplace/item/9022/', listed_price: 80 });
  event(l4.id, 'posted', { at: at(18), newPrice: 80 });
  db.stats.push({ id: ++seq, listing_id: l4.id, captured_at: at(1), clicks: 9, source: 'scraped' });

  const wait = () => (delay ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  const fail = (msg) => { throw new Error(msg); };
  const subject = (kind, id) => (kind === 'item' ? db.items : db.cars).find((s) => s.id === id) || null;
  const listing = (id) => db.listings.find((l) => l.id === id) || fail('Listing not found');
  const copy = (v) => JSON.parse(JSON.stringify(v));

  const client = {
    db,
    async list() {
      await wait();
      const rows = [];
      const attention = [];
      const currentIds = new Set();
      for (const [kind, subs] of [['vehicle', db.cars], ['item', db.items]]) {
        const current = currentListings(db.listings, kind);
        for (const s of subs) {
          const l = current[s.id] ?? null;
          if (l) currentIds.add(l.id);
          rows.push({ posts: l ? [{ listing: copy(l), state: listingState(l, s) }] : [], key: `${kind}:${s.id}`, kind, id: s.id, title: s.title, price: s.price, status: s.status, soldAt: s.soldAt, cover: s.images[0] ?? null, owner: s.owner ?? null, item: kind === 'item' ? copy(s) : null, listing: l && copy(l), state: listingState(l, s), metrics: l ? listingMetrics({ listing: l, events: db.events, stats: db.stats, subject: s, now: now() }) : null });
        }
        for (const l of Object.values(current)) if (!subs.some((s) => s.id === l.subject_id) && isLive(l)) { currentIds.add(l.id); attention.push({ reason: 'orphan', kind, listing: copy(l), title: l.title, state: listingState(l, null) }); }
      }
      for (const l of db.listings) if (isLive(l) && !currentIds.has(l.id)) attention.push({ reason: 'superseded', kind: l.subject_type, listing: copy(l), title: l.title, state: { key: 'take-down', label: 'Older post still up', warn: true } });
      return { kinds: [{ kind: 'vehicle', label: 'Car', plural: 'Cars', editable: false }, { kind: 'item', label: 'Item', plural: 'Items', editable: true }], owners: ['dealership', 'personal'], profiles: copy(db.profiles), rows, attention, unmatched: [] };
    },
    async addItem(b) { await wait(); const it = { id: ++seq, ...b, images: b.images ?? [], soldAt: null }; db.items.unshift(it); return copy(it); },
    async saveItem(id, b) { await wait(); const it = db.items.find((i) => i.id === id); Object.assign(it, b, { soldAt: b.status === 'Sold' ? (it.soldAt || now().toISOString().slice(0, 10)) : null }); return copy(it); },
    async removeItem(id) { await wait(); db.items = db.items.filter((i) => i.id !== id); return { ok: true }; },
    async uploadPhoto(file) { await wait(); return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : `blob:${file.name}`; },
    photoUrl: (src) => src,
    async profiles() { return copy(db.profiles); },
    async addProfile(p) { const r = { id: ++seq, name: p.name, fb_user_id: p.fbUserId ?? null, fb_name: p.fbName ?? null }; db.profiles.push(r); return r; },
    async saveProfile(id, p) { const r = db.profiles.find((x) => x.id === id); if (p.name !== undefined) r.name = p.name; if (p.fbUserId !== undefined) r.fb_user_id = p.fbUserId; if (p.fbName !== undefined) r.fb_name = p.fbName; if (p.hidden !== undefined) r.hidden = p.hidden; return r; },
    async removeProfile(id) { if (db.listings.some((l) => l.profile_id === id)) fail('This profile has listings. Hide it instead.'); db.profiles = db.profiles.filter((x) => x.id !== id); return { ok: true }; },
    async startListing({ kind, id, profileId = null }) {
      await wait();
      const s = subject(kind, id) || fail('Not found');
      const l = addListing({ subject_type: kind, subject_id: id, profile_id: profileId, title: s.title, status: 'running', started_at: now().toISOString() });
      return { listingId: l.id, kind, subjectId: id, title: s.title, price: s.price, profileId, listing: { title: s.title, price: s.price }, photos: s.images };
    },
    async relist(listingId, { profileId } = {}) { const old = listing(listingId); const r = await client.startListing({ kind: old.subject_type, id: old.subject_id, profileId: profileId ?? old.profile_id }); listing(r.listingId).relist_of = old.id; return r; },
    async finishRun(id, status) { const l = listing(id); if (l.status !== 'running') fail('That run has already finished.'); l.status = status; l.finished_at = now().toISOString(); return copy(l); },
    async markPosted(id, url, price) {
      const l = listing(id);
      if (!l.posted_at) event(id, 'posted', { newPrice: price });
      else if (l.listed_price != null && Math.round(l.listed_price) !== Math.round(price)) event(id, 'price', { oldPrice: l.listed_price, newPrice: price });
      Object.assign(l, { posted_at: l.posted_at ?? now().toISOString(), listing_url: url || l.listing_url, listed_price: price, removed_at: null });
      return copy(l);
    },
    async markRemoved(id) { const l = listing(id); if (!l.posted_at) fail('That listing was never marked as posted.'); if (!l.removed_at) { l.removed_at = now().toISOString(); event(id, 'removed'); } return copy(l); },
    async markRenewed(id) { const l = listing(id); if (!isLive(l)) fail('Only a live listing can be renewed.'); event(id, 'renewed'); return copy(l); },
    async recordManual({ kind, id, url, price, profileId = null }) { const s = subject(kind, id); const t = now().toISOString(); const l = addListing({ subject_type: kind, subject_id: id, profile_id: profileId, title: s.title, status: 'manual', started_at: t, finished_at: t, posted_at: t, listing_url: url || null, listed_price: price ?? s.price }); event(l.id, 'posted', { newPrice: l.listed_price }); return copy(l); },
    async startTakedown(id) { const l = listing(id); if (!isLive(l)) fail('That listing is not live.'); return { listingId: id, title: l.title, url: l.listing_url, profileId: l.profile_id }; },
    async saveStats(id, s) { db.stats.push({ id: ++seq, listing_id: id, captured_at: now().toISOString(), source: 'manual', ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v === '' ? null : Number(v)])) }); return {}; },
    async history(id) { const l = listing(id); return { listing: copy(l), metrics: listingMetrics({ listing: l, events: db.events, stats: db.stats, now: now(), history: true }) }; },
    async bulk(action, ids) {
      const fn = { removed: client.markRemoved, renewed: client.markRenewed, price: async (id) => { const l = listing(id); return client.markPosted(id, l.listing_url, subject(l.subject_type, l.subject_id).price); } }[action];
      const results = [];
      for (const id of ids) { try { await fn(id); results.push({ id, ok: true }); } catch (e) { results.push({ id, ok: false, error: e.message }); } }
      return { results };
    },
    async sync() { await wait(); return { captured: db.listings.filter(isLive).length, matched: db.listings.filter(isLive).length, recorded: 0, updated: 0, added: 0, unmatched: [], pull: [], noAddress: [], check: [] }; },
    async fbPage() { return { url: null }; },
    async savePulled(itemId) { return { item: copy(db.items.find((i) => i.id === itemId)), filled: [], photosSaved: 0, photosFailed: 0 }; },
    async saveJobLog() { return { saved: false }; },
  };
  return client;
}

/** A pretend extension: fills, takes down and reads instantly, signed in as `account`. */
export function fakeFbExtension({ version = '0.19.0', account = { id: '1001', name: 'NextGen Cars' }, confirmTakedown = true, fail = null } = {}) {
  const sent = [];
  return {
    id: 'fake', name: 'Project Hub extension', minVersion: '0.18.0', sent, last: { version, account },
    installMessage: (min = '0.18.0') => `Install or update the Project Hub extension (${min}+) in this Chrome to use Facebook from here.`,
    async version() { if (fail === 'missing') throw new Error('Install or update the Project Hub extension (0.18.0+) in this Chrome to use Facebook from here.'); return { version, account }; },
    async send(msg) {
      sent.push(msg);
      if (msg.type === 'fblist') return { ok: true, data: { filled: ['Title', 'Price', 'Photos'], manual: ['Location'] } };
      if (msg.type === 'fbtakedown') return { ok: true, data: { confirmed: confirmTakedown, note: confirmTakedown ? 'Facebook shows it sold.' : 'The page looked different.' } };
      if (msg.type === 'fbstats') return { ok: true, data: { text: 'x', links: [] } };
      return { ok: false, error: 'unknown' };
    },
  };
}
