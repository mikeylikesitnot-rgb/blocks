/* Writing PDFs with pdf-lib (optional peer). Everything runs where it is
   called (the browser in the workbench, Node in tests); nothing is uploaded.
   `sources` is a Map of source id -> Uint8Array of the original file. */
import {
  BlendMode, LineCapStyle, PDFArray, PDFBool, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFHexString, PDFName,
  PDFObjectCopier, PDFOptionList, PDFRadioGroup, PDFRef, PDFString, PDFTextField, StandardFonts, TextRenderingMode,
  beginText, clip, concatTransformationMatrix, degrees, endPath, endText, popGraphicsState, pushGraphicsState, rectangle, rgb,
  setFillingRgbColor, setFontAndSize, setGraphicsState, setTextMatrix, setTextRenderingMode, showText,
} from 'pdf-lib';
import { zipSync } from 'fflate';
import { baseName, pagesFor } from './model.js';
import { anchorFor, editStrips, fitSize, hexToRgb, standardFontName, unsupportedChars, uprightSize } from './marks.js';
import { closeTags, dropUnreachable, pruneResources, removeFromPage } from './content.js';
import { cutEditedWords, cutWords, editRects, keptEdit, removalRects } from './redact.js';
import { CALLOUT_PAD, LINE_HEIGHT, arrowHead, calloutAnchor, calloutLines } from './shapes.js';
import { fieldsInLayers, keepLayers, tagLayers } from './layers.js';
import { damageFinder } from './damage.js';
import { DATE_FORMATS, cleanName, uniqueName } from './fields.js';
import { stampPlan } from './stamps.js';
import { fitTransform, keptRect } from './pagetools.js';

/**
 * Load each source once per build; pdf-lib documents are not reused across builds.
 * `forms` (Map src -> { fieldName: value }) is written into each source's form first,
 * so the copied pages carry the new values; `lockForms` flattens them into the page.
 */
async function loadSources(sources, pages, { forms, lockForms } = {}) {
  const docs = new Map();
  for (const p of pages) {
    if (docs.has(p.src)) continue;
    const bytes = sources.get(p.src);
    if (!bytes) throw new Error('A page points at a file that is no longer open.');
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    fillForm(doc, forms?.get(p.src), lockForms);
    docs.set(p.src, doc);
  }
  return docs;
}

/**
 * Pick a choice field's option by its export value (what pdf.js reports). pdf-lib's
 * select() matches display text, so when the two differ ("TX" vs "Texas") the
 * value is written straight into the field instead.
 */
function selectChoice(field, value) {
  const opts = field.acroField.getOptions();
  const hit = opts.find((o) => (o.value?.decodeText?.() ?? '') === value);
  const display = hit ? (hit.display ?? hit.value).decodeText() : value;
  if (field.getOptions().includes(display) && display === value) { field.select(value); return; }
  // pdf-lib's setValues() also checks against display text, so set /V (the export value) directly.
  field.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText(value));
}

/** Put values into a document's form fields; unknown or odd fields are skipped. */
export function fillForm(doc, values, lock) {
  const hasForm = !!doc.catalog.getAcroForm();
  if (!hasForm) return;
  const form = doc.getForm();
  let changed = false;
  const undrawable = []; // [field name, characters] Helvetica can't draw
  for (const [name, value] of Object.entries(values || {})) {
    let field;
    try { field = form.getField(name); } catch { continue; }
    try {
      if (field instanceof PDFTextField) {
        const max = field.getMaxLength();
        const text = max ? String(value ?? '').slice(0, max) : String(value ?? '');
        const bad = unsupportedChars(text);
        if (bad) undrawable.push([name, bad]);
        field.setText(text);
      } else if (field instanceof PDFCheckBox) {
        if (value) field.check(); else field.uncheck();
      } else if (field instanceof PDFRadioGroup) {
        if (value) field.select(String(value)); else field.clear();
      } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
        if (value) selectChoice(field, String(value)); else field.clear();
        form.markFieldAsDirty(field.ref);
      } else continue;
      changed = true;
    } catch { /* a value the field refuses (not one of its options): leave it as it was */ }
  }
  if (lock && undrawable.length) {
    const list = undrawable.map(([n, c]) => `“${c}” in ${n}`).join(', ');
    throw new Error(`Lock form can’t draw ${list}. Remove those characters, or download without Lock form.`);
  }
  if (changed) {
    try {
      form.updateFieldAppearances();
    } catch {
      // Some text can't be drawn here: keep the values and ask viewers to draw the fields themselves.
      form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True);
    }
  }
  if (lock) {
    try { form.updateFieldAppearances(); fieldsInLayers(doc); form.flatten({ updateFieldAppearances: false }); } catch { throw new Error('This form could not be locked. Download it without Lock form.'); }
  }
}

