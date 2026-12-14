import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkTabSetup, TAB_APP_MAX } from '../server/tabCheck.js';

const pub = () => {
  const d = mkdtempSync(join(tmpdir(), 'blocks-tab-'));
  mkdirSync(join(d, 'public'));
  writeFileSync(join(d, 'public', 'icon-192.png'), 'x');
  return join(d, 'public');
};
const page = (head) => `<!doctype html><html><head>${head}</head><body></body></html>`;

describe('checkTabSetup', () => {
  it('passes a short <title> and an icon that exists', () => {
    expect(checkTabSetup({ html: page('<title>Hub</title><link rel="icon" type="image/png" href="/icon-192.png" />'), app: 'Hub', publicDir: pub() })).toEqual([]);
  });
  it('flags a long static title, a missing icon and a long app name', () => {
    expect(checkTabSetup({ html: page('<title>Project Hub</title>'), app: 'Hub' })).toEqual([
      'index.html <title> is "Project Hub"; set it to "Hub" so the tab is right before the script loads',
      'index.html has no <link rel="icon">; Chrome shows a grey globe and the tab looks like any site',
    ]);
    expect(checkTabSetup({ html: page('<title>Project Hub</title><link rel="icon" href="/x.png">'), app: 'Project Hub', title: false })[0]).toMatch(`keep it to ${TAB_APP_MAX} or fewer`);
  });
  it('apple-touch-icon alone is not a tab icon', () => {
    expect(checkTabSetup({ html: page('<title>Hub</title><link rel="apple-touch-icon" href="/a.png">'), app: 'Hub' })).toHaveLength(1);
  });
  it('checks the icon file under the Vite base, and skips the title for a public site', () => {
    const dir = pub();
    expect(checkTabSetup({ html: page('<link rel="shortcut icon" href="/questions/icon-192.png">'), app: 'Hub', publicDir: dir, base: '/questions/', title: false })).toEqual([]);
    expect(checkTabSetup({ html: page('<title>Hub</title><link rel=icon href="/gone.svg">'), app: 'Hub', publicDir: dir })).toEqual([`the tab icon /gone.svg is not in ${dir}`]);
  });
});
