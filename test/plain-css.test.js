// BLK-106: the look without React. tokens.css works in a shadow root (:host) as well as on the
// page, and demo/plain.html shows the no-JS classes with only the two stylesheets.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { insideSandbox, sandboxNote } from './sandboxed.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tokens = readFileSync(join(ROOT, 'src/tokens.css'), 'utf8');
const kit = readFileSync(join(ROOT, 'src/kit.css'), 'utf8');
const premium = readFileSync(join(ROOT, 'src/premium.css'), 'utf8');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// Runs in its own step (npm run test:browser, part of verify): launching Chrome inside the parallel suite
// starves the other test files and makes them time out.
const runBrowser = existsSync(CHROME) && process.env.MK_BROWSER_TESTS === '1' && !insideSandbox; // Chrome cannot start inside a sandbox

describe('tokens.css in a shadow root (BLK-106)', () => {
  it('every theme rule matches :host as well as :root', () => {
    for (const css of [tokens, premium]) expect(css.match(/:root[^,{]*\{/g) ?? [], 'a :root rule without :host').toEqual([]);
    expect(tokens).toMatch(/:root,\s*:host\s*\{/);
    expect(tokens).toMatch(/:root:not\(\[data-theme='light'\]\),\s*:host\(:not\(\[data-theme='light'\]\)\)\s*\{/);
    expect(tokens).toMatch(/:root\[data-theme='dark'\],\s*:host\(\[data-theme='dark'\]\)\s*\{/);
  });

  it.skipIf(!runBrowser)(`a closed shadow root gets light, OS-dark and forced-dark values${sandboxNote('Chrome cannot start')}`, async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const page = await browser.newPage();
      const read = async (scheme, theme) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setContent('<div id="host"></div>');
        const v = await page.evaluate(({ css, theme }) => {
          const host = document.getElementById('host');
          if (theme) host.setAttribute('data-theme', theme);
          const root = host.attachShadow({ mode: 'closed' });
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(css);
          root.adoptedStyleSheets = [sheet];
          const b = document.createElement('button');
          b.className = 'mk-btn mk-btn-primary';
          root.append(b);
          const s = getComputedStyle(b);
          return { bg: s.backgroundColor, page: getComputedStyle(document.documentElement).getPropertyValue('--mk-surface').trim() };
        }, { css: tokens + kit, theme });
        return v;
      };
      expect((await read('light')).bg).toBe('rgb(26, 86, 219)'); // --mk-primary #1a56db
      expect((await read('dark')).bg).toBe('rgb(59, 130, 246)'); // dark --mk-primary #3b82f6
      expect((await read('dark', 'light')).bg).toBe('rgb(26, 86, 219)'); // host forces light
      expect((await read('light', 'dark')).bg).toBe('rgb(59, 130, 246)'); // host forces dark
      expect((await read('light')).page).toBe(''); // the page around the shadow root gets nothing
    } finally {
      await browser.close();
    }
  }, 90_000); // launching the installed Chrome is slow while the rest of the suite runs
});

describe('DataTable stickyHeader with a table inside an opened row (BLK-125)', () => {
  it.skipIf(!runBrowser)(`only its own headings stick, group headings above them${sandboxNote('Chrome cannot start')}`, async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const page = await browser.newPage();
      const th = (id) => `<thead><tr><th id="${id}">H</th></tr></thead>`;
      await page.setContent(`<style>${tokens}${kit}</style>
        <div class="mk-dt"><div class="mk-dt-scroll mk-dt-sticky"><table class="mk-dt-table">${th('own')}<tbody><tr class="mk-dt-panel-row"><td>
          <div class="mk-dt"><div class="mk-dt-scroll"><table class="mk-dt-table">${th('inner')}</table></div></div></td></tr></tbody></table></div></div>
        <div class="mk-dt mk-dt-sticky-groups"><div class="mk-dt-scroll mk-dt-sticky"><table class="mk-dt-table">${th('grouped')}</table></div></div>`);
      const read = (id) => page.evaluate((i) => { const c = getComputedStyle(document.getElementById(i)); return `${c.position} ${c.zIndex}`; }, id);
      expect(await read('own')).toBe('sticky 1');
      expect(await read('inner')).toBe('static auto');
      expect(await read('grouped')).toBe('sticky 3');
    } finally {
      await browser.close();
    }
  }, 90_000);
});

describe('ThemeSwitch compact (BLK-154)', () => {
  it('has the compact rules after the base ones', () => {
    expect(kit.indexOf('.mk-theme-switch-compact')).toBeGreaterThan(kit.indexOf('.mk-theme-switch {'));
    expect(kit).toMatch(/\.mk-theme-switch\.mk-theme-switch-compact\s*\{[^}]*width:\s*fit-content/);
  });

  it.skipIf(!runBrowser)(`compact is only as wide as its buttons in a grid; the default fills it${sandboxNote('Chrome cannot start')}`, async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const page = await browser.newPage();
      const btns = ['Auto', 'Light', 'Dark'].map((t) => `<button class="mk-seg-btn">${t}</button>`).join('');
      const sw = (id, cls) => `<div style="display:grid;width:400px"><div id="${id}" class="mk-segmented mk-theme-switch ${cls}">${btns}</div></div>`;
      await page.setContent(`<style>body{margin:0}${tokens}${kit}</style><div class="mk-root">${sw('full', '')}${sw('compact', 'mk-theme-switch-compact')}</div>`);
      const w = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect().width;
        const full = document.getElementById('full');
        const compact = document.getElementById('compact');
        return { full: box(full), compact: box(compact), btns: [...compact.children].reduce((s, b) => s + box(b), 0) };
      });
      expect(w.full).toBe(400);
      expect(w.compact).toBeLessThan(400);
      expect(Math.abs(w.compact - (w.btns + 4))).toBeLessThan(0.5); // buttons plus the 2px padding each side
    } finally {
      await browser.close();
    }
  }, 90_000);
});