/**
 * New PDF from `pages` ({ src, index, rotate, marks }) in that order.
 * Options: `replace` maps a page key to { jpeg, width, height } (Shrink scans);
 * `forms` and `lockForms` as in loadSources.
 * Delete/redact marks (PH-226) and edited lines take content out of the page (content.js). A page the engine
 * can't clean safely is redrawn by `renderPage(page, rects)` -> { jpeg, view: [x0, y0, x1, y1] }
 * (the source page, unturned, with the rects painted over) and becomes that image; without
 * `renderPage` such a page is an error. `codec` lets partly covered JPEGs be painted.
 * A page that draws with something pdf-lib can't read (damage.js) becomes such an image too: copied, that part would be gone.
 * `shownDoc(src)` gives the pdf.js document the pages were picked in: pdf-lib leaves out a page it can't read, so its
 * page 41 can be the document's page 42. With it each page is found by its object number (locatePages); a page only pdf.js
 * can read is saved as an image, and one neither can read as a blank page. Without it, pages go by position.
 * `report` (an object) gets the 1-based output pages that became images, `fallback` and `damaged` for each reason, and
 * `unreadable`: the blank ones.
 * `stamps` (PH-231) is { list, total, file, date, numbers: Map(page key -> 1-based number) }: page numbers, headers and
 * footers, watermarks and Bates numbers drawn into each page. A page counts as its number in the open document
 * (`numbers`), so a printed or extracted part keeps the document's numbering; without `numbers`, its place here.
 */
export async function buildPdf(sources, pages, { replace, forms, lockForms, fieldValues, textLayers, renderPage, codec, report, stamps, shownDoc } = {}) {
  if (!pages.length) throw new Error('There are no pages to save.');
  return assemble(await loadSources(sources, pages, { forms, lockForms }), pages, { replace, textLayers, renderPage, codec, report, fieldValues, lockForms, stamps, shownDoc });
}

/**
 * Where each page is in its pdf-lib document: Map(`${src}:${index}` -> { at, unreadable }). `at` is -1 when pdf-lib
 * doesn't have the page; `unreadable`: pdf.js can't read it either. A page without an object number of its own (or one
 * pdf.js can't read) goes by position only when both count the same pages.
 */
async function locatePages(docs, pages, shownDoc) {
  const found = new Map();
  const places = new Map(); // src -> Map(PDFRef -> place)
  for (const { src, index } of pages) {
    const key = `${src}:${index}`;
    if (found.has(key)) continue;
    const shown = shownDoc?.(src);
    if (!shown) { found.set(key, { at: index }); continue; }
    const own = docs.get(src).getPages();
    if (!places.has(src)) places.set(src, new Map(own.map((page, i) => [page.ref, i])));
    let ref = null;
    let unreadable = false;
    try {
      const r = (await shown.getPage(index + 1)).ref;
      if (r) ref = PDFRef.of(r.num, r.gen);
    } catch (err) {
      if (/destroyed/i.test(err?.message)) throw err; // the document was closed: that says nothing about the page
      unreadable = true;
    }
    if (ref) found.set(key, { at: own[index]?.ref === ref ? index : places.get(src).get(ref) ?? -1 });
    else found.set(key, own.length === shown.numPages ? { at: index } : { at: -1, unreadable });
  }
  return found;
}

/** A page whose content couldn't be cut safely: replace all it draws with the rendered image. */
async function flattenPage(ctx, page, img) {
  const c = ctx.out.context;
  page.node.set(PDFName.of('Resources'), c.obj({}));
  page.node.set(PDFName.of('Contents'), c.obj([]));
  page.node.delete(PDFName.of('Annots'));
  const jpg = await ctx.out.embedJpg(img.jpeg);
  const [x0, y0, x1, y1] = img.view;
  page.drawImage(jpg, { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) });
}

const findersFor = (docs) => new Map([...docs].map(([src, doc]) => [src, damageFinder(doc)]));

