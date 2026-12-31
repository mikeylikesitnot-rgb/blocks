// BLK-161: stacked fields are spaced by a gap on their container, never by a margin on the field.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { SessionProvider, AuthGate, TabPinSettings } from '../src/index.js';
import { SetupStep, CodeStep } from '../src/SecondStep.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const kit = readFileSync(join(ROOT, 'src/kit.css'), 'utf8');

const cssFiles = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  if (statSync(p).isDirectory()) return cssFiles(p);
  return p.endsWith('.css') ? [p] : [];
});
const allCss = cssFiles(join(ROOT, 'src')).map((p) => readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
const rules = [...allCss.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

describe('the stylesheet', () => {
  it('has no sibling margin rule and no margin on .mk-field', () => {
    expect(allCss).not.toMatch(/\.mk-field\s*\+\s*\.mk-field/);
    const withMargin = rules.filter((r) => /(^|[\s>+~,])\.mk-field(?![\w-])[^,]*$/.test(r.sel) && /\bmargin[a-z-]*\s*:/.test(r.body));
    expect(withMargin.map((r) => r.sel)).toEqual([]);
  });
  it('.mk-form is a flex column with the standard gap', () => {
    const r = rules.find((x) => x.sel === '.mk-form');
    expect(r.body).toMatch(/display:\s*flex/);
    expect(r.body).toMatch(/flex-direction:\s*column/);
    expect(r.body).toMatch(/gap:\s*var\(--mk-space-4\)/);
  });
  it('.mk-form-row is a grid with its own gap, one column until 640px', () => {
    const r = rules.find((x) => x.sel === '.mk-form-row');
    expect(r.body).toMatch(/display:\s*grid/);
    expect(r.body).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(r.body).toMatch(/gap:\s*var\(--mk-space-4\)/);
    expect(kit).toMatch(/@media \(min-width: 640px\) \{ \.mk-form-row \{ grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 160px\), 1fr\)\); \} \}/);
  });
  it('removed the stamp and protect dialogs\' overrides', () => {
    expect(allCss).not.toMatch(/mk-pdf-stampdlg \.mk-field/);
    expect(allCss).not.toMatch(/mk-pdf-protect \.mk-field/);
  });
  it('keeps the old spacing where a container had its own gap (old gap + 16px)', () => {
    const gapOf = (sel) => rules.find((r) => r.sel === sel)?.body.match(/gap:\s*([^;]+);/)?.[1];
    const plus16 = 'calc(var(--mk-space-3) + var(--mk-space-4))';
    expect(gapOf('.mk-form.mk-pdf-find-fields')).toBe(plus16);
    expect(gapOf('.mk-form.mk-mail-bridge-stack')).toBe(plus16);
    expect(gapOf('.mk-mp-grid2')).toBe(`${plus16} var(--mk-space-3)`);
    expect(gapOf('.mk-tabpins-grid')).toBe(`${plus16} var(--mk-space-3)`);
    expect(gapOf('.mk-form.mk-mp-stack')).toBe('var(--mk-space-8)'); // 16 + 16
    expect(gapOf('.mk-form.mk-qa-stack')).toBe('var(--mk-space-8)');
  });
});

// A pair of fields next to each other in the rendered page must sit in a container that spaces them.
const spacesChildren = (el) => {
  const classes = [...el.classList];
  if (classes.includes('mk-form') || classes.includes('mk-form-row')) return true;
  return classes.some((c) => rules.some((r) => new RegExp(`\\.${c}(?![\\w-])[^,]*$`).test(r.sel)
    && /display:\s*(flex|grid)/.test(r.body) && /\bgap\s*:/.test(r.body)));
};
function unspacedPairs(root) {
  const bad = [];
  root.querySelectorAll('.mk-field').forEach((f) => {
    if (f.previousElementSibling?.classList.contains('mk-field') && !spacesChildren(f.parentElement)) {
      bad.push(`${f.parentElement.tagName}.${f.parentElement.className}`);
    }
  });
  return bad;
}

function mockServer(config) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (url.endsWith('/me')) return json(401, { error: 'Not signed in' });
    if (url.endsWith('/config')) return json(200, config);
    if (url.endsWith('/code')) return json(200, { sent: true });
    return json(404, {});
  }));
}
const gate = () => render(<SessionProvider><AuthGate login={{ appName: 'Test' }}><p>in</p></AuthGate></SessionProvider>);

