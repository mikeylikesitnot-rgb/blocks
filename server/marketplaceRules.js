/*
 * Facebook Marketplace rules (promoted from AutoDealer's marketplace.js / marketplaceStats.js and
 * Project Hub's fbitems/logic.ts / stats.ts, which were the same code twice). Pure: no Node, no
 * database, so the server, the page and tests all import it.
 *
 * Nothing derived here is stored. "Take it down" and "update the price" are worked out on read from
 * the listing and the thing it lists, and every figure (age, clicks per day, stale, renew due) from
 * the listing's dated events and Facebook's counter snapshots.
 *
 * Rows use the database's own names (snake_case), so a listing row is
 *   { id, subject_type, subject_id, profile_id, relist_of, title, status, started_at, finished_at,
 *     posted_at, listing_url, listed_price, removed_at }
 * and a subject (an item, or an app's car) is { id, title, price, status, soldAt }.
 */

/**
 * A run's `status` is the RUN's outcome, not the listing's: the extension never clicks Publish, so
 * `filled` only means the form was filled ("done" is AutoDealer's old word for it). Going live is
 * `posted_at`, set by a person or seen by a sync.
 */
export const RUN_STATUSES = Object.freeze(['running', 'filled', 'done', 'error', 'cancelled', 'manual']);
export const RUN_ENDS = Object.freeze(['filled', 'error', 'cancelled']);
export const ITEM_STATUSES = Object.freeze(['Available', 'Pending', 'Sold']);
/** Facebook's own condition wording on "Item for sale", so the value goes straight into its dropdown. */
export const ITEM_CONDITIONS = Object.freeze(['New', 'Used - Like New', 'Used - Good', 'Used - Fair']);
export const MAX_PHOTOS = 20; // Marketplace's own cap
export const EVENT_KINDS = Object.freeze(['posted', 'price', 'renewed', 'removed', 'reposted']);

/** A live listing this many days old getting fewer than STALE_CLICKS_PER_DAY is stale. */
export const STALE_DAYS = 14;
export const STALE_CLICKS_PER_DAY = 2;
/** Facebook offers Renew about a week after a listing goes up or was last renewed. */
export const RENEW_DAYS = 7;

/** A photo file name the router wrote: a uuid and an image extension. Anything else is never served. */
export const PHOTO_NAME = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

const DAY_MS = 86_400_000;

export const isLive = (row) => !!row?.posted_at && !row?.removed_at;

// ------------------------------------------------------------------------------- listings

/**
 * The one row that speaks for each subject of `kind`, keyed by subject id. An ACTIVE post wins over
 * anything newer: a live post followed by a cancelled re-run is still live, and showing the
 * cancelled run would hide the "take it down" warning that matters most. Otherwise the newest wins.
 */
export function currentListings(rows, kind = 'item') {
  const newestFirst = [...rows].sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || b.id - a.id);
  const out = {};
  for (const row of newestFirst) {
    if (row.subject_type !== kind || row.subject_id == null) continue;
    const held = out[row.subject_id];
    if (!held) out[row.subject_id] = row;
    else if (!isLive(held) && isLive(row)) out[row.subject_id] = row;
  }
  return out;
}

/**
 * Every profile's own current row for each subject of `kind`: { [id]: [row, …] }, at most one per
 * profile (null = no profile), the currentListings rule applied inside each profile, newest first. A
 * thing live on two profiles is two posts (AutoDealer F-120). A no-profile row counts only while it
 * is the row that speaks for the thing, so assigning it a profile doesn't bring an older one back.
 */
export function listingsByProfile(rows, kind = 'item') {
  const newestFirst = [...rows].sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || b.id - a.id);
  const speaking = currentListings(rows, kind);
  const held = {};
  for (const row of newestFirst) {
    if (row.subject_type !== kind || row.subject_id == null) continue;
    const byProfile = (held[row.subject_id] ??= new Map());
    const key = row.profile_id ?? null;
    const cur = byProfile.get(key);
    if (!cur || (!isLive(cur) && isLive(row))) byProfile.set(key, row);
  }
  const out = {};
  for (const [id, byProfile] of Object.entries(held)) {
    const none = byProfile.get(null);
    if (none && speaking[id]?.id !== none.id) byProfile.delete(null);
    out[id] = [...byProfile.values()].sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || b.id - a.id);
  }
  return out;
}

