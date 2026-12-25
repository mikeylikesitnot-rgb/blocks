/* Which pages a pdf-lib document has, matched to the ones pdf.js shows, and copying them without bringing others along. */
import { PDFArray, PDFDict, PDFName, PDFNull, PDFObjectCopier, PDFPage, PDFPageLeaf, PDFPageTree, PDFRef } from 'pdf-lib';

const known = new WeakMap(); // pdf-lib document -> its page list, read once (Split asks for every file it writes)

/**
 * { own, place, slots, refs }: pdf-lib's pages, Map(page ref -> index in them), every place in the file's page tree
 * ({ ref, hole }, a hole being a page pdf-lib can't read and so leaves out), and every object that is a page.
 */
function pageList(doc) {
  if (known.has(doc)) return known.get(doc);
  const { context } = doc;
  const own = doc.getPages();
  const slots = [];
  const refs = new Set();
  const above = new Set();
  const walk = (node) => {
    const kids = context.lookup(node.get(PDFName.of('Kids')));
    if (!(kids instanceof PDFArray) || above.has(node)) return;
    above.add(node);
    for (const kid of kids.asArray()) {
      const ref = kid instanceof PDFRef ? kid : null;
      const page = context.lookup(kid);
      if (ref) refs.add(ref);
      if (page instanceof PDFPageTree || (page instanceof PDFDict && page.has(PDFName.of('Kids')))) walk(page);
      else slots.push({ ref, hole: !(page instanceof PDFDict) });
    }
    above.delete(node);
  };
  walk(doc.catalog.Pages());
  // Pages left behind in the file by an earlier edit are not in the tree, but a link can still point at one.
  for (const [ref, object] of context.enumerateIndirectObjects()) if (object instanceof PDFPageLeaf || object instanceof PDFPageTree) refs.add(ref);
  const list = { own, place: new Map(own.map((page, i) => [page.ref, i])), slots, refs };
  known.set(doc, list);
  return list;
}

/**
 * Where each page is in its pdf-lib document: Map(`${src}:${index}` -> { at, unreadable }). `at` is -1 when pdf-lib
 * doesn't have the page; `unreadable`: pdf.js can't read it either. Pages are found by object number. One pdf.js gives
 * none for (it can't read it, or a damaged page before it in the same branch) goes by its place in the page tree, but
 * only when the tree has as many places as pdf.js has pages. `shownDoc(src)` is the pdf.js document.
 */
export async function locatePages(docs, pages, shownDoc) {
  const found = new Map();
  for (const { src, index } of pages) {
    const key = `${src}:${index}`;
    if (found.has(key)) continue;
    const shown = shownDoc?.(src);
    if (!shown) { found.set(key, { at: index }); continue; }
    const { own, place, slots } = pageList(docs.get(src));
    let ref = null;
    let failed = false;
    try {
      const r = (await shown.getPage(index + 1)).ref;
      if (r) ref = PDFRef.of(r.num, r.gen);
    } catch (err) {
      if (/destroyed/i.test(err?.message)) throw err; // the document was closed: that says nothing about the page
      failed = true;
    }
    if (!ref) {
      const slot = slots.length === shown.numPages ? slots[index] : null;
      ref = slot?.ref;
      failed ||= !!slot?.hole;
    }
    // A page listed twice in the file is one object: keep to the place that was asked for.
    const at = ref && own[index]?.ref === ref ? index : place.get(ref) ?? -1;
    found.set(key, { at, unreadable: at < 0 && failed });
  }
  return found;
}

/** What a copier has copied so far, where every page counts as copied: to its page in the new file, or to nothing. */
class Copied extends Map {
  constructor(pages, kept) { super(); this.pages = pages; this.kept = kept; }
  has(key) { return super.has(key) || !!this.pages?.has(key); }
  get(key) { return super.has(key) ? super.get(key) : this.pages?.has(key) ? this.kept.get(key) || PDFNull : undefined; }
}

/**
 * pdf-lib's copyPages, but a link to another page doesn't bring that page along. With copyPages the file got a hidden
 * second copy of every page linked to, with the text that was redacted from it, or of a page left out altogether.
 * `kept` (Map: page ref in `doc` -> its ref in `out`) is shared by the calls for one document: links between pages
 * that are both saved lead to the saved page, the others nowhere.
 */
export async function copyPagesAlone(out, doc, indices, kept) {
  await doc.flush();
  const { own, refs } = pageList(doc);
  const mine = new Map(kept);
  const targets = indices.map((index) => {
    const ref = out.context.nextRef();
    mine.set(own[index].ref, ref);
    if (!kept.has(own[index].ref)) kept.set(own[index].ref, ref);
    return ref;
  });
  const copier = PDFObjectCopier.for(doc.context, out.context);
  copier.traversedObjects = new Copied(refs, mine);
  return indices.map((index, i) => {
    const node = copier.copy(own[index].node);
    out.context.assign(targets[i], node);
    return PDFPage.of(node, targets[i], out);
  });
}
