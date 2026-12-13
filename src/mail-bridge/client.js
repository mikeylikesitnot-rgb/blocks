/*
 * Talks to mailBridgeRouter (@mn/blocks/server/mail-bridge). <MailBridge> takes any object with these
 * methods, so a test or the demo can pass a fake.
 *   const client = mailBridgeClient('/api/mail-bridge');
 * A failed call throws an Error with .status and, for a form, .errors {field: message}.
 */
export function mailBridgeClient(apiBase = '/api/mail-bridge', { fetch: fetchFn, headers = {}, onUnauthorized } = {}) {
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
      if (data?.errors) err.errors = data.errors;
      throw err;
    }
    return data;
  };
  return {
    overview: () => call('GET', '/'),
    addAccount: (form) => call('POST', '/accounts', form),
    saveAccount: (id, form) => call('PUT', `/accounts/${id}`, form),
    removeAccount: (id) => call('DELETE', `/accounts/${id}`),
    testAccount: (form) => call('POST', '/accounts/test', form),
    runAccount: (id) => call('POST', `/accounts/${id}/run`),
    events: ({ accountId, limit } = {}) => call('GET', `/events?${new URLSearchParams({ ...(accountId ? { accountId } : {}), ...(limit ? { limit } : {}) })}`),
    removeDestination: (id) => call('DELETE', `/destinations/${id}`),
    /** Where Connect Gmail sends the browser (a full-page visit: Google's consent screen, then back). */
    connectGmailUrl: () => `${base}/google/start`,
  };
}
