// BLK-162: in the wide tab bar the count sits after the page name, never on top of it; phones keep it on the icon.
// Runs in its own step (npm run test:browser), like the other Chrome tests.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { insideSandbox, sandboxNote } from './sandboxed.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CSS = ['src/tokens.css', 'src/kit.css'].map((p) => readFileSync(join(ROOT, p), 'utf8')).join('\n').replace(/@import[^;]+;/g, '');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const runBrowser = existsSync(CHROME) && process.env.MK_BROWSER_TESTS === '1' && !insideSandbox;

// The markup BottomTabBar renders for one tab with a count.
const tab = (label, count) => `<li><button type="button" class="mk-tabbar-tab"><span class="mk-tabbar-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect width="24" height="24"/></svg>${count == null ? '' : `<span class="mk-tabbar-badge">${count}</span>`}</span><span class="mk-tabbar-label">${label}</span></button></li>`;
const page = `<!doctype html><meta charset="utf-8"><style>${CSS}</style><body class="mk-root" style="margin:0">
  <nav class="mk-tabbar mk-tabbar-wide" aria-label="Main pages"><ul class="mk-tabbar-list">${tab('Today', 3)}${tab('Appointments', '99+')}${tab('Vehicles', 20)}${tab('Tasks')}${tab('Menu')}</ul></nav>`;

const MEASURE = () => [...document.querySelectorAll('.mk-tabbar-tab')].map((t) => {
  const box = (sel) => t.querySelector(sel).getBoundingClientRect();
  const name = t.querySelector('.mk-tabbar-label');
  const labelWhole = name.scrollWidth <= name.clientWidth;
  if (!t.querySelector('.mk-tabbar-badge')) return { labelWhole };
  const [icon, badge, label] = [box('svg'), box('.mk-tabbar-badge'), box('.mk-tabbar-label')];
  const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
  return { badgeClearOfLabel: apart(badge, label), badgeClearOfIcon: apart(badge, icon), badgeAfterLabel: badge.left >= label.right, labelShown: label.width > 0, labelWhole };
});

describe.skipIf(!runBrowser)(`wide tab bar counts in Chrome (BLK-162)${sandboxNote('Chrome cannot start')}`, () => {
  it('puts a 1- to 3-character count after the name at 1280px, clear of icon and name, and shows every name whole (BLK-163)', async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const p = await browser.newPage();
      await p.setViewportSize({ width: 1280, height: 400 });
      await p.setContent(page);
      const wide = await p.evaluate(`(${MEASURE.toString()})()`);
      for (const t of wide) {
        if ('badgeAfterLabel' in t) expect(t).toEqual({ badgeClearOfLabel: true, badgeClearOfIcon: true, badgeAfterLabel: true, labelShown: true, labelWhole: true });
        else expect(t).toEqual({ labelWhole: true });
      }
      // Phones: the count stays on the icon, as before.
      await p.setViewportSize({ width: 390, height: 800 });
      const phone = await p.evaluate(`(${MEASURE.toString()})()`);
      expect(phone.filter((t) => 'badgeAfterLabel' in t).every((t) => !t.badgeAfterLabel && !t.badgeClearOfIcon)).toBe(true);
    } finally {
      await browser.close();
    }
  }, 30000);
});
