/*
 * A complete, runnable example of the server kit. Start it with
 *   npm run example          (API on :3009)
 *   npm run dev              (demo on :5173, proxies /api to it; open the Login tab)
 * Sign in as demo@example.com / demo-password, or use "Email me a code":
 * with no SMTP set, the code is printed in this terminal.
 * Error reports: /api/errors; health: /api/health. SECOND_STEP=required makes the demo account set up a sign-in code.
 * Email previews: http://localhost:3009/emails
 * Q&A board API: /api/qa (QaBoard apiBase="/api/qa")
 * MCP: POST /mcp with tools whoami and echo. Make a token in the demo's MCP tab (or POST /api/api-tokens signed in), then
 *   claude mcp add --transport http blocks-example http://localhost:3009/mcp --header "Authorization: Bearer <token>"
 * or add it with no header and Claude Code signs in through /oauth (the consent page is the demo's MCP tab).
 */
import express from 'express';
import {
  createAuth, memoryUserStore, memorySecondStepStore, hashPassword, createMailer,
  loginCodeEmail, passwordChangedEmail, inviteEmail, notificationEmail,
} from '../server/index.js';
import { createErrorReports, memoryErrorStore } from '../server/errors.js';
import { healthRouter } from '../server/health.js';
import { qaRouter, memoryQaStore } from '../server/qa.js';
import { apiTokens, createMcp, defineTool, mcpOAuth, memoryMcpStore, untrusted } from '../server/mcp.js';
import { z } from 'zod';

const brand = { appName: 'Blocks demo', color: '#1a56db', url: 'http://localhost:5173' };
const users = memoryUserStore([
  { email: 'demo@example.com', name: 'Demo', role: 'admin', passwordHash: await hashPassword('demo-password') },
]);
const mailer = createMailer();
const secret = process.env.SESSION_SECRET || 'dev-only-secret-change-me-0123456789abcdef';
const tokens = apiTokens({
  store: memoryMcpStore(),
  loadUser: async (id) => { const u = users.rows.find((r) => String(r.id) === String(id)); return u ? { id: u.id, email: u.email, name: u.name, role: u.role } : null; },
  isAdmin: (u) => u.role === 'admin',
  onEvent: (kind, row) => console.log(`[mcp] ${kind}`, row.name ?? row.userId),
});
const auth = createAuth({
  onSignOutEverywhere: (u) => tokens.revokeAllFor(u.id),
  secret,
  users,
  mailer,
  brand,
  google: process.env.GOOGLE_CLIENT_ID ? { clientId: process.env.GOOGLE_CLIENT_ID } : null,
  secondStep: { store: memorySecondStepStore(), required: () => process.env.SECOND_STEP === 'required' },
});

const app = express();
app.use('/api/auth', auth.router);
const errors = createErrorReports({ app: 'Blocks demo', store: memoryErrorStore(), notify: (e) => console.log(`[errors] ${e.title}: ${e.text}`) });
app.use('/api/errors', auth.optionalAuth, errors.router({ admin: [auth.requireAuth, auth.requireRole('admin')] }));
app.use('/api/health', healthRouter({ info: { app: 'blocks-example' } }));
app.get('/api/secret', auth.requireAuth, (req, res) => res.json({ message: `Hi ${req.user.email}` }));
// Q&A board: anyone can read, signed-in people post; demo@example.com is an admin, so a moderator.
app.use('/api/qa', express.json(), auth.optionalAuth, qaRouter({ store: memoryQaStore(), onEvent: (type, d) => console.log(`[qa] new ${type}`, d.question?.title || '') }));

// MCP: tokens, the endpoint and Claude's sign-in. The consent page is the demo's (Vite on :5173 proxies /api here).
const oauth = mcpOAuth({ tokens, secret, publicOrigin: 'http://localhost:3009' });
const mcp = createMcp({
  name: 'blocks-example', version: '1.0.0', tokens, oauth,
  instructions: ({ user }) => `The Blocks example API. You are acting as ${user.email}.`,
  tools: [
    defineTool({ name: 'whoami', title: 'Who am I', description: 'The account this token acts as, and its access.', scope: 'read',
      run: (_args, { user, token }) => ({ email: user.email, role: user.role, token: token.name, scope: token.scope }) }),
    defineTool({ name: 'echo', title: 'Echo', description: 'Says the text back, labelled as untrusted.', scope: 'read', input: { text: z.string().max(2000) },
      run: ({ text }, { api }) => api('GET', `/echo?text=${encodeURIComponent(text)}`) }),
  ],
});
app.use(oauth.router);
app.get('/connect', (req, res) => res.redirect(`${brand.url}/?tab=mcp&request=${encodeURIComponent(String(req.query.request ?? ''))}`));
app.use('/mcp', mcp.router);
app.use('/api/api-tokens', auth.requireAuth, tokens.router);
app.use('/api/oauth/consent', auth.requireAuth, oauth.consentRouter);
app.get('/api/echo', tokens.requireTokenOr(auth.requireAuth), (req, res) => res.json({ echo: untrusted(String(req.query.text ?? '')), by: req.user.email }));

const previews = {
  'login-code': () => loginCodeEmail({ brand, code: '482913' }),
  'password-changed': () => passwordChangedEmail({ brand }),
  invite: () => inviteEmail({ brand, inviter: 'Michael', url: 'https://example.com/login' }),
  notification: () => notificationEmail({
    brand, title: 'New lead: 2019 Toyota Tacoma', intro: 'Someone asked about a truck on the website.',
    rows: [['Name', 'Ana Lopez'], ['Phone', '(214) 555-2415'], ['Message', 'Is it still available?']],
    button: { label: 'Open lead', url: 'https://example.com/admin/leads/42' },
  }),
};
app.get('/emails', (_req, res) => res.send(Object.keys(previews).map((k) => `<p><a href="/emails/${k}">${k}</a></p>`).join('')));
app.get('/emails/:name', (req, res) => {
  const make = previews[req.params.name];
  if (!make) return res.status(404).send('No such email');
  res.type(req.query.text ? 'text/plain' : 'html').send(req.query.text ? make().text : make().html);
});

app.use(errors.handler()); // last
app.listen(3009, () => console.log('Blocks example API on http://localhost:3009  (emails: /emails)'));
