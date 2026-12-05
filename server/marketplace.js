/*
 * Facebook Marketplace manager, server half (promoted from AutoDealer's Marketplace tab and Project
 * Hub's FB items, which ran the same rules twice). Pairs with <MarketplaceManager> from
 * @mn/blocks/marketplace and with the Project Hub Chrome extension, which does the Facebook part in
 * the person's own Chrome with their own login. This side only records what it reports, and never
 * claims more than Facebook showed:
 *
 *   - a run that filled the form is `filled`, not live: `posted_at` is set by a person or by a sync
 *     that sees the post on Facebook;
 *   - a take-down is recorded only when Facebook then shows the post sold (or a person says so);
 *   - "take it down", "update the price", stale and renew-due are worked out on read, never stored.
 *
 * What can be listed: the router's own items (marketplace_items: title, price, photos…) plus any kind
 * the app passes in `subjects` (AutoDealer's cars). Several Facebook accounts are told apart as
 * profiles: every listing and every stats reading records the profile it was made from.
 *
 *   GET    /                          {kinds, owners, profiles, rows, attention, unmatched}
 *   POST   /items  PUT /items/:id  DELETE /items/:id
 *   POST   /photos                    one image as raw bytes (image/jpeg|png|webp) -> {name}
 *   GET    /photos/:name
 *   GET    /profiles  POST /profiles  PUT /profiles/:id  DELETE /profiles/:id
 *   POST   /runs                      {kind, id, profileId?, description?} the ad for List on Facebook; opens a `running` row
 *   PATCH  /listings/:id/run          {status: filled|error|cancelled} closes a running row
 *   PATCH  /listings/:id/posted       {url?, price} it is live (or a new price)
 *   PATCH  /listings/:id/removed      taken down   ·   PATCH /listings/:id/renewed
 *   POST   /listings/manual           {kind, id, url?, price?, profileId?} a post made by hand
 *   PATCH  /listings/:id/published    {url, price?} a link the extension read after Publish (409 once recorded)
 *   PATCH  /listings/:id/profile      {profileId|null} which profile posted it
 *   POST   /listings/:id/relist       {profileId?, description?} a fresh run for the same thing, linked to this one
 *   POST   /listings/:id/takedown     the posted listing's title, link and profile (writes nothing)
 *   POST   /listings/:id/stats        {clicks, saves, shares, messages} typed in by hand
 *   GET    /listings/:id/history      the listing's figures with its events and snapshots
 *   POST   /listings/bulk             {action: removed|renewed|price, ids} -> {results: [{id, ok, error?}]}
 *   POST   /sync                      {text, links, profileId?} what the extension read on Your listings
 *   POST   /items/:id/fbpage          {url?} the item's Facebook page address (saves a pasted link once)
 *   POST   /items/:id/pulled          {title, description, …, photos, overwrite?} what the extension read there
 *   POST   /joblog                    a finished job's log, kept in debugDir (when set)
 *   POST   /capture/page              {itemId, url, page} one listing page as read, sign-in tokens blanked, kept in debugDir
 */
import express from 'express';
import { randomUUID } from 'node:crypto';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { saveCapture } from './capture.js';
import {
  activeOnFb, attachItemIds, buildItemListing, cleanCards, cleanItem, cleanListingUrl, cleanManualStats, cleanPrice, cleanProfile,
  cleanPulled, currentListings, fbItemId, fbItemPageUrl, isLive, itemSoldAt, listingMetrics, listingsByProfile, listingState, matchCard, MAX_PAGE_BLOB, MAX_PHOTOS,
  parseSellingText, PHOTO_NAME, pulledNotes, RUN_ENDS, sameTitle, scrubPageData, titleFit, unmatchedFromLatestSync,
} from './marketplaceRules.js';

export * from './marketplaceRules.js';
export {
  memoryMarketplaceStore, pgMarketplaceStore, sqliteMarketplaceStore, marketplaceSchemaSql, marketplaceSqliteSchemaSql,
} from './marketplaceStores.js';

export const MARKETPLACE_LIMITS = Object.freeze({ photoBytes: 5 * 1024 * 1024, syncText: 500_000, syncLinks: 500, bulk: 200 });
const EXT_BY_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const fail = (status, message) => Object.assign(new Error(message), { status });

/** An item row as the page sees it. */
export const formatItem = (r) => ({
  id: r.id, title: r.title, price: r.price, category: r.category, condition: r.item_condition, description: r.description,
  images: r.images, owner: r.owner, status: r.status, notes: r.notes, soldAt: r.sold_at, createdAt: r.created_at, updatedAt: r.updated_at,
});

/**
 * The rules applied to a store, without Express: the router is a thin layer over this, and an app
 * can call it directly (AutoDealer's Vehicles tab reads each car's listing state from list()).
 *
 * subjects: { [kind]: { label, plural, list() -> [subject], get(id) -> subject|null, listing(subject, {description}) -> fields,
 *             fit?(subject, title) -> 0|1|2 } } where subject is {id, title, price, status, soldAt, images, ...}.
 */
