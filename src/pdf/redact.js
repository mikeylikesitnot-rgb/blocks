/* Pending deletes and redactions (PH-226). Each is a mark on its page, so Undo covers it until
   download; the PDF writer (ops.js) hands its rects to the content engine (content.js), which takes
   the content out of the file.
     { type: 'remove', mode: 'delete'|'redact', scope: 'text'|'box'|'image', rects: [{ x, y, w, h }],
       box, text, rot: 0 }
   scope text: the selected words (glyphs whose middle is inside go; shapes and images wholly
   inside go; images partly inside get those pixels painted). box: everything inside, shapes partly
   inside are clipped. image: only images wholly inside (Delete on a picked image).
   Redact also draws a solid black box over each rect; delete leaves the gap empty. */
import { StandardFontEmbedder } from 'pdf-lib';
import { editStrips, fitSize, newMarkId, standardFontName, unsupportedChars } from './marks.js';
import { charsOf, lineBand } from './select.js';

const union = (rects) => {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
};

/** A delete or redact mark over `rects` (PDF points). */
export function removalMark(mode, scope, rects, text = '') {
  const list = rects.filter((r) => r && r.w > 0 && r.h > 0).map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }));
  if (!list.length) return null;
  return { id: newMarkId(), type: 'remove', mode: mode === 'redact' ? 'redact' : 'delete', scope, rects: list, box: union(list), text, rot: 0 };
}

export const isRemoval = (m) => m?.type === 'remove';

/** The engine's input for a page: every rect of its removal marks with its fill and scope. */
export function removalRects(marks) {
  return (marks || []).filter(isRemoval).flatMap((m) => m.rects.map((r) => ({ ...r, scope: m.scope, fill: m.mode === 'redact' ? 'black' : 'white' })));
}

/**
 * The engine's input for a page's edited lines (Edit text): the old line goes out of the file and the new words are
 * drawn in its place. scope line: only letters sitting on the line's baseline between its ends, so the next line is safe
 * however tight the spacing; the box is what a cover, a scan's pixels or the image fallback paint over.
 */
export function editRects(marks) {
  return (marks || []).filter((m) => m?.type === 'edit' && m.box && m.base).map((m) => ({
    ...m.box, scope: 'line', fill: 'white', strips: editStrips(m),
    line: { x: m.base[0], y: m.base[1], w: Math.max(0, m.box.w - 2), size: m.size, slope: m.slope || 0, text: m.orig || '' },
  }));
}

const inside = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const textRects = (marks) => removalRects(marks).filter((r) => r.scope !== 'image');

/**
 * Lines with the removed letters taken out (the Select tool, Search, Export, Find & replace
 * see what the download will hold). A line losing every letter goes; the rest keep their places.
 */
export function cutLines(lines, marks) {
  const rects = textRects(marks);
  if (!rects.length) return lines;
  const out = [];
  for (const l of lines) {
    const cs = charsOf(l);
    const b = lineBand(l);
    const cy = (b.top + b.bottom) / 2;
    const kept = cs.filter((c) => !rects.some((r) => inside(r, (c.x0 + c.x1) / 2, cy)));
    if (kept.length === cs.length) { out.push(l); continue; }
    while (kept.length && /\s/.test(kept[0].ch)) kept.shift();
    while (kept.length && /\s/.test(kept[kept.length - 1].ch)) kept.pop();
    if (!kept.length) continue;
    out.push({ ...l, chars: kept, text: kept.map((c) => c.ch).join(''), x: kept[0].x0, w: kept[kept.length - 1].x1 - kept[0].x0 });
  }
  return out;
}

/** OCR words (hidden text layer) without any word touching a removal: { text, x0, y0, x1, y1, size }. */
export function cutWords(words, marks) {
  const rects = removalRects(marks);
  if (!rects.length || !words?.length) return words;
  return words.filter((w) => {
    const x0 = Math.min(w.x0, w.x1);
    const x1 = Math.max(w.x0, w.x1);
    const y0 = Math.min(w.y0, w.y1) - 0.25 * w.size;
    const y1 = Math.max(w.y0, w.y1) + 0.85 * w.size;
    return !rects.some((r) => x0 < r.x + r.w && x1 > r.x && y0 < r.y + r.h && y1 > r.y);
  });
}

