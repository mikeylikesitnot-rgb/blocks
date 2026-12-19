import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { OverlayProvider } from '../src/index.js';
import { MailBridge, mailBridgeClient, mailBridgeForm } from '../src/mail-bridge/index.js';
import { fakeMailBridgeClient } from '../demo/mailBridgeFake.js';

afterEach(cleanup);

const row = (text) => screen.getAllByText(text)[0].closest('li');
function mount(props = {}, opts = {}) {
  const client = fakeMailBridgeClient(opts);
  render(<OverlayProvider><MailBridge client={client} search="" refreshMs={0} {...props} /></OverlayProvider>);
  return client;
}
const field = (dialog, label) => within(dialog).getByLabelText(label, { exact: false });

describe('MailBridge', () => {
  it('lists Gmail accounts and mailboxes with their status and activity', async () => {
    mount();
    await screen.findByText('Billing (Yahoo)');
    expect(within(row('Billing (Yahoo)')).getByText('Error — retrying')).toBeTruthy();
    expect(within(row('Billing (Yahoo)')).getByText(/rejected the username or password/)).toBeTruthy();
    expect(within(screen.getByText('support@dfwtechies.com', { selector: '.mk-mail-bridge-title' }).closest('li')).getByText('Working')).toBeTruthy();
    expect(screen.getByText(/DreamHost → dfwtechies@gmail.com/)).toBeTruthy();
    expect(screen.getByText('Quote request for 3 laptops')).toBeTruthy();
    expect(screen.getByText('2 mailboxes copy here')).toBeTruthy();
  });

  it('starts empty: connect Gmail first, Add mailbox waits for it', async () => {
    mount({}, { empty: true });
    await screen.findByText('No Gmail account connected');
    expect(screen.getByRole('button', { name: /Add mailbox/ }).disabled).toBe(true);
    expect(screen.getByRole('link', { name: 'Connect Gmail' }).getAttribute('href')).toBe('#connect-gmail');
  });

  it('warns when Google sign-in is not set up on the server', async () => {
    mount({}, { google: false, empty: true });
    expect(await screen.findByText(/Google sign-in is not set up/)).toBeTruthy();
  });

  it('shows the result of the Google sign-in from the URL', async () => {
    mount({ search: '?gmail=connected&email=dfwtechies%40gmail.com' });
    expect(await screen.findByText(/Connected dfwtechies@gmail.com/)).toBeTruthy();
  });

  it('adds a mailbox: the address picks the preset, Test connection signs in, errors land on fields', async () => {
    const client = mount();
    await screen.findByText('Billing (Yahoo)');
    fireEvent.click(screen.getByRole('button', { name: /Add mailbox/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(field(dialog, 'Email address'), { target: { value: 'helpdesk@icloud.com' } });
    expect(field(dialog, 'Provider').value).toBe('icloud');
    expect(within(dialog).getByText(/needs an app password/)).toBeTruthy();
    // One Gmail account: picked for you; label follows the address.
    expect(field(dialog, 'Copy into Gmail account').value).toBe('1');
    expect(field(dialog, 'Gmail label').value).toBe('helpdesk@icloud.com');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add mailbox' }));
    expect(await within(dialog).findByText('Enter the iCloud Mail app password')).toBeTruthy();

    fireEvent.change(field(dialog, 'App password'), { target: { value: 'abcd-efgh-ijkl-mnop' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Test connection' }));
    expect(await within(dialog).findByText('Signed in. The folder has 128 messages.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add mailbox' }));
    await waitFor(() => expect(client.db.accounts.find((a) => a.email === 'helpdesk@icloud.com')).toMatchObject({ host: 'imap.mail.me.com', port: 993, label: 'helpdesk@icloud.com' }));
    expect(await screen.findByText(/Added helpdesk@icloud.com/)).toBeTruthy();
  });

  it('shows server settings for a custom provider and refuses blocked providers', async () => {
    mount();
    await screen.findByText('Billing (Yahoo)');
    fireEvent.click(screen.getByRole('button', { name: /Add mailbox/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(field(dialog, 'Provider'), { target: { value: 'outlook' } });
    expect(within(dialog).getByText(/Microsoft turned off password sign-in/)).toBeTruthy();
    const settings = () => field(dialog, 'IMAP server').closest('details');
    expect(settings().open).toBe(false);
    fireEvent.change(field(dialog, 'Provider'), { target: { value: 'custom' } });
    expect(settings().open).toBe(true);
    fireEvent.change(field(dialog, 'Provider'), { target: { value: 'cpanel' } });
    fireEvent.change(field(dialog, 'Email address'), { target: { value: 'me@shop.example' } });
    expect(field(dialog, 'IMAP server').value).toBe('mail.shop.example');
  });

  it('opens Server settings by itself when the server rejects the host', async () => {
    mount();
    await screen.findByText('Billing (Yahoo)');
    fireEvent.click(screen.getByRole('button', { name: /Add mailbox/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(field(dialog, 'Provider'), { target: { value: 'cpanel' } });
    fireEvent.change(field(dialog, 'Email address'), { target: { value: 'me@shop.example' } });
    fireEvent.change(field(dialog, 'Password'), { target: { value: 'secret-pass' } });
    const settings = field(dialog, 'IMAP server').closest('details');
    expect(settings.open).toBe(false);
    fireEvent.change(field(dialog, 'IMAP server'), { target: { value: 'not a host!' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(settings.open).toBe(true));
  });

  it('checks now, pauses and deletes from the row', async () => {
    const client = mount();
    await screen.findByText('Billing (Yahoo)');
    const yahoo = row('Billing (Yahoo)');
    fireEvent.click(within(yahoo).getByRole('button', { name: 'Check now' }));
    expect(await screen.findAllByText(/rejected the username or password/)).toBeTruthy();

    fireEvent.click(within(row('Billing (Yahoo)')).getByRole('button', { name: /More/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pause' }));
    await waitFor(() => expect(within(row('Billing (Yahoo)')).getByText('Paused')).toBeTruthy());
    expect(within(row('Billing (Yahoo)')).getByRole('button', { name: 'Check now' }).disabled).toBe(true);

    fireEvent.click(within(row('Billing (Yahoo)')).getByRole('button', { name: /More/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Billing (Yahoo)')).toBeNull());
    expect(client.db.accounts).toHaveLength(1);
  });

  it('shows the Send mail as settings to paste into Gmail', async () => {
    mount();
    await screen.findByText('Billing (Yahoo)');
    fireEvent.click(within(row('Billing (Yahoo)')).getByRole('button', { name: /More/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Reply-from settings/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('smtp.mail.yahoo.com')).toBeTruthy();
    expect(within(dialog).getByText('465')).toBeTruthy();
  });

  it('edits keep the saved password when the box is left blank', async () => {
    const client = mount();
    await screen.findByText('Billing (Yahoo)');
    fireEvent.click(within(row('Billing (Yahoo)')).getByRole('button', { name: /More/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Leave blank to keep the saved password.')).toBeTruthy();
    fireEvent.change(field(dialog, 'Gmail label'), { target: { value: 'billing-2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(client.db.accounts.find((a) => a.id === 3)).toMatchObject({ label: 'billing-2', password: 'wrong' }));
  });

  it('will not disconnect a Gmail account still in use', async () => {
    mount();
    await screen.findByText('Billing (Yahoo)');
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText(/2 mailboxes copy into it/)).toBeTruthy();
  });

  it('shows a retry screen when the first load fails', async () => {
    const client = { ...fakeMailBridgeClient(), overview: vi.fn().mockRejectedValue(new Error('offline')) };
    render(<OverlayProvider><MailBridge client={client} search="" refreshMs={0} /></OverlayProvider>);
    expect(await screen.findByText('Could not load the mail bridge')).toBeTruthy();
  });
});

describe('mailBridgeClient', () => {
  it('calls the router and carries form errors', async () => {
    const calls = [];
    const fetch = async (url, init) => {
      calls.push([init.method, url, init.body]);
      if (url.endsWith('/accounts')) return new Response(JSON.stringify({ error: 'Check the highlighted fields', errors: { email: 'bad' } }), { status: 400 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    const c = mailBridgeClient('/api/mail-bridge/', { fetch });
    await c.runAccount(3);
    await c.events({ accountId: 3, limit: 5 });
    await expect(c.addAccount({})).rejects.toMatchObject({ status: 400, errors: { email: 'bad' } });
    expect(calls.map(([m, u]) => `${m} ${u}`)).toEqual(['POST /api/mail-bridge/accounts/3/run', 'GET /api/mail-bridge/events?accountId=3&limit=5', 'POST /api/mail-bridge/accounts']);
    expect(c.connectGmailUrl()).toBe('/api/mail-bridge/google/start');
  });

  it('mailBridgeForm fills an edit and picks the only Gmail account for a new one', () => {
    expect(mailBridgeForm(null, { destinations: [{ id: 4 }] }).destinationId).toBe(4);
    expect(mailBridgeForm(null, { destinations: [{ id: 4 }, { id: 5 }] }).destinationId).toBe('');
    expect(mailBridgeForm({ name: 'n', provider: 'yahoo', email: 'e', username: 'u', host: 'h', port: 993, secure: true, folder: 'INBOX', destinationId: 1, afterImport: 'keep', initial: 'new' }).password).toBe('');
  });
});
