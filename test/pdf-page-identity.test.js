// @vitest-environment node
/* A page the save library can't read must never shift the ones after it: Extract page 3 saves page 3 (BLK-138). */
import { describe, it, expect } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, PDFName, PDFNumber, PDFPageTree, PDFRawStream, StandardFonts, decodePDFRawStream, degrees } from 'pdf-lib';
import { buildPdf, splitPdf } from '../src/pdf/ops.js';
import { pagesFor } from '../src/pdf/model.js';
import { removalMark } from '../src/pdf/redact.js';

const JPEG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwBU/9k=', 'base64'));
const open = (bytes) => getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
const textOf = async (bytes) => {
  const doc = await open(bytes);
  const out = [];
  for (let i = 1; i <= doc.numPages; i += 1) out.push((await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(''));
  await doc.loadingTask.destroy();
  return out;
};

/** Five pages, "one" to "five"; page 2's own object is broken as in the stress test's issue22011.pdf (a stray ")"). */
async function brokenFile(arrange = () => {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  ['one', 'two', 'three', 'four', 'five'].forEach((word, i) => doc.addPage([300, 300 + i]).drawText(word, { x: 20, y: 200, size: 20, font }));
  const { objectNumber } = doc.getPage(1).ref;
  arrange(doc);
  const raw = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1');
  const out = raw.replace(`\n${objectNumber} 0 obj\n<<\n/Type`, `\n${objectNumber} 0 obj\n<<\n)Type`);
  if (out === raw) throw new Error('nothing was broken');
  return new Uint8Array(Buffer.from(out, 'latin1'));
}
const setup = async (arrange) => {
  const bytes = await brokenFile(arrange);
  const shown = await open(bytes);
  return { sources: new Map([['a', bytes]]), pages: pagesFor('a', shown.numPages), shown, opts: { report: {}, shownDoc: () => shown } };
};

describe('pages are saved by identity, not by position', () => {
  it('the file is broken the way that matters: pdf.js counts five pages, pdf-lib four', async () => {
    const { sources, shown } = await setup();
    expect(shown.numPages).toBe(5);
    expect((await PDFDocument.load(sources.get('a'))).getPageCount()).toBe(4);
  });

  it('extracting one page saves that page', async () => {
    const { sources, pages, opts } = await setup();
    for (const [i, word] of [[0, 'one'], [2, 'three'], [3, 'four'], [4, 'five']]) {
      expect(await textOf(await buildPdf(sources, [pages[i]], opts))).toEqual([word]);
      expect(opts.report).toEqual({ fallback: [], damaged: [], unreadable: [] });
    }
  });

  it('a page nothing can read is kept as a blank page and named, so the rest keep their numbers', async () => {
    const { sources, pages, opts } = await setup();
    const out = await buildPdf(sources, pages, opts);
    expect(await textOf(out)).toEqual(['one', '', 'three', 'four', 'five']);
    expect(opts.report).toEqual({ fallback: [], damaged: [], unreadable: [2] });
    expect((await PDFDocument.load(out)).getPage(1).getSize()).toEqual({ width: 300, height: 300 });
  });

  it('order, turns and duplicates still hold', async () => {
    const { sources, pages, opts } = await setup();
    const out = await buildPdf(sources, [{ ...pages[4], rotate: 90 }, pages[2], { ...pages[4], key: 'copy' }], opts);
    expect(await textOf(out)).toEqual(['five', 'three', 'five']);
    expect((await PDFDocument.load(out)).getPages().map((p) => p.getRotation().angle)).toEqual([90, 0, 0]);
  });

  it('split names the blank page by its number in the document', async () => {
    const { sources, pages, opts } = await setup();
    const files = await splitPdf(sources, pages, [[0], [1, 2], [4]], 'x.pdf', opts);
    expect(await Promise.all(files.map((f) => textOf(f.bytes)))).toEqual([['one'], ['', 'three'], ['five']]);
    expect(opts.report.unreadable).toEqual([2]);
  });

  it('a page only pdf.js can read becomes an image of its own size and turn', async () => {
    const { sources, pages, opts, shown } = await setup();
    const shownDoc = () => ({ numPages: 5, getPage: (n) => (n === 2 ? Promise.resolve({ ref: { num: 999, gen: 0 } }) : shown.getPage(n)) });
    const drawn = [];
    const renderPage = async (p) => { drawn.push(p.index); return { jpeg: JPEG, view: [10, 20, 210, 420], rotate: 90, userUnit: 2 }; };
    const out = await PDFDocument.load(await buildPdf(sources, [pages[2], { ...pages[1], rotate: 90 }], { ...opts, shownDoc, renderPage }));
    expect(drawn).toEqual([1]);
    expect(opts.report).toEqual({ fallback: [], damaged: [2], unreadable: [] });
    expect(out.getPage(1).getMediaBox()).toEqual({ x: 10, y: 20, width: 200, height: 400 });
    expect(out.getPage(1).getRotation()).toEqual(degrees(180));
    expect(out.getPage(1).node.get(PDFName.of('UserUnit'))).toEqual(PDFNumber.of(2));
    await expect(buildPdf(sources, [pages[1]], { shownDoc })).rejects.toThrow('Page 1 can’t be saved safely here (the page can’t be read).');
  });

  it('a closed document is an error, not a blank page', async () => {
    const { sources, pages } = await setup();
    const shownDoc = () => ({ numPages: 5, getPage: () => Promise.reject(new Error('Transport destroyed')) });
    await expect(buildPdf(sources, [pages[1]], { shownDoc })).rejects.toThrow('destroyed');
  });
});

/** The pages in branches of `size`, as long PDFs have them; `count` is what the top says there is. */
const branches = (size, count) => (doc) => {
  const c = doc.context;
  const top = doc.catalog.get(PDFName.of('Pages'));
  const pages = doc.getPages();
  const kids = [];
  for (let i = 0; i < pages.length; i += size) {
    const part = pages.slice(i, i + size);
    const ref = c.register(PDFPageTree.fromMapWithContext(c.obj({ Type: 'Pages', Parent: top, Count: part.length, Kids: part.map((p) => p.ref) }).dict, c));
    for (const p of part) p.node.set(PDFName.of('Parent'), ref);
    kids.push(ref);
  }
  c.lookup(top).set(PDFName.of('Kids'), c.obj(kids));
  if (count) c.lookup(top).set(PDFName.of('Count'), PDFNumber.of(count));
};

describe('pages in branches', () => {
  it('a damaged page doesn’t blank the readable ones pdf.js can’t reach behind it', async () => {
    const { sources, pages, opts } = await setup(branches(4));
    expect(await textOf(await buildPdf(sources, pages, opts))).toEqual(['one', '', 'three', 'four', 'five']);
    expect(opts.report.unreadable).toEqual([2]);
  });

  it('when the file’s own page count is wrong too, a page is blank and named rather than another one', async () => {
    const { sources, pages, opts } = await setup(branches(3, 4));
    expect(pages).toHaveLength(4); // as many as pdf-lib has, but not the same ones
    expect(await textOf(await buildPdf(sources, [pages[1], pages[2]], opts))).toEqual(['', '']);
    expect(opts.report.unreadable).toEqual([1, 2]);
  });
});

/** Three pages; page 1 links to pages 2 and 3, each way a link can be written. */
async function linkedFile() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const [p1, p2, p3] = ['contents', 'secret', 'last'].map((word) => { const p = doc.addPage([300, 300]); p.drawText(word, { x: 20, y: 200, size: 20, font }); return p; });
  const link = (y, to) => doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, y, 50, y + 20], P: p1.ref, ...to }));
  p1.node.set(PDFName.of('Annots'), doc.context.obj([link(0, { Dest: [p2.ref, 'Fit'] }), link(30, { A: { S: 'GoTo', D: [p3.ref, 'Fit'] } })]));
  return new Uint8Array(await doc.save());
}
/** Every word drawn anywhere in the file, also in objects no page shows. */
const inFile = async (bytes) => (await PDFDocument.load(bytes)).context.enumerateIndirectObjects()
  .filter(([, o]) => o instanceof PDFRawStream && !o.dict.has(PDFName.of('Subtype')))
  .map(([, o]) => Buffer.from(decodePDFRawStream(o).decode()).toString('latin1').replace(/<([0-9A-F]+)>/g, (_, h) => Buffer.from(h, 'hex').toString('latin1'))).join('\n');
