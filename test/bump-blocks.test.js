import { describe, expect, it } from 'vitest';
import { installEnv, notesBetween, parseVersion, setClaudeBlocks, spliceLock } from '../ops/bump-blocks.mjs';

describe('bump-blocks', () => {
  it('lets npm 12 install the git dependency, keeping a value already set', () => {
    expect(installEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin', npm_config_allow_git: 'all' });
    expect(installEnv({ npm_config_allow_git: 'root' }).npm_config_allow_git).toBe('root');
    expect(installEnv({ NPM_CONFIG_ALLOW_GIT: 'none' })).toEqual({ NPM_CONFIG_ALLOW_GIT: 'none' });
  });
  it('reads versions from tags and git specs', () => {
    expect(parseVersion('github:mikeylikesitnot-rgb/blocks#v0.57.1')).toEqual([0, 57, 1]);
    expect(parseVersion('v0.78.0')).toEqual([0, 78, 0]);
    expect(parseVersion('nope')).toBeNull();
  });
  it('sets the CLAUDE.md blocks line, keeping its v and its note', () => {
    expect(setClaudeBlocks('```\nblocks:     v0.76.0\nbranch: main\n```', 'v0.79.0')).toBe('```\nblocks:     v0.79.0\nbranch: main\n```');
    expect(setClaudeBlocks('blocks:       0.57.0  (tab titles: usePageTitle)', 'v0.79.0')).toBe('blocks:       0.79.0  (tab titles: usePageTitle)');
    expect(setClaudeBlocks('- blocks: v0.1.0', '0.2.0')).toBe('- blocks: v0.2.0');
  });
  it('picks the release notes after the old version up to the new one', () => {
    const readme = 'intro\n\n**v0.76.0 A.** one\n\n**v0.77.0 B.** two\nmore\n\n**v0.78.0 C.** three\n\n## Work on the kit';
    expect(notesBetween(readme, 'github:x#v0.76.0', 'v0.78.0')).toEqual(['**v0.77.0 B.** two\nmore', '**v0.78.0 C.** three']);
    expect(notesBetween(readme, 'v0.78.0', 'v0.78.0')).toEqual([]);
  });
  it('keeps the old lockfile except the Blocks lines', () => {
    const entry = (v, peers) => ({ version: v, resolved: `git+ssh://x#${v}`, peerDependencies: peers });
    const oldLock = { lockfileVersion: 3, packages: { '': { dependencies: { '@mn/blocks': 'github:x#v1.0.0' } }, 'node_modules/@mn/blocks': entry('1.0.0', { a: '^1' }), 'node_modules/sharp': { libc: ['glibc'] } } };
    const newLock = { lockfileVersion: 3, packages: { '': { dependencies: { '@mn/blocks': 'github:x#v1.1.0' } }, 'node_modules/@mn/blocks': entry('1.1.0', { a: '^1' }), 'node_modules/sharp': {} } };
    const out = spliceLock(oldLock, newLock);
    expect(out.packages['node_modules/@mn/blocks'].version).toBe('1.1.0');
    expect(out.packages[''].dependencies['@mn/blocks']).toBe('github:x#v1.1.0');
    expect(out.packages['node_modules/sharp']).toEqual({ libc: ['glibc'] });
    expect(oldLock.packages['node_modules/@mn/blocks'].version).toBe('1.0.0');
    newLock.packages['node_modules/@mn/blocks'].peerDependencies = { a: '^2' };
    expect(spliceLock(oldLock, newLock)).toBeNull();
  });
});
