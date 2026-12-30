// @vitest-environment node
// Dragging needs real layout, so it is checked in Chrome on the demo page. Part of `npm run test:browser`.
// Elsewhere than a Mac: MK_CHROME=/usr/bin/google-chrome MK_BROWSER_TESTS=1 npx vitest run test/board-browser.test.js
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insideSandbox, sandboxNote } from './sandboxed.js';

const CHROME = process.env.MK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const run = existsSync(CHROME) && process.env.MK_BROWSER_TESTS === '1' && !insideSandbox; // Chrome cannot start inside a sandbox

describe.skipIf(!run)(`Board in Chrome (BLK-148)${sandboxNote('Chrome cannot start')}`, () => {
  let server; let browser; let url;
  beforeAll(async () => {
    const { createServer } = await import('vite');
    server = await createServer({ configFile: 'demo/vite.config.js', root: 'demo', server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
    await server.listen();
    url = `http://127.0.0.1:${server.httpServer.address().port}/?tab=board`;
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  }, 90_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open(options) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/api\/|Failed to load resource/.test(m.text())) problems.push(m.text()); });
    await page.goto(url);
    await page.locator('.mk-board-card').first().waitFor();
    const col = (name) => page.locator('.mk-board-col', { has: page.locator('h3', { hasText: new RegExp(`^${name}$`) }) });
    const titles = (name) => col(name).locator('.mk-board-face strong').allTextContents();
    const face = (title) => page.locator('.mk-board-face', { hasText: title }).first();
    const middle = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, ...{ top: b.y, bottom: b.y + b.height } }; };
    return { context, page, problems, col, titles, face, middle };
  }
  const saved = (page) => page.waitForTimeout(800);

  it('mouse: to another column at the place shown, inside a column, into an empty column, and no click after a drag', async () => {
    const { context, page, problems, col, titles, face, middle } = await open();
    const drag = async (from, to) => {
      await page.mouse.move(from.x, from.y); await page.mouse.down();
      await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
      await page.mouse.move(to.x, to.y, { steps: 12 });
      await page.waitForTimeout(250);
      await page.mouse.up();
    };
    // Below "Fix AC compressor" in Doing.
    const target = await middle(face('Fix AC compressor'));
    await drag(await middle(face('Detail interior')), { x: target.x, y: target.bottom + 30 });
    expect(await titles('Doing')).toEqual(['Fix AC compressor', 'Detail interior']);
    await saved(page);
    expect(await titles('Doing')).toEqual(['Fix AC compressor', 'Detail interior']);
    expect(await titles('To do')).toEqual(['Replace front brake pads', 'New battery']);
    // First past second.
    const last = await middle(face('New battery'));
    await drag(await middle(face('Replace front brake pads')), { x: last.x, y: last.bottom - 4 });
    await saved(page);
    expect(await titles('To do')).toEqual(['New battery', 'Replace front brake pads']);
    // Empty the parts column, then drop into it.
    await drag(await middle(face('Order side mirror')), await middle(face('State inspection')));
    await saved(page);
    expect(await titles('Waiting on parts')).toEqual([]);
    await drag(await middle(face('New battery')), await middle(col('Waiting on parts').locator('.mk-board-cards')));
    await saved(page);
    expect(await titles('Waiting on parts')).toEqual(['New battery']);
    expect(await page.getByText('Opening “').count()).toBe(0);
    await face('New battery').click();
    expect(await page.getByText('Opening “New battery”').count()).toBe(1);
    // canMove: a finished car can't go back to To do.
    await drag(await middle(face('State inspection')), await middle(face('Replace front brake pads')));
    await saved(page);
    expect(await titles('Done')).toContain('State inspection');
    expect(problems).toEqual([]);
    await context.close();
  }, 60_000);

  it('a save that fails puts the card back and says so', async () => {
    const { context, page, titles, face, middle } = await open();
    await page.getByRole('button', { name: 'Fails' }).click();
    const a = await middle(face('Detail interior')); const b = await middle(face('Fix AC compressor'));
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y + 10, { steps: 15 }); await page.mouse.up();
    expect(await titles('Doing')).toHaveLength(2);
    await saved(page);
    expect(await titles('Doing')).toEqual(['Fix AC compressor']);
    expect(await titles('To do')).toEqual(['Replace front brake pads', 'Detail interior', 'New battery']);
    expect(await page.getByText('Couldn’t save the move').count()).toBeGreaterThan(0);
    await context.close();
  }, 60_000);

  it('keyboard: Space, arrows, Space moves; Escape puts back; Enter opens; focus stays on the card', async () => {
    const { context, page, problems, titles, face } = await open();
    await face('Replace front brake pads').focus();
    await page.keyboard.press('Space'); await page.waitForTimeout(150);
    await page.keyboard.press('ArrowDown'); await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    await saved(page);
    expect(await titles('To do')).toEqual(['Detail interior', 'Replace front brake pads', 'New battery']);
    await face('Replace front brake pads').focus();
    await page.keyboard.press('Space'); await page.waitForTimeout(150);
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    await saved(page);
    expect(await titles('Doing')).toContain('Replace front brake pads');
    expect(await page.evaluate(() => document.activeElement?.textContent)).toMatch(/Replace front brake pads/);
    await page.keyboard.press('Space'); await page.waitForTimeout(150);
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await saved(page);
    expect(await titles('Doing')).toContain('Replace front brake pads');
    await page.keyboard.press('Enter');
    expect(await page.getByText('Opening “Replace front brake pads”').count()).toBe(1);
    expect(problems).toEqual([]);
    await context.close();
  }, 60_000);

  it('phone: one column, hold to drag, a swipe scrolls, the menu changes column, nothing sideways', async () => {
    const { context, page, problems, middle, face } = await open({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true });
    expect(await page.locator('.mk-board-col').count()).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const cdp = await context.newCDPSession(page);
    const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
    const shown = () => page.locator('.mk-board-face strong').allTextContents();
    await face('New battery').scrollIntoViewIfNeeded();
    const a = await middle(face('Replace front brake pads')); const b = await middle(face('Detail interior'));
    // A quick swipe: no drag.
    await touch('touchStart', a);
    for (let i = 1; i <= 5; i++) await touch('touchMove', { x: a.x, y: a.y - i * 12 });
    await touch('touchEnd');
    await saved(page);
    expect(await shown()).toEqual(['Replace front brake pads', 'Detail interior', 'New battery']);
    // Held first: a drag.
    const a2 = await middle(face('Replace front brake pads')); const b2 = await middle(face('Detail interior'));
    await touch('touchStart', a2); await page.waitForTimeout(320);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', { x: a2.x, y: a2.y + ((b2.y + 10 - a2.y) * i) / 8 }); await page.waitForTimeout(20); }
    await page.waitForTimeout(250); await touch('touchEnd');
    await saved(page);
    expect(await shown()).toEqual(['Detail interior', 'Replace front brake pads', 'New battery']);
    await page.getByRole('button', { name: 'Move Detail interior' }).tap();
    await page.getByRole('menuitem', { name: 'Move to Done' }).tap();
    await saved(page);
    await page.getByRole('tab', { name: /^Done/ }).tap();
    expect(await shown()).toEqual(['State inspection', 'Detail interior']);
    expect(b.y).toBeGreaterThan(0);
    expect(problems).toEqual([]);
    await context.close();
  }, 60_000);
});