export function marketplaceEngine({
  store,
  photosDir,
  subjects = {},
  owners = [],
  allowImage = () => false,
  itemListing = (item, fields) => fields,
  addUnmatched = false,
  followItemPrice = false,
  itemLabel = { label: 'Item', plural: 'Items' },
  fetch: fetchFn = globalThis.fetch,
  now = () => new Date(),
} = {}) {
  if (!store || typeof store.listings !== 'function') throw new Error('marketplaceEngine needs a store (pgMarketplaceStore, sqliteMarketplaceStore or memoryMarketplaceStore)');
  if (subjects.item) throw new Error('"item" is the built-in kind; give your own kind another name');
  const stamp = () => now().toISOString();
  const kinds = [...Object.keys(subjects), 'item'];

  // ---- photos
  const savePhotoBytes = (buf, mime) => {
    const ext = EXT_BY_MIME[String(mime).split(';')[0].trim().toLowerCase()];
    if (!photosDir || !ext || !buf?.length || buf.length > MARKETPLACE_LIMITS.photoBytes) return null;
    mkdirSync(photosDir, { recursive: true });
    const name = `${randomUUID()}.${ext}`;
    writeFileSync(path.join(photosDir, name), buf);
    return name;
  };
  const fetchPhoto = async (url) => {
    try {
      const res = await fetchFn(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      if (Number(res.headers.get('content-length') ?? 0) > MARKETPLACE_LIMITS.photoBytes) return { error: 'too large' };
      const type = res.headers.get('content-type') ?? '';
      // Read with the cap enforced as it comes, so a missing content-length can't fill memory.
      const parts = [];
      let size = 0;
      if (res.body?.getReader) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > MARKETPLACE_LIMITS.photoBytes) { await reader.cancel().catch(() => {}); return { error: 'too large' }; }
          parts.push(value);
        }
      } else parts.push(new Uint8Array(await res.arrayBuffer()));
      const name = savePhotoBytes(Buffer.concat(parts.map((p) => Buffer.from(p))), type);
      return name ? { name } : { error: `not an image: ${type || 'no type'}` };
    } catch (e) {
      return { error: String(e?.message || e).slice(0, 200) };
    }
  };
  const removePhotos = (names) => {
    for (const n of names || []) if (photosDir && PHOTO_NAME.test(n)) { try { unlinkSync(path.join(photosDir, n)); } catch { /* already gone */ } }
  };

  // ---- subjects
  const itemSubject = (r) => ({ id: r.id, title: r.title, price: r.price, status: r.status, soldAt: r.sold_at, images: r.images, owner: r.owner });
  const loadSubjects = async (kind) => (kind === 'item' ? (await store.items()).map(itemSubject) : (await subjects[kind].list()) || []);
  const getSubject = async (kind, id) => {
    if (kind === 'item') { const r = await store.item(id); return r ? itemSubject(r) : null; }
    if (!subjects[kind]) throw fail(400, `Unknown kind: ${kind}`);
    return (await subjects[kind].get(id)) || null;
  };
  const fitFor = (kind) => (kind === 'item' ? titleFit : subjects[kind].fit || titleFit);

  const checkProfile = async (profileId) => {
    if (profileId == null || profileId === '') return null;
    const id = Number(profileId);
    if (!Number.isInteger(id) || !(await store.profiles()).some((p) => p.id === id)) throw fail(400, 'Unknown profile');
    return id;
  };
  const listingOr404 = async (id) => {
    const l = await store.listing(id);
    if (!l) throw fail(404, 'Listing not found');
    return l;
  };
  const event = (listingId, kind, o = {}) => store.addEvent({
    listing_id: listingId, kind, happened_at: o.at ?? stamp(), old_price: o.oldPrice ?? null, new_price: o.newPrice ?? null, created_by: o.by ?? null,
  });

  // ---- read
  async function list() {
    const [listings, events, stats, profiles, items] = await Promise.all([store.listings(), store.events(), store.stats(), store.profiles(), store.items()]);
    const at = now();
    const rows = [];
    const attention = [];
    const shown = new Set();
    const metricsFor = (listing, subject) => listingMetrics({ listing, events, stats, subject, now: at });
    for (const kind of kinds) {
      const subs = kind === 'item' ? items.map(itemSubject) : await loadSubjects(kind);
      const current = currentListings(listings, kind);
      const byProfile = listingsByProfile(listings, kind);
      const known = new Set(subs.map((s) => s.id));
      for (const s of subs) {
        const listing = current[s.id] ?? null;
        const posts = (byProfile[s.id] ?? []).map((l) => ({ listing: l, state: listingState(l, s) }));
        for (const p of posts) shown.add(p.listing.id);
        if (listing) shown.add(listing.id);
        // A thing live on two profiles is two posts: the other profile's post needs its own take-down or price fix.
        for (const p of posts) if (p.listing.id !== listing?.id && p.state?.warn) attention.push({ reason: 'profile', kind, listing: p.listing, title: s.title, state: p.state });
        const item = kind === 'item' ? formatItem(items.find((i) => i.id === s.id)) : null;
        rows.push({
          key: `${kind}:${s.id}`, kind, id: s.id, title: s.title, price: Number(s.price), status: s.status, soldAt: s.soldAt ?? null,
          cover: s.images?.[0] ?? null, owner: s.owner ?? null, item, listing, posts,
          state: listingState(listing, s), metrics: listing ? metricsFor(listing, s) : null,
        });
      }
      // A live post of something deleted here: shown, flagged, until it is taken down.
      for (const [id, posts] of Object.entries(byProfile)) {
        if (known.has(Number(id))) continue;
        for (const l of posts) {
          if (!isLive(l)) continue;
          shown.add(l.id);
          attention.push({ reason: 'orphan', kind, listing: l, title: l.title || 'Facebook listing', state: listingState(l, null) });
        }
      }
    }
    // An older post still up on the same profile after a relist (or a second post): the newer one speaks for the thing.
    for (const l of listings) {
      if (!isLive(l) || shown.has(l.id) || l.subject_type == null) continue;
      attention.push({ reason: 'superseded', kind: l.subject_type, listing: l, title: l.title || 'Facebook listing', state: { key: 'take-down', label: 'Older post still up', warn: true } });
    }
    // Each profile's newest sync speaks for its own unmatched cards.
    const syncedAs = [...new Set(stats.filter((x) => x.source === 'scraped').map((x) => x.profile_id ?? null))];
    const unmatched = syncedAs.flatMap((profileId) => unmatchedFromLatestSync(stats, listings, { profileId }));
    return {
      kinds: kinds.map((k) => (k === 'item' ? { kind: 'item', ...itemLabel, editable: true } : { kind: k, label: subjects[k].label || k, plural: subjects[k].plural || subjects[k].label || k, editable: false })),
      owners, profiles, rows, attention, unmatched,
    };
  }

  async function history(id) {
    const listing = await listingOr404(id);
    const [events, stats] = await Promise.all([store.events(), store.stats()]);
    const subject = listing.subject_type ? await getSubject(listing.subject_type, listing.subject_id).catch(() => null) : null;
    return { listing, metrics: listingMetrics({ listing, events, stats, subject, now: now(), history: true }) };
  }

  // ---- items
  const toRow = (item, previousSold = null) => ({
    title: item.title, price: item.price, category: item.category, item_condition: item.condition, description: item.description,
    images: item.images, owner: item.owner, status: item.status, notes: item.notes, sold_at: itemSoldAt(item.status, previousSold, now()),
  });
  async function addItem(body) {
    const { item, error } = cleanItem(body, { owners, allowImage });
    if (!item) throw fail(400, error);
    return formatItem(await store.addItem(toRow(item)));
  }
  async function updateItem(id, body) {
    const { item, error } = cleanItem(body, { owners, allowImage });
    if (!item) throw fail(400, error);
    const before = await store.item(id);
    if (!before) throw fail(404, 'Item not found');
    const saved = await store.updateItem(id, toRow(item, before.sold_at));
    removePhotos(before.images.filter((n) => !item.images.includes(n))); // a photo taken off is deleted from disk
    return formatItem(saved);
  }
  /** Deletes the item and its photos. Its listings stay (with their title): a post may still be up on Facebook. */
  async function removeItem(id) {
    const before = await store.item(id);
    if (!before) throw fail(404, 'Item not found');
    await store.removeItem(id);
    removePhotos(before.images);
  }

  // ---- runs and listings
  async function startRun({ kind, id, profileId, description, relistOf = null, by = null }) {
    if (!kinds.includes(kind)) throw fail(400, `Unknown kind: ${kind}`);
    const subject = await getSubject(kind, id);
    if (!subject) throw fail(404, kind === 'item' ? 'Item not found' : `${subjects[kind]?.label || kind} not found`);
    const profile = await checkProfile(profileId);
    const text = typeof description === 'string' && description.trim() ? description.slice(0, 5000) : null;
    let fields;
    if (kind === 'item') {
      const row = await store.item(id);
      const base = buildItemListing(formatItem(row));
      fields = await itemListing(formatItem(row), text ? { ...base, description: text } : base);
    } else {
      fields = await subjects[kind].listing(subject, { description: text });
    }
    const row = await store.addListing({
      subject_type: kind, subject_id: subject.id, profile_id: profile, relist_of: relistOf, title: String(subject.title).slice(0, 150),
      status: 'running', started_by: by, started_at: stamp(),
    });
    return { listingId: row.id, kind, subjectId: subject.id, title: subject.title, price: Number(subject.price), profileId: profile, listing: fields, photos: (subject.images || []).slice(0, MAX_PHOTOS) };
  }

  async function closeRun(id, status) {
    if (!RUN_ENDS.includes(status)) throw fail(400, `status must be one of ${RUN_ENDS.join(', ')}`);
    const l = await store.listing(id);
    if (!l || l.status !== 'running') throw fail(409, "That run has already finished (or doesn't exist).");
    return store.updateListing(id, { status, finished_at: stamp() });
  }

  async function markPosted(id, body = {}, by = null) {
    const { url, error: urlError } = cleanListingUrl(body.url);
    if (urlError) throw fail(400, urlError);
    const { price, error: priceError } = cleanPrice(body.price);
    if (priceError) throw fail(400, priceError);
    if (price == null) throw fail(400, 'Give the price it was listed at.');
    const was = await listingOr404(id);
    const row = await store.updateListing(id, { posted_at: was.posted_at ?? stamp(), listing_url: url ?? was.listing_url, listed_price: price, removed_at: null });
    if (!was.posted_at) await event(id, 'posted', { newPrice: price, by });
    else {
      if (was.removed_at) await event(id, 'reposted', { by });
      if (was.listed_price != null && Math.round(was.listed_price) !== Math.round(price)) await event(id, 'price', { oldPrice: was.listed_price, newPrice: price, by });
    }
    return row;
  }

  async function markRemoved(id, by = null) {
    const was = await listingOr404(id);
    if (!was.posted_at) throw fail(409, 'That listing was never marked as posted.');
    if (was.removed_at) return was;
    const row = await store.updateListing(id, { removed_at: stamp() });
    await event(id, 'removed', { by });
    return row;
  }

  async function markRenewed(id, by = null) {
    const was = await listingOr404(id);
    if (!isLive(was)) throw fail(409, 'Only a live listing can be renewed.');
    await event(id, 'renewed', { by });
    return was;
  }

  /** The thing's price as the listed price: "I changed the price on Facebook". */
  async function markPriceUpdated(id, by = null) {
    const was = await listingOr404(id);
    if (!isLive(was)) throw fail(409, 'Only a live listing has a Facebook price.');
    const subject = was.subject_type ? await getSubject(was.subject_type, was.subject_id) : null;
    if (!subject) throw fail(409, 'The thing this listing is for was deleted.');
    return markPosted(id, { url: was.listing_url, price: subject.price }, by);
  }

  async function recordManual({ kind, id, url: rawUrl, price: rawPrice, profileId, by = null }) {
    if (!kinds.includes(kind)) throw fail(400, `Unknown kind: ${kind}`);
    const subject = await getSubject(kind, id);
    if (!subject) throw fail(404, 'Not found');
    const { url, error: urlError } = cleanListingUrl(rawUrl);
    if (urlError) throw fail(400, urlError);
    const { price, error: priceError } = cleanPrice(rawPrice ?? subject.price);
    if (priceError) throw fail(400, priceError);
    const profile = await checkProfile(profileId);
    const at = stamp();
    const row = await store.addListing({
      subject_type: kind, subject_id: subject.id, profile_id: profile, title: String(subject.title).slice(0, 150), status: 'manual',
      started_by: by, started_at: at, finished_at: at, posted_at: at, listing_url: url, listed_price: price ?? Number(subject.price),
    });
    await event(row.id, 'posted', { at, newPrice: row.listed_price, by });
    return row;
  }

  /** A fresh post of the same thing (an old or taken-down listing). The old row keeps its history; if it's still up it shows as "Older post still up". */
  async function relist(id, { profileId, description, by = null } = {}) {
    const was = await listingOr404(id);
    if (!was.posted_at) throw fail(409, 'Only a listing that went live can be relisted.');
    if (was.subject_type == null) throw fail(409, 'That listing is not tied to anything here.');
    return startRun({ kind: was.subject_type, id: was.subject_id, profileId: profileId === undefined ? was.profile_id : profileId, description, relistOf: was.id, by });
  }

  async function takedownInfo(id) {
    const l = await listingOr404(id);
    if (!l.posted_at) throw fail(409, 'That listing was never marked as posted.');
    if (l.removed_at) throw fail(409, 'That listing is already marked as taken down.');
    return { listingId: l.id, title: l.title || 'Facebook listing', url: l.listing_url, profileId: l.profile_id };
  }

  /** A link the extension read after Publish: saved only on a row that isn't recorded as posted yet. */
  async function markPublished(id, body = {}, by = null) {
    const was = await listingOr404(id);
    if (was.posted_at) throw fail(409, 'That listing is already recorded as posted.');
    const { url, error } = cleanListingUrl(body.url);
    if (error || !url) throw fail(400, error || 'Give the listing link.');
    const subject = was.subject_type ? await getSubject(was.subject_type, was.subject_id) : null;
    return markPosted(id, { url, price: body.price ?? subject?.price ?? was.listed_price }, by);
  }

  async function assignProfile(id, profileId) {
    await listingOr404(id);
    return store.updateListing(id, { profile_id: await checkProfile(profileId) });
  }

  async function manualStats(id, body, by = null) {
    const { stats, error } = cleanManualStats(body);
    if (error) throw fail(400, error);
    const l = await listingOr404(id);
    if (!l.posted_at) throw fail(409, 'That listing was never marked as posted.');
    return store.addStat({ listing_id: id, profile_id: l.profile_id, title: l.title, ...stats, source: 'manual', captured_by: by });
  }

  async function bulk(action, ids, by = null) {
    const fn = { removed: markRemoved, renewed: markRenewed, price: markPriceUpdated }[action];
    if (!fn) throw fail(400, 'action must be removed, renewed or price');
    if (!Array.isArray(ids) || !ids.length || ids.length > MARKETPLACE_LIMITS.bulk || ids.some((i) => !Number.isInteger(i) || i < 1)) {
      throw fail(400, `ids must be 1 to ${MARKETPLACE_LIMITS.bulk} listing ids`);
    }
    const results = [];
    for (const id of [...new Set(ids)]) {
      try { await fn(id, by); results.push({ id, ok: true }); } catch (e) { results.push({ id, ok: false, error: e.message }); }
    }
    return { results };
  }

  // ---- profiles
  const nameTaken = async (name, id = null) => (await store.profiles()).some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase());
  async function addProfile(body) {
    const { profile, error } = cleanProfile(body);
    if (!profile) throw fail(400, error);
    if (await nameTaken(profile.name)) throw fail(409, 'There is already a profile with that name.');
    return store.addProfile(profile);
  }
  /** Changes only what the body names: a rename keeps the link, hiding keeps the name. */
  async function updateProfile(id, body = {}) {
    const was = (await store.profiles()).find((p) => p.id === id);
    if (!was) throw fail(404, 'Profile not found');
    const merged = {
      name: body.name ?? was.name,
      fbUserId: body.fbUserId !== undefined ? body.fbUserId : was.fb_user_id,
      fbName: body.fbName !== undefined ? body.fbName : was.fb_name,
      hidden: body.hidden !== undefined ? body.hidden === true : was.hidden,
    };
    const { profile, error } = cleanProfile(merged);
    if (!profile) throw fail(400, error);
    if (await nameTaken(profile.name, id)) throw fail(409, 'There is already a profile with that name.');
    return store.updateProfile(id, profile);
  }
  /** A profile with listings is hidden, not removed: its listings keep saying who posted them. */
  async function removeProfile(id) {
    if ((await store.listings()).some((l) => l.profile_id === id)) throw fail(409, 'This profile has listings. Hide it instead.');
    await store.removeProfile(id);
  }

  // ---- sync
  /**
   * One read of Your listings, from `profileId`'s Facebook account. For each card: find the listing it
   * is (recording one for a thing posted by hand), bring the row in line with what Facebook shows
   * (link, date, price, sold), note a renewal, and store the counters. Listings of another profile are
   * never matched; a listing with no profile yet is adopted by this one.
   */
  async function ingest(cards, { profileId = null, by = null, pageIds = [] } = {}) {
    const profile = await checkProfile(profileId);
    const capturedAt = stamp();
    const all = await store.listings();
    // A Facebook item id belongs to one account, so it finds its listing whatever the profile. A title
    // only matches listings of this profile (or of none); with no profile, a thing posted on several
    // profiles is left unmatched rather than pinned on the wrong one.
    const listings = all.filter((l) => profile == null || l.profile_id == null || l.profile_id === profile);
    const onPage = new Set(pageIds);
    const events = await store.events();
    const stats = await store.stats();
    const pools = {};
    const multi = {};
    for (const kind of kinds) {
      pools[kind] = await loadSubjects(kind);
      multi[kind] = profile == null ? new Set(Object.entries(listingsByProfile(all, kind)).filter(([, rows]) => rows.length > 1).map(([id]) => Number(id))) : new Set();
    }
    const added = [];
    const seen = new Set();
    const summary = { captured: 0, matched: 0, recorded: 0, updated: 0, added: 0, unmatched: [], otherProfile: [], pull: [], noAddress: [], check: [] };

    for (const read of cards) {
      let card = read;
      // Items added by this sync match only by exact title, so "Desk" isn't filed under a "Desk lamp" added a moment ago.
      const kindPools = kinds.map((kind) => ({ kind, fit: fitFor(kind), multi: multi[kind], subjects: kind === 'item' ? [...pools.item, ...added.filter((a) => sameTitle(a.title, card.title))] : pools[kind] }));
      const byId = card.fbItemId ? all.find((l) => fbItemId(l.listing_url) === card.fbItemId) : null;
      const match = byId ? { listingId: byId.id } : matchCard(card, { listings, kinds: kindPools });
      if (byId && profile != null && byId.profile_id != null && byId.profile_id !== profile) summary.otherProfile.push(card.title);
      let listing = null;
      let target = match;
      let staleCard = false;
      if (match?.listingId) {
        let found = all.find((l) => l.id === match.listingId);
        // Project Hub PH-266: the page can carry two ids for one card (the post the person keeps, and another copy
        // titled in its data). When the thing's live listing has its own id on this page too, the card is that
        // listing, even if the other id was once recorded and since marked removed. Only for an active card that is
        // the one card on the page fitting the thing, and only when the card's own id isn't another live listing.
        const cur = found.subject_type ? currentListings(all, found.subject_type)[found.subject_id] : null;
        const curId = cur ? fbItemId(cur.listing_url) : null;
        const ownRow = card.fbItemId ? all.find((l) => fbItemId(l.listing_url) === card.fbItemId) : null;
        const subj = cur ? pools[cur.subject_type]?.find((x) => x.id === cur.subject_id) : null;
        if (cur && curId && subj && curId !== card.fbItemId && onPage.has(curId) && isLive(cur) && activeOnFb(card)
          && (!ownRow || ownRow.removed_at || ownRow.id === cur.id)
          && cards.filter((c) => fitFor(cur.subject_type)(subj, c.title) > 0).length === 1 && !cards.some((c) => c.fbItemId === curId)) {
          found = cur;
          card = { ...card, fbItemId: curId };
        }
        // Matched by name but with another Facebook item id: another post of the same thing. A live one is
        // recorded as its own listing; a dead one (an old Sold post) is left alone so the two don't flip it.
        const foundId = fbItemId(found.listing_url);
        if (card.fbItemId && foundId && foundId !== card.fbItemId) {
          if (activeOnFb(card) && found.subject_type) target = { kind: found.subject_type, subjectId: found.subject_id };
          else { staleCard = true; target = null; }
        } else listing = found;
      }
      // A live listing that fits nothing at all: with addUnmatched, it becomes an item here.
      if (!match && addUnmatched && activeOnFb(card) && !kindPools.some((p) => p.subjects.some((s) => p.fit(s, card.title) > 0))) {
        const row = await store.addItem(toRow({
          title: card.title.slice(0, 150), price: card.price ?? 0, category: null, condition: null, description: null, images: [],
          owner: owners[0] ?? null, status: card.status === 'Pending' ? 'Pending' : 'Available', notes: 'Added by Sync from Your listings.',
        }));
        added.push(itemSubject(row));
        target = { kind: 'item', subjectId: row.id };
        summary.added += 1;
      }
      if (!listing && target?.subjectId != null && !/sold/i.test(card.status || '')) {
        const at = card.listedOn ? `${card.listedOn}T12:00:00.000Z` : capturedAt;
        listing = await store.addListing({
          subject_type: target.kind, subject_id: target.subjectId, profile_id: profile, title: card.title.slice(0, 150), status: 'manual',
          started_by: by, started_at: capturedAt, finished_at: capturedAt, posted_at: at,
          listing_url: card.fbItemId ? fbItemPageUrl(card.fbItemId) : null, listed_price: card.price,
        });
        listings.unshift(listing);
        if (all !== listings) all.unshift(listing);
        await event(listing.id, 'posted', { at, newPrice: card.price, by });
        summary.recorded += 1;
      } else if (listing) {
        summary.matched += 1;
        if (profile != null && listing.profile_id == null) Object.assign(listing, await store.updateListing(listing.id, { profile_id: profile }));
        if (await reconcile(listing, card, { events, stats, capturedAt, by })) summary.updated += 1;
      }
      if (listing) {
        seen.add(listing.id);
        if (listing.subject_type === 'item' && activeOnFb(card)) {
          // Its page is read for details afterwards. With followItemPrice (Project Hub), Facebook's price is the item's.
          const item = await store.item(listing.subject_id);
          if (followItemPrice && item && card.price != null && Math.round(item.price) !== Math.round(card.price)) await store.updateItem(item.id, { price: card.price });
          const fbId = card.fbItemId ?? fbItemId(listing.listing_url);
          if (item && fbId && !summary.pull.some((p) => p.itemId === item.id)) summary.pull.push({ itemId: item.id, listingId: listing.id, url: fbItemPageUrl(fbId) });
          else if (item && !fbId) summary.noAddress.push(card.title);
        }
      } else if (!staleCard) summary.unmatched.push(card.title);
      await store.addStat({
        listing_id: listing?.id ?? null, profile_id: listing?.profile_id ?? profile, fb_item_id: card.fbItemId, title: card.title, captured_at: capturedAt,
        clicks: card.clicks, saves: card.saves, shares: card.shares, messages: card.messages, fb_status: card.status, fb_price: card.price,
        fb_original_price: card.originalPrice, fb_listed_on: card.listedOn, renew_suggested: card.renewSuggested, source: 'scraped', captured_by: by,
      });
      summary.captured += 1;
    }
    // A live item listing Your listings didn't show: not recorded as gone here (the page may have stopped
    // loading); the page checks its own listing page, and only "isn't available" there records it.
    const itemIds = new Set((await store.items()).map((i) => i.id));
    for (const l of Object.values(currentListings(await store.listings(), 'item'))) {
      if (!itemIds.has(l.subject_id) || !isLive(l) || seen.has(l.id)) continue;
      if (profile != null && l.profile_id != null && l.profile_id !== profile) continue;
      const id = fbItemId(l.listing_url);
      if (id) summary.check.push({ itemId: l.subject_id, listingId: l.id, url: fbItemPageUrl(id) });
    }
    return summary;
  }

  /** Brings one matched listing in line with its card; returns whether the row changed. Editing the price on Facebook clears "Update FB price" by itself. */
  async function reconcile(listing, card, { events, stats, capturedAt, by }) {
    const isActive = activeOnFb(card);
    const next = {
      listing_url: listing.listing_url || (card.fbItemId ? fbItemPageUrl(card.fbItemId) : null),
      listed_price: listing.listed_price, posted_at: listing.posted_at, removed_at: listing.removed_at,
    };
    if (!listing.posted_at && isActive) {
      next.posted_at = card.listedOn ? `${card.listedOn}T12:00:00.000Z` : capturedAt; // filled by a run, never confirmed: Facebook says it's up
      next.listed_price = card.price ?? next.listed_price;
      await event(listing.id, 'posted', { at: next.posted_at, newPrice: next.listed_price, by });
    } else if (listing.removed_at && isActive) {
      next.removed_at = null;
      await event(listing.id, 'reposted', { at: capturedAt, by });
    } else if (isLive(listing) && /sold/i.test(card.status || '')) {
      next.removed_at = capturedAt; // marked sold on Facebook is as good as taken down
      await event(listing.id, 'removed', { at: capturedAt, by });
    }
    if (next.posted_at && card.price != null && next.listed_price != null && Math.round(card.price) !== Math.round(next.listed_price)) {
      await event(listing.id, 'price', { at: capturedAt, oldPrice: next.listed_price, newPrice: card.price, by });
      next.listed_price = card.price;
    } else if (next.listed_price == null && card.price != null) next.listed_price = card.price;
    // A renewal moves Facebook's "listed on" date forward, unless someone pressed Renewed since that reading.
    if (card.listedOn && listing.posted_at) {
      const id = fbItemId(next.listing_url);
      const previous = stats
        .filter((s) => s.fb_listed_on && ((s.listing_id != null && s.listing_id === listing.id) || (id && s.fb_item_id === id)))
        .map((s) => String(s.fb_listed_on).slice(0, 10)).sort().pop();
      const already = events.some((e) => e.kind === 'renewed' && e.listing_id === listing.id && previous && String(e.happened_at).slice(0, 10) > previous);
      if (previous && card.listedOn > previous && !already) await event(listing.id, 'renewed', { at: `${card.listedOn}T12:00:00.000Z`, by });
    }
    const changed = Object.keys(next).some((k) => next[k] !== listing[k]);
    if (changed) Object.assign(listing, await store.updateListing(listing.id, next));
    return changed;
  }

  // ---- details read off an item's Facebook page
  async function fbPageFor(itemId, pasted) {
    const listing = currentListings(await store.listings(), 'item')[itemId];
    if (!listing) return null;
    if (!fbItemId(listing.listing_url) && pasted != null) {
      let host = '';
      try { host = new URL(String(pasted)).hostname; } catch { /* not a link */ }
      const id = /^(www\.|m\.|web\.)?facebook\.com$/i.test(host) ? fbItemId(pasted) : null;
      if (!id) throw fail(422, "That isn't a Facebook Marketplace listing link (facebook.com/marketplace/item/…).");
      await store.updateListing(listing.id, { listing_url: fbItemPageUrl(id) });
      return fbItemPageUrl(id);
    }
    const seen = [...(await store.stats())].reverse().find((s) => s.listing_id === listing.id && s.fb_item_id)?.fb_item_id ?? null;
    const id = fbItemId(listing.listing_url) ?? seen;
    return id ? fbItemPageUrl(id) : null;
  }

  /** Fills an item from what its Facebook page shows: blanks only, or (overwrite) Facebook wins for every field it shows. */
  async function applyPulled(id, body, { overwrite = false } = {}) {
    const pulled = cleanPulled(body);
    if (!pulled.description && !pulled.photos.length && !pulled.category && !pulled.condition && !(overwrite && pulled.title)) {
      throw fail(422, "Facebook's page showed no description or photos to save.");
    }
    const first = await store.item(id);
    if (!first) throw fail(404, 'Item not found');
    const fetched = [];
    const photoErrors = [];
    if (overwrite || !first.images.length) {
      for (const url of pulled.photos) {
        const got = await fetchPhoto(url);
        if (got.name) fetched.push(got.name); else photoErrors.push(got.error);
      }
    }
    const row = await store.item(id); // again: it may have been edited while the photos came down
    if (!row) { removePhotos(fetched); throw fail(404, 'Item not found'); }
    const filled = [];
    const fill = (label, have, got) => {
      if (overwrite) { if (got && got !== have) { filled.push(label); return got; } return have; }
      return !have && got ? (filled.push(label), got) : have;
    };
    const patch = {
      title: overwrite && pulled.title ? fill('title', row.title, pulled.title) : row.title,
      description: fill('description', row.description, pulled.description),
      category: fill('category', row.category, pulled.category),
      item_condition: fill('condition', row.item_condition, pulled.condition),
      notes: fill('notes', row.notes, pulledNotes(pulled)),
      images: row.images,
    };
    // Photos are replaced only when at least one came down, so a failed fetch never empties the item.
    if (fetched.length && (overwrite || !row.images.length)) {
      patch.images = fetched;
      filled.push(`${fetched.length} photo${fetched.length === 1 ? '' : 's'}`);
      if (overwrite) removePhotos(row.images);
    } else removePhotos(fetched);
    const saved = filled.length ? await store.updateItem(id, patch) : row;
    return { item: formatItem(saved), filled, photosSaved: patch.images === row.images ? 0 : fetched.length, photosFailed: photoErrors.length, ...(photoErrors.length ? { photoErrors } : {}) };
  }

  return {
    store, kinds, savePhotoBytes, list, history, addItem, updateItem, removeItem, startRun, closeRun, markPosted, markRemoved, markRenewed,
    markPriceUpdated, recordManual, relist, takedownInfo, markPublished, assignProfile, manualStats, bulk, addProfile, updateProfile, removeProfile, ingest, fbPageFor, applyPulled,
  };
}

