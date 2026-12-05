/*
 * The Facebook jobs the page asks the extension to do, each with its server bookkeeping around it
 * (promoted from Project Hub's fb-item-jobs.ts and AutoDealer's useMarketplace.js). Pure apart from
 * their deps, so they are tested with fakes. The extension never publishes or deletes: a listing is
 * `filled` until the person says it is live, a take-down is recorded only when Facebook then shows the
 * post sold, and a stats read clicks nothing.
 *
 * deps: { api (marketplaceClient), ext (fbExtension), photos(urls) -> data URLs, profile (the profile
 *         this Chrome acts as, or null), profiles [all], cancelled() -> bool, say(lines) }
 * With more than one profile in use, a job won't run until "Acting as" names one.
 */
import { FB_DETAILS_MIN, olderThan } from './extension.js';

const message = (e) => (e instanceof Error ? e.message : String(e));

export const fillLog = ({ filled = [], manual = [] } = {}) => {
  const lines = ['Filled:', ...filled.map((l) => `  ok   ${l}`)];
  if (manual.length) lines.push('', 'Needs your input:', ...manual.map((l) => `  ->   ${l}`));
  lines.push('', 'The listing is NOT published. Review it in the Facebook tab,', 'then click Publish yourself. Copy its link for the question below.');
  return lines;
};

/**
 * Whether this Chrome may act for `profile`. When the extension can tell which Facebook account is
 * signed in, it must be the profile's; when it can't, the job goes ahead with a reminder in its log.
 * Returns { error } or { note } (either may be absent).
 */
export function checkAccount(profile, account) {
  if (!profile?.fb_user_id) return {};
  if (!account) return { note: `Couldn't check which Facebook account this Chrome uses. Make sure it's ${profile.name}'s.` };
  if (account.id !== profile.fb_user_id) {
    return { error: `This Chrome is signed in to Facebook as ${account.name || account.id}, not ${profile.name}. Switch Facebook accounts in this Chrome, or change "Acting as".` };
  }
  return {};
}

const profileName = (profiles, id) => profiles?.find((p) => p.id === id)?.name;

const needsProfile = (d) => !d.profile && (d.profiles ?? []).filter((p) => !p.hidden).length > 1;
const PICK = 'Pick the Facebook profile this Chrome is signed in to under "Acting as" first.';

async function ready(d, profile) {
  const { version, account } = await d.ext.version();
  const { error, note } = checkAccount(profile, account);
  if (error) throw new Error(error);
  return { version, note };
}

/**
 * List on Facebook (or relist): the server builds the ad and opens the row, the extension fills the
 * form, and the row is closed with how that went. `target` is { kind, id, title, relistOf?, description? }.
 */
export async function listJob(target, d) {
  d.say?.([`Checking for the ${d.ext.name}…`]);
  let started; let note;
  try {
    if (needsProfile(d)) throw new Error(PICK);
    ({ note } = await ready(d, d.profile));
    // A relist with no profile picked stays on the old listing's profile (undefined is left out of the request).
    const opts = { profileId: d.profile?.id ?? (target.relistOf ? undefined : null), description: target.description };
    started = target.relistOf ? await d.api.relist(target.relistOf, opts) : await d.api.startListing({ kind: target.kind, id: target.id, ...opts });
  } catch (e) {
    return d.cancelled?.() ? null : { status: 'error', log: [message(e)] };
  }
  if (d.cancelled?.()) { await d.api.finishRun(started.listingId, 'cancelled').catch(() => {}); return null; }
  d.say?.([...(note ? [note] : []), "Opening Facebook's Create listing form in a new tab…", 'Filling it in (photos take a few seconds)…']);
  let reply;
  try {
    const photos = await d.photos(started.photos.map((p) => d.api.photoUrl(p)));
    reply = await d.ext.send({ type: 'fblist', kind: started.kind, title: started.title, listing: started.listing, photos }, 5 * 60_000);
    const missing = started.photos.length - photos.length;
    if (reply.ok && missing > 0) reply = { ...reply, data: { ...reply.data, manual: [...(reply.data?.manual ?? []), `${missing} photo(s) couldn't be read — add them by hand`] } };
  } catch (e) {
    reply = { ok: false, error: message(e) };
  }
  if (d.cancelled?.()) { await d.api.finishRun(started.listingId, 'cancelled').catch(() => {}); return null; }
  const status = reply.ok ? 'filled' : 'error';
  await d.api.finishRun(started.listingId, status).catch(() => {});
  const log = reply.ok ? fillLog(reply.data) : [`Stopped: ${reply.error || "the extension couldn't fill the form."}`];
  return { status, listingId: started.listingId, log: note ? [note, ...log] : log };
}

