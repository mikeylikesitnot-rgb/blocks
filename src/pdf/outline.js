/* A PDF's bookmarks (its outline), flattened for a list: [{ title, depth, index }], where index is the
   0-based page in the source file, or null when the bookmark points nowhere usable (a link, a bad dest).
   `doc` is a pdf.js document (getOutline, getDestination, getPageIndex). */
export const OUTLINE_MAX = 2000;

export async function outlineItems(doc) {
  const outline = await doc.getOutline();
  if (!outline?.length) return [];
  const out = [];
  const walk = async (items, depth) => {
    for (const it of items) {
      if (out.length >= OUTLINE_MAX) return;
      let index = null;
      try {
        let dest = it.dest;
        if (typeof dest === 'string') dest = await doc.getDestination(dest);
        const target = Array.isArray(dest) ? dest[0] : null;
        if (typeof target === 'number') index = target;
        else if (target && typeof target === 'object') index = await doc.getPageIndex(target);
      } catch { index = null; }
      out.push({ title: String(it.title || '').replace(/\s+/g, ' ').trim() || 'Untitled', depth, index });
      if (it.items?.length) await walk(it.items, depth + 1);
    }
  };
  await walk(outline, 0);
  return out;
}
