/* Writing PDFs with pdf-lib (optional peer). Everything runs where it is
   called (the browser in the workbench, Node in tests); nothing is uploaded.
   `sources` is a Map of source id -> Uint8Array of the original file. */
import { PDFDocument, degrees } from 'pdf-lib';
import { zipSync } from 'fflate';
import { baseName } from './model.js';

/** Load each source once per build; pdf-lib documents are not reused across builds. */
async function loadSources(sources, pages) {
  const docs = new Map();
  for (const p of pages) {
    if (docs.has(p.src)) continue;
    const bytes = sources.get(p.src);
    if (!bytes) throw new Error('A page points at a file that is no longer open.');
    docs.set(p.src, await PDFDocument.load(bytes, { updateMetadata: false }));
  }
  return docs;
}

/**
 * New PDF from `pages` ({ src, index, rotate }) in that order.
 * `replace` (optional) maps a page key to { jpeg: Uint8Array, width, height }:
 * that page is drawn as the image instead of copied (used by Shrink scans).
 */
export async function buildPdf(sources, pages, { replace } = {}) {
  if (!pages.length) throw new Error('There are no pages to save.');
  return assemble(await loadSources(sources, pages), pages, replace);
}

/** Write `pages` from already-loaded pdf-lib documents (so Split parses each source once). */
async function assemble(docs, pages, replace) {
  const out = await PDFDocument.create();
  for (const p of pages) {
    const image = replace?.get(p.key);
    if (image) {
      const jpg = await out.embedJpg(image.jpeg);
      const page = out.addPage([image.width, image.height]);
      page.drawImage(jpg, { x: 0, y: 0, width: image.width, height: image.height });
      continue;
    }
    const [copy] = await out.copyPages(docs.get(p.src), [p.index]);
    const base = copy.getRotation().angle || 0;
    if (p.rotate) copy.setRotation(degrees((((base + p.rotate) % 360) + 360) % 360));
    out.addPage(copy);
  }
  return out.save({ useObjectStreams: true });
}

/** One file per group of positions (from parseRanges, or one group per page). */
export async function splitPdf(sources, pages, groups, name) {
  const base = baseName(name);
  const docs = await loadSources(sources, pages);
  const files = [];
  for (const group of groups) {
    const picked = group.map((i) => pages[i]);
    if (!picked.length || picked.some((p) => !p)) throw new Error('A range is outside the document.');
    const first = group[0] + 1;
    const last = group[group.length - 1] + 1;
    const label = first === last ? `p${first}` : `p${first}-${last}`;
    files.push({ name: `${base} ${label}.pdf`, bytes: await assemble(docs, picked) });
  }
  return files;
}

/** A zip (Uint8Array) holding { name, bytes } files; PDFs are stored, not re-deflated. */
export function zipFiles(files) {
  const entries = {};
  for (const f of files) entries[f.name] = [f.bytes, { level: 0 }];
  return zipSync(entries);
}

/** How many pages a PDF has (used when adding a file, and in tests). */
export async function pageCount(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getPageCount();
}