/** Take down one listing: the extension marks the post sold (never deletes). Recorded only when Facebook then shows it sold; otherwise the panel asks. */
export async function takeDownJob(listing, d) {
  d.say?.([`Checking for the ${d.ext.name}…`]);
  let started; let note;
  try {
    const owner = listing.profile_id != null ? d.profiles?.find((p) => p.id === listing.profile_id) : null;
    if (owner && d.profile && owner.id !== d.profile.id) {
      throw new Error(`This listing was posted from ${owner.name}. Switch "Acting as" to ${owner.name} (and this Chrome to that Facebook account).`);
    }
    ({ note } = await ready(d, owner || d.profile));
    started = await d.api.startTakedown(listing.id);
  } catch (e) {
    return d.cancelled?.() ? null : { status: 'error', listingId: listing.id, log: [message(e)] };
  }
  if (d.cancelled?.()) return null;
  d.say?.([...(note ? [note] : []), 'Opening the post in a new tab and marking it sold…']);
  let reply;
  try {
    reply = await d.ext.send({ type: 'fbtakedown', url: started.url, title: started.title }, 3 * 60_000);
  } catch (e) {
    reply = { ok: false, error: message(e) };
  }
  if (d.cancelled?.()) return null;
  if (!reply.ok) return { status: 'error', listingId: listing.id, log: [`Stopped: ${reply.error || "the extension couldn't take it down."}`] };
  if (!reply.data?.confirmed) return { status: 'unconfirmed', listingId: listing.id, log: [reply.data?.note || "Facebook doesn't show it sold yet."] };
  try {
    await d.api.markRemoved(listing.id);
    return { status: 'taken-down', listingId: listing.id, log: [reply.data.note || 'Facebook shows it sold.'] };
  } catch (e) {
    return { status: 'unconfirmed', listingId: listing.id, log: [reply.data.note || 'Facebook shows it sold.', `Couldn't record it here: ${message(e)}`] };
  }
}

/** Bulk take down: one listing after another, in this Chrome. Stops at a profile mismatch or a missing extension; anything not confirmed is listed for a look. */
export async function takeDownManyJob(listings, d) {
  const log = [];
  let done = 0;
  const check = [];
  for (const [i, l] of listings.entries()) {
    if (d.cancelled?.()) return null;
    const head = `${i + 1} of ${listings.length}: ${l.title || 'Facebook listing'}`;
    const r = await takeDownJob(l, { ...d, say: (lines) => d.say?.([...log, head, ...lines.map((x) => `  ${x}`)]) });
    if (!r) return null;
    log.push(head, ...r.log.map((x) => `  ${x}`));
    if (r.status === 'taken-down') done += 1;
    else {
      check.push(l.title || `listing ${l.id}`);
      if (r.status === 'error' && /Install or update|Acting as|signed in to Facebook/.test(r.log.join(' '))) break;
    }
  }
  log.push('', `Taken down: ${done} of ${listings.length}.`);
  if (check.length) log.push(`Check on Facebook: ${check.join('; ')}`);
  return { status: check.length ? (done ? 'unconfirmed' : 'error') : 'taken-down', log };
}

/** Sync: the extension reads Your listings; the server matches and saves the numbers; then each live item's own page is read for the review. */
export async function syncJob(d) {
  d.say?.([`Checking for the ${d.ext.name}…`]);
  let version; let note;
  try {
    if (needsProfile(d)) throw new Error(PICK);
    ({ version, note } = await ready(d, d.profile));
  } catch (e) {
    return d.cancelled?.() ? null : { status: 'error', log: [message(e)] };
  }
  if (d.cancelled?.()) return null;
  const read = async () => {
    try { return await d.ext.send({ type: 'fbstats' }, 5 * 60_000); } catch (e) { return { ok: false, error: message(e) }; }
  };
  d.say?.([...(note ? [note] : []), `Reading Your listings${d.profile ? ` as ${d.profile.name}` : ''}…`]);
  let reply = await read();
  if (d.cancelled?.()) return null;
  if (!reply.ok) return { status: 'error', log: [`Stopped: ${reply.error || "the extension couldn't read Your listings."}`] };
  const save = (r) => d.api.sync({ text: r.data?.text, links: r.data?.links, diag: r.data?.diag, extVersion: version, profileId: d.profile?.id ?? null });
  try {
    let summary;
    try {
      summary = await save(reply);
    } catch (e) {
      // A background tab sometimes isn't drawn, so the page has no listings in it: read once more.
      if (!/Found no listings/.test(message(e))) throw e;
      d.say?.(['The page showed no listings. Reading it once more…']);
      reply = await read();
      if (d.cancelled?.()) return null;
      if (!reply.ok) return { status: 'error', log: [`Stopped: ${reply.error || "the extension couldn't read Your listings."}`] };
      summary = await save(reply);
    }
    const log = [...(note ? [note] : []), `${d.ext.name} ${version}.`, `Saved ${summary.captured} listing(s): ${summary.matched} matched, ${summary.recorded} newly recorded, ${summary.updated} brought up to date.`];
    if (summary.added) log.push(`Added ${summary.added} new item(s) from Facebook.`);
    if (summary.unmatched?.length) log.push(`Not matched: ${summary.unmatched.join('; ')}`);
    if (summary.otherProfile?.length) log.push(`These belong to another profile, so this Chrome may be signed in to that account, not ${d.profile?.name ?? 'the one picked'}: ${summary.otherProfile.join('; ')}. Check "Acting as".`);
    if (d.cancelled?.()) return null;
    const reads = await syncDetails(summary, log, d, version);
    return { status: 'done', log, summary, reads };
  } catch (e) {
    return { status: 'error', log: [`Could not save the results: ${message(e)}`] };
  }
}

