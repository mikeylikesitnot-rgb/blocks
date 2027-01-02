/*
 * Talks to apiTokens' router and mcpOAuth's consentRouter (@mn/blocks/server/mcp). <ApiTokensCard> and <ConnectApp>
 * take any object with these methods, so a test or the demo can pass a fake.
 *   const api = mcpClient({ tokens: '/api/api-tokens', consent: '/api/oauth/consent' });
 * A failed call throws an Error with .status.
 */
export function mcpClient({ tokens = '/api/api-tokens', consent = '/api/oauth/consent', fetch: fetchFn, headers = {} } = {}) {
  const call = async (method, url, body) => {
    const f = fetchFn || globalThis.fetch;
    const res = await f(url, {
      method,
      credentials: 'include',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status });
    return data;
  };
  const t = String(tokens).replace(/\/$/, '');
  const c = String(consent).replace(/\/$/, '');
  return {
    /** {tokens, scopes, lifetimes, defaultDays} */
    list: () => call('GET', `${t}/`),
    /** {name, scope, days} -> the token, with its plain `token` this once */
    create: (body) => call('POST', `${t}/`, body),
    revoke: (id) => call('DELETE', `${t}/${encodeURIComponent(id)}`),
    /** {clientName, redirectHost, scope, account} */
    consentInfo: (request) => call('GET', `${c}/?request=${encodeURIComponent(request)}`),
    /** {request, approve, scope} -> {redirect} */
    answerConsent: (body) => call('POST', `${c}/`, body),
  };
}
