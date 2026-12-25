// @vitest-environment node
/* A layer the PDF hides must stay hidden in what the workbench writes. Read back with pdf.js, the way a viewer sees it. */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPdf, splitPdf } from '../src/pdf/ops.js';
import { pagesFor } from '../src/pdf/model.js';
import { removalMark } from '../src/pdf/redact.js';
import { dropHidden, textRuns } from '../src/pdf/hiddenText.js';

/** One page per list of layer names; every layer draws its own word. `config(refs, ctx)` gives the /D dictionary. */
async function layered(pages, config) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const ctx = doc.context;
  const refs = {};
  for (const names of pages) {
    const page = doc.addPage([400, 400]);
    page.drawText('always', { x: 20, y: 360, size: 12, font });
    const props = {};
    names.forEach((name, i) => {
      refs[name] ||= ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of(name) }));
      props[`L${i}`] = refs[name];
      const f = page.node.Resources().lookup(PDFName.of('Font')).keys()[0].toString();
      page.node.addContentStream(ctx.register(ctx.stream(`/OC /L${i} BDC BT ${f} 12 Tf 20 ${300 - i * 40} Td (${name}) Tj ET EMC`)));
    });
    page.node.Resources().set(PDFName.of('Properties'), ctx.obj(props));
  }
  doc.catalog.set(PDFName.of('OCProperties'), ctx.obj({ OCGs: Object.values(refs), D: config(refs) }));
  return doc.save();
}
/** { name: is it shown? } for every layer (a name used twice: both), and the layer list's own order. */
async function layers(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const conf = await (await task.promise).getOptionalContentConfig();
  const out = {};
  for (const [id, g] of conf) (out[g.name] ||= []).push(conf.isVisible({ type: 'OCG', id }));
  const order = JSON.stringify(conf.getOrder());
  await task.destroy();
  return { shown: out, order };
}
/** Page 1's text items and drawing runs. */
async function read(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const pdf = await task.promise;
  const page = await pdf.getPage(1);
  const conf = await pdf.getOptionalContentConfig();
  const steps = await page.getOperatorList();
  const unitOf = (f) => { try { return page.commonObjs.get(f)?.fontMatrix?.[0] || 0.001; } catch { return 0.001; } };
  const runs = textRuns(steps, pdfjs.OPS, { isVisible: (g) => conf.isVisible(g), unitOf });
  const items = (await page.getTextContent()).items.filter((i) => i.str?.trim()).map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, size: Math.abs(i.transform[3]) }));
  await task.destroy();
  return { items, runs };
}
const build = (files, pages, options) => buildPdf(new Map(Object.entries(files)), pages, options);

