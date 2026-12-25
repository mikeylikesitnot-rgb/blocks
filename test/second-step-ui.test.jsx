import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthGate, SecondStepSettings, SessionProvider, useSession } from '../src/index.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const URI = 'otpauth://totp/T%3Aana?secret=ABC&issuer=T';
const CODES = ['AAAA-2222', 'BBBB-3333'];

/** routes: { '/login': (body) => [status, data] } on /api/auth. */
function server(routes) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    const path = url.replace('/api/auth', '');
    calls.push([path, body]);
    const [status, data] = routes[path]?.(body) ?? (path === '/config' ? [200, { password: true, code: true }] : [401, { error: 'Not signed in' }]);
    return { ok: status < 400, status, json: async () => data };
  }));
  return calls;
}
const App = () => <p>Hello {useSession().user.email}</p>;
const ui = () => render(<SessionProvider><AuthGate login={{ appName: 'Test' }}><App /></AuthGate></SessionProvider>);
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
async function password() {
  await screen.findByLabelText('Email');
  type('Email', 'ana@x.com'); type('Password', 'pw');
  press('Sign in');
}
const user = { email: 'ana@x.com' };

describe('LoginPage second step', () => {
  it('asks for the code, shows a wrong one, trusts the device, then signs in', async () => {
    const calls = server({
      '/login': () => [200, { step: 'code', ticket: 'T1', trustDays: 30 }],
      '/second-step/verify': (b) => (b.code === '123 456' ? [200, { user }] : [401, { error: 'That code didn’t work. 4 tries left.' }]),
    });
    ui();
    await password();
    await screen.findByRole('heading', { name: 'Enter your code' });
    expect(screen.queryByText(/Hello/)).toBe(null);
    const go = screen.getByRole('button', { name: 'Sign in' });
    expect(go.disabled).toBe(true);
    type('6-digit code', '000000');
    press('Sign in');
    expect(await screen.findByText(/4 tries left/)).toBeTruthy();
    expect(screen.getByLabelText('6-digit code').getAttribute('aria-invalid')).toBe('true');
    type('6-digit code', '123 456');
    fireEvent.click(screen.getByLabelText('Trust this device for 30 days'));
    press('Sign in');
    expect(await screen.findByText('Hello ana@x.com')).toBeTruthy();
    expect(calls.at(-1)).toEqual(['/second-step/verify', { ticket: 'T1', code: '123 456', trust: true }]);
  });
  it('a recovery code never asks to trust; an expired ticket goes back to the password and says why', async () => {
    const calls = server({
      '/login': () => [200, { step: 'code', ticket: 'T1', trustDays: 30 }],
      '/second-step/verify': () => [401, { error: 'That took too long. Please sign in again.', code: 'ticket_expired' }],
    });
    ui();
    await password();
    await screen.findByLabelText('6-digit code');
    fireEvent.click(screen.getByLabelText(/Trust this device/));
    press('I don’t have my phone');
    expect(screen.queryByLabelText(/Trust/)).toBe(null);
    type('Recovery code', 'aaaa-2222');
    press('Sign in');
    expect(await screen.findByRole('heading', { name: 'Sign in to Test' })).toBeTruthy();
    expect(screen.getByText(/took too long/)).toBeTruthy();
    expect(screen.getByLabelText('Password').value).toBe('');
    expect(calls.at(-1)[1].trust).toBe(false);
  });
  it('sets a code up, shows the recovery codes, and only then lets the person in', async () => {
    server({
      '/code/verify': () => [200, { step: 'setup', ticket: 'T2', secret: 'ABC', uri: URI }],
      '/code': () => [200, { sent: true }],
      '/second-step/setup': () => [200, { user, recoveryCodes: CODES }],
    });
    ui();
    await screen.findByLabelText('Email');
    type('Email', 'ana@x.com');
    press('Email me a sign-in code');
    fireEvent.change(await screen.findByLabelText('6-digit code'), { target: { value: '111111' } });
    press('Sign in');
    expect(await screen.findByRole('img', { name: 'QR code for your authenticator app' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in my app' }).getAttribute('href')).toBe(URI);
    type('Then type the code it shows', '222222');
    press('Turn it on');
    expect(await screen.findByRole('heading', { name: 'Save your recovery codes' })).toBeTruthy();
    expect(screen.getByText('AAAA-2222')).toBeTruthy();
    const done = screen.getByRole('button', { name: 'Finish' });
    expect(done.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I saved these/));
    fireEvent.click(done);
    expect(await screen.findByText('Hello ana@x.com')).toBeTruthy();
  });
});

describe('SecondStepSettings', () => {
  it('sets up with the password, then shows recovery codes', async () => {
    let on = false;
    const calls = server({
      '/second-step': () => [200, { on, required: false, hasPassword: true, recoveryLeft: 10, recoveryTotal: 10, devices: 0 }],
      '/second-step/start': () => [200, { ticket: 'T3', secret: 'ABC', uri: URI }],
      '/second-step/finish': (b) => (b.password === 'pw' ? ((on = true), [200, { recoveryCodes: CODES }]) : [401, { error: 'That isn’t your password. 4 tries left.' }]),
    });
    const onChange = vi.fn();
    render(<SecondStepSettings onChange={onChange} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up a code' }));
    await screen.findByRole('img');
    type('Your password', 'x'); type('Then type the code it shows', '222222');
    press('Turn it on');
    expect(await screen.findByText(/isn’t your password/)).toBeTruthy();
    type('Your password', 'pw');
    press('Turn it on');
    fireEvent.click(await screen.findByLabelText(/I saved these/));
    press('Finish');
    expect(await screen.findByText('On')).toBeTruthy();
    expect(onChange).toHaveBeenCalledWith('on');
    expect(calls.find(([p]) => p === '/second-step/finish')[1]).toMatchObject({ ticket: 'T3', code: '222222' });
  });
  it('no Turn off when the account must have one; forgets devices; a failed load can be retried', async () => {
    let up = false; let devices = 2;
    server({
      '/second-step': () => (up ? [200, { on: true, required: true, hasPassword: true, recoveryLeft: 3, recoveryTotal: 10, devices }] : [500, { error: 'Down' }]),
      '/second-step/forget-devices': () => { devices = 0; return [200, { ok: true }]; },
    });
    render(<SecondStepSettings />);
    expect(await screen.findByText('Down')).toBeTruthy();
    up = true;
    press('Try again');
    await screen.findByText('3 of 10');
    expect(screen.queryByRole('button', { name: 'Turn off' })).toBe(null);
    press('Forget trusted devices');
    await waitFor(() => expect(screen.getByText('0')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Forget trusted devices' }).disabled).toBe(true);
  });
});