/**
 * What the page says about a listing. `subject` is the item or car as it is now: null when deleted,
 * which for a live listing is the strongest reason of all to take it down. Null when never listed.
 * `warn` marks the states that need someone to go and do something on Facebook.
 */
export function listingState(listing, subject) {
  if (!listing) return null;
  if (!listing.posted_at) {
    if (listing.status === 'running') return { key: 'running', label: 'Filling form…' };
    if (listing.status === 'error' || listing.status === 'cancelled') return { key: 'not-posted', label: 'Not posted' };
    return { key: 'unconfirmed', label: 'Filled — posted?' };
  }
  if (listing.removed_at) return { key: 'removed', label: 'Taken down' };
  if (!subject || subject.status === 'Sold') return { key: 'take-down', label: 'Take down on FB', warn: true };
  if (listing.listed_price != null && Math.round(Number(listing.listed_price)) !== Math.round(Number(subject.price))) {
    return { key: 'price-changed', label: 'Update FB price', warn: true };
  }
  return { key: 'posted', label: 'Posted' };
}

/** A pasted Marketplace link. Blank is allowed (marked posted before the link is to hand); anything else must be http(s). */
export function cleanListingUrl(value) {
  const text = String(value ?? '').trim();
  if (!text) return { url: null };
  if (text.length > 500) return { error: 'That link is too long.' };
  try {
    if (!/^https?:$/.test(new URL(text).protocol)) return { error: 'The link must start with http:// or https://.' };
  } catch {
    return { error: "That doesn't look like a link." };
  }
  return { url: text };
}

