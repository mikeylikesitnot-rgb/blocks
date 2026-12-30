// @vitest-environment node
// A touch drag needs the browser's own pointer capture, which jsdom does not have, so it is checked in Chrome on the
// demo page (BLK-157). Part of `npm run test:browser`. Elsewhere than a Mac: set MK_CHROME, as in board-browser.test.js.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { insideSandbox, sandboxNote } from './sandboxed.js';
import { existsSync } from 'node:fs';

const CHROME = process.env.MK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const run = existsSync(CHROME) && process.env.MK_BROWSER_TESTS === '1' && !insideSandbox; // Chrome cannot start inside a sandbox

describe.skipIf(!run)(`ThemeSwitch touch drag in Chrome (BLK-157)${sandboxNote('Chrome cannot start')}`, () => {
  let server; let browser; let url;
  beforeAll(async () => {
    const { createServer } = await import('vite');
    server = await createServer({ configFile: 'demo/vite.config.js', root: 'demo', server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
    await server.listen();
    url = `http://127.0.0.1:${server.httpServer.address().port}/?tab=hub`;
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  }, 90_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  it('follows the finger, snaps on release without scrolling the page, and goes back when cancelled', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto(url);
    const sw = page.locator('.mk-theme-switch-compact[data-thumb]').first();
    await sw.waitFor();
    await sw.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const centre = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const button = (name) => sw.getByRole('button', { name });
    const pressed = () => sw.locator('[aria-pressed="true"]').textContent();
    const cdp = await context.newCDPSession(page);
    const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
    const auto = await centre(button('Auto'));
    const dark = await centre(button('Dark'));
    const dragToDark = async () => {
      await touch('touchStart', auto);
      for (let i = 1; i <= 8; i += 1) await touch('touchMove', { x: auto.x + ((dark.x - auto.x) * i) / 8, y: auto.y });
      await expect.poll(async () => Math.abs((await centre(sw.locator('.mk-theme-thumb'))).x - dark.x)).toBeLessThan(1.5);
    };
    const scrolled = await page.evaluate(() => window.scrollY);

    await dragToDark();
    await touch('touchCancel');
    await expect.poll(() => sw.evaluate((el) => el.classList.contains('mk-theme-switch-dragging'))).toBe(false);
    expect(await pressed()).toBe('Auto');

    await dragToDark();
    await touch('touchEnd');
    await expect.poll(pressed).toBe('Dark');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    await context.close();
  }, 60_000);
});
