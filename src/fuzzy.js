/**
 * Fuzzy match for search-as-you-type lists (the command palette).
 * Each typed word is matched in order: as the start of a word if it can be
 * ("inv rep" → "Inventory report"), else as letters in order with gaps
 * ("ivrp"). Returns null for no match, or { score, ranges } where ranges are
 * [start, end) pieces of `text` to highlight. Higher scores rank first.
 *   fuzzyMatch('inv rep', 'Inventory report') → { score: 61, ranges: [[0, 3], [10, 13]] }
 */
export function fuzzyMatch(query, text) {
  const q = String(query || '').toLowerCase().trim();
  const t = String(text ?? '');
  if (!q) return { score: 0, ranges: [] };
  const low = t.toLowerCase();
  const starts = [];
  for (let i = 0; i < low.length; i++) if (i === 0 || isStart(t, i)) starts.push(i);
  const words = q.split(/\s+/).filter(Boolean);
  const ranges = [];
  let score = 0;
  let pos = 0;
  for (const w of words) {
    // A whole word at a word start: the strongest match.
    const at = starts.find((s) => s >= pos && low.startsWith(w, s));
    if (at != null) {
      ranges.push([at, at + w.length]);
      score += 10 + w.length * 4 + (at === 0 ? 6 : 0);
      pos = at + w.length;
      continue;
    }
    // Anywhere inside a word, in one piece.
    const inner = low.indexOf(w, pos);
    if (inner >= 0 && w.length >= 2) {
      ranges.push([inner, inner + w.length]);
      score += 4 + w.length * 2;
      pos = inner + w.length;
      continue;
    }
    // Letters in order, each preferring a word start before the next plain hit.
    let last = -2;
    for (let k = 0; k < w.length; k++) {
      const ch = w[k];
      const plain = low.indexOf(ch, pos);
      if (plain < 0) return null;
      const start = starts.find((s) => s >= pos && low[s] === ch);
      // Jump to a nearby word start only if the rest of the word still fits after it.
      const jump = start != null && start - plain < 8 && last !== plain - 1 && fits(low, w.slice(k + 1), start + 1);
      const i = jump ? start : plain;
      score += 1 + (i === last + 1 ? 3 : 0) + (i === start ? 4 : 0) - Math.min(3, (i - pos) / 4);
      if (ranges.length && ranges[ranges.length - 1][1] === i) ranges[ranges.length - 1][1] = i + 1;
      else ranges.push([i, i + 1]);
      last = i;
      pos = i + 1;
    }
  }
  // Shorter texts win ties: "Leads" over "Leads archive".
  score -= Math.min(5, t.length / 20);
  return { score: Math.round(score * 10) / 10, ranges };
}

function fits(low, rest, from) {
  let p = from;
  for (const ch of rest) { p = low.indexOf(ch, p); if (p < 0) return false; p += 1; }
  return true;
}

function isStart(t, i) {
  const prev = t[i - 1];
  const ch = t[i];
  if (/[\s\-_/.,:;()[\]&+|>]/.test(prev)) return /\S/.test(ch);
  // camelCase and Title-Case inside a word ("CommandPalette", "iPhone").
  return /[a-z]/.test(prev) && /[A-Z]/.test(ch);
}

/**
 * Best match of `query` over an item's label, then its keywords (which score
 * less and highlight nothing). null when neither matches.
 */
export function fuzzyItem(query, label, keywords) {
  const m = fuzzyMatch(query, label);
  if (m) return m;
  const k = fuzzyMatch(query, Array.isArray(keywords) ? keywords.join(' ') : keywords || '');
  return k ? { score: k.score * 0.6 - 2, ranges: [] } : null;
}
