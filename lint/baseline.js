/** @typedef {Record<string, Record<string, number>>} LintCounts */
/** @typedef {{ code: string, filename: string, line: number, message: string }} Finding */
/** @typedef {{ file: string, rule: string, known: number, now: number }} LintChange */

const SOURCE_PATTERNS = [
  {
    code: 'mn(disable-comment)',
    message: 'A lint disable comment turns the check off. Fix the code instead.',
    pattern: /(?:eslint|oxlint)-disable/g,
  },
  {
    code: 'mn(empty-promise-catch)',
    message: '`.catch` that drops the error. Handle it, let it reject, or use ignoreIfGone from @mn/blocks/ignore for cleanup.',
    pattern: /\.catch\(\s*(?:\(\s*\w*\s*\)|\w+)\s*=>\s*(?:\{\s*\}|undefined|null|void 0)\s*\)/g,
  },
  {
    code: 'mn(comment-only-catch)',
    message: 'A catch with only a comment still hides the error.',
    pattern: /catch\s*(?:\([^)]*\))?\s*\{\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)+\}/g,
  },
];

const lineOf = (source, index) => source.slice(0, index).split('\n').length;

/** @returns {Finding[]} */
export const scanSource = (filename, source) =>
  SOURCE_PATTERNS.flatMap(({ code, message, pattern }) =>
    [...source.matchAll(pattern)].map((match) => ({ code, filename, line: lineOf(source, match.index), message })),
  );

export const normalizePath = (path) => path.replaceAll('\\', '/');

/**
 * A copied block, keyed by its pair of files whichever order jscpd gives them.
 * @param {{ name: string, start: number }} first
 * @param {{ name: string, start: number }} second
 * @returns {Finding}
 */
export const cloneFinding = (first, second) => {
  const [a, b] = [first, second].map((file) => ({ ...file, name: normalizePath(file.name) })).sort((x, y) => x.name.localeCompare(y.name));
  return { code: `jscpd(copy of ${b.name})`, filename: a.name, line: a.start, message: `same code as ${b.name}:${b.start}` };
};

/** @returns {LintCounts} */
export const countByFileAndRule = (findings) => {
  /** @type {LintCounts} */
  const counts = {};
  for (const { code, filename } of findings) {
    counts[filename] ??= {};
    counts[filename][code] = (counts[filename][code] ?? 0) + 1;
  }
  return counts;
};

/** @param {LintCounts} counts */
export const sortCounts = (counts) =>
  Object.fromEntries(
    Object.keys(counts)
      .sort()
      .map((file) => [file, Object.fromEntries(Object.keys(counts[file]).sort().map((rule) => [rule, counts[file][rule]]))]),
  );

/**
 * @param {LintCounts} baseline
 * @param {LintCounts} current
 * @returns {{ added: LintChange[], fixed: LintChange[] }}
 */
export const compareToBaseline = (baseline, current) => {
  const added = [];
  const fixed = [];
  for (const file of new Set([...Object.keys(baseline), ...Object.keys(current)])) {
    for (const rule of new Set([...Object.keys(baseline[file] ?? {}), ...Object.keys(current[file] ?? {})])) {
      const known = baseline[file]?.[rule] ?? 0;
      const now = current[file]?.[rule] ?? 0;
      if (now > known) added.push({ file, known, now, rule });
      if (now < known) fixed.push({ file, known, now, rule });
    }
  }
  return { added, fixed };
};

/**
 * Counts lowered to what's left; never raised, never a new file or rule.
 * @param {LintCounts} baseline
 * @param {LintCounts} current
 * @returns {LintCounts}
 */
export const lowerBaseline = (baseline, current) => {
  /** @type {LintCounts} */
  const lowered = {};
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, known] of Object.entries(rules)) {
      const kept = Math.min(known, current[file]?.[rule] ?? 0);
      if (kept === 0) continue;
      lowered[file] ??= {};
      lowered[file][rule] = kept;
    }
  }
  return sortCounts(lowered);
};

/**
 * A baseline written by an older version, with `hub(...)` rule names, read with today's names.
 * @param {LintCounts} baseline
 * @returns {LintCounts}
 */
export const renameOldRules = (baseline) =>
  Object.fromEntries(
    Object.entries(baseline).map(([file, rules]) => [
      file,
      Object.fromEntries(Object.entries(rules).map(([rule, n]) => [rule.replace(/^hub\(/, 'mn('), n])),
    ]),
  );

/**
 * A glob (`**` any folders, `*` within one) as a RegExp over a repo-relative path with / separators.
 * @param {string} glob
 */
export const globToRegExp = (glob) => {
  let pattern = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === '*' && glob[i + 1] === '*' && glob[i + 2] === '/') {
      pattern += '(?:.*/)?';
      i += 2;
    } else if (char === '*' && glob[i + 1] === '*') {
      pattern += '.*';
      i += 1;
    } else if (char === '*') {
      pattern += '[^/]*';
    } else {
      pattern += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${pattern}$`);
};
