/* Layers (optional content groups). Which layers a PDF hides is set once for the whole document, and copying its pages
   into a new file leaves that behind: a hidden layer would show in the download. These two carry the setting over. */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream } from 'pdf-lib';

const N = (s) => PDFName.of(s);
const TAG = N('MkLayer'); // on each layer while its page is copied, so the copy can be matched to it; never saved
const array = (ctx, v) => { const a = ctx.lookup(v); return a instanceof PDFArray ? a.asArray() : []; };
const dict = (ctx, v) => { const d = ctx.lookup(v); return d instanceof PDFDict ? d : null; };
const properties = (doc) => dict(doc.context, doc.catalog.get(N('OCProperties')));

/** Before pages are copied out of `docs` (Map src -> document): number every layer. Returns what keepLayers needs. */
export function tagLayers(docs) {
  const layers = [];
  const seen = new Set();
  for (const doc of docs.values()) {
    const props = properties(doc);
    if (!props) continue;
    for (const ref of array(doc.context, props.get(N('OCGs')))) {
      const group = ref instanceof PDFRef ? dict(doc.context, ref) : null;
      if (!group || seen.has(group)) continue;
      seen.add(group);
      group.set(TAG, PDFNumber.of(layers.length));
      layers.push({ doc, ref });
    }
  }
  return layers;
}

/** After the copying: give `out` the layers its pages use, each shown, hidden, locked and listed as it was in its file. */
export function keepLayers(out, docs, layers) {
  if (!layers.length) return;
  const ctx = out.context;
  const copies = new Map(); // `${ref}` in a source -> its copies here (a page used twice has two)
  const perDoc = new Map([...docs.values()].map((d) => [d, new Map()]));
  for (const [ref, object] of ctx.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict) || !object.has(TAG)) continue;
    const tag = object.get(TAG);
    const from = tag instanceof PDFNumber ? layers[tag.asNumber()] : null;
    object.delete(TAG);
    if (!from) continue;
    const key = from.ref.toString();
    const mine = perDoc.get(from.doc);
    mine.set(key, [...(mine.get(key) || []), ref]);
    copies.set(ref.toString(), ref);
  }
  for (const { doc, ref } of layers) dict(doc.context, ref).delete(TAG);
  if (!copies.size) return;
  let D;
  // Settings too damaged to read must not stop the save, nor show what may have been hidden: then every layer is off.
  try { D = settings(perDoc); } catch { D = { BaseState: 'OFF' }; }
  out.catalog.set(N('OCProperties'), ctx.register(ctx.obj({ OCGs: [...copies.values()], D })));
}

/** The /D dictionary for the joined file. `perDoc`: Map source document -> its layers' Map(`${ref}` -> copies). */
function settings(perDoc) {
  const lists = { ON: [], OFF: [], Order: [], RBGroups: [], Locked: [], AS: [] };
  let listMode = null;
  for (const [doc, mine] of perDoc) {
    if (!mine.size) continue;
    const src = doc.context;
    const props = properties(doc);
    const config = dict(src, props.get(N('D')));
    const at = (key) => array(src, config?.get(N(key)));
    const mapped = (refs) => refs.flatMap((r) => (r instanceof PDFRef ? mine.get(r.toString()) || [] : []));
    // Files can disagree on whether layers start on or off, so every hidden one is named instead.
    const on = new Set(at('ON').map(String));
    const off = new Set(at('OFF').map(String));
    const startsOff = src.lookup(config?.get(N('BaseState'))) === N('OFF');
    for (const [key, refs] of mine) (off.has(key) || (startsOff && !on.has(key)) ? lists.OFF : lists.ON).push(...refs);
    lists.Locked.push(...mapped(at('Locked')));
    for (const group of at('RBGroups')) { const g = mapped(array(src, group)); if (g.length) lists.RBGroups.push(g); }
    // The layer list: names, and lists inside lists. Layers no kept page uses are left out, and headings with nothing under them.
    const seen = new Set();
    const order = (items) => {
      const list = [];
      for (const item of items) {
        if (item instanceof PDFRef && !(src.lookup(item) instanceof PDFArray)) { list.push(...mapped([item])); continue; }
        const inner = src.lookup(item);
        if (inner instanceof PDFArray) {
          if (seen.has(inner)) continue;
          seen.add(inner);
          const sub = order(inner.asArray());
          if (sub.some((v) => v instanceof PDFRef || Array.isArray(v))) list.push(sub);
        } else if (inner) list.push(inner.clone());
      }
      return list;
    };
    lists.Order.push(...order(at('Order')));
    for (const v of at('AS')) {
      const rule = dict(src, v);
      const groups = rule ? mapped(array(src, rule.get(N('OCGs')))) : [];
      if (groups.length) lists.AS.push({ Event: src.lookup(rule.get(N('Event'))) || 'View', Category: array(src, rule.get(N('Category'))).map((c) => src.lookup(c)), OCGs: groups });
    }
    listMode ||= src.lookup(config?.get(N('ListMode')));
  }
  const D = { BaseState: 'ON' };
  for (const [key, list] of Object.entries(lists)) if (list.length) D[key] = list;
  if (listMode instanceof PDFName) D.ListMode = listMode;
  return D;
}

/** Before a form is locked (drawn into its page): a field in a layer takes the layer along, or a hidden one would show. */
export function fieldsInLayers(doc) {
  const ctx = doc.context;
  for (const page of doc.getPages()) {
    for (const ref of array(ctx, page.node.get(N('Annots')))) {
      const field = dict(ctx, ref);
      const group = field?.get(N('OC'));
      if (!group || ctx.lookup(field.get(N('Subtype'))) !== N('Widget')) continue;
      const looks = dict(ctx, field.get(N('AP')));
      const normal = looks && ctx.lookup(looks.get(N('N')));
      const all = normal instanceof PDFStream ? [normal] : normal instanceof PDFDict ? normal.values().map((v) => ctx.lookup(v)) : [];
      for (const look of all) if (look instanceof PDFStream) look.dict.set(N('OC'), group);
    }
  }
}
