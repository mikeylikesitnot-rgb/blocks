// Blocks: the tab setup check (docs/tab-titles.md). An app calls it from one test so a
// missing tab icon or a long static <title> fails `verify` instead of showing Chrome's globe:
//
//   import { readFileSync } from 'node:fs';
//   import { checkTabSetup } from '@mn/blocks/tab-check';
//   expect(checkTabSetup({ html: readFileSync('web/index.html', 'utf8'), app: 'Hub', publicDir: 'web/public' })).toEqual([]);
//
// Returns a list of problems in plain words (empty = fine). Node only; no dependencies.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** The longest app name that still fits in a narrow tab next to the page name. */
export const TAB_APP_MAX = 6;

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null;
};

/**
 * html: the app's index.html text. app: its short name ("Hub"); the static <title> must be
 * exactly that (pass title: false for a public site whose <title> is for search engines).
 * publicDir: the folder the icon is served from (Vite's public/), to check the file exists;
 * leave it out to skip that. base: the Vite base ("/questions/"), stripped from the icon path.
 */
export function checkTabSetup({ html, app, publicDir, base = '/', title = true }) {
  const problems = [];
  const text = String(html ?? '');
  if (app != null && String(app).length > TAB_APP_MAX) {
    problems.push(`app name "${app}" is ${String(app).length} characters; keep it to ${TAB_APP_MAX} or fewer so it fits a narrow tab`);
  }
  if (title) {
    const m = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const got = m ? m[1].replace(/\s+/g, ' ').trim() : null;
    if (got == null) problems.push(`index.html has no <title>; set it to "${app}"`);
    else if (app != null && got !== String(app)) problems.push(`index.html <title> is "${got}"; set it to "${app}" so the tab is right before the script loads`);
  }
  const links = [...text.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
  const icon = links.find((l) => (attr(l, 'rel') || '').toLowerCase().split(/\s+/).includes('icon'));
  if (!icon) {
    problems.push('index.html has no <link rel="icon">; Chrome shows a grey globe and the tab looks like any site');
    return problems;
  }
  const href = attr(icon, 'href');
  if (!href) problems.push('the <link rel="icon"> has no href');
  else if (publicDir && !/^(data:|https?:|\/\/)/i.test(href)) {
    let path = href.split(/[?#]/)[0];
    if (base && base !== '/' && path.startsWith(base)) path = path.slice(base.length);
    path = path.replace(/^\.?\//, '');
    if (!existsSync(join(publicDir, path))) problems.push(`the tab icon ${href} is not in ${publicDir}`);
  }
  return problems;
}
