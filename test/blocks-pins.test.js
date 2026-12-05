import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkPins, main, tagOf } from '../ops/blocks-pins.mjs';

const made = [];
afterEach(() => { while (made.length) rmSync(made.pop(), { recursive: true, force: true }); });

/** An app on disk: folders = { '.': { pin, locked, installed }, client: {...} }; claude = the blocks: line. */
function app(folders, claude) {
  const dir = mkdtempSync(join(tmpdir(), 'pins-'));
  made.push(dir);
  for (const [name, { pin, locked, installed }] of Object.entries(folders)) {
    const f = join(dir, name);
    mkdirSync(f, { recursive: true });
    writeFileSync(join(f, 'package.json'), JSON.stringify({ dependencies: { '@mn/blocks': `github:mikeylikesitnot-rgb/blocks#v${pin}` } }));
    if (locked) writeFileSync(join(f, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/@mn/blocks': { version: locked } } }));
    if (installed) {
      mkdirSync(join(f, 'node_modules', '@mn', 'blocks'), { recursive: true });
      writeFileSync(join(f, 'node_modules', '@mn', 'blocks', 'package.json'), JSON.stringify({ version: installed }));
    }
  }
  if (claude) writeFileSync(join(dir, 'CLAUDE.md'), `# App\n\n\`\`\`bash\nverify:     npm run verify\nblocks:     ${claude}\n\`\`\`\n`);
  return dir;
}
const quiet = { log: () => {} };

describe('blocks-pins', () => {
  it('reads a tag from a pin and ignores anything else', () => {
    expect(tagOf('github:o/blocks#v0.79.0')).toBe('0.79.0');
    expect(tagOf('github:o/blocks#main')).toBeNull();
    expect(tagOf(undefined)).toBeNull();
  });
  it('passes when every folder, lockfile, install and CLAUDE.md agree', () => {
    const dir = app({ '.': { pin: '0.79.0', locked: '0.79.0', installed: '0.79.0' }, client: { pin: '0.79.0', locked: '0.79.0', installed: '0.79.0' } }, 'v0.79.0');
    expect(checkPins(dir).problems).toEqual([]);
    expect(main([dir], quiet)).toBe(0);
  });
  it('catches the TuroApp case: the client folder still pins the old version', () => {
    const dir = app({ '.': { pin: '0.79.0' }, client: { pin: '0.78.0' } });
    const { problems } = checkPins(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/different versions: \. 0\.79\.0, client 0\.78\.0/);
    expect(main([dir], quiet)).toBe(1);
  });
  it('catches a stale lockfile and a stale install', () => {
    const lock = checkPins(app({ '.': { pin: '0.79.0', locked: '0.78.0' } })).problems;
    expect(lock[0]).toMatch(/package-lock\.json has 0\.78\.0/);
    const inst = checkPins(app({ client: { pin: '0.79.0', installed: '0.78.0' } })).problems;
    expect(inst[0]).toMatch(/client: pinned 0\.79\.0 but 0\.78\.0 is installed/);
  });
  it('catches a CLAUDE.md that names another version', () => {
    const { problems } = checkPins(app({ '.': { pin: '0.79.0' } }, 'v0.78.0'));
    expect(problems).toEqual(['CLAUDE.md says blocks: v0.78.0 but the app pins 0.79.0']);
  });
  it('ignores CLAUDE.md values that are not versions, and skips what is not installed', () => {
    expect(checkPins(app({ '.': { pin: '0.79.0' } }, 'is blocks')).problems).toEqual([]);
  });
  it('says so when no package.json names Blocks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pins-')); made.push(dir);
    expect(checkPins(dir).folders).toEqual([]);
    expect(main([dir], quiet)).toBe(0);
  });
});
