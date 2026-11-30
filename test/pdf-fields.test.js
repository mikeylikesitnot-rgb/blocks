import { describe, it, expect } from 'vitest';
import { PDFArray, PDFCheckBox, PDFDict, PDFDocument, PDFName, PDFSignature, PDFTextField } from 'pdf-lib';
import { buildPdf } from '../src/pdf/ops.js';
import { pagesFor, rotatePages } from '../src/pdf/model.js';
import { addMark } from '../src/pdf/marks.js';
import { drawableMark } from '../src/pdf/shapes.js';
import { pathRules, subpaths } from '../src/pdf/pageObjects.js';
import { commentGroups } from '../src/pdf/comments.js';
import {
  FIELD_VALUES, cleanLabel, cleanName, detectFields, fieldCount, fieldMark, fieldNames, kindForLabel, labelFor, suggestName,
  underscoreRuns, uniqueName, validField,
} from '../src/pdf/fields.js';

// PH-230: form fields I create (model, AcroForm output) and Detect fields.
const OPS = {
  setLineWidth: 2, save: 10, restore: 11, transform: 12, stroke: 20, closeStroke: 21, fill: 22, eoFill: 23, fillStroke: 24,
  eoFillStroke: 25, closeFillStroke: 26, closeEOFillStroke: 27, endPath: 28, beginAnnotation: 80, endAnnotation: 81,
  paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, beginGroup: 76, endGroup: 77, constructPath: 91,
};
const list = (...ops) => ({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1] || null) });
const M = 0; const L = 1; const Z = 4;
const line = (x0, y0, x1, y1) => [M, x0, y0, L, x1, y1];
const rect = (x, y, w, h) => [M, x, y, L, x + w, y, L, x + w, y + h, L, x, y + h, Z];
const path = (paint, data) => [OPS.constructPath, [paint, [Float32Array.from(data)], null]];
const text = (id, x, y, str, size = 10) => ({ id, x, y, w: str.length * size * 0.5, size, ascent: 0.75, descent: -0.25, text: str });
const blank = async (n = 1) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i += 1) d.addPage([612, 792]); return d.save(); };
const field = (id, kind, name, b, extra) => ({ id, type: 'field', kind, name, required: false, rot: 0, box: b, ...(kind === 'text' || kind === 'date' ? { size: 0 } : null), ...(kind === 'date' ? { format: 'mm/dd/yyyy' } : null), ...extra });

describe('field names', () => {
  it('cleans and keeps names unique', () => {
    expect(cleanName('  Buyer.name \n ')).toBe('Buyer name');
    expect(uniqueName('text_1', new Set(['text_1', 'text_1_2']))).toBe('text_1_3');
    expect(suggestName('text', '', new Set(['text_1']))).toBe('text_2');
    expect(suggestName('checkbox', '', new Set())).toBe('checkbox_1');
    expect(suggestName('text', 'Buyer name', new Set(['Buyer name']))).toBe('Buyer name_2');
  });

  it('reads the label before a blank and guesses its kind', () => {
    expect(cleanLabel('Buyer name: ______')).toBe('Buyer name');
    expect(cleanLabel('____')).toBe('');
    expect(kindForLabel('Date of sale')).toBe('date');
    expect(kindForLabel('Buyer signature')).toBe('signature');
    expect(kindForLabel('Sign here')).toBe('signature');
    expect(kindForLabel('Designer')).toBe('text');
    expect(kindForLabel('Date', 'checkbox')).toBe('checkbox');
    expect(kindForLabel('Date signed')).toBe('date');
    expect(kindForLabel('Signature date')).toBe('date');
    expect(kindForLabel('Signed by')).toBe('signature');
    const lines = [text('l1', 72, 700, 'Buyer name:'), text('l2', 72, 740, 'Vehicle')];
    expect(labelFor(lines, { x: 140, y: 698, w: 200, h: 16 })).toBe('Buyer name');
    // A label over a box.
    expect(labelFor([text('l3', 300, 620, 'Notes')], { x: 300, y: 560, w: 200, h: 50 })).toBe('Notes');
  });

  it('collects names, counts fields and checks kept ones', () => {
    const two = pagesFor('a', 2);
    const pages = addMark(addMark(two, two[0].key, field('f1', 'text', 'A', { x: 0, y: 0, w: 10, h: 10 })), two[1].key, field('f2', 'checkbox', 'B', { x: 0, y: 0, w: 10, h: 10 }));
    expect([...fieldNames(pages)]).toEqual(['A', 'B']);
    expect([...fieldNames(pages, 'f1')]).toEqual(['B']);
    expect(fieldCount(pages)).toBe(2);
    expect(validField(pages[0].marks[0])).toBe(true);
    expect(drawableMark({ id: 'x', type: 'field', kind: 'radio', name: 'n', box: { x: 0, y: 0, w: 1, h: 1 } })).toBe(false);
    expect(drawableMark({ id: 'x', type: 'field', kind: 'text', name: '', box: { x: 0, y: 0, w: 1, h: 1 } })).toBe(false);
    const m = fieldMark({ kind: 'date', box: { x: 1, y: 2, w: 3, h: 4 }, name: 'date_1' });
    expect(m).toMatchObject({ type: 'field', kind: 'date', size: 0, format: 'mm/dd/yyyy', required: false });
    // Fields aren't comments: the Comments panel leaves them out.
    expect(commentGroups(pages)).toEqual([]);
  });
});