export function cleanPrice(value) {
  if (value == null || value === '') return { price: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return { error: 'Price must be a positive number.' };
  return { price: Math.round(n * 100) / 100 };
}

const trimmed = (value, max) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

/**
 * Validates an item from the form. `owners` is the app's own list ("dealership", "personal"); with
 * none, owner is always null. `allowImage(src)` accepts the app's own photo links (AutoDealer's
 * /uploads/…) next to the router's uuid names.
 */
export function cleanItem(body = {}, { owners = [], allowImage = () => false } = {}) {
  const title = trimmed(body.title, 150);
  if (!title) return { error: 'A title is required.' };
  const { price, error: priceError } = cleanPrice(body.price);
  if (priceError) return { error: priceError };
  if (price == null) return { error: 'A price is required.' };
  let owner = null;
  if (owners.length) {
    owner = body.owner ?? owners[0];
    if (!owners.includes(owner)) return { error: `Owner must be one of ${owners.join(', ')}.` };
  }
  const status = body.status ?? 'Available';
  if (!ITEM_STATUSES.includes(status)) return { error: `Status must be one of ${ITEM_STATUSES.join(', ')}.` };
  const condition = trimmed(body.condition, 40);
  if (condition && !ITEM_CONDITIONS.includes(condition)) return { error: `Condition must be one of ${ITEM_CONDITIONS.join(', ')}.` };
  const images = body.images ?? [];
  if (!Array.isArray(images) || images.some((src) => typeof src !== 'string' || !(PHOTO_NAME.test(src) || allowImage(src)))) {
    return { error: 'Photos must be uploaded images.' };
  }
  if (images.length > MAX_PHOTOS) return { error: `Facebook takes at most ${MAX_PHOTOS} photos.` };
  return {
    item: {
      title, price, category: trimmed(body.category, 80), condition, description: trimmed(body.description, 5000),
      images, owner, status, notes: trimmed(body.notes, 5000),
    },
  };
}

/** The sold date follows the status: set on the way to Sold (kept if already set), cleared on the way back. */
export function itemSoldAt(status, previous, today = new Date()) {
  if (status !== 'Sold') return null;
  return previous || today.toISOString().slice(0, 10);
}

/** The "Item for sale" form's fields as the extension types them. */
export function buildItemListing(item) {
  return {
    title: item.title,
    price: Math.round(Number(item.price)),
    category: item.category || null,
    condition: item.condition || null,
    description: String(item.description ?? '').trim(),
  };
}

/** A Facebook profile (one Facebook account, used from one Chrome profile). */
export function cleanProfile(body = {}) {
  const name = String(body.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Give the profile a name.' };
  if (name.length > 80) return { error: 'That name is too long (80 characters at most).' };
  const fbUserId = body.fbUserId == null || body.fbUserId === '' ? null : String(body.fbUserId).trim();
  if (fbUserId && !/^\d{1,30}$/.test(fbUserId)) return { error: 'The Facebook account id is digits only.' };
  return { profile: { name, fb_user_id: fbUserId, fb_name: trimmed(body.fbName, 120), hidden: body.hidden === true } };
}

// ------------------------------------------------------------------------ Facebook's pages

/** The numeric id in a Marketplace link (facebook.com/marketplace/item/123…/): what ties a card to a listing for good. */
export function fbItemId(url) {
  const m = /\/marketplace\/item\/(\d+)/.exec(String(url || ''));
  return m ? m[1] : null;
}

/** A listing's own page: the only Facebook address the details read opens. */
export const fbItemPageUrl = (id) => `https://www.facebook.com/marketplace/item/${id}/`;

const ms = (value) => {
  if (value == null || value === '') return null;
  const t = new Date(value instanceof Date ? value : String(value).length === 10 ? `${value}T12:00:00Z` : value).getTime();
  return Number.isFinite(t) ? t : null;
};
const num = (value) => (value == null || value === '' ? null : Number(value));
const toDay = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};
const daysBetween = (from, to) => (from == null || to == null ? null : Math.max(0, Math.floor((to - from) / DAY_MS)));
// Calendar days by UTC date: "listed 11/3", seen on 11/10, is 7 days old whatever the hour.
const calendarDays = (from, to) => (from == null || to == null ? null : daysBetween(ms(toDay(new Date(from))), ms(toDay(new Date(to)))));

const money = (text) => {
  const n = Number(String(text).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Listed on 7/20" has no year: the most recent 7/20 that isn't in the future. Also "7/20/25", "7/20/2025", "Jul 20". */
export function parseListedOn(text, today = new Date()) {
  const s = String(text || '').trim();
  let month; let day; let year;
  let m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(s);
  if (m) {
    [month, day] = [Number(m[1]), Number(m[2])];
    if (m[3]) year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  } else if ((m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(s))) {
    month = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    day = Number(m[2]);
    if (m[3]) year = Number(m[3]);
  }
  if (!month || !day || month > 12 || day > 31) return null;
  const todayDay = toDay(today);
  if (!year) {
    year = Number(todayDay.slice(0, 4));
    const guess = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (guess > todayDay) year -= 1;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * The cards on facebook.com/marketplace/you/selling, from the page's visible text. Facebook's markup
 * has no stable names, but each card reads the same way top to bottom:
 *
 *   Tip: Renew your listing?                  (sometimes)
 *   2015 Nissan versa sv
 *   $5,200$5,700                              (asking, then the struck-out original)
 *   Active · Listed on 7/20
 *   Listed on Marketplace · 9 clicks on listing
 *
 * A price line counts only when the status line follows it, which keeps out the "promote" preview.
 */
export function parseSellingText(text, today = new Date()) {
  const raw = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // A narrow window lays "Active · Listed on 11/5" out in pieces ("Active" / "· Listed on 11/5"): put them back on one line.
  const lines = [];
  for (const l of raw) {
    const last = lines.length - 1;
    if (last >= 0 && (l.startsWith('·') || lines[last].endsWith('·'))) lines[last] = `${lines[last]} ${l}`;
    else lines.push(l);
  }
  const cards = [];
  const priceLine = /^(\$[\d,]+(?:\.\d\d)?)\s*(\$[\d,]+(?:\.\d\d)?)?$/;
  const statusLine = /^([A-Za-z][A-Za-z ]*?)\s*·\s*Listed\s+(?:on\s+)?(.+)$/i;
  const clicksLine = /([\d,]+)\s+clicks?\s+on\s+listing/i;
  for (let i = 1; i < lines.length; i++) {
    const p = priceLine.exec(lines[i]);
    if (!p) continue;
    const price = money(p[1]);
    let original = p[2] ? money(p[2]) : null;
    let j = i + 1;
    // The struck-out price can land on a line of its own.
    if (!original && priceLine.test(lines[j] || '') && !p[2]) {
      original = money(priceLine.exec(lines[j])[1]);
      j += 1;
    }
    const st = statusLine.exec(lines[j] || '');
    if (!st) continue;
    const title = lines[i - 1];
    const tip = lines[i - 2] || '';
    let clicks = null;
    for (const line of lines.slice(j + 1, j + 3)) {
      const c = clicksLine.exec(line);
      if (c) { clicks = Number(c[1].replace(/,/g, '')); break; }
    }
    cards.push({
      title, price,
      originalPrice: original != null && original !== price ? original : null,
      status: st[1].trim(),
      listedOn: parseListedOn(st[2].replace(/\s*·.*$/, ''), today),
      clicks,
      renewSuggested: /renew/i.test(tip),
      fbItemId: null,
    });
    i = j; // past the price and status lines, so the original price isn't read as a card
  }
  return cards;
}

const compact = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const sameTitle = (a, b) => !!compact(a) && compact(a) === compact(b);

/** Ties the item ids in the page's links to the parsed cards: a link whose text is a card's title carries its id. */
export function attachItemIds(cards, links = []) {
  const byTitle = new Map();
  for (const link of links) {
    const id = fbItemId(link.href);
    const key = compact(link.text);
    if (id && key && !byTitle.has(key)) byTitle.set(key, id);
  }
  // Exact title first, for every card; then, for the cards left, the shortest link text that contains (or
  // is contained in) the title among ids no card has taken, so "Desk" never takes the "Desk lamp" card's id.
  const exact = cards.map((card) => card.fbItemId ?? byTitle.get(compact(card.title)) ?? null);
  const taken = new Set(exact.filter(Boolean));
  return cards.map((card, i) => {
    if (exact[i]) return { ...card, fbItemId: exact[i] };
    const key = compact(card.title);
    let id = null;
    let best = Infinity;
    for (const [text, linkId] of byTitle) {
      if (taken.has(linkId) || !(text.includes(key) || key.includes(text)) || text.length >= best) continue;
      id = linkId;
      best = text.length;
    }
    if (id) taken.add(id);
    return { ...card, fbItemId: id };
  });
}

/** What a sync hands the server, validated before anything is written. */
export function cleanCards(input) {
  if (!Array.isArray(input)) return { error: 'Expected a list of listings.' };
  if (input.length > 500) return { error: 'Too many listings in one sync.' };
  const int = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Math.round(Number(v)));
  const price = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Math.round(Number(v) * 100) / 100);
  const cards = [];
  for (const raw of input) {
    const title = String(raw?.title ?? '').trim().slice(0, 150);
    if (!title) continue;
    cards.push({
      title,
      price: price(raw.price),
      originalPrice: price(raw.originalPrice),
      status: String(raw.status ?? '').trim().slice(0, 30) || null,
      listedOn: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.listedOn ?? '')) ? raw.listedOn : null,
      clicks: int(raw.clicks),
      saves: int(raw.saves),
      shares: int(raw.shares),
      messages: int(raw.messages),
      renewSuggested: raw.renewSuggested === true,
      fbItemId: /^\d{1,30}$/.test(String(raw.fbItemId ?? '')) ? String(raw.fbItemId) : null,
    });
  }
  return { cards };
}

/** Numbers typed in by hand from Facebook's insights. At least one is needed. */
export function cleanManualStats(body = {}) {
  const out = {};
  for (const key of ['clicks', 'saves', 'shares', 'messages']) {
    const v = body[key];
    if (v == null || v === '') { out[key] = null; continue; }
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 10_000_000) return { error: `${key} must be a whole number, 0 or more.` };
    out[key] = n;
  }
  if (Object.values(out).every((v) => v == null)) return { error: 'Enter at least one number.' };
  return { stats: out };
}

