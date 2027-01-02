import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OverlayProvider } from '../src/index.js';
import { ApiTokensCard, ConnectApp, mcpClient, tokenStatus } from '../src/mcp/index.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const token = (over) => ({
  id: 't1', name: 'Laptop', prefix: 'mk_abc123', scope: 'read', userId: '1', owner: 'ana@x.com', oauth: false,
  expiresAt: null, lastUsedAt: ago(1), lastUsedIp: '8.8.8.8', lastUsedLocation: 'Dallas, Texas', revokedAt: null, createdAt: ago(40), ...over,
});
const meta = { scopes: ['read', 'write'], lifetimes: [30, 90, 365, null], defaultDays: 90 };

function fakeApi(tokens) {
  const api = {
    list: vi.fn(async () => ({ tokens: [...tokens], ...meta })),
    create: vi.fn(async (body) => { const t = token({ id: 'new', name: body.name, scope: body.scope, lastUsedAt: null, createdAt: new Date().toISOString() }); tokens.unshift(t); return { ...t, token: 'mk_PLAINTOKENVALUE' }; }),
    revoke: vi.fn(async (id) => { const t = tokens.find((x) => x.id === id); t.revokedAt = new Date().toISOString(); return t; }),
  };
  return api;
}
const card = (api) => render(<OverlayProvider><ApiTokensCard api={api} mcpUrl="https://app.example.com/mcp" serverName="acme" /></OverlayProvider>);

describe('tokenStatus', () => {
  it('Revoked, Expired, Unused after 30 days, Active', () => {
    expect(tokenStatus(token({ revokedAt: ago(0) })).label).toBe('Revoked');
    expect(tokenStatus(token({ expiresAt: ago(1) })).label).toBe('Expired');
    expect(tokenStatus(token({ lastUsedAt: ago(31) })).label).toBe('Unused');
    expect(tokenStatus(token({ lastUsedAt: null, createdAt: ago(31) })).label).toBe('Unused');
    expect(tokenStatus(token()).label).toBe('Active');
  });
});

describe('ApiTokensCard', () => {
  it('loading, then empty', async () => {
    const api = fakeApi([]);
    card(api);
    expect(screen.getByRole('status', { name: 'Loading tokens' })).toBeTruthy();
    expect(await screen.findByText('No tokens yet')).toBeTruthy();
    expect(screen.getByText(/claude mcp add --transport http acme https:\/\/app.example.com\/mcp/)).toBeTruthy();
  });

  it('a failed load offers Try again', async () => {
    const api = fakeApi([]);
    api.list.mockRejectedValueOnce(new Error('Server down'));
    card(api);
    expect(await screen.findByText('Server down')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No tokens yet')).toBeTruthy();
  });

  it('creates a token and shows it once, with copy; Done hides it for good', async () => {
    const api = fakeApi([]);
    card(api);
    await screen.findByText('No tokens yet');
    expect(screen.getByLabelText('Expires').value).toBe('90');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Claude Code' } });
    fireEvent.change(screen.getByLabelText('Access'), { target: { value: 'write' } });
    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: 'never' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByText('mk_PLAINTOKENVALUE')).toBeTruthy();
    expect(api.create).toHaveBeenCalledWith({ name: 'Claude Code', scope: 'write', days: null });
    expect(screen.getByRole('button', { name: 'Copy token' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('mk_PLAINTOKENVALUE')).toBe(null);
  });

  it('lists connected apps, unused and revoked tokens; Revoke asks first', async () => {
    const api = fakeApi([
      token({ id: 'a', name: 'Claude', oauth: true, scope: 'write', expiresAt: new Date(Date.now() + 20 * DAY).toISOString() }),
      token({ id: 'b', name: 'Old script', lastUsedAt: ago(45), lastUsedLocation: null }),
      token({ id: 'c', name: 'Gone', revokedAt: ago(2) }),
    ]);
    card(api);
    const list = await screen.findByRole('list', { name: 'API tokens' });
    const rows = within(list).getAllByRole('listitem');
    expect(within(rows[0]).getByText('Connected app')).toBeTruthy();
    expect(within(rows[0]).queryByText(/mk_abc123/)).toBe(null);
    expect(within(rows[0]).getByText('Read & write')).toBeTruthy();
    expect(within(rows[0]).getByText(/Dallas, Texas/)).toBeTruthy();
    expect(within(rows[1]).getByText('Unused')).toBeTruthy();
    expect(within(rows[1]).getByText(/8\.8\.8\.8/)).toBeTruthy();
    expect(within(rows[2]).getByText('Revoked')).toBeTruthy();
    expect(within(rows[2]).queryByRole('button', { name: 'Revoke' })).toBe(null);
    expect(rows[2].className).toMatch(/mk-mcp-token-dead/);
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Revoke' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Revoke “Old script”?')).toBeTruthy();
    expect(api.revoke).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith('b'));
  });
});