/** Write `pages` from already-loaded pdf-lib documents (so Split parses each source once). */
async function assemble(docs, pages, { finders = findersFor(docs), replace, textLayers, renderPage, codec, report, fieldValues, lockForms, stamps, shownDoc } = {}) {
  const out = await PDFDocument.create();
  const ctx = { out, fonts: {}, images: new Map() };
  const stampTotal = stamps?.total || pages.length;
  const itemsFor = stamps?.list?.length ? stampPlan(stamps.list, stampTotal, { file: stamps.file, date: stamps.date }) : null;
  const numberOf = (p, pos) => stamps?.numbers?.get(p.key) ?? pos + 1;
  // Copy each source's pages in one call, so a field with widgets on several pages is copied once.
  const where = await locatePages(docs, pages.filter((p) => !replace?.get(p.key)), shownDoc);
  const copies = new Map(); // `${src}:${place in its document}` -> copied pages not used yet
  const bySrc = new Map();
  for (const p of pages) {
    if (replace?.get(p.key)) continue;
    const { at } = where.get(`${p.src}:${p.index}`);
    if (at < 0) continue;
    if (!bySrc.has(p.src)) bySrc.set(p.src, []);
    bySrc.get(p.src).push(at);
  }
  const layers = tagLayers(docs);
  for (const [src, all] of bySrc) {
    // A page used twice (Duplicate, PH-232) is copied again in a later round, with its own copier: one copier would
    // hand both pages the same annotation objects, so the copy's form fields would be the original's widgets.
    const seen = new Map();
    const rounds = [];
    for (const index of all) {
      const n = seen.get(index) || 0;
      seen.set(index, n + 1);
      (rounds[n] ||= []).push(index);
    }
    for (const indices of rounds) {
      const copied = await out.copyPages(docs.get(src), indices);
      indices.forEach((index, i) => {
        const k = `${src}:${index}`;
        if (!copies.has(k)) copies.set(k, []);
        copies.get(k).push(copied[i]);
      });
    }
  }
  keepLayers(out, docs, layers);
  const fallback = [];
  const damaged = [];
  const unreadable = [];
  const placed = []; // my form fields (PH-230): [{ page, mark }], written once the pages' own fields are listed
  const reshape = []; // crop and resize (PH-232): [{ page, p }], applied once everything is drawn in the page's own space
  const stampAt = []; // stamps go on last, laid out on the page as written: [{ page, n }]
  let removed = false;
  for (const [pos, p] of pages.entries()) {
    const image = replace?.get(p.key);
    if (image) {
      const jpg = await out.embedJpg(image.jpeg);
      const page = out.addPage([image.width, image.height]);
      page.drawImage(jpg, { x: 0, y: 0, width: image.width, height: image.height });
      if (itemsFor) stampAt.push({ page, n: numberOf(p, pos) });
      continue;
    }
    const { at, unreadable: lost } = where.get(`${p.src}:${p.index}`);
    // A page pdf-lib doesn't have starts empty, the size of the one before it, until its image is drawn.
    const before = out.getPageCount() ? out.getPage(out.getPageCount() - 1).getSize() : { width: 612, height: 792 };
    const page = out.addPage(at < 0 ? [before.width, before.height] : copies.get(`${p.src}:${at}`).shift());
    const turn = (base) => page.setRotation(degrees((((base + (p.rotate || 0)) % 360) + 360) % 360));
    if (p.rotate) turn(page.getRotation().angle || 0);
    const rects = [...removalRects(p.marks), ...editRects(p.marks)];
    const painted = () => rects.flatMap((r) => (r.strips ? r.strips.map((s) => ({ ...s, scope: r.scope, fill: r.fill })) : [r]));
    const damage = at < 0 ? 'the page' : finders?.get(p.src)(docs.get(p.src).getPage(at));
    if (lost) unreadable.push(pos + 1);
    else if (damage) {
      if (!renderPage) throw new Error(`Page ${pos + 1} can’t be saved safely here (${damage} can’t be read).`);
      if (rects.length) removed = true;
      for (const key of ['Thumb', 'PieceInfo', 'Metadata', 'SeparationInfo', 'B']) page.node.delete(PDFName.of(key));
      const img = await renderPage(p, painted());
      if (at < 0) {
        const [x0, y0, x1, y1] = img.view;
        page.setMediaBox(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
        turn(img.rotate || 0);
      }
      await flattenPage(ctx, page, img);
      damaged.push(pos + 1);
    } else if (rects.length) {
      removed = true;
      // A thumbnail or app data kept on the page would still show the old content.
      for (const key of ['Thumb', 'PieceInfo', 'Metadata', 'SeparationInfo', 'B']) page.node.delete(PDFName.of(key));
      const done = await removeFromPage(out, page, rects, { codec });
      if (!done.ok) {
        if (!renderPage) throw new Error(`Page ${pos + 1} can’t have content removed safely here (${done.reason}).`);
        await flattenPage(ctx, page, await renderPage(p, painted()));
        fallback.push(pos + 1);
      }
    }
    const layer = cutEditedWords(cutWords(textLayers?.get(`${p.src}:${p.index}`), p.marks), p.marks);
    if (layers.length && (layer?.length || p.marks?.length || itemsFor)) closeTags(out, page);
    // Wrap the page's own drawing in save/restore first: some files (scanners especially) leave a
    // scale or flip in effect at the end of the page, which would move the hidden text and marks.
    if (layer?.length || p.marks?.length) page.translateContent(0, 0);
    if (layer?.length) await drawTextLayer(ctx, page, layer);
    // A signature field signed in the workbench (its signature image names it) is left out: the image is the signature.
    const signed = new Set((p.marks || []).filter((m) => m.type === 'image' && m.fieldId).map((m) => m.fieldId));
    for (const mark of p.marks || []) {
      if (mark.type === 'field') { if (!((mark.kind === 'signature' || mark.kind === 'initials') && signed.has(mark.id))) placed.push({ page, mark }); } else await drawMark(ctx, page, mark, p.marks);
    }
    if (p.crop || p.fit) reshape.push({ page, p });
    if (itemsFor) stampAt.push({ page, n: numberOf(p, pos) });
  }
  keepFormFields(out, docs);
  if (placed.length) await writeFields(ctx, placed, { values: fieldValues, lock: lockForms });
  for (const { page, p } of reshape) reshapePage(ctx, page, p);
  for (const { page, n } of stampAt) await drawStamps(ctx, page, itemsFor, n);
  if (report) Object.assign(report, { fallback, damaged, unreadable });
  if (removed || damaged.length) {
    // The replaced streams, images and fields are still in the file until nothing points at them.
    await out.flush();
    if (removed) for (const page of out.getPages()) pruneResources(out, page);
    dropUnreachable(out);
  }
  // Field appearances are drawn by writeFields (new fields only): the copied fields keep theirs.
  return out.save({ useObjectStreams: true, updateFieldAppearances: false });
}

/**
 * Crop and resize (PH-232), after the page, its marks and fields are drawn in its own space. Crop: the media and crop
 * boxes become the kept part (what lies outside stays in the file, hidden, as with any PDF crop). Resize: the page
 * becomes the new paper, and everything it draws, marks included, is scaled into it, centred, clipped to the kept
 * part; its annotations (notes, links, form fields) are moved and scaled the same way.
 */
export function reshapePage(ctx, page, p) {
  const mb = page.getMediaBox();
  const cb = page.getCropBox();
  const x0 = Math.max(mb.x, cb.x);
  const y0 = Math.max(mb.y, cb.y);
  const x1 = Math.min(mb.x + mb.width, cb.x + cb.width);
  const y1 = Math.min(mb.y + mb.height, cb.y + cb.height);
  const view = x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : [mb.x, mb.y, mb.x + mb.width, mb.y + mb.height];
  const k = keptRect({ view }, p);
  for (const key of ['BleedBox', 'TrimBox', 'ArtBox']) page.node.delete(PDFName.of(key));
  if (!p.fit) {
    page.setMediaBox(k.x, k.y, k.w, k.h);
    page.setCropBox(k.x, k.y, k.w, k.h);
    return;
  }
  const { s, tx, ty } = fitTransform(k, p.fit);
  const c = ctx.out.context;
  page.node.normalize();
  let contents = page.node.Contents();
  if (!(contents instanceof PDFArray)) { contents = c.obj([]); page.node.set(PDFName.of('Contents'), contents); }
  contents.insert(0, c.register(c.contentStream([
    pushGraphicsState(), concatTransformationMatrix(s, 0, 0, s, tx, ty), rectangle(k.x, k.y, k.w, k.h), clip(), endPath(),
  ])));
  contents.push(c.register(c.contentStream([popGraphicsState()])));
  page.setMediaBox(0, 0, p.fit.w, p.fit.h);
  page.setCropBox(0, 0, p.fit.w, p.fit.h);
  const annots = page.node.Annots();
  if (!(annots instanceof PDFArray)) return;
  const move = (arr) => {
    if (!(arr instanceof PDFArray)) return;
    for (let i = 0; i + 1 < arr.size(); i += 2) {
      const x = arr.lookup(i)?.asNumber?.();
      const y = arr.lookup(i + 1)?.asNumber?.();
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      arr.set(i, c.obj(x * s + tx));
      arr.set(i + 1, c.obj(y * s + ty));
    }
  };
  for (let i = 0; i < annots.size(); i += 1) {
    const a = annots.lookup(i);
    if (!(a instanceof PDFDict)) continue;
    const rect = a.lookup(PDFName.of('Rect'));
    if (rect instanceof PDFArray && rect.size() === 4) {
      const n = [0, 1, 2, 3].map((j) => rect.lookup(j)?.asNumber?.() ?? 0);
      a.set(PDFName.of('Rect'), c.obj([n[0] * s + tx, n[1] * s + ty, n[2] * s + tx, n[3] * s + ty]));
    }
    for (const key of ['QuadPoints', 'Vertices', 'L', 'CL']) move(a.lookup(PDFName.of(key)));
    const ink = a.lookup(PDFName.of('InkList'));
    if (ink instanceof PDFArray) for (let j = 0; j < ink.size(); j += 1) move(ink.lookup(j));
  }
}

/** A one-page blank PDF (Insert blank page, PH-232), `w` × `h` points. */
export async function blankPdf(w, h) {
  const d = await PDFDocument.create({ updateMetadata: false });
  d.addPage([w, h]);
  return new Uint8Array(await d.save());
}

/**
 * My form fields (PH-230) as real AcroForm fields: text and date fields are text fields (a date gets Acrobat's
 * AFDate format and keystroke actions, so Acrobat checks and formats it), checkboxes are check boxes, and a signature
 * field is a /Sig field (pdf-lib has no API for one, so its dictionary is written directly) that Acrobat offers to sign.
 * Names stay unique next to the pages' own fields (name_2…). `values` ({ markId: value }) fills them; `lock` flattens
 * them into the page with the rest of the form.
 */
export async function writeFields(ctx, placed, { values = {}, lock = false } = {}) {
  const { out } = ctx;
  const form = out.getForm();
  const c = out.context;
  const taken = new Set();
  let names = [];
  try { names = form.getFields().map((f) => f.getName()); } catch {
    // A form pdf-lib can't wrap: read the top-level names directly.
    const list = form.acroForm.dict.lookup(PDFName.of('Fields'));
    if (list instanceof PDFArray) for (let i = 0; i < list.size(); i += 1) names.push(c.lookup(list.get(i))?.get?.(PDFName.of('T'))?.decodeText?.() || '');
  }
  for (const n of names) {
    const parts = n.split('.');
    parts.forEach((_, i) => taken.add(parts.slice(0, i + 1).join('.')));
  }
  const helv = await font(ctx, StandardFonts.Helvetica);
  const js = (code) => c.obj({ S: 'JavaScript', JS: PDFString.of(code) });
  const undrawable = [];
  let needAppearances = false;
  for (const { page, mark } of placed) {
    const name = uniqueName(cleanName(mark.name) || `${mark.kind}_1`, taken);
    taken.add(name);
    const rot = ((((mark.rot || 0) % 360) + 360) % 360);
    const up = uprightSize(mark.box, rot);
    const anchor = anchorFor(mark.box, rot);
    // pdf-lib turns the widget about (x, y) by `rotate`, with width × height upright: the same anchor marks use.
    const at = { x: anchor.x, y: anchor.y, width: up.w, height: up.h, rotate: degrees(rot) };
    const value = values?.[mark.id];
    if (mark.kind === 'checkbox') {
      const cb = form.createCheckBox(name);
      cb.addToPage(page, { ...at, borderColor: rgb(0, 0, 0), borderWidth: 1, backgroundColor: undefined });
      if (mark.required) cb.enableRequired();
      if (value) cb.check();
      continue;
    }
    if (mark.kind === 'signature' || mark.kind === 'initials') {
      const b = mark.box;
      const ap = c.register(c.formXObject([], { BBox: [0, 0, b.w, b.h] }));
      const sig = c.obj({
        Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFHexString.fromText(name), F: 4,
        Rect: [b.x, b.y, b.x + b.w, b.y + b.h], P: page.ref, MK: { R: rot }, AP: { N: ap },
        ...(mark.required ? { Ff: 2 } : null),
      });
      const ref = c.register(sig);
      page.node.addAnnot(ref);
      form.acroForm.addField(ref);
      continue;
    }
    const tf = form.createTextField(name);
    tf.addToPage(page, { ...at, font: helv, borderWidth: 0, borderColor: undefined, backgroundColor: undefined });
    tf.setFontSize(Math.max(0, Number(mark.size) || 0));
    if (mark.required) tf.enableRequired();
    if (mark.kind === 'date') {
      const fmt = DATE_FORMATS.includes(mark.format) ? mark.format : DATE_FORMATS[0];
      tf.acroField.dict.set(PDFName.of('AA'), c.obj({ F: js(`AFDate_FormatEx("${fmt}");`), K: js(`AFDate_KeystrokeEx("${fmt}");`) }));
    }
    const text = String(value ?? '');
    if (text) {
      const bad = unsupportedChars(text);
      if (bad) undrawable.push([name, bad]);
      tf.setText(text);
    }
    try { tf.updateAppearances(helv); } catch { needAppearances = true; }
  }
  if (lock && undrawable.length) {
    const list = undrawable.map(([n, ch]) => `“${ch}” in ${n}`).join(', ');
    throw new Error(`Lock form can’t draw ${list}. Remove those characters, or download without Lock form.`);
  }
  if (needAppearances) form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True);
  if (lock) {
    try { fieldsInLayers(out); form.flatten({ updateFieldAppearances: false }); } catch { throw new Error('This form could not be locked. Download it without Lock form.'); }
  }
}

