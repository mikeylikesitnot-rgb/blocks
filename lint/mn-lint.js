#!/usr/bin/env node
// Why each check and the baseline: docs/decisions/lint.md
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  cloneFinding,
  compareToBaseline,
  countByFileAndRule,
  lowerBaseline,
  normalizePath,
  renameOldRules,
  scanSource,
  sortCounts,
} from './baseline.js';

const BASELINE_PATH = 'lint-baseline.json';
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const ALWAYS_SKIPPED = ['**/dist/**', '**/node_modules/**', '**/*.d.ts', '**/*.min.js', '.claude/**', 'types/**'];
const RULES = ['typescript/no-explicit-any', 'typescript/ban-ts-comment', 'eslint/no-empty'];

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const settings = () => {
  const own = existsSync('package.json') ? (readJson('package.json')['mn-lint'] ?? {}) : {};
  return { ignore: [...ALWAYS_SKIPPED, ...(own.ignore ?? [])] };
};

const bin = (name) => {
  const path = join('node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
  if (!existsSync(path)) throw new Error(`mn-lint needs ${name}: npm install -D oxlint jscpd`);
  return path;
};

const stdoutOf = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' });
  } catch (error) {
    if (!error.stdout) throw error;
    return error.stdout;
  }
};

const globToRegExp = (glob) =>
  new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(.*/)?').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*')}$`);

const oxlintFindings = ({ ignore }) => {
  const args = existsSync('.oxlintrc.json')
    ? ['-f', 'json', '.']
    : ['-A', 'all', ...RULES.flatMap((rule) => ['-D', rule]), ...ignore.flatMap((glob) => ['--ignore-pattern', glob]), '-f', 'json', '.'];
  return JSON.parse(stdoutOf(bin('oxlint'), args)).diagnostics.map((d) => ({
    code: d.code,
    filename: normalizePath(d.filename),
    line: d.labels[0]?.span.line ?? 0,
    message: d.message,
  }));
};

const cloneFindings = ({ ignore }) => {
  const output = mkdtempSync(join(tmpdir(), 'jscpd-'));
  try {
    const args = existsSync('.jscpd.json')
      ? ['--output', output, '--reporters', 'json', '--silent', '.']
      : ['--format', 'typescript,tsx,javascript,jsx', '--min-lines', '10', '--min-tokens', '70', '--ignore', ignore.join(','), '--reporters', 'json', '--silent', '--output', output, '.'];
    execFileSync(bin('jscpd'), args, { stdio: 'ignore', shell: process.platform === 'win32' });
    return readJson(join(output, 'jscpd-report.json')).duplicates.map(({ firstFile, secondFile }) => cloneFinding(firstFile, secondFile));
  } finally {
    rmSync(output, { force: true, recursive: true });
  }
};

const sourceFindings = ({ ignore }) => {
  const skipped = ignore.map(globToRegExp);
  return stdoutOf('git', ['ls-files', '--cached', '--others', '--exclude-standard'])
    .split('\n')
    .filter((file) => SOURCE_FILE.test(file) && !skipped.some((re) => re.test(file)) && existsSync(file))
    .flatMap((file) => scanSource(file, readFileSync(file, 'utf8')));
};

const readBaseline = () => (existsSync(BASELINE_PATH) ? renameOldRules(readJson(BASELINE_PATH)) : {});
const writeBaseline = (counts) => writeFileSync(BASELINE_PATH, `${JSON.stringify(counts, null, 2)}\n`);

const options = settings();
const findings = [...oxlintFindings(options), ...cloneFindings(options), ...sourceFindings(options)];
const current = countByFileAndRule(findings);

if (process.argv.includes('--seed')) {
  if (existsSync(BASELINE_PATH)) throw new Error(`${BASELINE_PATH} exists; --seed only makes the first one`);
  writeBaseline(sortCounts(current));
  console.log(`mn-lint: ${BASELINE_PATH} recorded with ${findings.length} known problems`);
  process.exit(0);
}

const baseline = readBaseline();

if (process.argv.includes('--prune')) {
  writeBaseline(lowerBaseline(baseline, current));
  console.log(`mn-lint: ${BASELINE_PATH} lowered to what's left`);
  process.exit(0);
}

const { added, fixed } = compareToBaseline(baseline, current);

for (const { file, known, now, rule } of added) {
  console.error(`${file}  ${rule}: ${now} now, ${known} known`);
  for (const finding of findings.filter((f) => f.filename === file && f.code === rule)) {
    console.error(`  ${file}:${finding.line}  ${finding.message}`);
  }
}
if (added.length > 0) {
  console.error(`\nmn-lint: new problems above (a file's known ones are listed with them). Fix the code; don't add to ${BASELINE_PATH}.`);
  process.exit(1);
}

if (fixed.length > 0) {
  for (const { file, known, now, rule } of fixed) console.error(`${file}  ${rule}: ${now} now, ${known} known`);
  console.error(`\nmn-lint: fixed problems above. Run mn-lint --prune and commit ${BASELINE_PATH}, so they can't come back.`);
  process.exit(1);
}

console.log(`mn-lint: no new problems (${findings.length} known, in ${BASELINE_PATH})`);