const linksOf = async (bytes) => {
  const doc = await open(bytes);
  const links = await (await doc.getPage(1)).getAnnotations();
  const to = await Promise.all(links.map((l) => (l.dest?.[0] ? doc.getPageIndex(l.dest[0]) : null)));
  await doc.loadingTask.destroy();
  return to;
};

describe('a link to another page doesn’t bring that page along (BLK-139)', () => {
  const redact = [removalMark('redact', 'box', [{ x: 0, y: 180, w: 280, h: 60 }])];

  it('redacted text is gone from the file when another page links to it', async () => {
    const sources = new Map([['a', await linkedFile()]]);
    const pages = pagesFor('a', 3);
    pages[1] = { ...pages[1], marks: redact };
    const out = await buildPdf(sources, pages);
    expect(await inFile(out)).toContain('contents');
    expect(await inFile(out)).not.toContain('secret');
    expect(await linksOf(out)).toEqual([1, 2]);
  });

  it('a page left out isn’t in the file at all, and its link leads nowhere', async () => {
    const sources = new Map([['a', await linkedFile()]]);
    const pages = pagesFor('a', 3);
    const out = await buildPdf(sources, [pages[0], pages[2]]);
    expect(await inFile(out)).not.toContain('secret');
    expect(await linksOf(out)).toEqual([null, 1]);
    const [only] = await splitPdf(sources, pages, [[0], [1]], 'x.pdf');
    expect(await inFile(only.bytes)).not.toMatch(/secret|last/);
  });

  it('links lead to the saved page wherever it was moved, also from a duplicate', async () => {
    const sources = new Map([['a', await linkedFile()]]);
    const pages = pagesFor('a', 3);
    expect(await linksOf(await buildPdf(sources, [pages[0], pages[2], pages[1]]))).toEqual([2, 1]);
    expect(await linksOf(await buildPdf(sources, [{ ...pages[0], key: 'copy' }, pages[0], pages[1]]))).toEqual([2, null]);
  });
});