describe('the shell under the phone\'s own bars (BLK-140)', () => {
  it.skipIf(!runBrowser)(`bar, menu, drawer and page end clear a 40px status bar and 48px Android buttons${sandboxNote('Chrome cannot start')}`, async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const cdp = await page.context().newCDPSession(page);
      const insets = (top, bottom) => cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } });
      const shell = (cls = '') => page.setContent(`<meta name="viewport" content="width=device-width, viewport-fit=cover"><style>body{margin:0}${tokens}${kit}</style>
        <div class="mk-root mk-shell ${cls}"><div class="mk-shell-bar"><button class="mk-shell-menu">M</button></div>
        <aside class="mk-shell-side"><div class="mk-shell-side-head"><button class="mk-shell-close">X</button></div><div class="mk-shell-nav"></div><div class="mk-shell-foot">F</div></aside>
        <main class="mk-shell-main"><div id="body" style="height:2000px"></div></main></div>
        <div class="mk-root"><div class="mk-modal mk-modal-right" style="position:fixed;top:0"><div class="mk-modal-head" id="drawer">D</div></div></div>`);
      const read = () => page.evaluate(() => {
        const box = (q) => document.querySelector(q).getBoundingClientRect();
        const main = document.querySelector('.mk-shell-main');
        return { bar: box('.mk-shell-bar').height, menu: box('.mk-shell-menu').top, close: box('.mk-shell-close').top, foot: innerHeight - box('.mk-shell-foot').bottom,
          drawer: box('#drawer').top, page: box('#body').top - main.getBoundingClientRect().top, end: main.getBoundingClientRect().bottom - box('#body').bottom };
      });
      await shell('mk-shell-open');
      const flat = await read();
      expect(flat).toMatchObject({ bar: 56, drawer: 0, page: 0, end: 0 }); // no bars: as before
      await insets(40, 48);
      const phone = await read();
      expect(phone).toMatchObject({ bar: 96, drawer: 40, page: 0, end: 48 });
      expect(phone.menu - flat.menu).toBe(40);
      expect(phone.close - flat.close).toBe(40);
      expect(phone.foot - flat.foot).toBe(48);
      await shell('mk-shell-has-tabs'); // the tab bar has its own room at the bottom
      expect((await read()).end).toBe(0);
      await page.setViewportSize({ width: 1024, height: 768 }); // a tablet: no top bar, the page makes the room
      await shell();
      expect(await read()).toMatchObject({ page: 40, end: 48 });
    } finally {
      await browser.close();
    }
  }, 90_000);
});

describe('demo/plain.html (BLK-106)', () => {
  const html = readFileSync(join(ROOT, 'demo/plain.html'), 'utf8');
  it('loads only kit.css (which brings tokens.css) and no script', () => {
    expect(html).not.toMatch(/<script/i);
    const links = [...html.matchAll(/<link[^>]+href="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toEqual(['../src/kit.css']);
    expect(kit).toMatch(/@import '\.\/tokens\.css'/);
  });
  it('shows every class the README lists as working without JS', () => {
    for (const c of ['mk-btn', 'mk-btn-primary', 'mk-btn-secondary', 'mk-btn-ghost', 'mk-btn-danger', 'mk-btn-sm', 'mk-btn-xs',
      'mk-input', 'mk-select', 'mk-label', 'mk-field', 'mk-form', 'mk-switch', 'mk-badge', 'mk-panel', 'mk-panel-head', 'mk-panel-body',
      'mk-banner', 'mk-empty', 'mk-toast']) {
      expect(html, c).toMatch(new RegExp(`class="[^"]*\\b${c}\\b`));
      if (c === 'mk-field') continue; // BLK-161: a field has no style of its own (no margin); .mk-form spaces it
      expect(kit, c).toMatch(new RegExp(`\\.${c}\\b`));
    }
  });
});

describe('ThemeSwitch thumb (BLK-157)', () => {
  it('lets the page scroll vertically but not pan sideways while dragging', () => {
    expect(kit).toMatch(/\.mk-theme-switch\s*\{[^}]*touch-action:\s*pan-y/);
  });
  it('only animates the snap when motion is allowed, and never while dragging', () => {
    const m = kit.match(/@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.mk-theme-switch\[data-thumb\]:not\(\.mk-theme-switch-dragging\) \.mk-theme-thumb\s*\{[^}]*transition/);
    expect(m).toBeTruthy();
    const thumbRule = kit.match(/\.mk-theme-switch\[data-thumb\] \.mk-theme-thumb\s*\{[^}]*\}/)[0];
    expect(thumbRule).not.toMatch(/transition/);
  });
  it('drops the pressed button pill only once the thumb is measured, and uses tokens', () => {
    expect(kit).toMatch(/\.mk-theme-switch\[data-thumb\] \.mk-seg-btn\[aria-pressed='true'\]\s*\{[^}]*background:\s*none/);
    const thumbRule = kit.match(/\.mk-theme-switch\[data-thumb\] \.mk-theme-thumb\s*\{[^}]*\}/)[0];
    expect(thumbRule).toMatch(/var\(--mk-surface\)/);
    expect(thumbRule).toMatch(/var\(--mk-shadow\)/);
    expect(thumbRule).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });
});