/**
 * The second half of a sync: each live item's own listing page is read and handed back for the person
 * to review (nothing is written here). A listing Your listings didn't show gets its page checked: when
 * Facebook says it isn't available it is recorded as taken down; any other failure leaves it alone.
 */
async function syncDetails(summary, log, d, version) {
  const pulls = summary.pull ?? [];
  const checks = summary.check ?? [];
  if (summary.noAddress?.length) log.push(`${summary.noAddress.length} live listing(s) have no Facebook address, so their details can't be read: ${summary.noAddress.join('; ')}`);
  if (!pulls.length && !checks.length) return [];
  if (olderThan(version, FB_DETAILS_MIN)) { log.push(`Details and photos were not synced: ${d.ext.installMessage(FB_DETAILS_MIN)}`); return []; }
  const reads = [];
  let removed = 0;
  const failed = [];
  const todo = [...checks.map((t) => ({ ...t, check: true })), ...pulls.map((t) => ({ ...t, check: false }))];
  for (const [n, t] of todo.entries()) {
    if (d.cancelled?.()) break;
    d.say?.([...log, `Reading listing ${n + 1} of ${todo.length} on Facebook…`]);
    let reply;
    try { reply = await d.ext.send({ type: 'fbdetails', url: t.url, keepPage: true }, 2 * 60_000); } catch (e) { reply = { ok: false, error: message(e) }; }
    // The raw page (extension 0.19.3+) is kept on the server for replay tests, never shown in the review or the log.
    if (reply?.data?.page) {
      const { page, ...rest } = reply.data;
      void d.api.savePage?.({ itemId: t.itemId, url: t.url, page }).catch(() => {});
      reply = { ...reply, data: rest };
    }
    if (reply.code === 'login') { failed.push('Facebook asked to log in'); break; }
    if (!reply.ok || !reply.data) {
      if (t.check && reply.code === 'gone') {
        try { await d.api.markRemoved(t.listingId); removed += 1; } catch (e) { failed.push(`item ${t.itemId}: ${message(e)}`); }
      } else failed.push(`item ${t.itemId}: ${reply.error || "couldn't read the listing"}`);
      continue;
    }
    if (!t.check) reads.push({ itemId: t.itemId, data: reply.data });
  }
  log.push(`Details from Facebook: ${reads.length} listing(s) read, ${removed} marked taken down. Anything that differs opens for review.`);
  if (failed.length) log.push(`Not synced: ${failed.join('; ')}`);
  return reads;
}

// ------------------------------------------------------------------------- sync review

const show = (v) => (v && String(v).trim() ? String(v).trim() : '');
const clip = (v) => (v.length > 140 ? `${v.slice(0, 140)}…` : v);

/** The fields where Facebook differs from the item. A row `replaces` when the item already has something there. */
export function reviewRows(item, fb) {
  const rows = [];
  const text = (field, have, got) => {
    const a = show(have);
    const b = show(got);
    if (b && b !== a) rows.push({ field, have: clip(a), fb: clip(b), replaces: !!a });
  };
  text('Title', item.title, fb.title);
  text('Description', item.description, fb.description);
  text('Category', item.category, fb.category);
  text('Condition', item.condition, fb.condition);
  const lines = [...(fb.location ? [`Location: ${fb.location}`] : []), ...(fb.details || []).map(([k, v]) => `${k}: ${v}`)];
  if (lines.length) text('Notes', item.notes, `From Facebook\n${lines.join('\n')}`);
  const have = item.images?.length || 0;
  if (fb.photos?.length && fb.photos.length !== have) rows.push({ field: 'Photos', have: `${have} photo${have === 1 ? '' : 's'}`, fb: `${fb.photos.length} photo${fb.photos.length === 1 ? '' : 's'}`, replaces: have > 0 });
  return rows;
}

/** One entry per read that would change something; ticked by default only when every row fills a blank. */
export function buildReview(items, reads) {
  const out = [];
  for (const r of reads || []) {
    const item = items.find((i) => i.id === r.itemId);
    if (!item) continue;
    const rows = reviewRows(item, r.data);
    if (rows.length) out.push({ itemId: item.id, title: item.title, rows, data: r.data, selected: rows.every((x) => !x.replaces) });
  }
  return out;
}