/**
 * copyPages brings the field widgets but not the document's form, so without
 * this the fields in the new file stop working. Re-list every field the pages
 * still use, and copy the source form's default font settings.
 */
function keepFormFields(out, docs) {
  const fields = new Map(); // ref string -> top-level field ref
  for (const page of out.getPages()) {
    const annots = page.node.Annots();
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i += 1) {
      let ref = annots.get(i);
      let dict = out.context.lookup(ref);
      if (!(dict instanceof PDFDict) || dict.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue;
      while (dict.get(PDFName.of('Parent')) instanceof PDFRef) {
        ref = dict.get(PDFName.of('Parent'));
        dict = out.context.lookup(ref);
      }
      if (ref instanceof PDFRef) fields.set(ref.toString(), ref);
    }
  }
  const refs = [...fields.values()];
  if (!refs.length) return;
  const acro = out.catalog.getOrCreateAcroForm();
  // Two merged files can use the same field name; the later one becomes "name_2" so they stay separate.
  const names = new Map();
  for (const ref of refs) {
    const dict = out.context.lookup(ref, PDFDict);
    const t = dict.get(PDFName.of('T'));
    const name = t?.decodeText?.() ?? '';
    const n = (names.get(name) || 0) + 1;
    names.set(name, n);
    if (name && n > 1) dict.set(PDFName.of('T'), PDFHexString.fromText(`${name}_${n}`));
    acro.addField(ref);
  }
  for (const doc of docs.values()) {
    const src = doc.catalog.getAcroForm();
    if (!src) continue;
    const copier = PDFObjectCopier.for(doc.context, out.context);
    for (const key of ['DA', 'DR', 'NeedAppearances']) {
      const v = src.dict.get(PDFName.of(key));
      if (v !== undefined && acro.dict.get(PDFName.of(key)) === undefined) acro.dict.set(PDFName.of(key), copier.copy(v));
    }
  }
}