describe('Detect fields', () => {
  it('reads level lines, thin bars and outlined boxes from the operator list (skipping annotations)', () => {
    const got = pathRules(list(
      [OPS.setLineWidth, [0.5]], path(OPS.stroke, line(140, 700, 340, 700)),
      [OPS.save], [OPS.transform, [1, 0, 0, 1, 0, -100]], path(OPS.stroke, rect(72, 500, 12, 12)), [OPS.restore],
      path(OPS.fill, rect(72, 300, 200, 1)), // a rule drawn as a thin filled bar
      path(OPS.fill, rect(0, 0, 612, 792)), // a background: not a box
      path(OPS.stroke, line(100, 100, 100, 300)), // vertical
      [OPS.beginAnnotation, ['a', [0, 0, 1, 1], [1, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, 0]]], path(OPS.stroke, rect(10, 10, 50, 20)), [OPS.endAnnotation],
    ), OPS);
    expect(got.hlines).toEqual([{ x0: 140, x1: 340, y: 700 }, { x0: 72, x1: 272, y: 300.5 }]);
    expect(got.rects).toEqual([{ x: 72, y: 400, w: 12, h: 12 }]);
    expect(subpaths([M, 0, 0, L, 1, 0, M, 5, 5, L, 6, 5, Z])).toHaveLength(2);
    // A zero-height `re` stroked as an underline comes as moveTo, lineTo, closePath.
    expect(pathRules(list(path(OPS.stroke, [M, 100, 200, L, 300, 200, Z])), OPS).hlines).toEqual([{ x0: 100, x1: 300, y: 200 }]);
  });

  it('finds underscore runs in text', () => {
    const runs = underscoreRuns([text('a', 72, 600, 'Date: ________')]);
    expect(runs).toHaveLength(1);
    expect(runs[0].x0).toBeCloseTo(72 + 6 * 5, 3);
    expect(runs[0].x1).toBeCloseTo(72 + 14 * 5, 3);
  });

  it('proposes text, date, signature and checkbox fields; skips filled-in blanks, rules and existing fields', () => {
    const lines = [
      text('l1', 72, 700, 'Buyer name:'),
      text('l2', 72, 660, 'Date: ________'),
      text('l3', 72, 620, 'Buyer signature'),
      text('l4', 90, 580, 'Extended warranty'),
      text('l5', 72, 540, 'Seller:'),
      text('l6', 120, 542, 'NextGen Cars'), // already written on its line
      text('l7', 72, 500, 'Notes'),
    ];
    const rules = {
      hlines: [
        { x0: 140, x1: 340, y: 700 },
        { x0: 160, x1: 360, y: 620 },
        { x0: 110, x1: 300, y: 540 },
        { x0: 36, x1: 576, y: 760 }, // a full-width rule
        { x0: 400, x1: 500, y: 450 }, // where a field already is
      ],
      rects: [{ x: 72, y: 578, w: 12, h: 12 }, { x: 72, y: 440, w: 220, h: 50 }],
    };
    const got = detectFields({ lines, rules, existing: [{ x: 400, y: 450, w: 100, h: 18 }], taken: new Set(['Buyer name']) });
    const byName = Object.fromEntries(got.map((s) => [s.name, s]));
    expect(Object.keys(byName).sort()).toEqual(['Buyer name_2', 'Buyer signature', 'Date', 'Extended warranty', 'Notes'].sort());
    expect(byName['Buyer name_2']).toMatchObject({ kind: 'text', box: { x: 140, y: 701, w: 200 } });
    expect(byName.Date.kind).toBe('date');
    expect(byName['Buyer signature']).toMatchObject({ kind: 'signature', box: { h: 28 } });
    expect(byName['Extended warranty']).toMatchObject({ kind: 'checkbox', box: { x: 73, y: 579, w: 10, h: 10 } });
    expect(byName.Notes.kind).toBe('text');
    // Top to bottom.
    expect(got[0].name).toBe('Buyer name_2');
    expect(new Set(got.map((s) => s.id)).size).toBe(got.length);
  });
});

