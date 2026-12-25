// @vitest-environment node
/* A page pdf-lib can't copy whole is saved as an image and named, never saved with a part silently gone. */
import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import { buildPdf, splitPdf } from '../src/pdf/ops.js';
import { damageFinder } from '../src/pdf/damage.js';
import { pagesFor } from '../src/pdf/model.js';
import { removalMark } from '../src/pdf/redact.js';

const JPEG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwBU/9k=', 'base64'));
const N = PDFName.of;
const shot = async (p, rects) => { shots.push([p.index, rects.length]); return { jpeg: JPEG, view: [0, 0, 300, 300] }; };
let shots = [];

/**
 * Three pages: page 1 draws "one" with a sound font, page 2 "two" with a font whose dictionary has a stray word in it (as
 * in the stress test's issue11549_reduced.pdf), page 3 lists that font but never uses it.
 */
async function damagedFile(break_ = (raw) => raw.replace('/BaseFont /Courier', '/BaseFont /Courier,Unicode MS /FontDescriptor 1 0 R')) {
  const doc = await PDFDocument.create();
  const good = await doc.embedFont(StandardFonts.Helvetica);
  const bad = await doc.embedFont(StandardFonts.Courier);
  ['one', 'two', 'three'].forEach((word, i) => doc.addPage([300, 300]).drawText(word, { x: 20, y: 200, size: 20, font: i === 1 ? bad : good }));
  doc.getPage(2).node.setFontDictionary(N('Unused'), bad.ref);
  const raw = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1');
  const out = break_(raw);
  if (out === raw) throw new Error('nothing was broken');
  return new Uint8Array(Buffer.from(out, 'latin1'));
}
const build = async (bytes, pages, opts = {}) => {
  shots = [];
  const report = {};
  const out = await PDFDocument.load(await buildPdf(new Map([['a', bytes]]), pages, { report, renderPage: shot, ...opts }));
  return { out, report };
};
const pictures = (page) => page.node.Resources()?.lookup(N('XObject'))?.keys().length || 0;