const color = (hex) => rgb(...hexToRgb(hex));
const pngBytes = (dataUrl) => Uint8Array.from(atob(String(dataUrl).split(',')[1] || ''), (c) => c.charCodeAt(0));
const safeText = (text) => {
  const bad = unsupportedChars(text);
  return bad ? [...String(text)].map((ch) => (bad.includes(ch) ? '?' : ch)).join('') : String(text);
};

/** A point (lx, ly) in the mark's upright space, turned and moved onto the page. */
function place(anchor, rot, lx, ly) {
  const t = (rot * Math.PI) / 180;
  return { x: anchor.x + lx * Math.cos(t) - ly * Math.sin(t), y: anchor.y + lx * Math.sin(t) + ly * Math.cos(t) };
}

async function font(ctx, name) {
  if (!ctx.fonts[name]) ctx.fonts[name] = await ctx.out.embedFont(name);
  return ctx.fonts[name];
}

/** Draw one mark onto a page of the output (notes become comment annotations). */
export async function drawMark(ctx, page, mark, marks) {
  const { box } = mark;
  const rot = mark.rot || 0;
  const size = uprightSize(box, rot);
  const anchor = anchorFor(box, rot);
  switch (mark.type) {
    case 'hl':
      page.drawRectangle({ x: box.x, y: box.y, width: box.w, height: box.h, color: color(mark.color), opacity: 0.4, blendMode: BlendMode.Multiply });
      return;
    case 'markup':
      // Highlight, underline or strike from the Select tool: filled boxes in the page's own space.
      for (const r of mark.rects || []) {
        page.drawRectangle(mark.style === 'hl'
          ? { x: r.x, y: r.y, width: r.w, height: r.h, color: color(mark.color), opacity: 0.4, blendMode: BlendMode.Multiply }
          : { x: r.x, y: r.y, width: r.w, height: r.h, color: color(mark.color) });
      }
      return;
    case 'ink': {
      if (!mark.points?.length) return;
      const path = mark.points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${-y}`).join(' ');
      page.drawSvgPath(path, { x: 0, y: 0, borderColor: color(mark.color), borderWidth: mark.width || 2, borderLineCap: LineCapStyle.Round });
      return;
    }
    case 'text': {
      const f = await font(ctx, StandardFonts.Helvetica);
      const lines = safeText(mark.text).split('\n');
      lines.forEach((line, i) => {
        const at = place(anchor, rot, 0, size.h - mark.size * (i + 1) + mark.size * 0.22);
        page.drawText(line, { x: at.x, y: at.y, size: mark.size, font: f, color: color(mark.color), rotate: degrees(rot) });
      });
      return;
    }
    case 'stamp': {
      const bold = await font(ctx, StandardFonts.HelveticaBold);
      const red = color('#c4161c');
      page.drawRectangle({ x: anchor.x, y: anchor.y, width: size.w, height: size.h, borderColor: red, borderWidth: 2, rotate: degrees(rot), opacity: 0, borderOpacity: 0.9 });
      const big = size.h * 0.4;
      const small = size.h * 0.19;
      const label = safeText(mark.label);
      const date = safeText(mark.date || '');
      const lw = bold.widthOfTextAtSize(label, big);
      const dw = bold.widthOfTextAtSize(date, small);
      const a = place(anchor, rot, (size.w - lw) / 2, size.h * 0.44);
      page.drawText(label, { x: a.x, y: a.y, size: big, font: bold, color: red, rotate: degrees(rot), opacity: 0.9 });
      if (date) {
        const b = place(anchor, rot, (size.w - dw) / 2, size.h * 0.14);
        page.drawText(date, { x: b.x, y: b.y, size: small, font: bold, color: red, rotate: degrees(rot), opacity: 0.9 });
      }
      return;
    }
    case 'image': {
      let img = ctx.images.get(mark.src);
      if (!img) { img = await ctx.out.embedPng(pngBytes(mark.src)); ctx.images.set(mark.src, img); }
      page.drawImage(img, { x: anchor.x, y: anchor.y, width: size.w, height: size.h, rotate: degrees(rot) });
      return;
    }
    case 'remove':
      // The content itself is taken out by content.js; a redaction also gets its solid black box.
      if (mark.mode === 'redact') for (const r of mark.rects || []) page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, color: rgb(0, 0, 0) });
      return;
    case 'edit': {
      // The old words are already out of the page (content.js). The background still goes under the new line, so the
      // download matches the screen where an underline, or a scan's painted-out pixels, would show.
      for (const r of editStrips(mark)) page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, color: color(mark.bg || '#ffffff') });
      const text = safeText(mark.text);
      if (!text) return;
      const f = await font(ctx, standardFontName(mark.family, mark.bold, mark.italic));
      const { size: fitted } = fitSize(f.widthOfTextAtSize(text, 1), mark.size, mark.maxW || Infinity);
      const slope = mark.slope || 0;
      const turned = slope ? { rotate: degrees((Math.atan(slope) * 180) / Math.PI) } : {};
      // A deletion or redaction over the new words takes them out too, like any other text on the page.
      for (const part of keptEdit(mark, marks)) {
        page.drawText(safeText(part.text), { x: mark.base[0] + part.dx, y: mark.base[1] + part.dx * slope, size: fitted, font: f, color: color(mark.color), ...turned });
      }
      return;
    }
    case 'shape':
      await drawShape(ctx, page, mark);
      return;
    case 'note': {
      const c = ctx.out.context;
      const annot = c.obj({
        Type: 'Annot', Subtype: 'Text', Name: 'Comment', Open: false, F: 4,
        Rect: [box.x, box.y, box.x + box.w, box.y + box.h],
        Contents: PDFHexString.fromText(String(mark.text || '')),
        T: PDFString.of('Note'),
        C: hexToRgb('#ffd60a'),
      });
      page.node.addAnnot(c.register(annot));
      return;
    }
    default:
  }
}

/**
 * A shape (PH-229) drawn into the page as vector paths, like highlights and ink: what you see is what prints, in
 * every viewer. They are not also written as annotations: a viewer would draw both (see docs/decisions/pdf.md).
 */
async function drawShape(ctx, page, mark) {
  const { box } = mark;
  const stroke = { borderColor: color(mark.color || '#c4161c'), borderWidth: mark.width ?? 2 };
  const fill = mark.fill ? { color: color(mark.fill), opacity: mark.fillOpacity ?? 1 } : {};
  const w = mark.width ?? 2;
  const line = (a, b) => page.drawLine({ start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, thickness: w, color: stroke.borderColor, lineCap: LineCapStyle.Round });
  switch (mark.shape) {
    case 'rect':
      page.drawRectangle({ x: box.x, y: box.y, width: box.w, height: box.h, ...stroke, ...fill });
      return;
    case 'oval':
      page.drawEllipse({ x: box.x + box.w / 2, y: box.y + box.h / 2, xScale: box.w / 2, yScale: box.h / 2, ...stroke, ...fill });
      return;
    case 'line':
      if (mark.pts?.length === 2) line(mark.pts[0], mark.pts[1]);
      return;
    case 'arrow': {
      if (mark.pts?.length !== 2) return;
      const [a, b] = mark.pts;
      const { end, head } = arrowHead(a, b, w);
      line(a, end);
      page.drawSvgPath(`M${head.map(([x, y]) => `${x} ${-y}`).join(' L')} Z`, { x: 0, y: 0, color: stroke.borderColor });
      return;
    }
    case 'callout': {
      const rot = mark.rot || 0;
      const from = mark.tip && calloutAnchor(box, mark.tip);
      if (from) line(from, mark.tip);
      page.drawRectangle({ x: box.x, y: box.y, width: box.w, height: box.h, ...stroke, ...fill });
      const text = safeText(mark.text || '');
      if (!text.trim()) return;
      const f = await font(ctx, StandardFonts.Helvetica);
      const size = mark.size || 12;
      const up = uprightSize(box, rot);
      const anchor = anchorFor(box, rot);
      calloutLines(text, size, up.w, (s) => f.widthOfTextAtSize(s, size)).forEach((ln, i) => {
        if (!ln) return;
        const at = place(anchor, rot, CALLOUT_PAD, up.h - CALLOUT_PAD - size * LINE_HEIGHT * i - size * 0.93);
        page.drawText(ln, { x: at.x, y: at.y, size, font: f, color: stroke.borderColor, rotate: degrees(rot) });
      });
      return;
    }
    default:
  }
}

/**
 * Stamps (PH-231) on one output page, page number `n`: laid out in the page's upright view (its crop box as shown,
 * after its /Rotate), then turned onto the page, so they read upright on a turned page. A watermark "behind" goes in
 * a content stream put before the page's own, so the page's content paints over it (on a scan, the picture hides it).
 */
export async function drawStamps(ctx, page, itemsFor, n) {
  const crop = page.getCropBox();
  const rot = ((((page.getRotation().angle || 0) % 360) + 360) % 360);
  const box = { x: crop.x, y: crop.y, w: crop.width, h: crop.height };
  const view = uprightSize(box, rot);
  const items = itemsFor(n, view.w, view.h);
  if (!items.length) return;
  const f = await font(ctx, StandardFonts.Helvetica);
  const fontKey = page.node.newFontDictionary(f.name, f.ref);
  const anchor = anchorFor(box, rot);
  const behind = [];
  const over = [];
  for (const it of items) {
    const text = safeText(it.text);
    const at = place(anchor, rot, it.x, it.y);
    const t = ((rot + it.angle) * Math.PI) / 180;
    const ops = [pushGraphicsState()];
    if (it.opacity < 1) ops.push(setGraphicsState(page.node.newExtGState('GS', ctx.out.context.obj({ Type: 'ExtGState', ca: it.opacity, CA: it.opacity }))));
    ops.push(setFillingRgbColor(...hexToRgb(it.color)), beginText(), setFontAndSize(fontKey, it.size),
      setTextMatrix(Math.cos(t), Math.sin(t), -Math.sin(t), Math.cos(t), at.x, at.y), showText(f.encodeText(text)), endText(), popGraphicsState());
    (it.behind ? behind : over).push(...ops);
  }
  const c = ctx.out.context;
  const stream = (ops) => c.register(c.contentStream(ops));
  page.node.normalize();
  let contents = page.node.Contents();
  if (!(contents instanceof PDFArray)) { contents = c.obj([]); page.node.set(PDFName.of('Contents'), contents); }
  // Wrap what the page draws so far in save/restore (it may leave a transform or colour in effect), then add mine
  // after it, in streams of their own.
  contents.insert(0, stream([pushGraphicsState()]));
  contents.push(stream([popGraphicsState()]));
  if (over.length) contents.push(stream(over));
  if (behind.length) contents.insert(0, stream(behind));
}

/**
 * The hidden text layer for a page read by OCR: each word written invisibly
 * (render mode 3) along its baseline and stretched to its width, so viewers can
 * search, select and copy it exactly where it is on the scan.
 */
export async function drawTextLayer(ctx, page, words) {
  const f = await font(ctx, StandardFonts.Helvetica);
  const key = page.node.newFontDictionary(f.name, f.ref);
  const ops = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
  for (const w of words) {
    const text = safeText(w.text);
    if (!text) continue;
    const dx = w.x1 - w.x0;
    const dy = w.y1 - w.y0;
    const len = Math.hypot(dx, dy) || 1;
    const size = Math.max(1, w.size);
    const natural = f.widthOfTextAtSize(text, size) || 1;
    const stretch = len / natural;
    // Snap nearly level baselines flat (scans tilt a little), so readers keep words on one line.
    const level = Math.abs(dy) < len * 0.02;
    const ux = level ? Math.sign(dx) || 1 : dx / len;
    const uy = level ? 0 : dy / len;
    ops.push(setFontAndSize(key, size), setTextMatrix(ux * stretch, uy * stretch, -uy, ux, w.x0, w.y0), showText(f.encodeText(text)));
  }
  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
}

/** One file per group of positions (from parseRanges, or one group per page). */
export async function splitPdf(sources, pages, groups, name, options = {}) {
  const base = baseName(name);
  const docs = await loadSources(sources, pages, options);
  const finders = findersFor(docs); // once, not for every file
  const files = [];
  for (const group of groups) {
    const picked = group.map((i) => pages[i]);
    if (!picked.length || picked.some((p) => !p)) throw new Error('A range is outside the document.');
    const first = group[0] + 1;
    const last = group[group.length - 1] + 1;
    const label = first === last ? `p${first}` : `p${first}-${last}`;
    const report = {};
    files.push({ name: `${base} ${label}.pdf`, bytes: await assemble(docs, picked, { ...options, finders, replace: null, report }) });
    for (const why of ['fallback', 'damaged', 'unreadable']) if (options.report && report[why]?.length) (options.report[why] ||= []).push(...report[why].map((n) => group[n - 1] + 1));
  }
  return files;
}

/** A zip (Uint8Array) holding { name, bytes } files; PDFs are stored, not re-deflated. */
export function zipFiles(files) {
  const entries = {};
  for (const f of files) entries[f.name] = [f.bytes, { level: 0 }];
  return zipSync(entries);
}

/**
 * Swap some pages of a finished PDF for images:
 * `images` maps a 0-based page index to { jpeg, width, height }. Other pages are copied as they are. It has no way to
 * redraw a page, so damage (damage.js) is not looked for: give it a PDF buildPdf wrote.
 */
export async function replacePages(bytes, images) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = pagesFor('out', doc.getPageCount());
  const replace = new Map();
  for (const [i, img] of images) if (pages[i]) replace.set(pages[i].key, img);
  return assemble(new Map([['out', doc]]), pages, { replace, finders: null });
}

/** How many form fields a PDF has (0 when it has no form or the form can't be read). */
export async function formFieldCount(bytes) {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    return doc.catalog.getAcroForm() ? doc.getForm().getFields().length : 0;
  } catch {
    return 0;
  }
}

/** How many pages a PDF has (used when adding a file, and in tests). */
export async function pageCount(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getPageCount();
}
