/*
 * The marketplace rules, ported from AutoDealer's marketplaceLib / marketplaceStats tests and
 * Project Hub's fbitems tests (the rules were the same code in both). A wrong answer here is a sold
 * car left up on Facebook with nothing on the page saying so.
 */
import { describe, it, expect } from 'vitest';
import {
  currentListings, listingState, cleanListingUrl, cleanItem, itemSoldAt, parseSellingText, parseListedOn, attachItemIds, fbItemId,
  matchCard, listingMetrics, cleanCards, cleanManualStats, cleanProfile, carFit, titleFit, STALE_DAYS, cleanPulled, conditionFrom,
  isFbImageUrl, pulledNotes, unmatchedFromLatestSync, buildItemListing,
} from '../server/marketplaceRules.js';

const TODAY = new Date('2026-11-10T18:00:00Z');

// Facebook's "Your listings" page as innerText gives it: the real page on 2026-11-10, side column included.
const SELLING_PAGE = `
Keep your listings up to date
Marking items as sold reduces unwanted messages and ensures transparency for potential buyers.
Learn more
Your listings
2008 Chevrolet silverado 1500 ltz crew cab
$7,495
Active · Listed on 11/3
Listed on Marketplace · 13 clicks on listing
Mark as sold
Promote now
Share
2013 GMC Sierra 2500 HD Crew Cab
$7,995
Active · Listed on 11/3
Listed on Marketplace · 188 clicks on listing
Mark as sold
Tip: Renew your listing?
2015 Nissan versa sv
$5,200$5,700
Active · Listed on 7/20
Listed on Marketplace · 9 clicks on listing
Tip: Renew your listing?
2017 Nissan Versa
$6,200
$6,500
Active · Listed on 7/17
Listed on Marketplace · 8 clicks on listing
2013 Mercedes-Benz sprinter 2500 passenger van
$15,900$17,750
Active · Listed on 7/6
Listed on Marketplace · 1,790 clicks on listing
Promote your listings to reach more buyers
2008 Chevrolet silverado 1500 ltz crew cab
$7,495
Like
Share
`;

const row = (over) => ({ id: 1, subject_type: 'vehicle', subject_id: 1, status: 'filled', started_at: '2026-10-01T10:00:00Z', posted_at: null, removed_at: null, listed_price: null, ...over });

describe('currentListings', () => {
  it('takes the newest row per subject of one kind', () => {
    const rows = [row({ id: 1, started_at: '2026-10-01T10:00:00Z' }), row({ id: 2, started_at: '2026-10-02T10:00:00Z' }), row({ id: 3, subject_type: 'item' })];
    expect(currentListings(rows, 'vehicle')[1].id).toBe(2);
    expect(currentListings(rows, 'item')[1].id).toBe(3);
  });
  it('prefers a live post over a newer run that never posted', () => {
    const rows = [row({ id: 1, posted_at: '2026-10-01T11:00:00Z' }), row({ id: 2, started_at: '2026-10-05T10:00:00Z', status: 'cancelled' })];
    expect(currentListings(rows, 'vehicle')[1].id).toBe(1);
  });
  it('falls back to the newest row once the post is taken down', () => {
    const rows = [row({ id: 1, posted_at: '2026-10-01T11:00:00Z', removed_at: '2026-10-03T00:00:00Z' }), row({ id: 2, started_at: '2026-10-05T10:00:00Z' })];
    expect(currentListings(rows, 'vehicle')[1].id).toBe(2);
  });
});

describe('listingState', () => {
  const car = { price: 18500, status: 'Available' };
  it('says nothing about something never listed', () => expect(listingState(null, car)).toBeNull());
  it('never calls a filled form posted', () => {
    expect(listingState(row({ status: 'filled' }), car).key).toBe('unconfirmed');
    expect(listingState(row({ status: 'done' }), car).key).toBe('unconfirmed');
    expect(listingState(row({ status: 'running' }), car).key).toBe('running');
    expect(listingState(row({ status: 'cancelled' }), car).key).toBe('not-posted');
  });
  it('flags a live post whose subject sold, was deleted, or changed price', () => {
    const live = row({ posted_at: '2026-10-01', listed_price: 18500 });
    expect(listingState(live, car)).toMatchObject({ key: 'posted' });
    expect(listingState(live, { ...car, status: 'Sold' })).toMatchObject({ key: 'take-down', warn: true });
    expect(listingState(live, null)).toMatchObject({ key: 'take-down', warn: true });
    expect(listingState(live, { ...car, price: 17900 })).toMatchObject({ key: 'price-changed', warn: true });
  });
  it('is quiet once a listing is taken down', () => {
    expect(listingState(row({ posted_at: '2026-10-01', removed_at: '2026-10-04', listed_price: 1 }), { ...car, status: 'Sold' }).key).toBe('removed');
  });
});

