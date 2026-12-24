// BLK-106: the look without React. tokens.css works in a shadow root (:host) as well as on the
// page, and demo/plain.html shows the no-JS classes with only the two stylesheets.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tokens = readFileSync(join(ROOT, 'src/tokens.css'), 'utf8');
const kit = readFileSync(join(ROOT, 'src/kit.css'), 'utf8');
const premium = readFileSync(join(ROOT, 'src/premium.css'), 'utf8');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// Runs in its own step (npm run test:browser, part of verify): launching Chrome inside the parallel suite
// starves the other test files and makes them time out.
const runBrowser = existsSync(CHROME) && process.env.MK_BROWSER_TESTS === '1';

describe('tokens.css in a shadow root (BLK-106)', () => {
  it('every theme rule matches :host as well as :root', () => {
    for (const css of [tokens, premium]) expect(css.match(/:root[^,{]*\{/g) ?? [], 'a :root rule without :host').toEqual([]);
    expect(tokens).toMatch(/:root,\s*:host\s*\{/);
    expect(tokens).toMatch(/:root:not\(\[data-theme='light'\]\),\s*:host\(:not\(\[data-theme='light'\]\)\)\s*\{/);
    expect(tokens).toMatch(/:root\[data-theme='dark'\],\s*:host\(\[data-theme='dark'\]\)\s*\{/);
  });

  it.skipIf(!runBrowser)('a closed shadow root gets light, OS-dark and forced-dark values', async () => {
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
  it.skipIf(!runBrowser)('only its own headings stick, group headings above them', async () => {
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
      'mk-input', 'mk-select', 'mk-label', 'mk-field', 'mk-switch', 'mk-badge', 'mk-panel', 'mk-panel-head', 'mk-panel-body',
      'mk-banner', 'mk-empty', 'mk-toast']) {
      expect(html, c).toMatch(new RegExp(`class="[^"]*\\b${c}\\b`));
      expect(kit, c).toMatch(new RegExp(`\\.${c}\\b`));
    }
  });
});