/** Facebook's card status for a listing that is up ("In stock" is a live listing with a quantity). */
export const activeOnFb = (card) => !card.status || /^(active|available|pending|in stock)$/i.test(card.status);

// ------------------------------------------------------------------------------- matching

/** How well an item's title fits a card's: 2 the same, 1 one contains the other, 0 not at all. */
export const titleFit = (subject, title) => {
  const k = compact(subject.title);
  const key = compact(title);
  return k === key && k ? 2 : k && key && (key.includes(k) || k.includes(key)) ? 1 : 0;
};

/**
 * How well a car fits a Facebook title: 2 when year, make and the whole model appear in it, 1 when
 * only the model's first word does, 0 otherwise. For an app's `fit` on car subjects.
 */
export function carFit(vehicle, title) {
  const t = compact(title);
  const year = String(vehicle.year || '');
  const make = compact(vehicle.make);
  const model = compact(vehicle.model);
  if (!year || !make || !model || !t.startsWith(year)) return 0;
  if (!t.includes(make)) return 0;
  if (t.includes(`${year}${make}${model}`) || t.includes(model)) return 2;
  const first = compact(String(vehicle.model).split(/\s+/)[0]);
  return first && t.includes(first) ? 1 : 0;
}

/**
 * Which of our records a scraped card is. In order:
 *   1. a listing whose link has the card's Facebook item id;
 *   2. the one subject whose name fits the title (kinds in the order given): its current listing, or
 *      { kind, subjectId } so the sync can record a listing for it;
 *   3. a posted listing of a deleted subject, by its saved title.
 * Two equally good fits are told apart by the asking price, then by not being Sold; if that doesn't
 * settle it the card is left unmatched rather than pinned on the wrong one.
 *
 * `kinds` is [{ kind, subjects: [subject], fit(subject, title), multi: Set of subject ids posted on
 * several profiles }]; `listings` every listing row. Once the item id hasn't found the post, a title
 * can't say which profile's post it is, so a subject in `multi` is left unmatched.
 */