describe('a page with a damaged part (BLK-137)', () => {
  it('is saved as an image and named; the other pages stay as they are', async () => {
    const { out, report } = await build(await damagedFile(), pagesFor('a', 3));
    expect(report).toEqual({ fallback: [], damaged: [2], unreadable: [] });
    expect(shots).toEqual([[1, 0]]);
    expect(out.getPages().map(pictures)).toEqual([0, 1, 0]);
    // Page 3 only lists the damaged font, so its text stays text.
    expect(out.getPage(2).node.Resources().lookup(N('Font')).keys().length).toBeGreaterThan(0);
  });

  it('says so instead of saving when it can’t be drawn', async () => {
    await expect(build(await damagedFile(), pagesFor('a', 3), { renderPage: undefined })).rejects.toThrow('Page 2 can’t be saved safely here (a font can’t be read).');
  });

  it('is painted over where something is redacted, and nothing of the old page stays', async () => {
    const pages = pagesFor('a', 3);
    pages[1] = { ...pages[1], marks: [removalMark('redact', 'box', [{ x: 10, y: 190, w: 100, h: 40 }])] };
    const { out, report } = await build(await damagedFile(), pages);
    expect(report.damaged).toEqual([2]);
    expect(shots).toEqual([[1, 1]]);
    const drawn = out.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && !o.dict.has(N('Subtype'))).map(([, o]) => Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')).join('\n');
    expect(drawn).toContain(Buffer.from('three').toString('hex').toUpperCase());
    expect(drawn).not.toContain(Buffer.from('two').toString('hex').toUpperCase());
  });

  it('is named by its place in the document when split', async () => {
    const report = {};
    shots = [];
    await splitPdf(new Map([['a', await damagedFile()]]), pagesFor('a', 3), [[0], [1, 2]], 'x.pdf', { report, renderPage: shot });
    expect(report.damaged).toEqual([2]);
  });

  it('is found when a form on the page uses the damaged font', async () => {
    const inner = await PDFDocument.load(await damagedFile());
    const { context } = inner;
    const fonts = inner.getPage(2).node.Resources().lookup(N('Font'));
    const x = context.register(context.stream('BT /Unused 12 Tf (hidden) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 300], Resources: { Font: fonts } }));
    const page = inner.getPage(0);
    expect(damageFinder(inner)(page)).toBe(null);
    page.node.setXObject(N('Fm'), x);
    expect(damageFinder(inner)(page)).toBe(null); // listed, not drawn
    page.node.addContentStream(context.register(context.stream('/Fm Do')));
    expect(damageFinder(inner)(page)).toBe('a picture'); // the form
  });

  it('counts a stamp or field that can’t be read, but not a link', async () => {
    for (const [Subtype, found] of [['Stamp', 'a note or field'], ['Link', null], ['Popup', null]]) {
      const doc = await PDFDocument.create();
      const page = doc.addPage([300, 300]);
      page.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype, Rect: [0, 0, 9, 9], NM: PDFString.of('mark') })));
      const raw = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1');
      const broken = await PDFDocument.load(Buffer.from(raw.replace('/NM (mark)', '/NM (mark) MS /AP 1 0 R'), 'latin1'));
      expect(damageFinder(broken)(broken.getPage(0)), Subtype).toBe(found);
    }
  });

  // One page drawing /F1 or /I, written by hand: what is wrong with it is in the objects. `STRAY` is what pdf-lib can't read.
  const STRAY = '/N /a,b MS';
  const stream = (dict, data) => `<<${dict}/Length ${data.length}>>\nstream\n${data}\nendstream`;
  const file = (content, resources, extra, more = '') => {
    const parts = [content].flat();
    const objs = { 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R]/Count 1>>', 3: `<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Resources<<${resources}>>/Contents[${parts.map((_, i) => `${20 + i} 0 R`).join(' ')}]${more}>>`, ...extra };
    parts.forEach((p, i) => { objs[20 + i] = p.startsWith('<<') ? p : stream('', p); });
    return Buffer.from(`%PDF-1.7\n${Object.entries(objs).map(([n, o]) => `${n} 0 obj\n${o}\nendobj\n`).join('')}trailer\n<</Size 40/Root 1 0 R>>\n%%EOF`, 'latin1');
  };
  const image = `<</Type/XObject/Subtype/Image/Width 2/Height 1/BitsPerComponent 8/ColorSpace[/Indexed/DeviceRGB 1 12 0 R]${STRAY}/Length 2>>\nstream\nab\nendstream`;
  const text = 'BT /F1 20 Tf (A) Tj ET';
  const type3 = (glyph) => `<</Type/Font/Subtype/Type3/CharProcs<</${glyph} 6 0 R>>/Resources<</XObject<</I 7 0 R>>>>>>`;
  const inStream = (inside) => stream(`/Type/ObjStm/N 1/First 4`, `5 0 ${inside}`);
  const CASES = {
    'a damaged picture': [file('/I Do', '/XObject<</I 7 0 R>>', { 7: image }), 'a picture'],
    'an operator in the next part of the page': [file(['/I', 'Do'], '/XObject<</I 7 0 R>>', { 7: image }), 'a picture'],
    'a picture in a Type3 glyph': [file(text, '/Font<</F1 5 0 R>>', { 5: type3('A'), 6: stream('', '/I Do'), 7: image }), 'a font'],
    'a damaged glyph with the name of a skipped entry': [file(text, '/Font<</F1 5 0 R>>', { 5: type3('P'), 6: `<</Filter 13 0 R${STRAY}/Length 1>>\nstream\nq\nendstream` }), 'a font'],
    'a picture in a soft mask': [file('/G gs', '/ExtGState<</G<</SMask<</G 5 0 R>>>>>>', { 5: stream('/Subtype/Form/Resources<</XObject<</I 7 0 R>>>>', '/I Do'), 7: image }), 'a drawing setting'],
    'a colour of an inline image': [file('BI /W 1 /H 1 /BPC 8 /CS /C1 ID a EI', '/ColorSpace<</C1 5 0 R>>', { 5: '[/Indexed /DeviceRGB 1 12 0 R MS]' }), 'a colour'],
    'a tick whose state is called A': [file('q Q', '', { 5: '<</Subtype/Widget/AP<</N<</A 6 0 R>>>>>>', 6: stream('/Subtype/Form/Resources<</XObject<</I 7 0 R>>>>', '/I Do'), 7: image }, '/Annots[5 0 R]'), 'a note or field'],
    'a font lost with its object stream': [file(text, '/Font<</F1 5 0 R>>', { 18: inStream('<</Type/Font/BaseFont/A,B C>>') }), 'a font'],
    'a stamp nobody sees': [file('q Q', '', { 5: '<</Subtype/Stamp/F 2/AP<</N 7 0 R>>>>', 7: image }, '/Annots[5 0 R]'), null],
    'a damaged font that names nothing else, so it is copied whole': [file(text, '/Font<</F1 5 0 R>>', { 5: `<</Type/Font/Subtype/Type1/BaseFont/Courier${STRAY}>>` }), null],
    'a missing font in a file whose object streams are fine': [file(text, '/Font<</F1 5 0 R>>', { 7: image }), null],
    'a font with a very long list, next to damage elsewhere': [file(text, '/Font<</F1 5 0 R>>', { 5: `<</Type/Font/W[${'500 '.repeat(200000)}]>>`, 7: image }), null],
  };
  it.each(Object.entries(CASES))('%s', async (_name, [bytes, found]) => {
    const doc = await PDFDocument.load(bytes);
    expect(damageFinder(doc)(doc.getPage(0))).toBe(found);
  });

  it('a sound file is never looked through', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    expect(damageFinder(doc)({ get node() { throw new Error('looked'); } })).toBe(null);
  });
});
