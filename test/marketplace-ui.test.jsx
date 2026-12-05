import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { OverlayProvider } from '../src/index.js';
import { MarketplaceManager, checkAccount, listJob, takeDownJob, takeDownManyJob, syncJob, buildReview, fbExtension, photoData, marketplaceClient } from '../src/marketplace/index.js';
import { fakeMarketplaceClient, fakeFbExtension } from '../demo/marketplaceFake.js';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const row = (title) => screen.getByText(title).closest('li');
function mount(props = {}, extOpts = {}) {
  const client = fakeMarketplaceClient();
  const ext = fakeFbExtension(extOpts);
  render(<OverlayProvider><MarketplaceManager client={client} extension={ext} photos={async (u) => u} {...props} /></OverlayProvider>);
  return { client, ext };
}

describe('MarketplaceManager', () => {
  it('lists cars and items with their Facebook state, and flags what needs doing', async () => {
    mount();
    await screen.findByText('2017 Nissan Versa SV');
    expect(within(row('2008 Chevrolet Silverado 1500 LTZ')).getByText('Take down on FB')).toBeTruthy();
    expect(within(row('Set of 4 tires 225/65R17')).getByText('Update FB price')).toBeTruthy();
    expect(within(row('Oak desk')).getByText('Stale')).toBeTruthy();
    expect(within(row('2017 Nissan Versa SV')).getByText(/48 clicks/)).toBeTruthy();
    expect(within(row('Floor jack')).getByRole('button', { name: 'List on Facebook' })).toBeTruthy();
  });

  it('filters by kind, state, profile and search', async () => {
    mount();
    await screen.findByText('Oak desk');
    fireEvent.click(screen.getByRole('button', { name: 'Items' }));
    expect(screen.queryByText('2017 Nissan Versa SV')).toBeNull();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'attention' } });
    expect(screen.getByText('Set of 4 tires 225/65R17')).toBeTruthy();
    expect(screen.queryByText('Floor jack')).toBeNull();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Profile'), { target: { value: '2' } });
    expect(screen.getByText('Oak desk')).toBeTruthy();
    expect(screen.queryByText('Floor jack')).toBeNull();
    fireEvent.change(screen.getByLabelText('Profile'), { target: { value: 'all' } });
    fireEvent.change(screen.getByPlaceholderText('Search titles'), { target: { value: 'jack' } });
    expect(screen.getByText('Floor jack')).toBeTruthy();
    expect(screen.queryByText('Oak desk')).toBeNull();
  });

  it('lists an item as the acting profile, then records it live', async () => {
    const { client, ext } = mount();
    await screen.findByText('Floor jack');
    fireEvent.change(screen.getByLabelText('Facebook profile this Chrome is signed in to'), { target: { value: '1' } });
    fireEvent.click(within(row('Floor jack')).getByRole('button', { name: 'List on Facebook' }));
    await screen.findByText('Filled');
    expect(ext.sent[0]).toMatchObject({ type: 'fblist', kind: 'item', title: 'Floor jack' });
    expect(client.db.listings.at(-1)).toMatchObject({ subject_id: 23, profile_id: 1, status: 'filled' });
    fireEvent.click(screen.getByRole('button', { name: "Yes, it's live" }));
    fireEvent.change(await screen.findByLabelText('Facebook link'), { target: { value: 'https://www.facebook.com/marketplace/item/777/' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: "Yes, it's live" }));
    await waitFor(() => expect(within(row('Floor jack')).getByText('Posted')).toBeTruthy());
    expect(localStorage.getItem('mn-marketplace-profile')).toBe('1');
  });

  it("refuses to act when this Chrome's Facebook account isn't the profile's", async () => {
    const { ext } = mount({}, { account: { id: '555', name: 'Someone else' } });
    await screen.findByText('Floor jack');
    fireEvent.change(screen.getByLabelText('Facebook profile this Chrome is signed in to'), { target: { value: '1' } });
    fireEvent.click(within(row('Floor jack')).getByRole('button', { name: 'List on Facebook' }));
    await screen.findByText(/signed in to Facebook as Someone else, not Dealership/);
    expect(ext.sent).toEqual([]);
  });

  it('takes several listings down at once, and records bulk price updates', async () => {
    const { client, ext } = mount();
    await screen.findByText('Oak desk');
    fireEvent.change(screen.getByLabelText('Facebook profile this Chrome is signed in to'), { target: { value: '1' } });
    fireEvent.click(screen.getByLabelText('Select Set of 4 tires 225/65R17'));
    fireEvent.click(screen.getByRole('button', { name: 'FB price updated (1)' }));
    await waitFor(() => expect(within(row('Set of 4 tires 225/65R17')).getByText('Posted')).toBeTruthy());
    expect(client.db.events.filter((e) => e.kind === 'price')).toHaveLength(1);

    fireEvent.click(screen.getByLabelText('Select 2008 Chevrolet Silverado 1500 LTZ'));
    fireEvent.click(screen.getByLabelText('Select 2017 Nissan Versa SV'));
    fireEvent.click(screen.getByRole('button', { name: 'Take down on Facebook (2)' }));
    await screen.findByText(/Taken down: 2 of 2/);
    expect(ext.sent.filter((m) => m.type === 'fbtakedown')).toHaveLength(2);
    await waitFor(() => expect(within(row('2008 Chevrolet Silverado 1500 LTZ')).getByText('Taken down')).toBeTruthy());
  });

  it('relists a live post; the old one shows as still up until taken down', async () => {
    const { client } = mount();
    await screen.findByText('2017 Nissan Versa SV');
    fireEvent.change(screen.getByLabelText('Facebook profile this Chrome is signed in to'), { target: { value: '1' } });
    fireEvent.click(within(row('2017 Nissan Versa SV')).getByRole('button', { name: 'More for 2017 Nissan Versa SV' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Relist (new post)' }));
    await screen.findByText('Filled');
    expect(client.db.listings.at(-1).relist_of).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "Yes, it's live" }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: "Yes, it's live" }));
    await screen.findByText('Older post, after a relist');
  });

  it('manages profiles', async () => {
    const { client } = mount();
    await screen.findByText('Oak desk');
    fireEvent.click(screen.getByRole('button', { name: 'Profiles' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('New profile name'), { target: { value: 'Second page' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add profile' }));
    await waitFor(() => expect(client.db.profiles.map((p) => p.name)).toContain('Second page'));
    const personal = within(dialog).getByText('Personal').closest('li');
    fireEvent.click(within(personal).getByRole('button', { name: "Use this Chrome's account" }));
    await waitFor(() => expect(client.db.profiles.find((p) => p.name === 'Personal').fb_user_id).toBe('1001'));
  });

  it('waits for "Acting as" when several profiles are in use', async () => {
    mount();
    await screen.findByText('Floor jack');
    expect(within(row('Floor jack')).getByRole('button', { name: 'List on Facebook' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Sync with Facebook' }).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Facebook profile this Chrome is signed in to'), { target: { value: '2' } });
    expect(within(row('Floor jack')).getByRole('button', { name: 'List on Facebook' }).disabled).toBe(false);
  });

  it('lets the app show its own preview before listing, and cancel', async () => {
    let asked = null;
    const { ext } = mount({ beforeList: async (r) => { asked = r.title; return false; } });
    await screen.findByText('Floor jack');
    fireEvent.change(screen.getByLabelText('Facebook profile this Chrome is signed in to'), { target: { value: '1' } });
    fireEvent.click(within(row('Floor jack')).getByRole('button', { name: 'List on Facebook' }));
    await waitFor(() => expect(asked).toBe('Floor jack'));
    expect(ext.sent).toEqual([]);
  });
});

describe('jobs', () => {
  const deps = (over = {}) => ({ api: fakeMarketplaceClient(), ext: fakeFbExtension(), photos: async (u) => u, profile: null, profiles: [], ...over });

  it('checks the signed-in Facebook account against the profile', () => {
    expect(checkAccount(null, null)).toEqual({});
    expect(checkAccount({ name: 'A', fb_user_id: '1' }, null).note).toMatch(/Make sure it's A's/);
    expect(checkAccount({ name: 'A', fb_user_id: '1' }, { id: '2', name: 'B' }).error).toMatch(/as B, not A/);
    expect(checkAccount({ name: 'A', fb_user_id: '1' }, { id: '1' })).toEqual({});
  });

  it('closes a run as error when the extension fails, and as cancelled when the person cancels', async () => {
    const d = deps();
    d.ext.send = async () => ({ ok: false, error: 'Facebook changed its form' });
    const r = await listJob({ kind: 'item', id: 23 }, d);
    expect(r).toMatchObject({ status: 'error', log: ['Stopped: Facebook changed its form'] });
    expect(d.api.db.listings.at(-1).status).toBe('error');
    let stop = false;
    const d2 = deps({ cancelled: () => stop });
    d2.ext.send = async () => { stop = true; return { ok: true, data: {} }; };
    expect(await listJob({ kind: 'item', id: 23 }, d2)).toBeNull();
    expect(d2.api.db.listings.at(-1).status).toBe('cancelled');
  });

  it("asks rather than records when Facebook doesn't show the post sold, and refuses another profile's listing", async () => {
    const d = deps({ ext: fakeFbExtension({ confirmTakedown: false }) });
    const live = d.api.db.listings.find((l) => l.subject_id === 13);
    expect((await takeDownJob(live, d)).status).toBe('unconfirmed');
    expect(live.removed_at).toBeNull();
    const profiles = d.api.db.profiles;
    const r = await takeDownJob(live, { ...d, profile: profiles[1], profiles });
    expect(r.log[0]).toMatch(/posted from Dealership/);
    const many = await takeDownManyJob([live, { ...live, id: 9999, title: 'Ghost' }], deps({ ext: fakeFbExtension() }));
    expect(many.log.join('\n')).toMatch(/Taken down: 1 of 2/);
  });

  it('syncs as the acting profile and reports the install message without an extension', async () => {
    const d = deps({ profile: { id: 1, name: 'Dealership', fb_user_id: '1001' } });
    let sent = null;
    d.api.sync = async (read) => { sent = read; return { captured: 1, matched: 1, recorded: 0, updated: 0, unmatched: [] }; };
    expect((await syncJob(d)).status).toBe('done');
    expect(sent.profileId).toBe(1);
    expect((await syncJob(deps({ ext: fakeFbExtension({ fail: 'missing' }) }))).log[0]).toMatch(/Install or update/);
  });

  it('keeps each read listing page on the server and out of the review', async () => {
    const d = deps();
    const kept = [];
    d.api.sync = async () => ({ captured: 1, matched: 1, recorded: 0, updated: 0, unmatched: [], otherProfile: ['Desk'], pull: [{ itemId: 21, listingId: 1, url: 'https://www.facebook.com/marketplace/item/1/' }] });
    d.api.savePage = async (e) => { kept.push(e); return { saved: true }; };
    const send = d.ext.send;
    d.ext.send = async (m) => (m.type === 'fbdetails' ? { ok: true, data: { title: 'Desk', description: 'Oak', details: [], photos: [], page: { blob: '', text: 'x' } } } : send(m));
    const r = await syncJob(d);
    expect(kept).toEqual([{ itemId: 21, url: 'https://www.facebook.com/marketplace/item/1/', page: { blob: '', text: 'x' } }]);
    expect(r.reads[0].data).not.toHaveProperty('page');
    expect(r.log.join('\n')).toMatch(/belong to another profile/);
    expect((await listJob({ kind: 'item', id: 23 }, deps({ profiles: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] }))).log[0]).toMatch(/Acting as/);
  });

  it('builds the review: ticked only when everything fills a blank', () => {
    const items = [{ id: 1, title: 'Desk', description: null, images: [] }, { id: 2, title: 'Lamp', description: 'Mine', images: ['a'] }];
    const review = buildReview(items, [
      { itemId: 1, data: { title: 'Desk', description: 'Oak', details: [], photos: ['x'] } },
      { itemId: 2, data: { title: 'Lamp', description: 'Theirs', details: [], photos: [] } },
      { itemId: 3, data: { title: 'Gone', details: [], photos: [] } },
    ]);
    expect(review.map((r) => [r.itemId, r.selected])).toEqual([[1, true], [2, false]]);
  });
});

describe('extension channel and client', () => {
  it('pings for the version and account, and explains a missing or old extension', async () => {
    const win = { chrome: { runtime: { sendMessage: (_id, msg, cb) => cb(msg.type === 'ping' ? { ok: true, data: { version: '0.19.1', account: { id: 42, name: 'Ana' } } } : { ok: true }) } } };
    const ext = fbExtension({ win });
    expect(await ext.version()).toEqual({ version: '0.19.1', account: { id: '42', name: 'Ana' } });
    await expect(ext.version('0.20.0')).rejects.toThrow(/0\.20\.0\+/);
    await expect(fbExtension({ win: {} }).version()).rejects.toThrow(/Install or update the Project Hub extension/);
  });

  it('sends photos as data URLs and leaves out what it cannot read', async () => {
    const get = async (u) => (u === 'bad' ? new Response('x', { status: 404 }) : new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }));
    expect(await photoData(['a', 'bad'], { fetch: get })).toEqual(['data:image/png;base64,AQID']);
  });

  it('maps stored photo names to the router and throws server errors with .status', async () => {
    const c = marketplaceClient('/api/mp/', { fetch: async () => new Response(JSON.stringify({ error: 'Nope' }), { status: 409 }) });
    expect(c.photoUrl('0b7e1c1e-1111-4a4a-9b9b-123456789abc.jpg')).toBe('/api/mp/photos/0b7e1c1e-1111-4a4a-9b9b-123456789abc.jpg');
    expect(c.photoUrl('/uploads/a.jpg')).toBe('/uploads/a.jpg');
    await expect(c.markRemoved(1)).rejects.toMatchObject({ message: 'Nope', status: 409 });
  });
});