export function matchCard(card, { listings = [], kinds = [] }) {
  if (card.fbItemId) {
    const byId = listings.find((l) => fbItemId(l.listing_url) === card.fbItemId);
    if (byId) return { listingId: byId.id };
  }
  for (const { kind, subjects = [], fit = titleFit, multi } of kinds) {
    const fits = subjects.map((row) => ({ row, fit: fit(row, card.title) })).filter((c) => c.fit > 0);
    if (!fits.length) continue;
    const best = Math.max(...fits.map((c) => c.fit));
    let top = fits.filter((c) => c.fit === best);
    if (top.length > 1 && card.price != null) {
      const same = top.filter((c) => Math.round(Number(c.row.price)) === Math.round(card.price));
      if (same.length) top = same;
    }
    if (top.length > 1) {
      const unsold = top.filter((c) => c.row.status !== 'Sold');
      if (unsold.length) top = unsold;
    }
    if (top.length !== 1) continue;
    const listing = currentListings(listings, kind)[top[0].row.id];
    if (listing && multi?.has(top[0].row.id)) return null;
    return listing ? { listingId: listing.id } : { kind, subjectId: top[0].row.id };
  }
  const key = compact(card.title);
  const orphan = listings.find((l) => l.posted_at && compact(l.title) && compact(l.title) === key);
  return orphan ? { listingId: orphan.id } : null;
}

// -------------------------------------------------------------------------------- metrics

/** Snapshots that belong to a listing: written against it, or scraped before it was matched with the same item id. */
export function statsForListing(listing, stats) {
  const id = fbItemId(listing?.listing_url);
  return stats
    .filter((s) => (s.listing_id != null && Number(s.listing_id) === Number(listing.id)) || (id && s.fb_item_id === id))
    .sort((a, b) => ms(a.captured_at) - ms(b.captured_at) || a.id - b.id);
}

export function eventsForListing(listing, events) {
  return events
    .filter((e) => Number(e.listing_id) === Number(listing.id))
    .sort((a, b) => ms(a.happened_at) - ms(b.happened_at) || a.id - b.id);
}

const snapshotAt = (stats, t, field) => {
  let found = null;
  for (const s of stats) {
    if (ms(s.captured_at) > t) break;
    if (s[field] != null) found = s;
  }
  return found;
};

/**
 * Everything the page says about one listing, from the row, its events and its snapshots. `subject`
 * is the item or car as it is now (null when deleted). Null for a listing that never went live.
 * `history: true` keeps the events and snapshots (oldest first) for a chart.
 */
