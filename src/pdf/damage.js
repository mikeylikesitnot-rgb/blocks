/* Pages that would lose something silently when saved (BLK-137). pdf-lib can't parse some objects pdf.js can (a stray word
   in a font's dictionary, say). It keeps such an object as raw bytes, and copied to a new file those bytes still name the
   old file's objects; when the object sat in a compressed object stream, it and its neighbours are missing altogether.
   Either way the text or picture drawn with it is gone and nothing says so. Such a page is saved as an image instead
   (assemble in ops.js). An unreadable object that names no other object is copied whole, so it does no harm. */
import { PDFArray, PDFDict, PDFInvalidObject, PDFName, PDFRef, PDFStream } from 'pdf-lib';
import { lex, streamBytes } from './content.js';

const N = (s) => PDFName.of(s);
// Entries that aren't drawn, or lead away from the page. Never applied to names a file chooses (glyphs, looks, resources).
const SKIP = new Set(['Parent', 'P', 'Popup', 'IRT', 'Dest', 'A', 'AA', 'ToUnicode', 'Metadata', 'PieceInfo', 'OC', 'StructParent', 'StructParents', 'Resources', 'CharProcs']);
// Operator -> the kind of resource it names.
const USES = { Tf: 'Font', Do: 'XObject', gs: 'ExtGState', sh: 'Shading', cs: 'ColorSpace', CS: 'ColorSpace', scn: 'Pattern', SCN: 'Pattern' };
const WORDS = { Font: 'a font', XObject: 'a picture', Pattern: 'a pattern', Shading: 'a shading', ColorSpace: 'a colour', ExtGState: 'a drawing setting' };
const HIDDEN = 2; // annotation flag
const GONE = Symbol('gone'); // a reference to an object that was in an unreadable object stream

/** (page) -> null, or what the page draws with that would be lost ('a font'). A file with nothing unreadable costs one look. */
export function damageFinder(doc) {
  const { context } = doc;
  const text = new Map(); // unreadable object -> its dictionary, without any stream data
  for (const [, o] of context.enumerateIndirectObjects()) if (o instanceof PDFInvalidObject) text.set(o, new TextDecoder('latin1').decode(o.data).split(/\bstream\r?\n/)[0]);
  if (!text.size) return () => null;
  const holes = [...text.values()].some((t) => /\/Type\s*\/ObjStm\b/.test(t));
  const lost = (o) => o === GONE || (o instanceof PDFInvalidObject && /\d\s+\d+\s+R\b/.test(text.get(o) ?? ''));
  const get = (raw) => (raw instanceof PDFRef ? context.lookup(raw) ?? (holes ? GONE : undefined) : raw);
  const at = (dict, key) => (dict instanceof PDFDict ? get(dict.get(N(key))) : undefined);

  /** Would this object, or anything it is drawn with, be lost? `outer`: resources for a form or glyph that has none. */
  const reaches = (start, outer, forms) => {
    const seen = new Set();
    const todo = [start];
    while (todo.length) {
      const o = get(todo.pop());
      if (o === undefined || seen.has(o)) continue;
      seen.add(o);
      if (lost(o)) return true;
      if (o instanceof PDFArray) { for (const v of o.asArray()) todo.push(v); continue; }
      const dict = o instanceof PDFStream ? o.dict : o;
      if (!(dict instanceof PDFDict)) continue;
      const glyphs = at(dict, 'CharProcs'); // a Type3 font: each glyph is a small drawing
      if (lost(glyphs)) return true;
      const own = at(dict, 'Resources') ?? outer;
      const drawing = o instanceof PDFStream && (at(dict, 'Subtype') === N('Form') || at(dict, 'PatternType') !== undefined);
      if (!forms.has(o) && (drawing || glyphs instanceof PDFDict)) {
        forms.add(o);
        for (const s of drawing ? [o] : glyphs.values()) if (drawn([s], own, forms)) return true;
      }
      if (glyphs instanceof PDFDict) for (const v of glyphs.values()) todo.push(v);
      for (const [k, v] of dict.entries()) if (!SKIP.has(k.decodeText())) todo.push(v);
    }
    return false;
  };
  const known = new Map(); // object -> Map(outer resources -> answer): pages share fonts and pictures
  const broken = (o, outer) => {
    if (!known.has(o)) known.set(o, new Map());
    const answers = known.get(o);
    if (!answers.has(outer)) answers.set(outer, reaches(o, outer, new Set()));
    return answers.get(outer);
  };

  /** null, or which resource named by `streams` (one after the other, as a page's parts are) would be lost. */
  const drawn = (streams, resources, forms) => {
    const parts = streams.map(get);
    if (parts.some(lost)) return 'its content';
    if (lost(resources)) return 'its fonts and pictures';
    if (!(resources instanceof PDFDict)) return null;
    const used = new Map(); // `${kind} ${name}`: each is looked at once
    const use = (kind, name) => { if (name) used.set(`${kind} ${name}`, [kind, name]); };
    try {
      // Joined first: an operator may stand in the next part.
      const bytes = parts.filter((s) => s !== undefined).map((s) => streamBytes(s));
      const all = new Uint8Array(bytes.reduce((n, b) => n + b.length + 1, 0)).fill(10);
      bytes.reduce((n, b) => { all.set(b, n); return n + b.length + 1; }, 0);
      for (const { op, args, dict } of lex(all)) {
        if (op === 'BI') use('ColorSpace', (dict.CS ?? dict.ColorSpace)?.name);
        else if (USES[op]) use(USES[op], (op === 'Tf' ? args[0] : args[args.length - 1])?.name);
      }
    } catch { // content that can't be read here may use any of them
      for (const kind of Object.keys(WORDS)) { const group = at(resources, kind); if (group instanceof PDFDict) for (const k of group.keys()) use(kind, k.decodeText()); }
    }
    for (const [kind, name] of used.values()) {
      const group = at(resources, kind);
      const o = at(group, name);
      if (lost(group) || lost(o) || (o && (forms ? reaches(o, resources, forms) : broken(o, resources)))) return WORDS[kind];
    }
    return null;
  };

  const inPage = (page) => {
    const contents = get(page.node.get(N('Contents')));
    const hit = drawn(contents instanceof PDFArray ? contents.asArray() : [contents], get(page.node.getInheritableAttribute(N('Resources'))));
    if (hit) return hit;
    const notes = get(page.node.get(N('Annots')));
    if (lost(notes)) return 'its notes and fields';
    for (const raw of notes instanceof PDFArray ? notes.asArray() : []) {
      const note = get(raw);
      // A link or a note's pop-up shows nothing itself, so it isn't worth the page's text; nor is one nobody can see.
      if (note instanceof PDFInvalidObject ? /\/Subtype\s*\/(Link|Popup)\b/.test(text.get(note) ?? '') : note === GONE) continue;
      if (lost(note)) return 'a note or field';
      if (!(note instanceof PDFDict) || at(note, 'Subtype') === N('Popup') || ((at(note, 'F')?.asNumber?.() ?? 0) & HIDDEN)) continue;
      const look = at(note, 'AP');
      const normal = at(look, 'N');
      if (lost(look) || lost(normal)) return 'a note or field';
      // One look, or one for each state (a checkbox: ticked and not).
      for (const s of normal instanceof PDFDict ? normal.values() : [normal]) if (s && (lost(get(s)) || broken(get(s)))) return 'a note or field';
    }
    return null;
  };
  // This check only ever adds safety: a file it can't follow is saved as it was before.
  return (page) => { try { return inPage(page); } catch { return null; } };
}
