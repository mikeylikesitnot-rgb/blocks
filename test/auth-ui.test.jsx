import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { SessionProvider, AuthGate, useSession } from '../src/index.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mockServer(config = { password: true, code: true, google: null }) {
  let user = null;
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push([url, body]);
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (url.endsWith('/me')) return user ? json(200, { user }) : json(401, { error: 'Not signed in' });
    if (url.endsWith('/config')) return json(200, config);
    if (url.endsWith('/login')) {
      if (body.password !== 'pw123456') return json(401, { error: 'Wrong email or password' });
      user = { id: 1, email: body.email, role: 'user' };
      return json(200, { user });
    }
    if (url.endsWith('/code')) return json(200, { sent: true });
    if (url.endsWith('/code/verify')) { user = { id: 1, email: body.email, name: body.name ?? null }; return json(200, { user }); }
    if (url.endsWith('/logout')) { user = null; return json(200, { ok: true }); }
    return json(404, {});
  }));
  return calls;
}

function App() {
  const { user, signOut } = useSession();
  return <div><p>Hello {user.email}</p><button onClick={signOut}>Sign out</button></div>;
}

const ui = () => render(<SessionProvider><AuthGate login={{ appName: 'Test' }}><App /></AuthGate></SessionProvider>);

describe('LoginPage + AuthGate', () => {
  it('shows an error, then signs in with a password, then signs out', async () => {
    mockServer();
    ui();
    expect(await screen.findByRole('heading', { name: 'Sign in to Test' })).toBeTruthy();
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@x.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Wrong email or password')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Hello ana@x.com')).toBeTruthy();
    fireEvent.click(screen.getByText('Sign out'));
    expect(await screen.findByRole('heading', { name: 'Sign in to Test' })).toBeTruthy();
  });

  it('email code flow', async () => {
    const calls = mockServer();
    ui();
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ben@x.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    const input = screen.getByLabelText('6-digit code');
    fireEvent.change(input, { target: { value: '12a34 56' } });
    expect(input.value).toBe('123456');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Hello ben@x.com')).toBeTruthy();
    await waitFor(() => expect(calls.some(([u, b]) => u.endsWith('/code/verify') && b.code === '123456')).toBe(true));
  });

  it('Google-only server: no email field, no password form, no divider', async () => {
    mockServer({ password: false, code: false, google: null });
    ui();
    await screen.findByRole('heading', { name: 'Sign in to Test' });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByText('or')).toBeNull();
  });

  it('offers sign-up only when the server has signup and email codes on', async () => {
    for (const [config, shown] of [
      [{ password: true, code: true, signup: true }, true],
      [{ password: true, code: false, signup: true }, false],
      [{ password: true, code: true, signup: false }, false],
    ]) {
      mockServer(config);
      ui();
      await screen.findByRole('heading', { name: 'Sign in to Test' });
      await screen.findByLabelText('Email');
      expect(!!screen.queryByRole('button', { name: 'Create an account' })).toBe(shown);
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it('sign-up: name + email requests a code, then the code creates the account with the name', async () => {
    const calls = mockServer({ password: true, code: true, signup: true });
    ui();
    fireEvent.click(await screen.findByRole('button', { name: 'Create an account' }));
    expect(screen.getByRole('heading', { name: 'Create your account on Test' })).toBeTruthy();
    const send = screen.getByRole('button', { name: 'Email me a code' });
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Nia Park ' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'nia@x.com' } });
    fireEvent.click(send);
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(calls.find(([u]) => u.endsWith('/code'))[1]).toEqual({ email: 'nia@x.com' });
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Hello nia@x.com')).toBeTruthy();
    expect(calls.find(([u]) => u.endsWith('/code/verify'))[1]).toEqual({ email: 'nia@x.com', code: '654321', name: 'Nia Park' });
  });

  it('sign-up can go back to sign in', async () => {
    mockServer({ password: true, code: true, signup: true });
    ui();
    fireEvent.click(await screen.findByRole('button', { name: 'Create an account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Test' })).toBeTruthy();
  });

  describe('Google One Tap', () => {
    function stubGoogle() {
      const g = { initialize: vi.fn(), renderButton: vi.fn(), prompt: vi.fn(), cancel: vi.fn() };
      vi.stubGlobal('google', { accounts: { id: g } });
      window.google = { accounts: { id: g } };
      return g;
    }
    afterEach(() => { delete window.google; });

    it('shows One Tap without auto sign-in, and signs in when the credential arrives', async () => {
      const g = stubGoogle();
      const calls = mockServer({ password: true, code: false, google: 'cid.apps.googleusercontent.com' });
      ui();
      await waitFor(() => expect(g.prompt).toHaveBeenCalledTimes(1));
      const opts = g.initialize.mock.calls[0][0];
      expect(opts.client_id).toBe('cid.apps.googleusercontent.com');
      expect(opts.auto_select).toBe(false);
      expect(g.renderButton).toHaveBeenCalled();
      expect(calls.some(([u]) => u.endsWith('/google'))).toBe(false);
      opts.callback({ credential: 'tok' });
      await waitFor(() => expect(calls.some(([u, b]) => u.endsWith('/google') && b.credential === 'tok')).toBe(true));
    });

    it('oneTap={false} renders only the button', async () => {
      const g = stubGoogle();
      mockServer({ password: true, code: false, google: 'cid' });
      render(<SessionProvider><AuthGate login={{ appName: 'Test', oneTap: false }}><App /></AuthGate></SessionProvider>);
      await waitFor(() => expect(g.renderButton).toHaveBeenCalled());
      expect(g.prompt).not.toHaveBeenCalled();
    });

    it('closes the prompt when the page goes away', async () => {
      const g = stubGoogle();
      mockServer({ password: true, code: false, google: 'cid' });
      const { unmount } = ui();
      await waitFor(() => expect(g.prompt).toHaveBeenCalled());
      unmount();
      expect(g.cancel).toHaveBeenCalled();
    });

    it('keeps the email form when One Tap is unavailable', async () => {
      const g = stubGoogle();
      g.prompt.mockImplementation(() => { throw new Error('blocked'); });
      mockServer({ password: true, code: false, google: 'cid' });
      const { container } = ui();
      expect(await screen.findByLabelText('Email')).toBeTruthy();
      await waitFor(() => expect(g.prompt).toHaveBeenCalled());
      expect(container.querySelector('.mk-auth-google')).toBeTruthy();
    });
  });
});

describe('shared sign-in (BLK-150)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('sends the person to the shared address and shows how it ended, once', async () => {
    window.history.replaceState(null, '', '/orders?signin=cancelled&x=1');
    mockServer({ password: false, code: false, google: null, shared: true });
    ui();
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeTruthy();
    expect(screen.getByText('Google sign-in was cancelled.')).toBeTruthy();
    expect(window.location.search).toBe('?x=1');
    expect(screen.queryByLabelText('Email')).toBeNull();
  });

  it('shows nothing for a word it doesn’t know', async () => {
    window.history.replaceState(null, '', '/?signin=constructor');
    mockServer({ password: false, shared: true });
    ui();
    await screen.findByRole('button', { name: 'Continue with Google' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