describe('layers', () => {
  it('a hidden layer stays hidden, a shown one stays shown', async () => {
    const a = await layered([['Price', 'Dealer cost']], (r) => ({ OFF: [r['Dealer cost']], Order: [r.Price, r['Dealer cost']] }));
    expect((await layers(a)).shown).toEqual({ Price: [true], 'Dealer cost': [false] });
    const out = await layers(await build({ a }, pagesFor('a', 1)));
    expect(out.shown).toEqual({ Price: [true], 'Dealer cost': [false] });
  });

  it('a file whose layers start off keeps only the ones it turns on', async () => {
    const a = await layered([['One', 'Two']], (r) => ({ BaseState: 'OFF', ON: [r.Two] }));
    expect((await layers(await build({ a }, pagesFor('a', 1)))).shown).toEqual({ One: [false], Two: [true] });
  });

  it('two files that disagree are joined, and a page used twice hides both copies', async () => {
    const a = await layered([['A on', 'A off']], (r) => ({ OFF: [r['A off']] }));
    const b = await layered([['B on', 'B off']], (r) => ({ BaseState: 'OFF', ON: [r['B on']] }));
    const [pa, pb] = [pagesFor('a', 1), pagesFor('b', 1)];
    const out = await layers(await build({ a, b }, [...pa, ...pb, { ...pa[0], key: 'again' }]));
    expect(out.shown).toEqual({ 'A on': [true, true], 'A off': [false, false], 'B on': [true], 'B off': [false] });
  });

  it('extracting, splitting and redacting keep it, and pages without layers get none', async () => {
    const a = await layered([['Hidden'], []], (r) => ({ OFF: [r.Hidden] }));
    const pages = pagesFor('a', 2);
    expect((await layers(await build({ a }, [pages[1]]))).shown).toEqual({});
    const marked = [{ ...pages[0], marks: [removalMark('redact', 'box', [{ x: 10, y: 350, w: 100, h: 30 }])] }];
    expect((await layers(await build({ a }, marked))).shown).toEqual({ Hidden: [false] });
    const zip = await splitPdf(new Map([['a', a]]), pages, [[0], [0, 1]], 'x');
    for (const f of zip) expect((await layers(f.bytes)).shown).toEqual({ Hidden: [false] });
  });

  it('changing something in a hidden layer does not bring the rest of that layer out', async () => {
    const a = await layered([['Hidden']], (r) => ({ OFF: [r.Hidden] }));
    // The layer's word at y 300 goes; a second thing in the same layer stays.
    const doc = await PDFDocument.load(a);
    const f = doc.getPage(0).node.Resources().lookup(PDFName.of('Font')).keys()[0].toString();
    doc.getPage(0).node.addContentStream(doc.context.register(doc.context.stream(`/OC /L0 BDC BT ${f} 12 Tf 20 200 Td (gone) Tj 0 -60 Td (stays) Tj ET EMC`)));
    const marks = [removalMark('redact', 'box', [{ x: 10, y: 190, w: 100, h: 30 }])];
    const out = await build({ a: await doc.save() }, [{ ...pagesFor('a', 1)[0], marks }]);
    const task = pdfjs.getDocument({ data: new Uint8Array(out), verbosity: 0 });
    const pdf = await task.promise;
    const conf = await pdf.getOptionalContentConfig();
    const { fnArray, argsArray } = await (await pdf.getPage(1)).getOperatorList();
    const inLayer = argsArray.filter((v, i) => fnArray[i] === pdfjs.OPS.beginMarkedContentProps && v[0] === 'OC');
    expect(inLayer.map((v) => conf.isVisible(v[1]))).toEqual([false, false]);
    const words = (await (await pdf.getPage(1)).getTextContent()).items.map((i) => i.str).join(' ');
    expect(words).toContain('stays');
    expect(words).not.toContain('gone');
    await task.destroy();
  });

  /** `layered` with more drawing on page 1; F is the page's font. */
  const drawn = async (bytes, content, change) => {
    const doc = await PDFDocument.load(bytes);
    const page = doc.getPage(0);
    const f = page.node.Resources().lookup(PDFName.of('Font')).keys()[0].toString();
    page.node.addContentStream(doc.context.register(doc.context.stream(content.replaceAll('F ', `${f} `))));
    await change?.(doc, page);
    return doc.save();
  };
  /** Every string and stream of a saved file, unpacked. */
  const everything = async (bytes) => {
    const doc = await PDFDocument.load(bytes);
    return doc.context.enumerateIndirectObjects().map(([, o]) => {
      if (!(o instanceof PDFRawStream)) return String(o);
      try { return String(o.dict) + Buffer.from(decodePDFRawStream(o).decode()).toString('latin1'); } catch { return String(o.dict); }
    }).join('\n');
  };

  it('text written into a layer’s own details goes with the redaction', async () => {
    const box = [removalMark('redact', 'box', [{ x: 10, y: 190, w: 100, h: 30 }])];
    const plain = await layered([['Hidden']], (r) => ({ OFF: [r.Hidden] }));
    const words = 'BT F 12 Tf 20 200 Td (gone) Tj ET EMC';
    const inline = await drawn(plain, `/OC <</Type /OCG /ActualText (SSN123)>> BDC ${words}`);
    const named = await drawn(plain, `/OC /L0 BDC ${words}`, (doc, page) => page.node.Resources().lookup(PDFName.of('Properties')).lookup(PDFName.of('L0')).set(PDFName.of('ActualText'), PDFString.of('SSN123')));
    for (const a of [inline, named]) {
      expect(await everything(a)).toContain('SSN123');
      const out = await build({ a }, [{ ...pagesFor('a', 1)[0], marks: box }]);
      expect(await everything(out)).not.toContain('SSN123');
      expect((await layers(out)).shown).toEqual({ Hidden: [false] });
    }
  });

  it('a hidden field stays hidden when the form is locked', async () => {
    const plain = await layered([['Hidden']], (r) => ({ OFF: [r.Hidden] }));
    const a = await drawn(plain, '', (doc, page) => {
      const field = doc.getForm().createTextField('secret');
      field.addToPage(page, { x: 20, y: 100, width: 150, height: 20 });
      const group = page.node.Resources().lookup(PDFName.of('Properties')).get(PDFName.of('L0'));
      field.acroField.getWidgets()[0].dict.set(PDFName.of('OC'), group);
    });
    const out = await build({ a }, pagesFor('a', 1), { forms: new Map([['a', { secret: 'SECRETFIELD' }]]), lockForms: true });
    const { runs } = await read(out);
    expect(runs.filter((r) => r.hidden).length).toBe(2); // the layer's own word and the field's
    expect((await layers(out)).shown).toEqual({ Hidden: [false] });
  });

  it('something added to a page that leaves a layer open still shows', async () => {
    const plain = await layered([['Hidden']], (r) => ({ OFF: [r.Hidden] }));
    const a = await drawn(plain, '/OC /L0 BDC BT F 12 Tf 20 200 Td (never closed) Tj ET');
    const mark = { id: 'm1', type: 'text', text: 'ADDED', x: 20, y: 50, size: 12, color: '#000000', rot: 0, box: { x: 20, y: 40, w: 60, h: 14 } };
    const { runs } = await read(await build({ a }, [{ ...pagesFor('a', 1)[0], marks: [mark] }]));
    expect(runs.at(-1).hidden).toBe(false);
    expect(runs.filter((r) => r.hidden).length).toBe(2);
  });

  it('damaged or odd settings never stop a save, nor show a hidden layer', async () => {
    const stray = await drawn(await layered([['Hidden', 'Shown']], (r) => ({ OFF: [r.Hidden] })), '', (doc, page) => page.node.Resources().lookup(PDFName.of('Properties')).lookup(PDFName.of('L1')).set(PDFName.of('MkLayer'), doc.context.obj(9)));
    expect((await layers(await build({ a: stray }, pagesFor('a', 1)))).shown).toEqual({ Hidden: [false], Shown: [true] });
  });

  it('knows which words are in a hidden layer', async () => {
    const a = await layered([['Hidden', 'Shown']], (r) => ({ OFF: [r.Hidden] }));
    const { items, runs } = await read(a);
    expect(items.map((i) => i.str)).toEqual(['always', 'Hidden', 'Shown']);
    expect(dropHidden(items, runs).map((i) => i.str)).toEqual(['always', 'Shown']);
  });
  it.each(['cid.pdf', 'quartz.pdf'])('finds every word of a real file (%s) where pdf.js lists it', async (name) => {
    const { items, runs } = await read(new Uint8Array(fs.readFileSync(`test/fixtures/${name}`)));
    expect(items.length).toBeGreaterThan(2);
    // Were everything hidden, everything would go: each word lies on a run.
    expect(dropHidden(items, runs.map((r) => ({ ...r, hidden: true })))).toEqual([]);
  });

  it('keeps the layer list with its headings, without layers no page uses, and leaves no marker behind', async () => {
    const a = await layered([['Kept', 'Second'], ['Gone']], (r) => ({ Order: [PDFString.of('Heading'), [r.Kept, r.Gone], [r.Gone]], RBGroups: [[r.Kept, r.Second]], Locked: [r.Kept] }));
    const bytes = await build({ a }, [pagesFor('a', 2)[0]]);
    const doc = await PDFDocument.load(bytes);
    const props = doc.catalog.lookup(PDFName.of('OCProperties'));
    const D = props.lookup(PDFName.of('D'));
    expect(props.lookup(PDFName.of('OCGs')).size()).toBe(2);
    expect(D.lookup(PDFName.of('Order')).size()).toBe(2);
    expect(D.lookup(PDFName.of('Order')).lookup(1).size()).toBe(1);
    expect(D.lookup(PDFName.of('RBGroups')).lookup(0).size()).toBe(2);
    expect(D.lookup(PDFName.of('Locked')).size()).toBe(1);
    expect(doc.context.enumerateIndirectObjects().some(([, o]) => String(o).includes('MkLayer'))).toBe(false);
  });
});