export function listingMetrics({ listing, events = [], stats = [], subject = null, now = new Date(), history = false }) {
  if (!listing?.posted_at) return null;
  const nowMs = ms(now);
  const postedMs = ms(listing.posted_at);
  const removedMs = ms(listing.removed_at);
  const live = removedMs == null;
  const evs = eventsForListing(listing, events);
  const snaps = statsForListing(listing, stats);

  // Days actually up: from posting, minus any stretch it was taken down and later put back.
  let daysLive = 0;
  let spanStart = postedMs;
  for (const e of evs) {
    const at = ms(e.happened_at);
    if (e.kind === 'removed' && spanStart != null && at >= spanStart) { daysLive += at - spanStart; spanStart = null; }
    else if (e.kind === 'reposted' && spanStart == null) spanStart = at;
  }
  if (spanStart != null) daysLive += (removedMs ?? nowMs) - spanStart;
  daysLive = Math.max(0, Math.floor(daysLive / DAY_MS));

  const renewals = evs.filter((e) => e.kind === 'renewed' || e.kind === 'reposted').map((e) => ms(e.happened_at));
  const lastRenewedMs = Math.max(postedMs, ...renewals);
  const priceEvents = evs.filter((e) => e.kind === 'price');
  const lastPriceMs = priceEvents.length ? ms(priceEvents[priceEvents.length - 1].happened_at) : null;

  const latest = snaps[snaps.length - 1] || null;
  const latestClicks = snapshotAt(snaps, Infinity, 'clicks');
  const clicks = latestClicks ? Number(latestClicks.clicks) : null;
  const ageDays = calendarDays(postedMs, removedMs ?? nowMs);
  const clicksPerDay = clicks != null ? Math.round((clicks / Math.max(1, daysLive || ageDays || 1)) * 10) / 10 : null;

  // Facebook shows only the running total, so "this week" is the total now minus the total then:
  // null when no snapshot is old enough, or when the count went down (Facebook reset it).
  const delta = (sinceMs) => {
    if (clicks == null || sinceMs == null) return null;
    const base = snapshotAt(snaps, sinceMs, 'clicks');
    if (!base) return null;
    const d = clicks - Number(base.clicks);
    return d >= 0 ? d : null;
  };

  const firstPrice = priceEvents.length && priceEvents[0].old_price != null ? num(priceEvents[0].old_price) : num(listing.listed_price);
  const priceDrops = priceEvents.filter((e) => num(e.new_price) < num(e.old_price)).length;
  const soldDay = subject?.soldAt || null;
  const daysToSell = soldDay ? calendarDays(postedMs, ms(soldDay)) : null;
  const daysSinceRenew = calendarDays(lastRenewedMs, nowMs);
  const fbSaysRenew = !!latest?.renew_suggested && ms(latest.captured_at) > lastRenewedMs;
  const stale = live && ageDays >= STALE_DAYS && clicksPerDay != null && clicksPerDay < STALE_CLICKS_PER_DAY;
  const renewDue = live && subject?.status !== 'Sold' && (fbSaysRenew || daysSinceRenew >= RENEW_DAYS);

  return {
    listedOn: toDay(listing.posted_at),
    live, ageDays, daysLive,
    lastRenewedOn: new Date(lastRenewedMs).toISOString().slice(0, 10),
    daysSinceRenew,
    renewals: renewals.length,
    clicks, clicksPerDay,
    clicks7d: delta(nowMs - 7 * DAY_MS),
    clicksSincePrice: delta(lastPriceMs),
    saves: snapshotAt(snaps, Infinity, 'saves')?.saves ?? null,
    shares: snapshotAt(snaps, Infinity, 'shares')?.shares ?? null,
    messages: snapshotAt(snaps, Infinity, 'messages')?.messages ?? null,
    statsAt: latest ? new Date(ms(latest.captured_at)).toISOString() : null,
    originalPrice: firstPrice,
    priceDrops, daysToSell, stale, renewDue,
    ...(history ? { events: evs, snapshots: snaps } : {}),
  };
}

/**
 * The newest sync's cards that matched nothing: on Facebook, not in our records. Sold cards are left
 * out (a sync never records a sold post). With `profileId`, only that profile's sync.
 */
export function unmatchedFromLatestSync(stats, listings, { profileId } = {}) {
  const scraped = stats.filter((s) => s.source === 'scraped' && (profileId === undefined || (s.profile_id ?? null) === (profileId ?? null)));
  if (!scraped.length) return [];
  const lastAt = Math.max(...scraped.map((s) => ms(s.captured_at)));
  const knownIds = new Set(listings.map((l) => fbItemId(l.listing_url)).filter(Boolean));
  return scraped
    .filter((s) => ms(s.captured_at) === lastAt && s.listing_id == null && !/sold/i.test(s.fb_status || '') && !(s.fb_item_id && knownIds.has(s.fb_item_id)))
    .map((s) => ({
      title: s.title, price: num(s.fb_price), status: s.fb_status, listedOn: toDay(s.fb_listed_on),
      clicks: num(s.clicks), fbItemId: s.fb_item_id, profileId: s.profile_id ?? null,
    }));
}

