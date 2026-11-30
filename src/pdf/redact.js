/* Pending deletes and redactions (PH-226). Each is a mark on its page, so Undo covers it until
   download; the PDF writer (ops.js) hands its rects to the content engine (content.js), which takes
   the content out of the file.
     { type: 'remove', mode: 'delete'|'redact', scope: 'text'|'box'|'image', rects: [{ x, y, w, h }],
       box, text, rot: 0 }
   scope text: the selected words (glyphs whose middle is inside go; shapes and images wholly
   inside go; images partly inside get those pixels painted). box: everything inside, shapes partly
   inside are clipped. image: only images wholly inside (Delete on a picked image).
   Redact also draws a solid black box over each rect; delete leaves the gap empty. */
import { newMarkId } from './marks.js';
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