const parseId = (value) => {
  const id = Number.parseInt(String(value), 10);
  return Number.isInteger(id) && id > 0 && String(id) === String(value) ? id : null;
};

/**
 * Express router. Mount it behind the app's sign-in (every route is for the people who run the
 * listings). It parses its own JSON. `syncGuard` is extra middleware for the routes that take a page
 * read or change profiles (AutoDealer: browser sessions only, no API tokens).
 */
export function marketplaceRouter({
  user = (req) => req.user?.name || req.user?.email || req.user?.username || null,
  debugDir = null,
  syncGuard = (_req, _res, next) => next(),
  onError = (err) => console.error('[marketplace]', err),
  ...engineOpts
} = {}) {
  const m = marketplaceEngine(engineOpts);
  const r = express.Router();
  const json = express.json({ limit: '100kb' });
  const big = express.json({ limit: '2mb' });
  const route = (fn) => (req, res) => {
    Promise.resolve(fn(req, res)).catch((e) => {
      if (typeof e.status === 'number' && e.status < 500) return res.status(e.status).json({ error: e.message });
      onError(e);
      if (!res.headersSent) res.status(500).json({ error: 'Something went wrong.' });
    });
  };
  const id = (req) => {
    const n = parseId(req.params.id);
    if (!n) throw fail(400, 'Invalid id');
    return n;
  };
  const keep = (name, data) => { if (debugDir) { try { saveCapture(debugDir, name, data); } catch (e) { onError(e); } } };

  r.get('/', route(async (_req, res) => res.json(await m.list())));

  r.post('/items', json, route(async (req, res) => res.status(201).json(await m.addItem(req.body ?? {}))));
  r.put('/items/:id', json, route(async (req, res) => res.json(await m.updateItem(id(req), req.body ?? {}))));
  r.delete('/items/:id', route(async (req, res) => { await m.removeItem(id(req)); res.json({ ok: true }); }));

  r.post('/photos', express.raw({ type: Object.keys(EXT_BY_MIME), limit: '6mb' }), route(async (req, res) => {
    if (!Buffer.isBuffer(req.body)) return res.status(415).json({ error: 'Send one JPEG, PNG or WebP image.' });
    const name = m.savePhotoBytes(req.body, req.get('content-type') ?? '');
    if (!name) return res.status(400).json({ error: 'That image is empty or over 5 MB.' });
    res.status(201).json({ name });
  }));
  r.get('/photos/:name', (req, res) => {
    if (!engineOpts.photosDir || !PHOTO_NAME.test(req.params.name)) return res.status(404).end();
    res.sendFile(path.join(path.resolve(engineOpts.photosDir), req.params.name), { maxAge: '30d', immutable: true, headers: { 'X-Content-Type-Options': 'nosniff' } }, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  });

  r.get('/profiles', route(async (_req, res) => res.json(await m.store.profiles())));
  r.post('/profiles', syncGuard, json, route(async (req, res) => res.status(201).json(await m.addProfile(req.body ?? {}))));
  r.put('/profiles/:id', syncGuard, json, route(async (req, res) => res.json(await m.updateProfile(id(req), req.body ?? {}))));
  r.delete('/profiles/:id', syncGuard, route(async (req, res) => { await m.removeProfile(id(req)); res.json({ ok: true }); }));

  r.post('/runs', json, route(async (req, res) => {
    const b = req.body ?? {};
    const subjectId = parseId(b.id);
    if (!subjectId) throw fail(400, 'Invalid id');
    res.status(201).json(await m.startRun({ kind: String(b.kind ?? 'item'), id: subjectId, profileId: b.profileId, description: b.description, by: user(req) }));
  }));

  r.post('/listings/manual', json, route(async (req, res) => {
    const b = req.body ?? {};
    const subjectId = parseId(b.id);
    if (!subjectId) throw fail(400, 'Invalid id');
    res.status(201).json(await m.recordManual({ kind: String(b.kind ?? 'item'), id: subjectId, url: b.url, price: b.price, profileId: b.profileId, by: user(req) }));
  }));
  r.post('/listings/bulk', json, route(async (req, res) => res.json(await m.bulk(req.body?.action, req.body?.ids, user(req)))));
  r.patch('/listings/:id/run', json, route(async (req, res) => res.json(await m.closeRun(id(req), req.body?.status))));
  r.patch('/listings/:id/posted', json, route(async (req, res) => res.json(await m.markPosted(id(req), req.body ?? {}, user(req)))));
  r.patch('/listings/:id/removed', route(async (req, res) => res.json(await m.markRemoved(id(req), user(req)))));
  r.patch('/listings/:id/renewed', route(async (req, res) => res.json(await m.markRenewed(id(req), user(req)))));
  r.post('/listings/:id/relist', json, route(async (req, res) => res.status(201).json(await m.relist(id(req), { profileId: req.body?.profileId, description: req.body?.description, by: user(req) }))));
  r.post('/listings/:id/takedown', route(async (req, res) => res.json(await m.takedownInfo(id(req)))));
  r.patch('/listings/:id/published', json, route(async (req, res) => res.json(await m.markPublished(id(req), req.body ?? {}, user(req)))));
  r.patch('/listings/:id/profile', json, route(async (req, res) => res.json(await m.assignProfile(id(req), req.body?.profileId ?? null))));
  r.post('/listings/:id/stats', json, route(async (req, res) => res.status(201).json(await m.manualStats(id(req), req.body ?? {}, user(req)))));
  r.get('/listings/:id/history', route(async (req, res) => res.json(await m.history(id(req)))));

  r.post('/sync', syncGuard, big, route(async (req, res) => {
    keep('fb-sync', req.body ?? null); // before any check: a blank or rejected page is kept too
    const { text, links = [], profileId = null } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'No page text was sent.' });
    if (text.length > MARKETPLACE_LIMITS.syncText) return res.status(413).json({ error: 'The page text is too long.' });
    if (!Array.isArray(links) || links.length > MARKETPLACE_LIMITS.syncLinks || links.some((l) => !l || typeof l.href !== 'string' || typeof (l.text ?? '') !== 'string')) {
      return res.status(400).json({ error: 'Links must be a list of { href, text }.' });
    }
    const parsed = attachItemIds(parseSellingText(text, new Date()), links.map((l) => ({ href: l.href.slice(0, 500), text: String(l.text ?? '').slice(0, 500) })));
    if (!parsed.length) {
      const seen = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 8).join(' | ').slice(0, 300);
      return res.status(422).json({ error: `Found no listings on the page. Facebook may have changed its layout (switch the page to list view and try again). The page began: “${seen}” (${links.length} links).` });
    }
    const { cards, error } = cleanCards(parsed);
    if (!cards) return res.status(400).json({ error });
    // Every listing id the page held, linked or not: a card's own listing stays its listing when its id is among them.
    const pageIds = links.map((l) => fbItemId(l.href.slice(0, 500))).filter(Boolean);
    res.json(await m.ingest(cards, { profileId, by: user(req), pageIds }));
  }));

  r.post('/items/:id/fbpage', json, route(async (req, res) => {
    const itemId = id(req);
    const item = await m.store.item(itemId);
    if (!item) throw fail(404, 'Item not found');
    res.json({ url: await m.fbPageFor(itemId, req.body?.url), title: item.title });
  }));
  r.post('/items/:id/pulled', big, route(async (req, res) => {
    const itemId = id(req);
    try {
      const out = await m.applyPulled(itemId, req.body ?? {}, { overwrite: req.body?.overwrite === true });
      keep('fb-pulled', { itemId, sent: req.body ?? null, result: { filled: out.filled, photosSaved: out.photosSaved, photoErrors: out.photoErrors } });
      res.json(out);
    } catch (e) {
      keep('fb-pulled', { itemId, sent: req.body ?? null, result: { status: e.status ?? 500 } });
      throw e;
    }
  }));

  r.post('/capture/page', express.json({ limit: '8mb' }), route(async (req, res) => {
    const { itemId, url, page } = req.body ?? {};
    if (!page || typeof page !== 'object' || typeof page.blob !== 'string' || typeof page.text !== 'string') {
      return res.status(400).json({ error: 'Expected { itemId, url, page: { blob, text, ogTitle, ogDescription, ogImage } }.' });
    }
    const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    let saved = false;
    if (debugDir) {
      try {
        saved = !!saveCapture(debugDir, 'fb-page', {
          itemId: Number.isInteger(itemId) ? itemId : null, url: str(url, 200),
          page: { blob: scrubPageData(str(page.blob, MAX_PAGE_BLOB)), text: str(page.text, 30_000), ogTitle: str(page.ogTitle, 500), ogDescription: str(page.ogDescription, 5000), ogImage: str(page.ogImage, 2000) },
        }, { keep: 20, maxBytes: 4 * 1024 * 1024 });
      } catch (e) { onError(e); }
    }
    res.json({ saved });
  }));

  r.post('/joblog', json, route(async (req, res) => {
    const { kind, status, log } = req.body ?? {};
    if (typeof kind !== 'string' || typeof status !== 'string' || !Array.isArray(log) || log.length > 500 || log.some((l) => typeof l !== 'string')) {
      return res.status(400).json({ error: 'Expected { kind, status, log: [text] }.' });
    }
    const b = req.body;
    const short = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : undefined);
    keep('fb-job', {
      kind: kind.slice(0, 30), status: status.slice(0, 30), title: short(b.title), listingId: Number.isInteger(b.listingId) ? b.listingId : undefined,
      extVersion: short(b.extVersion, 30), log: log.map((l) => l.slice(0, 4000)), ...(Array.isArray(b.reads) && b.reads.length <= 200 ? { reads: b.reads } : {}),
    });
    res.json({ saved: !!debugDir });
  }));

  return r;
}