describe('every Blocks form spaces adjacent fields', () => {
  it('sign-in: the fields are in .mk-form and the actions stay outside it', async () => {
    mockServer({ password: true, code: true, google: null, signup: true });
    const { container } = gate();
    await screen.findByLabelText('Password');
    const form = container.querySelector('form');
    const stack = form.querySelector(':scope > .mk-form');
    expect(stack.querySelectorAll('.mk-field')).toHaveLength(2);
    expect(form.querySelector(':scope > .mk-auth-actions')).toBeTruthy();
    expect(stack.querySelector('.mk-auth-actions')).toBeNull();
    expect(unspacedPairs(container)).toEqual([]);
  });
  it('sign-up and the single-field code form wrap their fields the same way', async () => {
    mockServer({ password: true, code: true, google: null, signup: true });
    const { container } = gate();
    (await screen.findByRole('button', { name: 'Create an account' })).click();
    await screen.findByLabelText('Name');
    const form = container.querySelector('form');
    expect(form.querySelector(':scope > .mk-form').querySelectorAll('.mk-field')).toHaveLength(2);
    expect(form.querySelector(':scope > .mk-auth-actions')).toBeTruthy();
    expect(unspacedPairs(container)).toEqual([]);
  });
  it('the one-field code form is wrapped for consistency and is not flagged', async () => {
    mockServer({ password: true, code: true, google: null });
    const { container } = gate();
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ben@x.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' }));
    await screen.findByLabelText('6-digit code');
    const form = container.querySelector('form');
    expect(form.querySelectorAll('.mk-field')).toHaveLength(1);
    expect(form.querySelector(':scope > .mk-form > .mk-field')).toBeTruthy();
    expect(form.querySelector(':scope > .mk-auth-actions')).toBeTruthy();
    expect(unspacedPairs(container)).toEqual([]);
  });
  it('SetupStep: the conditional fields are one .mk-form in every mode', () => {
    const setup = { uri: 'otpauth://totp/x?secret=ABC', secret: 'ABC' };
    for (const props of [{}, { needCurrent: true }, { needPassword: true }, { needCurrent: true, needPassword: true }]) {
      const { container, unmount } = render(<SetupStep setup={setup} onSubmit={() => {}} {...props} />);
      const stack = container.querySelector('form > .mk-form');
      expect(stack.querySelectorAll('.mk-field')).toHaveLength(1 + Number(!!props.needCurrent) + Number(!!props.needPassword));
      expect(container.querySelector('.mk-2step-actions').parentElement.tagName).toBe('FORM');
      expect(unspacedPairs(container)).toEqual([]);
      unmount();
    }
  });
  it('CodeStep has one field and nothing to space', () => {
    const { container } = render(<CodeStep onSubmit={() => {}} onBack={() => {}} />);
    expect(container.querySelectorAll('.mk-field')).toHaveLength(1);
    expect(unspacedPairs(container)).toEqual([]);
  });
  it('TabPinSettings: its grid has the row gap', () => {
    const pages = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }];
    const { container } = render(<TabPinSettings pages={pages} defaults={['a', 'b', 'c']} storageKey="t-form" />);
    expect(container.querySelectorAll('.mk-field')).toHaveLength(3);
    expect(unspacedPairs(container)).toEqual([]);
  });
  // The four dialogs above are rendered in 'rendered dialogs space adjacent fields'. This source check stays as the
  // stylesheet cross-check, and is the only one for "Posted by hand", which opens from a row menu and needs a
  // listing that isn't posted yet: not worth faking in jsdom.
  it('the dialogs that wrap their fields name the wrapper class the stylesheet defines', () => {
    const uses = {
      'src/pdf/FindReplace.jsx': 'mk-form mk-pdf-find-fields',
      'src/mail-bridge/MailBridge.jsx': 'mk-form mk-mail-bridge-stack',
      'src/marketplace/MarketplaceManager.jsx': 'mk-form mk-mp-stack',
      'src/qa/QaBoard.jsx': 'mk-form mk-qa-stack',
    };
    // "Posted by hand" (Facebook link + price) was a 16px gap + 16px margin apart, so it takes the 32px stack too.
    expect(readFileSync(join(ROOT, 'src/marketplace/MarketplaceManager.jsx'), 'utf8')).toContain('className="mk-mp-form mk-form mk-mp-stack"');
    for (const [file, cls] of Object.entries(uses)) {
      expect(readFileSync(join(ROOT, file), 'utf8'), file).toContain(`className="${cls}"`);
      expect(rules.some((r) => r.sel === `.${cls.split(' ').join('.')}`), cls).toBe(true);
    }
  });
});

describe('the demos', () => {
  it('plain.html stacks its fields in .mk-form and says why its gap is 28px', () => {
    const html = readFileSync(join(ROOT, 'demo/plain.html'), 'utf8');
    expect(html).toMatch(/<div class="mk-form" style="gap: 28px">/);
    expect(html).toMatch(/no --mk-space token is 28px/);
  });
  it('the main demo shows .mk-form and .mk-form-row', () => {
    const src = readFileSync(join(ROOT, 'demo/main.jsx'), 'utf8');
    expect(src).toContain('className="mk-form"');
    expect(src).toContain('className="mk-form-row"');
  });
  it('the README documents both classes and the migration', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    expect(readme).toMatch(/## Form layout \(`\.mk-form`\)/);
    expect(readme).toMatch(/\*\*v0\.147\.0 Form spacing/);
    expect(readme).toContain('grep -rn "mk-field\\|<Field" src');
  });
});

