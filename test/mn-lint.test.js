// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { cloneFinding, compareToBaseline, countByFileAndRule, globToRegExp, lowerBaseline, renameOldRules, scanSource } from '../lint/baseline.js';

const root = join(import.meta.dirname, '..');
const DISABLE = ['eslint', 'disable-next-line'].join('-');
const EMPTY_CATCH = ['.catch(', '() => {})'].join('');
const DROP_CATCH = ['.catch(', '(_e) => undefined)'].join('');
const COMMENT_CATCH = ['catch (e) {', ' /* ok */ }'].join('');

const codesOf = (source) => scanSource('a.ts', source).map((f) => f.code);

describe('source scan', () => {
  it('finds disable comments, dropped promise errors and comment-only catches', () => {
    expect(codesOf(`// ${DISABLE} no-explicit-any\n`)).toEqual(['mn(disable-comment)']);
    expect(codesOf(`load()${EMPTY_CATCH};\nload()${DROP_CATCH};\n`)).toEqual(['mn(empty-promise-catch)', 'mn(empty-promise-catch)']);
    expect(codesOf(`try { a(); } catch {\n  // fine\n}\ntry { b(); } ${COMMENT_CATCH}\n`)).toEqual([
      'mn(comment-only-catch)',
      'mn(comment-only-catch)',
    ]);
  });

  it('leaves real handling alone and gives the line', () => {
    expect(codesOf('load().catch((e) => show(e));\ntry { a(); } catch (e) {\n  // retry once\n  a();\n}\n')).toEqual([]);
    expect(scanSource('a.ts', `x;\ny;\nload()${EMPTY_CATCH};\n`)[0].line).toBe(3);
  });
});

describe('ignore globs', () => {
  it('match at any depth, the way oxlint and jscpd read them', () => {
    const dist = globToRegExp('**/dist/**');
    for (const path of ['dist/a.js', 'extension/dist/assets/sorter.js', 'a/b/dist/c/d/e.js']) expect(dist.test(path)).toBe(true);
    for (const path of ['distance.js', 'src/redist/a.js']) expect(dist.test(path)).toBe(false);
    expect(globToRegExp('hub/**').test('hub/x/y.ts')).toBe(true);
    expect(globToRegExp('hub/**').test('server/hub/y.ts')).toBe(false);
    expect(globToRegExp('**/*.d.ts').test('types/src/a/b.d.ts')).toBe(true);
    expect(globToRegExp('src/*.js').test('src/a/b.js')).toBe(false);
  });
});

describe('baseline', () => {
  const known = { 'a.ts': { 'typescript(no-explicit-any)': 2 } };

  it('counts, compares and only ever lowers', () => {
    expect(countByFileAndRule([{ code: 'x', filename: 'a.ts' }, { code: 'x', filename: 'a.ts' }])).toEqual({ 'a.ts': { x: 2 } });
    expect(compareToBaseline(known, known)).toEqual({ added: [], fixed: [] });
    expect(compareToBaseline(known, { 'a.ts': { 'typescript(no-explicit-any)': 3 } }).added).toHaveLength(1);
    expect(compareToBaseline(known, {}).fixed).toHaveLength(1);
    expect(lowerBaseline(known, { 'a.ts': { 'typescript(no-explicit-any)': 1 }, 'z.ts': { 'eslint(no-empty)': 4 } })).toEqual({
      'a.ts': { 'typescript(no-explicit-any)': 1 },
    });
  });

  it('keys a copied block by its pair of files, in either order, with / paths', () => {
    const forward = cloneFinding({ name: 'b.ts', start: 5 }, { name: 'server\\a.ts', start: 9 });
    expect(forward).toEqual(cloneFinding({ name: 'server/a.ts', start: 9 }, { name: 'b.ts', start: 5 }));
    expect(forward).toMatchObject({ code: 'jscpd(copy of server/a.ts)', filename: 'b.ts', line: 5 });
  });

  it('reads an older baseline with hub(...) names', () => {
    expect(renameOldRules({ 'a.ts': { 'hub(disable-comment)': 1, 'eslint(no-empty)': 2 } })).toEqual({
      'a.ts': { 'mn(disable-comment)': 1, 'eslint(no-empty)': 2 },
    });
  });
});

describe('mn-lint, end to end', () => {
  let dir = '';
  const block = Array.from({ length: 30 }, (_, i) => `export const value${i} = (input: number): number => input * ${i} + ${i * 7};`).join('\n');

  const run = (...args) => spawnSync('node', [join(root, 'lint/mn-lint.js'), ...args], { cwd: dir, encoding: 'utf8' });
  const write = (file, source) => {
    writeFileSync(join(dir, file), source);
    execFileSync('git', ['add', file], { cwd: dir });
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mn-lint-'));
    execFileSync('git', ['init', '-q'], { cwd: dir });
    mkdirSync(join(dir, 'node_modules'));
    symlinkSync(join(root, 'node_modules/.bin'), join(dir, 'node_modules/.bin'));
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
    write('one.ts', `${block}\n`);
    expect(run('--seed').status).toBe(0);
  });

  afterEach(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it('passes the code as recorded', () => {
    expect(run().status).toBe(0);
  });

  it('fails on a new any, ts-ignore and empty catch, naming file and line', () => {
    write('bad.ts', 'export const f = (x: any) => x;\n// @ts-ignore\nexport const n: number = 1;\ntry { f(1); } catch {}\n');
    const result = run();
    expect(result.status).toBe(1);
    for (const line of ['bad.ts:1', 'bad.ts:2', 'bad.ts:4']) expect(result.stderr).toContain(line);
  });

  it('fails on a disable comment, a dropped promise error and a copied block', () => {
    write('hidden.ts', `// ${DISABLE} typescript/no-explicit-any\nexport const f = (x: any) => x;\nPromise.resolve()${EMPTY_CATCH};\n`);
    write('two.ts', `${block}\n`);
    const result = run();
    expect(result.status).toBe(1);
    for (const code of ['mn(disable-comment)', 'mn(empty-promise-catch)', 'jscpd(copy of two.ts)']) expect(result.stderr).toContain(code);
  });

  it('skips the folders in package.json mn-lint.ignore', () => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ 'mn-lint': { ignore: ['vendor/**'] } }));
    mkdirSync(join(dir, 'vendor'));
    write('vendor/x.ts', `export const f = (x: any) => x;\nPromise.resolve()${EMPTY_CATCH};\n`);
    expect(run().status).toBe(0);
  });

  it('asks for a prune after a fix, and prune makes it pass', () => {
    write('bad.ts', 'export const f = (x: any) => x;\n');
    rmSync(join(dir, 'lint-baseline.json'));
    expect(run('--seed').status).toBe(0);
    write('bad.ts', 'export const f = (x: unknown) => x;\n');
    expect(run().stderr).toContain('mn-lint --prune');
    expect(run('--prune').status).toBe(0);
    expect(run().status).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'lint-baseline.json'), 'utf8'))).not.toHaveProperty('bad.ts');
  });
});
