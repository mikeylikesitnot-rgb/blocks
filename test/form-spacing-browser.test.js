// BLK-161: the distances the old `.mk-field + .mk-field` margin produced, measured in a real browser.
// Runs in its own step (npm run test:browser), like the other Chrome tests.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { insideSandbox, sandboxNote } from './sandboxed.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const CSS = ['src/tokens.css', 'src/kit.css', 'src/pdf/pdf.css', 'src/marketplace/marketplace.css', 'src/mail-bridge/mail-bridge.css', 'src/qa/qa.css']
  .map(read).join('\n').replace(/@import[^;]+;/g, '');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const runBrowser = existsSync(CHROME) && process.env.MK_BROWSER_TESTS === '1' && !insideSandbox;

const field = (id, extra = '') => `<div class="mk-field"><label class="mk-label" for="${id}">${id}</label><input id="${id}" class="mk-input" />${extra}</div>`;
const page = (body) => `<!doctype html><meta charset="utf-8"><style>${CSS}</style><body class="mk-root" style="margin:0"><div id="box" style="padding:16px">${body}</div>`;

// Distance from the bottom of one element to the top of the next, and top/left of each.
const MEASURE = (sel) => {
  const els = [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
  return els.map((r, i) => ({ top: r.top, left: r.left, width: r.width, gapAbove: i ? r.top - els[i - 1].bottom : null }));
};

describe.skipIf(!runBrowser)(`field spacing in Chrome (BLK-161)${sandboxNote('Chrome cannot start')}`, () => {
  it('keeps the old distances and aligns side-by-side fields at 390px and 1280px', async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const p = await browser.newPage();
      const at = async (width, html, sel) => {
        await p.setViewportSize({ width, height: 900 });
        await p.setContent(html);
        return p.evaluate(`(${MEASURE.toString()})(${JSON.stringify(sel)})`);
      };
      for (const scheme of ['light', 'dark']) {
        await p.emulateMedia({ colorScheme: scheme });

        // .mk-form: 16px between fields; a banner or button outside it is not pushed.
        const stack = await at(390, page(`<div class="mk-form">${field('a')}${field('b')}${field('c')}</div>`), '.mk-field');
        expect(stack.map((s) => s.gapAbove)).toEqual([null, 16, 16]);

        // sign-in: the last field to the actions is the actions' own 20px, not 16 + 20.
        const auth = await at(390, page(`<form><div class="mk-form">${field('a')}${field('b')}</div><div class="mk-auth-actions"><button class="mk-btn">Go</button></div></form>`), '.mk-field, .mk-auth-actions');
        expect(auth[2].gapAbove).toBe(20);

        // .mk-form-row: one column under 640px, aligned columns from 640px.
        const row = (w) => at(w, page(`<div class="mk-form"><div class="mk-form-row">${field('a')}${field('b')}${field('c')}</div></div>`), '.mk-field');
        const narrow = await row(390);
        expect(new Set(narrow.map((s) => s.left)).size).toBe(1);
        expect(narrow.map((s) => s.gapAbove)).toEqual([null, 16, 16]);
        const wide = await row(1280);
        expect(new Set(wide.map((s) => s.top)).size).toBe(1); // aligned, not pushed 16px down
        expect(new Set(wide.map((s) => s.left)).size).toBe(3);

        // grids that had a 12px gap plus the 16px margin keep 28px between rows, and their columns line up.
        for (const cls of ['mk-tabpins-grid', 'mk-mp-grid2']) {
          const one = await at(390, page(`<div class="${cls}">${field('a')}${field('b')}${field('c')}</div>`), '.mk-field');
          expect(one.map((s) => s.gapAbove), cls).toEqual([null, 28, 28]);
          const two = await at(1280, page(`<div class="${cls}">${field('a')}${field('b')}${field('c')}${field('d')}</div>`), '.mk-field');
          expect(two[0].top, cls).toBe(two[1].top); // not pushed 16px down
          expect(two[2].top, cls).toBe(two[3].top);
          if (cls === 'mk-mp-grid2') expect(two[2].top, cls).toBeGreaterThan(two[0].top); // two columns, two rows
          else expect(two[3].top, cls).toBe(two[0].top); // as many columns as fit at 1280px
        }

        // 12px-gap columns whose fields sat 28px apart.
        for (const [cls, html] of [
          ['mk-pdf-find', `<div class="mk-form mk-pdf-find-fields">${field('a')}${field('b')}</div><div>x</div>`],
          ['mk-mail-bridge-form', `<div class="mk-form mk-mail-bridge-stack">${field('a')}${field('b')}</div><div>x</div>`],
        ]) {
          const m = await at(390, page(`<div class="${cls}">${html}</div>`), '.mk-field, .mk-form + div');
          expect(m[1].gapAbove, cls).toBe(28);
          expect(m[2].gapAbove, `${cls}: the next thing keeps the container's 12px`).toBe(12);
        }

        // mail bridge with a blocked provider: the banner stays 12px from the fields either side of it.
        const note = await at(390, page(`<div class="mk-mail-bridge-form"><div class="mk-form mk-mail-bridge-stack">${field('a')}<div class="mk-banner mk-tone-warning mk-mail-bridge-note">Not supported</div>${field('b')}</div></div>`), '.mk-field, .mk-banner');
        expect(note.map((s) => s.gapAbove)).toEqual([null, 12, 12]);

        // plain.html: 28px between the three fields, 12px to the switch row below them.
        await p.setViewportSize({ width: 390, height: 900 });
        await p.goto(`file://${join(ROOT, 'demo/plain.html')}`);
        const plain = await p.evaluate(`(${MEASURE.toString()})('section[aria-labelledby="fields"] .mk-field, section[aria-labelledby="fields"] .mk-switch-row')`);
        expect(plain.slice(0, 3).map((s) => s.gapAbove)).toEqual([null, 28, 28]);
        expect(plain[3].gapAbove).toBe(12);
      }
    } finally {
      await browser.close();
    }
  }, 120_000);
});