// ------------------------------------------------------------- details read off a listing page

/** Photos are fetched by the server only from Facebook's own hosts, over https, whatever the extension sends. */
export function isFbImageUrl(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === 'https:' && /(^|\.)(fbcdn\.net|facebook\.com|fbsbx\.com)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** Facebook's condition wording ("Used - Good", "Used – like new", "New") as one of ours, or null. */
export function conditionFrom(text) {
  const s = String(text ?? '').toLowerCase().replace(/[–—]/g, '-');
  if (!s.trim()) return null;
  if (/like new/.test(s)) return 'Used - Like New';
  if (/\bfair\b|\bacceptable\b|\bpoor\b/.test(s)) return 'Used - Fair';
  if (/\bgood\b|\bvery good\b/.test(s)) return 'Used - Good';
  if (/\bused\b/.test(s)) return 'Used - Good';
  if (/\bnew\b/.test(s)) return 'New';
  return null;
}

/** What the extension read off a listing page, made safe to store. Nothing is required. */
export function cleanPulled(body = {}) {
  const photos = Array.isArray(body.photos)
    ? [...new Set(body.photos.filter((u) => typeof u === 'string' && u.length < 2000 && isFbImageUrl(u)))]
    : [];
  const details = Array.isArray(body.details)
    ? body.details.flatMap((d) => {
      if (!Array.isArray(d)) return [];
      const k = trimmed(d[0], 40);
      const v = trimmed(d[1], 200);
      return k && v ? [[k, v]] : [];
    }).slice(0, 20)
    : [];
  return {
    title: trimmed(body.title, 150), description: trimmed(body.description, 5000), category: trimmed(body.category, 80),
    condition: conditionFrom(body.condition), location: trimmed(body.location, 120), details, photos: photos.slice(0, MAX_PHOTOS),
  };
}

/** The note kept with an item pulled from Facebook: what the form has no field for. */
export function pulledNotes(p) {
  const lines = [...(p.location ? [`Location: ${p.location}`] : []), ...(p.details || []).map(([k, v]) => `${k}: ${v}`)];
  return lines.length ? `From Facebook\n${lines.join('\n')}` : null;
}

// ----------------------------------------------------------------- listing page captures

const SECRET_NAME = String.raw`(?:[A-Za-z0-9_$]*(?:token|dtsg|jazoest|secret|session|cookie|passw|csrf)[A-Za-z0-9_$]*|lsd|xs|c_user|datr)`;
const SECRET_JSON = new RegExp(String.raw`("${SECRET_NAME}"\s*:\s*")((?:[^"\\]|\\.)*)(")`, 'gi');
const SECRET_JSON_ESCAPED = new RegExp(String.raw`(\\"${SECRET_NAME}\\"\s*:\s*\\")((?:[^"\\]|\\[^"])*)(\\")`, 'gi');
const SECRET_PAIR = new RegExp(String.raw`((?:[?&;"]|\\u0026|%26|&amp;)${SECRET_NAME}(?:=|%3D))(?:[^&"\s\\%]|%(?!26))+`, 'gi');
const SECRET_TUPLE = /(\["(?:DTSGInitialData|DTSGInitData|LSD|MRequestConfig|CurrentUserInitialData)"\s*,\s*\[[^\]]*\]\s*,\s*)\{[^{}]*\}/g;
/** The most of a listing page's embedded data kept in one capture. */
export const MAX_PAGE_BLOB = 3_000_000;

/**
 * A Facebook page's embedded data with the sign-in secrets blanked before it is kept (Project Hub
 * PH-266): values of keys named like a token (token, fb_dtsg, lsd, jazoest, session, cookie, csrf…),
 * the same names in query strings, and Facebook's DTSG / LSD / current-user blocks whole.
 */
export function scrubPageData(blob) {
  return String(blob)
    .replace(SECRET_TUPLE, '$1{"redacted":true}')
    .replace(SECRET_JSON, '$1[redacted]$3')
    .replace(SECRET_JSON_ESCAPED, '$1[redacted]$3')
    .replace(SECRET_PAIR, '$1[redacted]');
}
