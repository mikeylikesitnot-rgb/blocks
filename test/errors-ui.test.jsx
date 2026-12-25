import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OverlayProvider } from '../src/index.js';
import { ErrorBoundary, ErrorReports, errorsClient, reportError, startErrorReports } from '../src/errors/index.js';
import { fakeErrorsClient } from '../demo/ErrorsDemo.jsx';

let stop; let sent; let quiet;
beforeEach(() => {
  sent = [];
  window.history.replaceState(null, '', '/cars?email=a@b.co#x');
  quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { stop?.(); stop = null; cleanup(); quiet.mockRestore(); vi.useRealTimers(); });
const start = (o = {}) => { stop = startErrorReports({ build: 'v1', fetch: async (url, init) => { sent.push({ url, ...init, body: JSON.parse(init.body) }); return { ok: true }; }, ...o }); };
const flush = () => new Promise((r) => { setTimeout(r, 0); });
const fire = (error) => window.dispatchEvent(new ErrorEvent('error', { error, message: error?.message }));
function reject(reason) { const e = new Event('unhandledrejection'); e.reason = reason; window.dispatchEvent(e); }

describe('startErrorReports', () => {
  it('sends what nothing caught, without the query string', async () => {
    start({ context: () => 'staff' });
    fire(new TypeError('x is undefined'));
    reject(new Error('no answer'));
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ url: '/api/errors', method: 'POST', keepalive: true });
    expect(sent[0].body).toMatchObject({ message: 'TypeError: x is undefined', url: 'http://localhost:3000/cars', build: 'v1', where: 'staff' });
    expect(sent[1].body.where).toBe('promise · staff');
  });
  it('once a minute for the same error, 20 a page, and none of the noise', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    start({ ignore: (e) => /mine/.test(e.message) });
    const err = new Error('again');
    for (let i = 0; i < 5; i++) fire(err);
    vi.setSystemTime(Date.now() + 61_000);
    fire(err);
    await flush();
    expect(sent).toHaveLength(2);
    fire(new Error('ResizeObserver loop completed with undelivered notifications.'));
    fire(Object.assign(new Error('x'), { stack: 'Error: x\n at chrome-extension://abc/a.js' }));
    reject(Object.assign(new Error('stopped'), { name: 'AbortError' }));
    fire(new Error('mine'));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    await flush();
    expect(sent).toHaveLength(2);
    for (let i = 0; i < 30; i++) fire(new Error(`e${i}`));
    await flush();
    expect(sent).toHaveLength(20);
  });
  it('a send that fails is not an error itself; after stop nothing goes', async () => {
    start({ fetch: async () => { throw new Error('offline'); } });
    expect(reportError(new Error('a'))).toBe(true);
    await flush();
    stop(); stop = null;
    expect(reportError(new Error('b'))).toBe(false);
  });
});

describe('ErrorBoundary', () => {
  const Part = ({ broken }) => { if (broken) throw new Error('part broke'); return <p>fine</p>; };
  it('shows the message, reports it, and tries again', async () => {
    start();
    const onError = vi.fn();
    const { rerender } = render(<ErrorBoundary where="Cars" onError={onError}><Part broken /></ErrorBoundary>);
    expect(screen.getByRole('alert').textContent).toMatch(/stopped working/);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    await flush();
    expect(sent.find((s) => s.body.where === 'Cars').body.message).toBe('part broke');
    expect(onError).toHaveBeenCalledTimes(1);
    rerender(<ErrorBoundary where="Cars" onError={onError}><Part /></ErrorBoundary>);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('fine')).toBeTruthy();
  });
  it('recovers by itself when resetKey changes; takes its own fallback', () => {
    const { rerender } = render(<ErrorBoundary resetKey="/a" fallback={({ error }) => <p>Sorry: {error.message}</p>}><Part broken /></ErrorBoundary>);
    expect(screen.getByText('Sorry: part broke')).toBeTruthy();
    rerender(<ErrorBoundary resetKey="/b" fallback={null}><Part /></ErrorBoundary>);
    expect(screen.getByText('fine')).toBeTruthy();
  });
});

describe('ErrorReports', () => {
  it('lists, opens details, resolves and reopens', async () => {
    const client = fakeErrorsClient();
    render(<OverlayProvider><ErrorReports client={client} /></OverlayProvider>);
    expect(await screen.findByText('14 times')).toBeTruthy();
    const first = screen.getByText(/reading 'price'/, { selector: '.mk-errors-message' }).closest('li');
    fireEvent.click(within(first).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(screen.queryByText('14 times')).toBe(null));
    expect(client.rows[0].status).toBe('resolved');
    fireEvent.click(screen.getByRole('tab', { name: /Resolved/ }));
    await screen.findByText('14 times');
    fireEvent.click(screen.getAllByRole('button', { name: 'Reopen' })[0]);
    await waitFor(() => expect(client.rows[0].status).toBe('open'));
    fireEvent.click(screen.getByRole('tab', { name: /Ignored/ }));
    expect(await screen.findByText('Nothing ignored')).toBeTruthy();
  });
  it('a load that fails says so and can be retried', async () => {
    const good = fakeErrorsClient([]);
    let up = false;
    render(<OverlayProvider><ErrorReports client={{ list: async (o) => { if (!up) throw new Error('No access'); return good.list(o); } }} /></OverlayProvider>);
    expect(await screen.findByText('No access')).toBeTruthy();
    up = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No open errors')).toBeTruthy();
  });
  it('errorsClient talks to the router', async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ error: 'gone' }) }));
    await expect(errorsClient('/e', { fetch }).setStatus('a/b', 'open')).rejects.toThrow('gone');
    expect(fetch.mock.calls[0][0]).toBe('/e/a%2Fb');
  });
});