describe('ConnectApp', () => {
  const info = { clientName: 'Claude', redirectHost: 'claude.ai', scope: 'read', account: { email: 'ana@x.com', name: 'Ana' } };

  it('shows who is asking, the account and where it goes back; Allow sends the chosen access', async () => {
    const api = { consentInfo: vi.fn(async () => info), answerConsent: vi.fn(async () => ({ redirect: 'https://claude.ai/cb?code=1' })) };
    const onRedirect = vi.fn();
    render(<ConnectApp api={api} request="REQ" appName="Acme" onRedirect={onRedirect} />);
    expect(await screen.findByRole('heading', { name: 'Allow Claude to use Acme as you?' })).toBeTruthy();
    expect(screen.getByText('Ana (ana@x.com)')).toBeTruthy();
    expect(screen.getByText('claude.ai')).toBeTruthy();
    expect(screen.getByLabelText(/Read only/).checked).toBe(true);
    fireEvent.click(screen.getByLabelText(/Read & write/));
    expect(screen.getByText(/lets Claude change your data/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://claude.ai/cb?code=1'));
    expect(api.answerConsent).toHaveBeenCalledWith({ request: 'REQ', approve: true, scope: 'write' });
  });

  it('refuses to show Allow inside a frame', async () => {
    const api = { consentInfo: vi.fn(async () => info), answerConsent: vi.fn() };
    const top = Object.getOwnPropertyDescriptor(window, 'top');
    Object.defineProperty(window, 'top', { configurable: true, get: () => ({}) });
    try {
      render(<ConnectApp api={api} request="REQ" />);
      expect(screen.getByText(/can’t be shown inside another page/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Allow' })).toBe(null);
      expect(api.consentInfo).not.toHaveBeenCalled();
    } finally {
      if (top) Object.defineProperty(window, 'top', top);
    }
  });

  it('Deny answers no', async () => {
    const api = { consentInfo: vi.fn(async () => info), answerConsent: vi.fn(async () => ({ redirect: 'https://claude.ai/cb?error=access_denied' })) };
    const onRedirect = vi.fn();
    render(<ConnectApp api={api} request="REQ" onRedirect={onRedirect} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://claude.ai/cb?error=access_denied'));
    expect(api.answerConsent.mock.calls[0][0].approve).toBe(false);
  });

  it('asks to sign in on a 401; says why on an expired request or none', async () => {
    const signin = { consentInfo: vi.fn(async () => { throw Object.assign(new Error('Sign in first.'), { status: 401 }); }) };
    render(<ConnectApp api={signin} request="REQ" loginHref="/login?next=/connect" />);
    expect((await screen.findByRole('link', { name: 'Sign in' })).getAttribute('href')).toBe('/login?next=/connect');
    cleanup();
    const expired = { consentInfo: vi.fn(async () => { throw Object.assign(new Error('This connection request has expired.'), { status: 400 }); }) };
    render(<ConnectApp api={expired} request="REQ" />);
    expect(await screen.findByText('This connection request has expired.')).toBeTruthy();
    cleanup();
    render(<ConnectApp api={expired} request="" />);
    expect(screen.getByText(/Start from that app/)).toBeTruthy();
  });
});

describe('mcpClient', () => {
  it('calls the routes with the session cookie and throws with .status', async () => {
    const fetch = vi.fn(async (url, init) => (url.includes('fail')
      ? { ok: false, status: 403, text: async () => JSON.stringify({ error: 'Not available to API tokens.' }) }
      : { ok: true, status: 200, text: async () => JSON.stringify({ url, init }) }));
    const api = mcpClient({ fetch });
    expect((await api.revoke('a/b')).url).toBe('/api/api-tokens/a%2Fb');
    expect((await api.answerConsent({ request: 'r', approve: true })).init).toMatchObject({ method: 'POST', credentials: 'include', body: '{"request":"r","approve":true}' });
    expect((await api.consentInfo('x y')).url).toBe('/api/oauth/consent/?request=x%20y');
    await expect(mcpClient({ fetch, tokens: '/fail' }).list()).rejects.toMatchObject({ status: 403, message: 'Not available to API tokens.' });
  });
});