describe('input cleaning', () => {
  it('allows blank and http(s) links, and nothing else', () => {
    expect(cleanListingUrl('')).toEqual({ url: null });
    expect(cleanListingUrl(' https://www.facebook.com/marketplace/item/1 ')).toEqual({ url: 'https://www.facebook.com/marketplace/item/1' });
    expect(cleanListingUrl('javascript:alert(1)').error).toBeTruthy();
    expect(cleanListingUrl('not a link').error).toBeTruthy();
  });
  it('defaults owner (from the app list) and status, and trims', () => {
    expect(cleanItem({ title: ' Tires ', price: '40' }, { owners: ['dealership', 'personal'] }).item).toMatchObject({ title: 'Tires', price: 40, owner: 'dealership', status: 'Available', condition: null, images: [] });
    expect(cleanItem({ title: 'x', price: 1 }).item.owner).toBeNull();
    expect(cleanItem({ title: 'x', price: 1, owner: 'boss' }, { owners: ['dealership'] }).error).toMatch(/Owner/);
  });
  it('takes only uploaded photo names, or the app links it allows, at most twenty', () => {
    const name = '0b7e1c1e-1111-4a4a-9b9b-123456789abc.jpg';
    expect(cleanItem({ title: 'x', price: 1, images: [name] }).item.images).toEqual([name]);
    expect(cleanItem({ title: 'x', price: 1, images: ['/uploads/a.jpg'] }).error).toBeTruthy();
    expect(cleanItem({ title: 'x', price: 1, images: ['/uploads/a.jpg'] }, { allowImage: (s) => s.startsWith('/uploads/') }).item).toBeTruthy();
    const many = Array.from({ length: 21 }, () => name);
    expect(cleanItem({ title: 'x', price: 1, images: many }).error).toMatch(/20/);
    expect(cleanItem({ title: 'x', price: 1, condition: 'Mint' }).error).toMatch(/Condition/);
  });
  it('dates a sale once and clears it when the item comes back', () => {
    expect(itemSoldAt('Sold', null)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(itemSoldAt('Sold', '2026-01-02')).toBe('2026-01-02');
    expect(itemSoldAt('Available', '2026-01-02')).toBeNull();
  });
  it('checks profiles', () => {
    expect(cleanProfile({ name: ' Dealership ', fbUserId: '1000123' }).profile).toEqual({ name: 'Dealership', fb_user_id: '1000123', fb_name: null, hidden: false });
    expect(cleanProfile({ name: '' }).error).toBeTruthy();
    expect(cleanProfile({ name: 'x', fbUserId: 'abc' }).error).toBeTruthy();
  });
  it('builds the item form fields', () => {
    expect(buildItemListing({ title: 'Desk', price: 49.6, category: '', condition: 'New', description: ' Oak ' })).toEqual({ title: 'Desk', price: 50, category: null, condition: 'New', description: 'Oak' });
  });
});

describe('parseSellingText', () => {
  const cards = parseSellingText(SELLING_PAGE, TODAY);
  it('reads every listing card and skips the ad preview', () => {
    expect(cards.map((c) => c.title)).toEqual([
      '2008 Chevrolet silverado 1500 ltz crew cab', '2013 GMC Sierra 2500 HD Crew Cab', '2015 Nissan versa sv', '2017 Nissan Versa',
      '2013 Mercedes-Benz sprinter 2500 passenger van',
    ]);
  });
  it('reads price, struck-out original, status, date, clicks and the renew tip', () => {
    expect(cards[1]).toMatchObject({ price: 7995, originalPrice: null, status: 'Active', listedOn: '2026-11-03', clicks: 188, renewSuggested: false });
    expect(cards[2]).toMatchObject({ price: 5200, originalPrice: 5700, listedOn: '2026-07-20', clicks: 9, renewSuggested: true });
    expect(cards[3]).toMatchObject({ price: 6200, originalPrice: 6500, clicks: 8, renewSuggested: true });
    expect(cards[4].clicks).toBe(1790);
  });
  it("reads 'listed on' dates without a year as the most recent past one", () => {
    expect(parseListedOn('11/3', TODAY)).toBe('2026-11-03');
    expect(parseListedOn('12/20', TODAY)).toBe('2025-12-20');
    expect(parseListedOn('Jul 6', TODAY)).toBe('2026-07-06');
    expect(parseListedOn('7/6/25', TODAY)).toBe('2025-07-06');
    expect(parseListedOn('yesterday', TODAY)).toBeNull();
  });
  it('ties Facebook item ids to cards by the link text', () => {
    const withIds = attachItemIds(cards, [
      { href: 'https://www.facebook.com/marketplace/item/111/?ref=x', text: '2013 GMC Sierra 2500 HD Crew Cab' },
      { href: 'https://www.facebook.com/somewhere-else', text: '2017 Nissan Versa' },
    ]);
    expect(withIds[1].fbItemId).toBe('111');
    expect(withIds[3].fbItemId).toBeNull();
    expect(fbItemId('https://www.facebook.com/marketplace/item/987654/')).toBe('987654');
  });
});

describe('cleanCards / cleanManualStats', () => {
  it('drops untitled cards and junk numbers', () => {
    const { cards } = cleanCards([{ title: '' }, { title: 'Truck', price: '-1', clicks: '12', fbItemId: 'abc', listedOn: '2026-1-1' }]);
    expect(cards).toEqual([expect.objectContaining({ title: 'Truck', price: null, clicks: 12, fbItemId: null, listedOn: null })]);
    expect(cleanCards('nope').error).toBeTruthy();
  });
  it('wants at least one whole, non-negative number', () => {
    expect(cleanManualStats({}).error).toBeTruthy();
    expect(cleanManualStats({ clicks: '1.5' }).error).toBeTruthy();
    expect(cleanManualStats({ clicks: -1 }).error).toBeTruthy();
    expect(cleanManualStats({ clicks: '40', saves: '' }).stats).toEqual({ clicks: 40, saves: null, shares: null, messages: null });
  });
});

describe('matchCard', () => {
  const vehicles = [
    { id: 1, year: 2013, make: 'GMC', model: 'Sierra 2500HD', price: 7995, status: 'Available' },
    { id: 2, year: 2017, make: 'Nissan', model: 'Versa', price: 6200, status: 'Available' },
    { id: 3, year: 2017, make: 'Nissan', model: 'Versa', price: 6900, status: 'Available' },
    { id: 4, year: 2008, make: 'Chevrolet', model: 'Silverado 1500', price: 7495, status: 'Available' },
  ];
  const listings = [{ id: 50, subject_type: 'vehicle', subject_id: 4, started_at: '2026-11-03', posted_at: '2026-11-03', listing_url: 'https://www.facebook.com/marketplace/item/222/' }];
  const ctx = { listings, kinds: [{ kind: 'vehicle', subjects: vehicles, fit: carFit }, { kind: 'item', subjects: [{ id: 9, title: 'Set of 4 tires', price: 200 }] }] };

  it('prefers the Facebook item id', () => expect(matchCard({ title: 'anything', fbItemId: '222' }, ctx)).toEqual({ listingId: 50 }));
  it('matches a car by year, make and model, to its current listing', () => {
    expect(matchCard({ title: '2008 Chevrolet silverado 1500 ltz crew cab', price: 7495 }, ctx)).toEqual({ listingId: 50 });
    expect(matchCard({ title: '2013 GMC Sierra 2500 HD Crew Cab', price: 7995 }, ctx)).toEqual({ kind: 'vehicle', subjectId: 1 });
  });
  it('tells two identical cars apart by price, or leaves it unmatched', () => {
    expect(matchCard({ title: '2017 Nissan Versa', price: 6200 }, ctx)).toEqual({ kind: 'vehicle', subjectId: 2 });
    expect(matchCard({ title: '2017 Nissan Versa', price: 5000 }, ctx)).toBeNull();
  });
  it('matches items by title', () => {
    expect(matchCard({ title: 'Set of 4 Tires', price: 200 }, ctx)).toEqual({ kind: 'item', subjectId: 9 });
    expect(matchCard({ title: 'Lawn mower', price: 50 }, ctx)).toBeNull();
    expect(titleFit({ title: 'Desk' }, 'Desk lamp')).toBe(1);
  });
});

describe('listingMetrics', () => {
  const listing = { id: 7, posted_at: '2026-10-01T15:00:00Z', removed_at: null, listed_price: 9000, listing_url: 'https://www.facebook.com/marketplace/item/77/' };
  const stats = [
    { id: 1, listing_id: 7, captured_at: '2026-10-20T12:00:00Z', clicks: 40 },
    { id: 2, listing_id: null, fb_item_id: '77', captured_at: '2026-11-01T12:00:00Z', clicks: 50 },
    { id: 3, listing_id: 7, captured_at: '2026-11-09T12:00:00Z', clicks: 60, saves: 4, renew_suggested: true },
    { id: 4, listing_id: 8, captured_at: '2026-11-09T12:00:00Z', clicks: 999 },
  ];
  const events = [{ id: 1, listing_id: 7, kind: 'price', happened_at: '2026-10-25T12:00:00Z', old_price: 9500, new_price: 9000 }];

  it('works out age, clicks, trends and price history', () => {
    const m = listingMetrics({ listing, events, stats, subject: { status: 'Available' }, now: TODAY, history: true });
    expect(m).toMatchObject({ listedOn: '2026-10-01', live: true, ageDays: 40, daysLive: 40, clicks: 60, clicks7d: 10, clicksSincePrice: 20, saves: 4, originalPrice: 9500, priceDrops: 1 });
    expect(m.clicksPerDay).toBe(1.5);
    expect(m.stale).toBe(true);
    expect(m.renewDue).toBe(true);
    expect(m.snapshots.map((s) => s.id)).toEqual([1, 2, 3]);
    expect(listingMetrics({ listing, events, stats, now: TODAY }).snapshots).toBeUndefined();
  });
  it('leaves out the time a listing was down', () => {
    const m = listingMetrics({ listing, events: [{ id: 1, listing_id: 7, kind: 'removed', happened_at: '2026-10-11T15:00:00Z' }, { id: 2, listing_id: 7, kind: 'reposted', happened_at: '2026-10-21T15:00:00Z' }], now: TODAY });
    expect(m.ageDays).toBe(40);
    expect(m.daysLive).toBe(30);
    expect(m.lastRenewedOn).toBe('2026-10-21');
  });
  it("isn't stale while young or busy, and needs no stats to exist", () => {
    const young = listingMetrics({ listing: { ...listing, posted_at: '2026-11-05T12:00:00Z' }, stats: [{ id: 1, listing_id: 7, captured_at: '2026-11-09T12:00:00Z', clicks: 1 }], now: TODAY });
    expect(young.ageDays).toBeLessThan(STALE_DAYS);
    expect(young.stale).toBe(false);
    expect(young.renewDue).toBe(false);
    expect(listingMetrics({ listing: { id: 9, posted_at: '2026-10-01T12:00:00Z' }, now: TODAY })).toMatchObject({ clicks: null, clicksPerDay: null, clicks7d: null, stale: false, renewDue: true });
    expect(listingMetrics({ listing: { id: 1, posted_at: null } })).toBeNull();
  });
  it('counts days to sell from posting', () => {
    const m = listingMetrics({ listing, subject: { status: 'Sold', soldAt: '2026-10-31' }, now: TODAY });
    expect(m.daysToSell).toBe(30);
    expect(m.renewDue).toBe(false);
  });
});

describe('unmatchedFromLatestSync', () => {
  it("lists the newest sync's unmatched live cards, per profile when asked", () => {
    const stats = [
      { id: 1, source: 'scraped', captured_at: '2026-11-01T00:00:00Z', listing_id: null, title: 'Old', fb_status: 'Active' },
      { id: 2, source: 'scraped', captured_at: '2026-11-02T00:00:00Z', listing_id: null, title: 'Lamp', fb_status: 'Active', profile_id: 2 },
      { id: 3, source: 'scraped', captured_at: '2026-11-02T00:00:00Z', listing_id: null, title: 'Gone', fb_status: 'Sold', profile_id: 2 },
      { id: 4, source: 'manual', captured_at: '2026-11-03T00:00:00Z', listing_id: null, title: 'Typed' },
    ];
    expect(unmatchedFromLatestSync(stats, []).map((u) => u.title)).toEqual(['Lamp']);
    expect(unmatchedFromLatestSync(stats, [], { profileId: null }).map((u) => u.title)).toEqual(['Old']);
  });
});

describe('details read off a listing page', () => {
  it('keeps only Facebook photos and safe text', () => {
    const p = cleanPulled({ title: ' Desk ', condition: 'Used – like new', photos: ['https://scontent.fbcdn.net/a.jpg', 'http://scontent.fbcdn.net/b.jpg', 'https://evil.com/c.jpg'], details: [['Brand', 'IKEA'], ['x']] });
    expect(p).toMatchObject({ title: 'Desk', condition: 'Used - Like New', photos: ['https://scontent.fbcdn.net/a.jpg'], details: [['Brand', 'IKEA']] });
    expect(isFbImageUrl('https://fbcdn.net.evil.com/a.jpg')).toBe(false);
    expect(conditionFrom('Brand new')).toBe('New');
    expect(conditionFrom('')).toBeNull();
    expect(pulledNotes({ location: 'Dallas, TX', details: [['Brand', 'IKEA']] })).toBe('From Facebook\nLocation: Dallas, TX\nBrand: IKEA');
    expect(pulledNotes({ location: null, details: [] })).toBeNull();
  });
});
