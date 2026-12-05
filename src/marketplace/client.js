/*
 * Talks to marketplaceRouter (@mn/blocks/server/marketplace). <MarketplaceManager> takes any object
 * with these methods, so a test or the demo can pass a fake.
 *   const client = marketplaceClient('/api/marketplace');
 * A failed call throws an Error with .status.
 */
const PHOTO_NAME = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

export function marketplaceClient(apiBase = '/api/marketplace', { fetch: fetchFn, headers = {}, onUnauthorized } = {}) {
  const base = String(apiBase).replace(/\/$/, '');
  const call = async (method, path, body) => {
    const f = fetchFn || globalThis.fetch;
    const res = await f(`${base}${path}`, {
      method,
      credentials: 'include',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (res.status === 401) onUnauthorized?.();
    if (!res.ok) {
      const err = new Error(data?.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  };
  return {
    list: () => call('GET', '/'),
    addItem: (item) => call('POST', '/items', item),
    saveItem: (id, item) => call('PUT', `/items/${id}`, item),
    removeItem: (id) => call('DELETE', `/items/${id}`),
    async uploadPhoto(file) {
      const f = fetchFn || globalThis.fetch;
      const res = await f(`${base}/photos`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': file.type, ...headers }, body: file });
      const data = await res.json().catch(() => null);
      if (!res.ok) { const err = new Error(data?.error || `Upload failed (${res.status})`); err.status = res.status; throw err; }
      return data.name;
    },
    /** A stored photo's address: the router's own file names, or the app's link as it is. */
    photoUrl: (src) => (PHOTO_NAME.test(String(src)) ? `${base}/photos/${src}` : src),
    profiles: () => call('GET', '/profiles'),
    addProfile: (p) => call('POST', '/profiles', p),
    saveProfile: (id, p) => call('PUT', `/profiles/${id}`, p),
    removeProfile: (id) => call('DELETE', `/profiles/${id}`),
    startListing: ({ kind, id, profileId, description }) => call('POST', '/runs', { kind, id, profileId, description }),
    relist: (listingId, { profileId, description } = {}) => call('POST', `/listings/${listingId}/relist`, { profileId, description }),
    finishRun: (listingId, status) => call('PATCH', `/listings/${listingId}/run`, { status }),
    markPosted: (listingId, url, price) => call('PATCH', `/listings/${listingId}/posted`, { url, price }),
    markRemoved: (listingId) => call('PATCH', `/listings/${listingId}/removed`),
    markRenewed: (listingId) => call('PATCH', `/listings/${listingId}/renewed`),
    recordManual: ({ kind, id, url, price, profileId }) => call('POST', '/listings/manual', { kind, id, url, price, profileId }),
    startTakedown: (listingId) => call('POST', `/listings/${listingId}/takedown`),
    markPublished: (listingId, url, price) => call('PATCH', `/listings/${listingId}/published`, { url, price }),
    assignProfile: (listingId, profileId) => call('PATCH', `/listings/${listingId}/profile`, { profileId }),
    saveStats: (listingId, stats) => call('POST', `/listings/${listingId}/stats`, stats),
    history: (listingId) => call('GET', `/listings/${listingId}/history`),
    bulk: (action, ids) => call('POST', '/listings/bulk', { action, ids }),
    sync: (read) => call('POST', '/sync', read),
    fbPage: (itemId, url) => call('POST', `/items/${itemId}/fbpage`, url ? { url } : {}),
    savePulled: (itemId, pulled, overwrite = false) => call('POST', `/items/${itemId}/pulled`, overwrite ? { ...pulled, overwrite: true } : pulled),
    saveJobLog: (entry) => call('POST', '/joblog', entry),
    /** One listing page as the extension read it, kept on the server (tokens blanked) for replay tests. */
    savePage: (entry) => call('POST', '/capture/page', entry),
  };
}
