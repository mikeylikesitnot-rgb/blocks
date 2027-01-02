import { useMemo } from 'react';
import { PageHeader, Segmented, useToast, useUrlState } from '../src/index.js';
import { ApiTokensCard, ConnectApp, mcpClient } from '../src/mcp/index.js';

const DAY = 86400000;
const at = (days) => new Date(Date.now() - days * DAY).toISOString();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* An in-browser stand-in for apiTokens' router and mcpOAuth's consent API: a connected Claude, a laptop token, one
   unused for six weeks and one revoked. */
function fakeMcpApi({ delay = 150, empty = false } = {}) {
  const tokens = empty ? [] : [
    { id: 'c', name: 'Claude', prefix: 'mk_q8Rt2a', scope: 'write', userId: '1', owner: 'demo@example.com', oauth: true, expiresAt: new Date(Date.now() + 29 * DAY).toISOString(), lastUsedAt: at(0.02), lastUsedIp: '203.0.113.9', lastUsedLocation: 'Dallas, Texas', revokedAt: null, createdAt: at(12) },
    { id: 'l', name: 'Claude Code on my laptop', prefix: 'mk_Xk3mPq', scope: 'read', userId: '1', owner: 'demo@example.com', oauth: false, expiresAt: new Date(Date.now() + 60 * DAY).toISOString(), lastUsedAt: at(2), lastUsedIp: '198.51.100.4', lastUsedLocation: null, revokedAt: null, createdAt: at(30) },
    { id: 'o', name: 'Nightly export script', prefix: 'mk_7bHn0z', scope: 'read', userId: '1', owner: 'demo@example.com', oauth: false, expiresAt: null, lastUsedAt: at(44), lastUsedIp: null, lastUsedLocation: null, revokedAt: null, createdAt: at(90) },
    { id: 'r', name: 'Old phone', prefix: 'mk_Lp2wQe', scope: 'write', userId: '1', owner: 'demo@example.com', oauth: false, expiresAt: null, lastUsedAt: at(80), lastUsedIp: null, lastUsedLocation: null, revokedAt: at(70), createdAt: at(200) },
  ];
  let n = 0;
  return {
    async list() { await wait(delay); return { tokens: tokens.map((t) => ({ ...t })), scopes: ['read', 'write'], lifetimes: [30, 90, 365, null], defaultDays: 90 }; },
    async create({ name, scope, days }) {
      await wait(delay);
      if (!name.trim()) throw new Error('Give the token a name.');
      const plain = `mk_demo${(++n).toString(36)}${Math.random().toString(36).slice(2)}DoNotUseThisAnywhere`;
      const t = { id: `n${n}`, name, prefix: plain.slice(0, 9), scope, userId: '1', owner: 'demo@example.com', oauth: false, expiresAt: days == null ? null : new Date(Date.now() + days * DAY).toISOString(), lastUsedAt: null, lastUsedIp: null, lastUsedLocation: null, revokedAt: null, createdAt: new Date().toISOString() };
      tokens.unshift(t);
      return { ...t, token: plain };
    },
    async revoke(id) { await wait(delay); const t = tokens.find((x) => x.id === id); t.revokedAt = new Date().toISOString(); return { ...t }; },
    async consentInfo() { await wait(delay); return { clientName: 'Claude', redirectHost: 'claude.ai', scope: 'write', account: { email: 'demo@example.com', name: 'Demo' } }; },
    async answerConsent({ approve, scope }) { await wait(delay); return { redirect: `#${approve ? `allowed-${scope}` : 'denied'}` }; },
  };
}

/* ApiTokensCard and ConnectApp from @mn/blocks/mcp. With ?request=… (npm run example sends the browser here from
   /oauth/authorize) the consent page talks to the real example API instead. */
export function McpDemo() {
  const [view, setView] = useUrlState('mcp', 'tokens');
  const toast = useToast();
  const request = new URLSearchParams(window.location.search).get('request');
  const real = useMemo(() => mcpClient(), []);
  const fake = useMemo(() => fakeMcpApi({ empty: view === 'empty' }), [view]);
  return (
    <>
      <PageHeader title="MCP: tokens and Connect" subtitle="ApiTokensCard and ConnectApp from @mn/blocks/mcp, on an in-browser stand-in for @mn/blocks/server/mcp." />
      <Segmented label="View" value={request ? 'connect' : view} onChange={setView}
        items={[{ value: 'tokens', label: 'Tokens' }, { value: 'empty', label: 'No tokens' }, { value: 'connect', label: 'Connect page' }]} />
      <div style={{ marginTop: 'var(--mk-space-4)' }}>
        {request
          ? <ConnectApp api={real} request={request} appName="Blocks demo" loginHref="/?tab=login" />
          : view === 'connect'
            ? <ConnectApp key="c" api={fake} request="demo" appName="Blocks demo" loginHref="/?tab=login" onRedirect={(to) => toast(`Would go to ${to}`)} />
            : <ApiTokensCard key={view} api={fake} mcpUrl={`${window.location.origin}/mcp`} serverName="blocks-demo" />}
      </div>
    </>
  );
}