// The dialogs that keep a gap of their own are rendered, so a lost wrapper fails here and not only in Chrome.
describe('rendered dialogs space adjacent fields', () => {
  const OVERLAY = async () => (await import('../src/index.js')).OverlayProvider;

  it('MailBridge: both stacks are there, and a blocked provider\'s banner sits inside the first', async () => {
    const { MailBridge } = await import('../src/mail-bridge/index.js');
    const { fakeMailBridgeClient } = await import('../demo/mailBridgeFake.js');
    const Overlay = await OVERLAY();
    render(<Overlay><MailBridge client={fakeMailBridgeClient()} search="" refreshMs={0} /></Overlay>);
    await screen.findByText('Billing (Yahoo)');
    fireEvent.click(screen.getByRole('button', { name: /Add mailbox/ }));
    const dialog = await screen.findByRole('dialog');
    const stacks = () => dialog.querySelectorAll('.mk-form.mk-mail-bridge-stack');
    expect(stacks()).toHaveLength(2); // the main fields, and Name/Username under Server settings
    expect(stacks()[0].querySelectorAll(':scope > .mk-field').length).toBeGreaterThanOrEqual(5);
    expect(stacks()[1].querySelectorAll(':scope > .mk-field')).toHaveLength(2);
    expect(unspacedPairs(dialog)).toEqual([]);
    const provider = within(dialog).getByLabelText('Provider', { exact: false });
    fireEvent.change(provider, { target: { value: 'outlook' } });
    await waitFor(() => expect(dialog.querySelector('.mk-mail-bridge-note')).toBeTruthy());
    expect(stacks()).toHaveLength(2);
    expect(stacks()[0].querySelector(':scope > .mk-mail-bridge-note')).toBeTruthy();
    expect(within(dialog).getByLabelText('Provider', { exact: false })).toBe(provider); // not remounted
    expect(unspacedPairs(dialog)).toEqual([]);
  });

  it('MarketplaceManager: the item form has the grid and the 32px stack', async () => {
    const { MarketplaceManager } = await import('../src/marketplace/index.js');
    const { fakeMarketplaceClient, fakeFbExtension } = await import('../demo/marketplaceFake.js');
    const Overlay = await OVERLAY();
    render(<Overlay><MarketplaceManager client={fakeMarketplaceClient()} extension={fakeFbExtension()} photos={async (u) => u} /></Overlay>);
    await screen.findByText('Oak desk');
    fireEvent.click(screen.getByRole('button', { name: /^Add item/i }));
    const dialog = await screen.findByRole('dialog');
    const stack = dialog.querySelector('.mk-form.mk-mp-stack');
    expect(stack.querySelectorAll(':scope > .mk-field')).toHaveLength(3); // Photos, Description, Notes
    expect(dialog.querySelectorAll('.mk-mp-grid2 > .mk-field').length).toBeGreaterThanOrEqual(4);
    expect(unspacedPairs(dialog)).toEqual([]);
  });

  it('QaBoard: the question form has its 32px stack and the actions outside it', async () => {
    const { QaBoard } = await import('../src/qa/index.js');
    const { memoryQaStore } = await import('../server/qaStores.js');
    const { fakeQaClient, seedQa } = await import('../demo/qaFake.js');
    const Overlay = await OVERLAY();
    const store = memoryQaStore();
    await seedQa(store);
    const client = fakeQaClient({ store, getViewer: () => ({ id: 'u1', name: 'Ana Lopez', moderator: false }) });
    window.scrollTo = () => {};
    const { container } = render(<Overlay><QaBoard client={client} /></Overlay>);
    fireEvent.click(await screen.findByRole('button', { name: 'Ask a question' }));
    const form = await waitFor(() => { const f = container.querySelector('form.mk-qa-form'); if (!f) throw new Error('no form'); return f; });
    expect(form.querySelectorAll(':scope > .mk-form.mk-qa-stack > .mk-field')).toHaveLength(3);
    expect(form.querySelector(':scope > .mk-qa-form-actions')).toBeTruthy();
    expect(unspacedPairs(container)).toEqual([]);
  });

  it('FindReplace: Find and Replace are one 28px stack', async () => {
    const { FindReplace } = await import('../src/pdf/FindReplace.jsx');
    const Overlay = await OVERLAY();
    render(<Overlay><FindReplace open onClose={() => {}} pages={[]} getLines={async () => []} onJump={() => {}} onReplaceAll={async () => {}} onRevert={() => {}} /></Overlay>);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelectorAll('.mk-form.mk-pdf-find-fields > .mk-field')).toHaveLength(2);
    expect(unspacedPairs(dialog)).toEqual([]);
  });
});