/** OCR words without the ones an edited line replaces (its new words are real text on the page). */
export function cutEditedWords(words, marks) {
  const lines = editRects(marks).map((r) => r.line);
  if (!lines.length || !words?.length) return words;
  return words.filter((w) => {
    const mid = (w.x0 + w.x1) / 2;
    const y = (w.y0 + w.y1) / 2;
    return !lines.some((l) => mid >= l.x && mid <= l.x + l.w && Math.abs(y - (l.y + (mid - l.x) * l.slope)) < 0.5 * l.size);
  });
}

/** An edited line's new words as they are drawn: { size, width(text) }, in the PDF's own font measurements. */
function editMeasure(mark) {
  const font = StandardFontEmbedder.for(standardFontName(mark.family, mark.bold, mark.italic));
  const drawn = (text) => { const bad = unsupportedChars(text); return [...text].map((ch) => (bad.includes(ch) ? '?' : ch)).join(''); };
  const width1 = (text) => font.widthOfTextAtSize(drawn(text), 1);
  const { size } = fitSize(width1(mark.text), mark.size, mark.maxW || Infinity);
  return { size, width: (text) => width1(text) * size };
}

/**
 * The parts of an edited line's new words that stay when the page also has deletions or redactions: [{ text, dx }], dx
 * from the line's start. A redaction always applies; a deletion only when it was made after the edit (one made before
 * took the old words). A letter goes by the engine's rule: its middle is covered, or a good part of it. The PDF writer,
 * the exports and Smart Tools all use this, so they agree on what is left.
 */
export function keptEdit(mark, marks) {
  const text = String(mark.text || '');
  const at = (marks || []).indexOf(mark);
  const rects = (marks || []).filter((m, i) => isRemoval(m) && m.scope !== 'image' && (m.mode === 'redact' || i > at)).flatMap((m) => m.rects);
  const full = [{ text, dx: 0 }];
  if (!rects.length || !text) return full;
  const { size, width } = editMeasure(mark);
  const out = [];
  let run = null;
  let cut = false;
  let before = '';
  for (const ch of text) {
    const x0 = width(before);
    before += ch;
    const x1 = width(before);
    const base = mark.base[1] + (mark.slope || 0) * x0;
    const g = { x: mark.base[0] + x0, y: base - 0.22 * size, w: x1 - x0, h: 0.95 * size };
    const hit = rects.some((r) => {
      if (inside(r, g.x + g.w / 2, g.y + g.h / 2)) return true;
      const ix = Math.min(g.x + g.w, r.x + r.w) - Math.max(g.x, r.x);
      const iy = Math.min(g.y + g.h, r.y + r.h) - Math.max(g.y, r.y);
      return ix > 0 && iy > 0 && ix * iy >= 0.35 * g.w * g.h;
    });
    if (hit) { cut = true; run = null; } else if (run) run.text += ch; else { run = { text: ch, dx: x0 }; out.push(run); }
  }
  return cut ? out.filter((r) => r.text.trim()) : full;
}

/** How many deletions and redactions are waiting, for the Download note. */
export function removalCounts(pages) {
  let redactions = 0;
  let deletions = 0;
  for (const p of pages) for (const m of p.marks || []) if (isRemoval(m)) { if (m.mode === 'redact') redactions += 1; else deletions += 1; }
  return { redactions, deletions };
}

/** "2 redactions and 1 deletion will be permanent", or '' when none are waiting. */
export function permanentNote({ redactions, deletions }) {
  const part = (n, word) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '');
  const parts = [part(redactions, 'redaction'), part(deletions, 'deletion')].filter(Boolean);
  return parts.length ? `${parts.join(' and ')} will be permanent` : '';
}

/** "page 3" / "pages 2 and 5" / "pages 1, 4 and 6". */
export function pageList(numbers) {
  const n = [...numbers];
  if (n.length === 1) return `page ${n[0]}`;
  return `pages ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}