describe('fields in the download (AcroForm)', () => {
  const build = async (marks, opts = {}, src) => {
    const bytes = src || await blank();
    let pages = pagesFor('a', 1);
    for (const m of marks) pages = addMark(pages, pages[0].key, m);
    if (opts.rotate) pages = rotatePages(pages, [pages[0].key], opts.rotate);
    return PDFDocument.load(await buildPdf(new Map([['a', bytes]]), pages, opts));
  };

  it('writes text, checkbox, date and signature fields with names, required, size, values and date actions', async () => {
    const doc = await build([
      field('f1', 'text', 'Buyer name', { x: 100, y: 600, w: 200, h: 20 }, { required: true, size: 12 }),
      field('f2', 'checkbox', 'Warranty', { x: 100, y: 560, w: 14, h: 14 }),
      field('f3', 'date', 'Date', { x: 100, y: 520, w: 100, h: 20 }, { format: 'yyyy-mm-dd' }),
      field('f4', 'signature', 'Buyer signature', { x: 100, y: 450, w: 180, h: 36 }, { required: true }),
    ], { fieldValues: { f1: 'Jordan Reyes', f2: true } });
    const form = doc.getForm();
    const names = form.getFields().map((f) => f.getName());
    expect(names).toEqual(['Buyer name', 'Warranty', 'Date', 'Buyer signature']);
    const tf = form.getTextField('Buyer name');
    expect(tf.getText()).toBe('Jordan Reyes');
    expect(tf.isRequired()).toBe(true);
    expect(tf.acroField.getDefaultAppearance()).toContain('12 Tf');
    const [w] = tf.acroField.getWidgets();
    expect(w.getRectangle()).toEqual({ x: 100, y: 600, width: 200, height: 20 });
    expect(form.getCheckBox('Warranty').isChecked()).toBe(true);
    const date = form.getField('Date');
    expect(date).toBeInstanceOf(PDFTextField);
    const aa = date.acroField.dict.lookup(PDFName.of('AA'), PDFDict);
    expect(aa.lookup(PDFName.of('F'), PDFDict).lookup(PDFName.of('JS')).decodeText()).toBe('AFDate_FormatEx("yyyy-mm-dd");');
    expect(aa.lookup(PDFName.of('K'), PDFDict).lookup(PDFName.of('JS')).decodeText()).toBe('AFDate_KeystrokeEx("yyyy-mm-dd");');
    const sig = form.getField('Buyer signature');
    expect(sig).toBeInstanceOf(PDFSignature);
    expect(sig.isRequired()).toBe(true);
    expect(sig.acroField.dict.get(PDFName.of('FT'))).toBe(PDFName.of('Sig'));
    // Every widget is on the page.
    const annots = doc.getPage(0).node.Annots();
    expect(annots).toBeInstanceOf(PDFArray);
    expect(annots.size()).toBe(4);
  });

  it('keeps the file’s own fields working and gives a clashing new field its own name', async () => {
    const src = await PDFDocument.create();
    const pg = src.addPage([612, 792]);
    const own = src.getForm().createTextField('Buyer name');
    own.addToPage(pg, { x: 50, y: 50, width: 100, height: 20 });
    const doc = await build([field('f1', 'text', 'Buyer name', { x: 100, y: 600, w: 200, h: 20 })],
      { forms: new Map([['a', { 'Buyer name': 'Own value' }]]), fieldValues: { f1: 'New value' } }, await src.save());
    const form = doc.getForm();
    expect(form.getFields().map((f) => f.getName()).sort()).toEqual(['Buyer name', 'Buyer name_2']);
    expect(form.getTextField('Buyer name').getText()).toBe('Own value');
    expect(form.getTextField('Buyer name_2').getText()).toBe('New value');
  });

  it('turns a field with its page: the widget covers the box and carries the turn', async () => {
    const doc = await build([field('f1', 'text', 'Side', { x: 100, y: 300, w: 20, h: 200 }, { rot: 90 })]);
    const [w] = doc.getForm().getTextField('Side').acroField.getWidgets();
    const r = w.getRectangle();
    expect(r.x).toBeCloseTo(100, 3);
    expect(r.y).toBeCloseTo(300, 3);
    expect(r.width).toBeCloseTo(20, 3);
    expect(r.height).toBeCloseTo(200, 3);
    expect(w.getAppearanceCharacteristics()?.getRotation()).toBe(90);
  });

  it('Lock form flattens the file’s fields and mine; unsupported text in a locked field is an error', async () => {
    const src = await PDFDocument.create();
    const pg = src.addPage([612, 792]);
    src.getForm().createTextField('Own').addToPage(pg, { x: 50, y: 50, width: 100, height: 20 });
    const doc = await build([
      field('f1', 'text', 'Mine', { x: 100, y: 600, w: 200, h: 20 }),
      field('f2', 'signature', 'Sig', { x: 100, y: 450, w: 180, h: 36 }),
      field('f3', 'checkbox', 'Box', { x: 100, y: 400, w: 14, h: 14 }),
    ], { lockForms: true, forms: new Map([['a', { Own: 'x' }]]), fieldValues: { f1: 'Hello', f3: true } }, await src.save());
    expect(doc.getForm().getFields()).toHaveLength(0);
    await expect(build([field('f1', 'text', 'Mine', { x: 100, y: 600, w: 200, h: 20 })], { lockForms: true, fieldValues: { f1: 'hi 😀' } }))
      .rejects.toThrow(/Lock form can’t draw/);
  });

  it('a signature field signed in the workbench is left out (the signature image is the signature)', async () => {
    const doc = await build([
      field('f1', 'signature', 'Sig', { x: 100, y: 450, w: 180, h: 36 }, { required: true }),
      field('f2', 'signature', 'Other', { x: 100, y: 350, w: 180, h: 36 }),
      { id: 'i1', type: 'image', kind: 'signature', fieldId: 'f1', rot: 0, box: { x: 100, y: 450, w: 120, h: 36 },
        src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' },
    ]);
    expect(doc.getForm().getFields().map((f) => f.getName())).toEqual(['Other']);
  });

  it('values live under their own key and never reach a source file’s form', async () => {
    expect(FIELD_VALUES.startsWith('@')).toBe(true);
    const doc = await build([field('f1', 'checkbox', 'C', { x: 10, y: 10, w: 12, h: 12 })], { forms: new Map([[FIELD_VALUES, { f1: true }]]) });
    expect(doc.getForm().getField('C')).toBeInstanceOf(PDFCheckBox);
    expect(doc.getForm().getCheckBox('C').isChecked()).toBe(false);
  });
});

describe('the file’s own field names (pdf.js 6 gives a Map)', () => {
  it('formFieldNames reads a Map or an object', async () => {
    const { formFieldNames } = await import('../src/pdf/render.js');
    expect(typeof formFieldNames).toBe('function');
    expect(await formFieldNames({ getFieldObjects: async () => new Map([['Stock #', []], ['a.b', []]]) })).toEqual(['Stock #', 'a.b']);
    expect(await formFieldNames({ getFieldObjects: async () => ({ x: [] }) })).toEqual(['x']);
    expect(await formFieldNames({ getFieldObjects: async () => null })).toEqual([]);
  });
});
