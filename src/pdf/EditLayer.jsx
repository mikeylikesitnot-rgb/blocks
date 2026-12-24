import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '../cx.js';
import { Button } from '../Button.jsx';
import { useToast } from '../Overlay.jsx';
import { pageFields, pageViewport } from './render.js';
import {
  boxFrom, editMark, inkBox, newMarkId, shiftMark, shortDate, stampDate, unsupportedChars, uprightSize,
} from './marks.js';
import { EditedLine, TextLines, lineBox } from './TextLines.jsx';
import {
  boxContents, charAt, charsOf, hitText, markupMark, ordered, selRects, selSegments, selText, textOffsets, wordAt,
} from './select.js';
import { imageAt } from './pageObjects.js';
import { isRemoval, removalMark } from './redact.js';
import { markName } from './comments.js';
import {
  CALLOUT_PAD, CALLOUT_WIDTH, DEFAULT_SIZE, HANDLES, LINE_HEIGHT, SHAPE_TOOLS, arrowHead, calloutAnchor, calloutHeight,
  calloutLines, handlePoint, lineBounds, resizeRect, snap45, squareFrom,
} from './shapes.js';
import { DEFAULT_FIELD, FIELD_KINDS, FIELD_TOOLS, MIN_FIELD, datePlaceholder, fieldLabel, fieldMark, labelFor, suggestName } from './fields.js';
import { FieldProps } from './FieldProps.jsx';
import { CheckIcon, XIcon } from '../icons.jsx';

const RESIZABLE = new Set(['hl', 'image', 'stamp']);
const KEEP_RATIO = new Set(['image', 'stamp']);
const isLine = (m) => m?.type === 'shape' && (m.shape === 'line' || m.shape === 'arrow');
const isBoxShape = (m) => m?.type === 'shape' && !isLine(m);
const isCallout = (m) => m?.type === 'shape' && m.shape === 'callout';
// Marks with 8 box handles: box shapes and form fields (PH-230 reuses the shapes' handles).
const hasBoxHandles = (m) => isBoxShape(m) || m?.type === 'field';
const r2 = (n) => Math.round(n * 100) / 100;
const POPUP_GAP = 8;

/** Width and height in points of typed text at `size` (Helvetica metrics, as the PDF writer uses). */
function measureText(text, size) {
  const lines = String(text || '').split('\n');
  let w = 0;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${size}px Helvetica, Arial, sans-serif`;
    for (const line of lines) w = Math.max(w, ctx.measureText(line).width);
  } catch {
    w = Math.max(...lines.map((l) => l.length)) * size * 0.5;
  }
  return { w: Math.max(w + 4, size * 3), h: size * lines.length + size * 0.3 };
}

/* Marks and form fields drawn over the page being read, plus the tools that
   make them. Positions are kept in PDF points (see marks.js) and turned into
   pixels with pdf.js, so they stay put through zoom and rotation. */
export function EditLayer({
  doc, page, width, tool, opts, placing, onPlaced, selected, onSelect, edit, values, setValue, onNote,
  getLines, sampleFor, onLines, linesVersion, getImages, onTool, active = true,
  fieldValues, setFieldValue, takenNames = new Set(), onSignField, suggestions, onSuggestion,
  signers = null, signer = null,
}) {
  // Fields only (BLK-121): each new field belongs to the current signer, drawn in that signer's colour.
  const signerOf = (m) => (signers || []).find((x) => x.value === m.signer) || null;
  const toast = useToast();
  const layer = useRef(null);
  const uid = useId();
  const [vp, setVp] = useState(null);
  const [fields, setFields] = useState([]);
  const [draft, setDraft] = useState(null);
  const [editing, setEditingState] = useState(null); // { id, isNew } while a text mark is being typed
  const editingRef = useRef(null); // the same, readable by blur and pointer handlers of one render
  const setEditing = (v) => { editingRef.current = v; setEditingState(v); };
  // Edit text: the page's lines, and the line open in the editor.
  const [text, setText] = useState(null); // { lines, view }
  const [lineOpen, setLineOpenState] = useState(null);
  const lineRef = useRef(null);
  const setLineOpen = (v) => { lineRef.current = v; setLineOpenState(v); };
  // Select tool (PH-225): what is picked on the page besides a mark, and the page's images.
  // pick: { kind: 'text', a, b } (carets, see select.js) | { kind: 'image', image } | { kind: 'box', box, text, markIds, imageIds }
  const [pick, setPick] = useState(null);
  const [images, setImages] = useState([]);
  const clicks = useRef(null); // the last press, to count double and triple clicks
  const caret = useRef(null); // where the last plain click left the caret, for Shift-click
  const pendingLine = useRef(null); // { id, range } to open once Edit text has the page's lines

  useEffect(() => {
    let gone = false;
    if ((tool !== 'edittext' && tool !== 'select') || !doc || !getLines) return undefined;
    Promise.resolve().then(() => getLines(page)).then((t) => {
      if (gone) return;
      setText(t);
      onLines?.(t.lines.length);
      const pend = pendingLine.current;
      if (tool === 'edittext' && pend) {
        pendingLine.current = null;
        const line = t.lines.find((l) => l.id === pend.id);
        if (line) openLine(line, pend.range);
      }
    }).catch(() => { if (!gone) { setText({ lines: [], view: [0, 0, 612, 792] }); onLines?.(0); } });
    return () => { gone = true; };
  }, [tool, doc, page.src, page.index, linesVersion]);

  useEffect(() => {
    let gone = false;
    if (tool !== 'select' || !doc || !getImages) return undefined;
    Promise.resolve().then(() => getImages(page)).then((l) => { if (!gone) setImages(l || []); }).catch(() => { if (!gone) setImages([]); });
    return () => { gone = true; };
  }, [tool, doc, page.src, page.index]);

  useEffect(() => {
    if (tool !== 'select') setPick(null);
    if (layer.current) layer.current.style.cursor = ''; // the I-beam belongs to the Select tool only
  }, [tool]);
  // In the continuous Read view (PH-228) each drawn page has a layer; work moves to another page, so this one lets go
  // of its selection and saves a line left open in the editor.
  useEffect(() => { if (!active) { setPick(null); saveLine(); } }, [active]);
  // A new read of the page (OCR) changes its lines: carets into the old ones no longer apply.
  useEffect(() => { setPick((k) => (k?.kind === 'text' ? null : k)); }, [linesVersion]);

  // Leaving the page or the tool keeps what was typed: the open line is saved, not dropped.
  useEffect(() => () => { saveLine(); }, [page.key, tool]);

  useEffect(() => {
    let gone = false;
    if (!doc || !width) return undefined;
    pageViewport(doc, page.index, page.rotate, width).then((v) => { if (!gone) setVp(v); }).catch(() => {});
    return () => { gone = true; };
  }, [doc, page.index, page.rotate, width]);

  useEffect(() => {
    let gone = false;
    if (!doc) return undefined;
    pageFields(doc, page.index).then((f) => { if (!gone) setFields(f); }).catch(() => setFields([]));
    return () => { gone = true; };
  }, [doc, page.index]);

  useEffect(() => { editingRef.current = null; setEditingState(null); setDraft(null); }, [page.key]);
  // PH-236: a text box or callout whose size was changed from the Format tab / Properties panel comes marked `refit`;
  // its box is measured again here (visual top-left kept, as typing does), in the same undo step.
  const refit = useRef(null);
  useEffect(() => { refit.current?.(); }, [page.marks, vp]);

  if (!vp) return null;

  const marks = page.marks || [];
  const rectOf = (box) => {
    const [ax, ay] = vp.toView([box.x, box.y]);
    const [bx, by] = vp.toView([box.x + box.w, box.y + box.h]);
    return { left: Math.min(ax, bx), top: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
  };
  const boxOf = (r) => boxFrom(vp.toPdf([r.left, r.top]), vp.toPdf([r.left + r.width, r.top + r.height]));
  const pt = (e) => {
    const r = layer.current.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const turn = (m) => ((((vp.angle - (m.rot || 0)) % 360) + 360) % 360);
  /** A box for upright content {w, h} (points) whose visual top-left stays at (left, top). */
  const boxAt = (left, top, up, d = 0) => {
    const sideways = d === 90 || d === 270;
    return boxOf({ left, top, width: (sideways ? up.h : up.w) * vp.scale, height: (sideways ? up.w : up.h) * vp.scale });
  };
  const centred = (p, up) => boxAt(p[0] - (up.w * vp.scale) / 2, p[1] - (up.h * vp.scale) / 2, up);

  const withText = (m, text) => {
    const r = rectOf(m.box);
    return { ...m, text, box: boxAt(r.left, r.top, measureText(text, m.size), turn(m)) };
  };
  refit.current = () => {
    for (const m of page.marks || []) {
      if (!m.refit) continue;
      const box = m.type === 'text' ? withText(m, m.text).box : boxOf(fitCallout(m, rectOf(m.box)));
      edit.patch(m.id, ({ refit: _done, ...rest }) => ({ ...rest, box }));
    }
  };

  /** Follow the pointer until it is released. */
  const track = (e, onMove, onUp) => {
    const el = layer.current;
    el.setPointerCapture?.(e.pointerId);
    const move = (ev) => onMove(pt(ev), ev);
    const up = (ev) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      onUp?.(pt(ev), ev);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const onDown = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest?.('[data-mk-field],[data-mk-mark],textarea,.mk-pdf-line-input,[data-mk-chip]')) return;
    // Take focus from the thumbnails (so Delete acts on marks, not pages) and finish any open text box.
    layer.current?.focus({ preventScroll: true });
    finishEditing();
    if (tool === 'edittext' && !placing) { saveLine(); return; }
    const p = pt(e);
    const rot = vp.angle;
    if (placing) {
      const target = placing.kind === 'initials' ? 60 : 160;
      const up = { w: target, h: (target * placing.h) / placing.w };
      const mark = { id: newMarkId(), type: 'image', kind: placing.kind, src: placing.src, rot, box: centred(p, up) };
      edit.add(mark);
      onSelect(mark.id);
      onPlaced();
      return;
    }
    if (tool === 'select') { selectDown(e, p); return; }
    e.preventDefault();
    if (SHAPE_TOOLS.has(tool)) { shapeDown(e, p, rot); return; }
    if (FIELD_TOOLS.has(tool)) { fieldDown(e, p, rot); return; }
    if (tool === 'hl') {
      setDraft({ type: 'hl', a: p, b: p });
      track(e, (q) => setDraft({ type: 'hl', a: p, b: q }), (q) => {
        setDraft(null);
        let r = { left: Math.min(p[0], q[0]), top: Math.min(p[1], q[1]), width: Math.abs(q[0] - p[0]), height: Math.abs(q[1] - p[1]) };
        if (r.width < 4) return;
        if (r.height < 6) r = { ...r, top: (p[1] + q[1]) / 2 - 7 * vp.scale, height: 14 * vp.scale };
        edit.add({ id: newMarkId(), type: 'hl', color: opts.hlColor, rot, box: boxOf(r) });
      });
    } else if (tool === 'ink') {
      const pts = [p];
      setDraft({ type: 'ink', pts: [p] });
      track(e, (q) => { pts.push(q); setDraft({ type: 'ink', pts: [...pts] }); }, () => {
        setDraft(null);
        const points = pts.map((q) => vp.toPdf(q).map((n) => Math.round(n * 100) / 100));
        if (points.length < 2) points.push([points[0][0] + 0.5, points[0][1]]);
        edit.add({ id: newMarkId(), type: 'ink', color: opts.inkColor, width: 2, rot, points, box: inkBox(points, 2) });
      });
    } else if (tool === 'text' || tool === 'date') {
      const text = tool === 'date' ? shortDate() : '';
      const size = opts.textSize;
      const up = measureText(text || ' ', size);
      const mark = { id: newMarkId(), type: 'text', text, size, color: opts.textColor, rot, box: boxAt(p[0], p[1] - (up.h * vp.scale) / 2, up) };
      edit.add(mark);
      onSelect(mark.id);
      if (tool === 'text') setEditing({ id: mark.id, isNew: true });
    } else if (tool === 'stamp') {
      const mark = { id: newMarkId(), type: 'stamp', label: opts.stamp, date: stampDate(), rot, box: centred(p, { w: 120, h: 40 }) };
      edit.add(mark);
      onSelect(mark.id);
    } else if (tool === 'note') {
      const mark = { id: newMarkId(), type: 'note', text: '', rot, box: boxAt(p[0], p[1], { w: 20, h: 20 }) };
      edit.add(mark);
      onSelect(mark.id);
      onNote(mark, true);
    }
  };

  /* Shape tools (PH-229): drag to draw (Shift: square, circle, 45° lines); a click makes a default-size shape.
     A callout's drag goes from the point it calls out to where its box goes. The new shape is picked with the
     Select tool on, so it can be moved and resized straight away; a callout opens for typing. */
  function shapeDown(e, p, rot) {
    const shape = tool;
    const ends = (q, ev) => {
      if (!ev?.shiftKey || shape === 'callout') return q;
      return shape === 'line' || shape === 'arrow' ? snap45(p, q) : squareFrom(p, q);
    };
    setDraft({ type: 'shape', shape, a: p, b: p });
    track(e, (q, ev) => setDraft({ type: 'shape', shape, a: p, b: ends(q, ev) }), (q, ev) => {
      setDraft(null);
      if (ev?.type === 'pointercancel') return;
      const b = ends(q, ev);
      const moved = Math.hypot(b[0] - p[0], b[1] - p[1]) >= 4;
      const s = vp.scale;
      const style = { color: opts.shapeColor, width: opts.shapeWidth, fill: opts.shapeFill || null, fillOpacity: opts.shapeFillOpacity ?? 1 };
      let mark = { id: newMarkId(), type: 'shape', shape, ...style, rot };
      if (shape === 'line' || shape === 'arrow') {
        const end = moved ? b : [p[0] + DEFAULT_SIZE.w * s, p[1]];
        const pts = [vp.toPdf(p).map(r2), vp.toPdf(end).map(r2)];
        mark = { ...mark, pts, box: lineBounds(pts, style.width, shape === 'arrow') };
      } else if (shape === 'callout') {
        const size = opts.textSize;
        const at = moved ? b : [p[0] + 40 * s, p[1] - 50 * s];
        const up = { w: CALLOUT_WIDTH, h: calloutHeight('', size, CALLOUT_WIDTH) };
        const left = at[0] < p[0] ? at[0] - up.w * s : at[0];
        mark = { ...mark, text: '', size, tip: vp.toPdf(p).map(r2), box: boxAt(left, at[1] - (up.h * s) / 2, up) };
      } else {
        const r = moved
          ? { left: Math.min(p[0], b[0]), top: Math.min(p[1], b[1]), width: Math.max(4 * s, Math.abs(b[0] - p[0])), height: Math.max(4 * s, Math.abs(b[1] - p[1])) }
          : { left: p[0], top: p[1], width: DEFAULT_SIZE.w * s, height: (shape === 'oval' ? DEFAULT_SIZE.w : DEFAULT_SIZE.h) * s };
        mark = { ...mark, box: boxOf(r) };
      }
      edit.add(mark);
      onTool?.('select');
      onSelect(mark.id);
      if (shape === 'callout') setEditing({ id: mark.id, isNew: true });
    });
  }

  /* Form field tools (PH-230): drag a box (or click for a default size). The new field gets a unique name (the label
     before it when the page has one, else kind_n), is picked with the Select tool on, and can be filled straight away. */
  function fieldDown(e, p, rot) {
    const kind = FIELD_TOOLS.get(tool);
    setDraft({ type: 'field', a: p, b: p });
    track(e, (q) => setDraft({ type: 'field', a: p, b: q }), (q, ev) => {
      setDraft(null);
      if (ev?.type === 'pointercancel') return;
      const s = vp.scale;
      // A flat drag along a line keeps its width (the height gets the minimum).
      const moved = Math.abs(q[0] - p[0]) >= 4 || Math.abs(q[1] - p[1]) >= 4;
      const def = DEFAULT_FIELD[kind];
      const sideways = rot === 90 || rot === 270;
      const r = moved
        ? { left: Math.min(p[0], q[0]), top: Math.min(p[1], q[1]), width: Math.max(MIN_FIELD * s, Math.abs(q[0] - p[0])), height: Math.max(MIN_FIELD * s, Math.abs(q[1] - p[1])) }
        : kind === 'checkbox'
          ? { left: p[0] - (def.w * s) / 2, top: p[1] - (def.h * s) / 2, width: def.w * s, height: def.h * s }
          : { left: p[0], top: p[1] - ((sideways ? def.w : def.h) * s) / 2, width: (sideways ? def.h : def.w) * s, height: (sideways ? def.w : def.h) * s };
      const box = boxOf(r);
      const mark = fieldMark({ kind, box, rot, name: suggestName(kind, '', takenNames), signer: signers ? signer : null });
      edit.add(mark);
      onTool?.('select');
      onSelect(mark.id);
      // Name it after its label when the page has one ("Buyer name"); not an undo step of its own.
      Promise.resolve().then(() => getLines?.(page)).then((t) => {
        const label = labelFor(t?.lines || [], box);
        if (label) edit.patch(mark.id, (m) => (m.name === mark.name ? { ...m, name: suggestName(kind, label, takenNames) } : m));
      }).catch(() => {});
    });
  }

  /* Select tool: a press on the page's words selects text (drag by letter, double-click a word,
     triple-click a line, Shift-click extends); elsewhere a click picks the image under it and a
     drag draws a box. On a phone a tap picks a word or an image; dragging scrolls. */
  function selectDown(e, p, markId = null) {
    onSelect(null);
    const lines = text?.lines || [];
    const q = vp.toPdf(p);
    const touch = e.pointerType === 'touch';
    const last = clicks.current;
    const n = last && e.timeStamp - last.t < 450 && Math.hypot(p[0] - last.p[0], p[1] - last.p[1]) < 6 ? last.n + 1 : 1;
    clicks.current = { t: e.timeStamp, p, n };
    const hit = hitText(lines, q, true);
    // On my markup (highlight, underline, strike) a plain click picks the mark; a drag or double-click selects the words under it.
    if (markId && (!hit || touch)) { setPick(null); onSelect(markId); return; }
    if (hit) {
      const line = lines[hit.line];
      if (n >= 3) { setPick({ kind: 'text', a: { line: hit.line, i: 0 }, b: { line: hit.line, i: charsOf(line).length } }); return; }
      if (n === 2 || touch) {
        const [s, en] = wordAt(line, charAt(line, q[0]));
        setPick({ kind: 'text', a: { line: hit.line, i: s }, b: { line: hit.line, i: en } });
        return;
      }
      e.preventDefault();
      const anchor = e.shiftKey ? (pick?.kind === 'text' ? pick.a : caret.current || hit) : hit;
      let focus = hit;
      setPick({ kind: 'text', a: anchor, b: focus });
      track(e, (pp) => {
        if (Math.hypot(pp[0] - p[0], pp[1] - p[1]) >= 4) clicks.current = null; // a drag is not half of a double-click
        const h = hitText(lines, vp.toPdf(pp), false);
        if (h) { focus = h; setPick({ kind: 'text', a: anchor, b: h }); }
      }, () => {
        // Nothing between the carets (a click, or a drag across a line break only): no selection, just a caret.
        if (selSegments(lines, anchor, focus).length) return;
        setPick(null);
        caret.current = focus;
        if (markId && clicks.current?.n === 1) onSelect(markId);
      });
      return;
    }
    const img = imageAt(images, q);
    if (touch) { setPick(img ? { kind: 'image', image: img } : null); return; }
    e.preventDefault();
    let moved = false;
    track(e, (pp) => {
      if (!moved && Math.hypot(pp[0] - p[0], pp[1] - p[1]) < 4) return;
      moved = true;
      clicks.current = null;
      setDraft({ type: 'box', a: p, b: pp });
    }, (pp, ev) => {
      setDraft(null);
      if (ev?.type === 'pointercancel') return;
      if (!moved) { setPick(img ? { kind: 'image', image: img } : null); return; }
      const box = boxOf({ left: Math.min(p[0], pp[0]), top: Math.min(p[1], pp[1]), width: Math.abs(pp[0] - p[0]), height: Math.abs(pp[1] - p[1]) });
      // A box always picks its area (it may hold shapes only); my pending deletions inside aren't picked.
      setPick({ kind: 'box', box, ...boxContents(box, { lines, images, marks: marks.filter((m) => !isRemoval(m)) }) });
    });
  }

  /** Show the I-beam over the page's words while the Select tool is on. */
  const onHover = (e) => {
    const el = layer.current;
    if (!el || tool !== 'select' || placing || e.buttons || e.pointerType === 'touch') return;
    const over = !e.target.closest?.('[data-mk-mark],[data-mk-field],[data-mk-chip]') && text?.lines?.length && hitText(text.lines, vp.toPdf(pt(e)), true);
    el.style.cursor = over ? 'text' : '';
  };

  /** Open a line in the Edit text editor, optionally with some of its letters selected. */
  function openLine(line, range) {
    const mark = (page.marks || []).find((m) => m.type === 'edit' && m.lineId === line.id);
    saveLine();
    setLineOpen({ line, mark, text: mark ? mark.text : line.text, family: mark?.family ?? line.family, bold: mark?.bold ?? line.bold, italic: mark?.italic ?? line.italic, range: mark ? null : range });
  }

  /** Reopen an edited line in the editor (Edit text tool). */
  const openEdit = (m) => {
    const line = text?.lines.find((l) => l.id === m.lineId)
      || { id: m.lineId, text: m.orig, x: m.base[0], y: m.base[1], w: m.box.w - 2, size: m.size, family: m.family, bold: m.bold, italic: m.italic, ascent: (m.box.y + m.box.h - 1 - m.base[1]) / m.size, descent: (m.box.y + 1 - m.base[1]) / m.size };
    saveLine();
    setLineOpen({ line, mark: m, text: m.text, family: m.family, bold: m.bold, italic: m.italic });
  };

  const onMarkDown = (e, m) => {
    if (m.type === 'edit' && tool === 'edittext' && !placing) { e.stopPropagation(); openEdit(m); return; }
    // A press in a form field's input only fills it (filling a form shouldn't open the properties over the next
    // field); its name tag picks and moves it.
    if (m.type === 'field' && e.target.closest?.('[data-mk-field]')) return;
    if (tool !== 'select' || placing) return;
    e.stopPropagation();
    if (m.type === 'markup' && editing?.id !== m.id) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      layer.current?.focus({ preventScroll: true });
      finishEditing();
      selectDown(e, pt(e), m.id);
      return;
    }
    setPick(null);
    onSelect(m.id);
    if (m.type === 'edit' || isRemoval(m)) return; // an edited line or a deletion stays where the old content is
    if (editing?.id === m.id) return;
    layer.current?.focus({ preventScroll: true });
    finishEditing();
    const start = pt(e);
    const from = vp.toPdf(start);
    let begun = false;
    track(e, (q) => {
      if (!begun) {
        if (Math.hypot(q[0] - start[0], q[1] - start[1]) < 3) return;
        edit.begin();
        begun = true;
      }
      const to = vp.toPdf(q);
      edit.patch(m.id, () => shiftMark(m, to[0] - from[0], to[1] - from[1]));
    });
  };

  const onResizeDown = (e, m) => {
    e.stopPropagation();
    e.preventDefault();
    const start = pt(e);
    const r0 = rectOf(m.box);
    let begun = false;
    track(e, (q) => {
      if (!begun) { edit.begin(); begun = true; }
      const width = Math.max(8, r0.width + q[0] - start[0]);
      const height = KEEP_RATIO.has(m.type) ? (width * r0.height) / r0.width : Math.max(6, r0.height + q[1] - start[1]);
      edit.patch(m.id, { box: boxOf({ left: r0.left, top: r0.top, width, height }) });
    });
  };

  /** A callout's box can't get shorter than its text needs (`r` a view rect; a sideways callout grows in width). */
  const fitCallout = (m, r) => {
    const sideways = turn(m) % 180 !== 0;
    const upW = (sideways ? r.height : r.width) / vp.scale;
    const need = calloutHeight(m.text, m.size || 12, upW) * vp.scale;
    return sideways ? { ...r, width: Math.max(r.width, need) } : { ...r, height: Math.max(r.height, need) };
  };

  /** Drag one of a shape's 8 box handles (Shift on a corner keeps its proportions). */
  const onShapeResize = (e, m, h) => {
    e.stopPropagation();
    e.preventDefault();
    const start = pt(e);
    const r0 = rectOf(m.box);
    let begun = false;
    track(e, (q, ev) => {
      if (!begun) { edit.begin(); begun = true; }
      let r = resizeRect(r0, h, q[0] - start[0], q[1] - start[1], { keepRatio: !!ev?.shiftKey, min: 6 });
      if (isCallout(m)) r = fitCallout(m, r);
      edit.patch(m.id, { box: boxOf(r) });
    });
  };

  /** Drag a line's end (0 or 1; Shift snaps to 45°) or a callout's tip ('tip'). */
  const onPointDrag = (e, m, which) => {
    e.stopPropagation();
    e.preventDefault();
    let begun = false;
    track(e, (q, ev) => {
      if (!begun) { edit.begin(); begun = true; }
      if (which === 'tip') { edit.patch(m.id, { tip: vp.toPdf(q).map(r2) }); return; }
      const other = vp.toView(m.pts[1 - which]);
      const at = vp.toPdf(ev?.shiftKey ? snap45(other, q) : q).map(r2);
      const pts = which === 0 ? [at, m.pts[1]] : [m.pts[0], at];
      edit.patch(m.id, { pts, box: lineBounds(pts, m.width ?? 2, m.shape === 'arrow') });
    });
  };

  /** Type into a callout: the text wraps at the box's width and the box grows to fit it (its top-left stays). */
  const withCalloutText = (m, text) => {
    const r = rectOf(m.box);
    return { ...m, text, box: boxOf(fitCallout({ ...m, text }, r)) };
  };

  const onKeyDown = (e) => {
    if (e.target.tagName === 'TEXTAREA' || e.target.closest?.('[data-mk-field]')) return;
    const mod = e.metaKey || e.ctrlKey;
    const inPopup = !!e.target.closest?.('[data-mk-popup]');
    if (e.key === 'Escape') {
      if (placing) onPlaced();
      onSelect(null); setPick(null); e.stopPropagation();
      if (inPopup) layer.current?.focus({ preventScroll: true });
      return;
    }
    if (mod && e.key.toLowerCase() === 'c' && picked.text) { e.preventDefault(); copy(picked.text); return; }
    if (inPopup) return; // the popup's buttons take Enter and Space themselves
    if ((e.key === 'Delete' || e.key === 'Backspace') && (textPick || pick?.kind === 'box' || pick?.kind === 'image')) {
      e.preventDefault(); e.stopPropagation();
      // A box holding only my marks: ⌫ deletes the marks, as before (the popup's Delete area takes the content).
      if (textPick) removeText('delete'); else if (pick.kind === 'box' && marksOnly) deleteBoxMarks(); else if (pick.kind === 'box') removeBox('delete'); else removeImage('delete');
      return;
    }
    const m = marks.find((x) => x.id === selected);
    if (!m) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); edit.remove(m.id); onSelect(null); return; }
    if (e.key === 'Enter' && (m.type === 'text' || m.type === 'note' || isCallout(m))) { e.preventDefault(); if (m.type === 'note') onNote(m, false); else { edit.begin(); setEditing({ id: m.id, isNew: false, orig: m.text }); } return; }
    if (m.type === 'edit' || isRemoval(m)) return;
    const step = e.shiftKey ? 10 : 1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const r = rectOf(m.box);
    const a = vp.toPdf([r.left, r.top]);
    const b = vp.toPdf([r.left + d[0] * vp.scale, r.top + d[1] * vp.scale]);
    edit.begin();
    edit.patch(m.id, () => shiftMark(m, b[0] - a[0], b[1] - a[1]));
  };

  /** Close the text box being typed; an empty new one goes away along with its undo step. */
  function finishEditing() {
    const open = editingRef.current;
    if (!open) return; // already closed (blur and a click can both get here)
    const m = marks.find((x) => x.id === open.id);
    setEditing(null);
    // Opened and closed without a change: no empty Undo step.
    if (m && !open.isNew && m.text === open.orig && m.text.trim()) { edit.forget?.(); return; }
    // A callout keeps its box and leader with no words.
    if (m && m.type === 'text' && !m.text.trim()) { if (open.isNew) edit.cancelAdd(m.id); else edit.discard(m.id); }
  }

  /** Save the open line: a new edit, a change to an edit, or back to the original. */
  async function saveLine() {
    const o = lineRef.current;
    if (!o) return;
    setLineOpen(null);
    const { line, mark } = o;
    const same = o.text === line.text && o.family === line.family;
    if (mark) {
      if (same) edit.remove(mark.id);
      else if (o.text !== mark.text || o.family !== mark.family) { edit.begin(); edit.patch(mark.id, { text: o.text, family: o.family }); }
      return;
    }
    if (same) return;
    let colors = { color: '#000000', bg: '#ffffff' };
    try { [colors] = await sampleFor(page, [lineBox(line)]); } catch { /* keep black on white */ }
    edit.add(editMark(line, o.text, { ...colors, view: text?.view, others: text?.lines, family: o.family, bold: o.bold, italic: o.italic }));
  }

  // What the Select tool has picked, for the popup and the keys.
  const lines = text?.lines || [];
  const textPick = pick?.kind === 'text' && lines.length && selSegments(lines, pick.a, pick.b).length ? pick : null;
  const picked = { text: textPick ? selText(lines, textPick.a, textPick.b) : pick?.kind === 'box' ? pick.text : '' };

  async function copy(str) {
    try {
      await navigator.clipboard.writeText(str);
      toast('Copied');
    } catch {
      toast.error('This browser would not copy. Try again, or use Export → Text.');
    }
  }
  function addMarkup(style) {
    const m = markupMark(lines, textPick.a, textPick.b, style, style === 'hl' ? opts.hlColor : undefined);
    if (!m) return;
    edit.add(m);
    setPick(null);
    layer.current?.focus({ preventScroll: true });
  }
  function editWords() {
    const [a, b] = ordered(textPick.a, textPick.b);
    const line = lines[a.line];
    const end = b.line === a.line ? b.i : charsOf(line).length;
    pendingLine.current = { id: line.id, range: textOffsets(line, a.i, end) };
    setPick(null);
    onTool?.('edittext');
  }
  /* Delete and Redact (PH-226): a removal mark over what is picked. The content leaves the file when
     it is downloaded; until then Undo (or the mark's own button) brings it back. */
  function addRemoval(mode, scope, rects, words, dropIds = []) {
    const m = removalMark(mode, scope, rects, words);
    if (!m) return;
    if (dropIds.length) edit.replaceMany(dropIds, m); else edit.add(m);
    setPick(null);
    onSelect(null);
    layer.current?.focus({ preventScroll: true });
    toast(`${mode === 'redact' ? 'Redacted' : 'Deleted'} · removed from the file when you download · Undo brings it back`);
  }
  // A box with my marks in it but none of the page's words or images.
  const marksOnly = pick?.kind === 'box' && pick.markIds.length > 0 && !pick.text && !pick.imageIds.length;
  function deleteBoxMarks() {
    edit.removeMany(pick.markIds);
    setPick(null);
    layer.current?.focus({ preventScroll: true });
  }
  const removeText = (mode) => addRemoval(mode, 'text', selRects(lines, textPick.a, textPick.b), picked.text);
  // Box Delete also takes my marks inside; Redact draws over them.
  // Form fields I made inside a redacted box go too: their typed values would sit over the black box in the file.
  const removeBox = (mode) => addRemoval(mode, 'box', [pick.box], pick.text,
    mode === 'delete' ? pick.markIds : pick.markIds.filter((id) => marks.find((m) => m.id === id)?.type === 'field'));
  // Image Delete takes only the image; Redact blacks out its whole area.
  const removeImage = (mode) => addRemoval(mode, mode === 'delete' ? 'image' : 'box', [pick.image.box], '');

  /* The popup over what is picked: text gets Copy, Highlight, Underline, Strike, Edit, Redact and
     Delete; a box gets Copy (its words), Redact and Delete; an image Redact and Delete; a mark
     gets Delete (a pending deletion or redaction gets Undo instead). */
  const sel = marks.find((m) => m.id === selected);
  const selRect = sel && rectOf(sel.type === 'ink' ? inkBox(sel.points, sel.width) : sel.box);
  let popup = null;
  if (tool === 'select' && !placing && !editing) {
    let area = null;
    let label = '';
    let acts = [];
    if (textPick) {
      const rs = selRects(lines, textPick.a, textPick.b).map(rectOf);
      area = { left: Math.min(...rs.map((v) => v.left)), top: Math.min(...rs.map((v) => v.top)), bottom: Math.max(...rs.map((v) => v.top + v.height)) };
      label = 'Selected text';
      acts = [
        { k: 'copy', label: 'Copy', title: 'Copy (⌘C)', run: () => copy(picked.text) },
        { k: 'hl', label: 'Highlight', run: () => addMarkup('hl') },
        { k: 'ul', label: 'Underline', run: () => addMarkup('ul') },
        { k: 'st', label: 'Strike', run: () => addMarkup('st') },
        { k: 'edit', label: 'Edit', title: 'Change these words (Edit text)', run: editWords, gap: true },
        { k: 'redact', label: 'Redact', title: 'Black out and remove these words from the file', run: () => removeText('redact'), gap: true },
        { k: 'del', label: 'Delete', title: 'Remove these words from the file (⌫)', danger: true, run: () => removeText('delete') },
      ];
    } else if (pick?.kind === 'box') {
      const v = rectOf(pick.box);
      area = { left: v.left, top: v.top, bottom: v.top + v.height };
      label = 'Selected area';
      if (pick.text) acts.push({ k: 'copy', label: 'Copy', title: 'Copy the words in the box (⌘C)', run: () => copy(pick.text) });
      acts.push({ k: 'redact', label: 'Redact', title: 'Black out and remove everything in the box from the file', run: () => removeBox('redact'), gap: !!pick.text });
      if (marksOnly) acts.push({ k: 'delmarks', label: pick.markIds.length === 1 ? 'Delete mark' : `Delete ${pick.markIds.length} marks`, title: 'Delete my marks in the box (⌫)', danger: true, run: deleteBoxMarks });
      acts.push({ k: 'del', label: marksOnly ? 'Delete area' : 'Delete', title: `Remove everything in the box from the file${pick.markIds.length ? ', and my marks in it' : ''}${marksOnly ? '' : ' (⌫)'}`, danger: true, run: () => removeBox('delete') });
    } else if (pick?.kind === 'image') {
      const v = rectOf(pick.image.box);
      area = { left: v.left, top: v.top, bottom: v.top + v.height };
      label = 'Selected image';
      acts = [
        { k: 'redact', label: 'Redact', title: 'Black out the image’s area and remove what is under it', run: () => removeImage('redact') },
        { k: 'del', label: 'Delete', title: 'Remove the image from the file (⌫)', danger: true, run: () => removeImage('delete') },
      ];
    } else if (sel && selRect && sel.type === 'field') {
      // A form field gets its properties, under the field (so the field and its tag stay in view), else over it.
      const below = (h) => (selRect.top + selRect.height + POPUP_GAP + h <= vp.height ? selRect.top + selRect.height + POPUP_GAP : Math.max(4, selRect.top - h - POPUP_GAP - 20));
      popup = (
        <FieldProps key={sel.id} mark={sel} taken={takenNames} signers={signers}
          onChange={(patch) => { edit.begin(); edit.patch(sel.id, patch); }}
          onDelete={() => { edit.remove(sel.id); onSelect(null); layer.current?.focus({ preventScroll: true }); }}
          style={{ left: Math.max(4, selRect.left), top: below(44) }}
          popRef={(el) => {
            if (!el) return;
            el.style.left = `${Math.max(4, Math.min(selRect.left, vp.width - el.offsetWidth - 4))}px`;
            el.style.top = `${below(el.offsetHeight || 44)}px`;
          }} />
      );
    } else if (sel && selRect) {
      area = { left: selRect.left, top: selRect.top, bottom: selRect.top + selRect.height };
      label = markName(sel);
      const undoLabel = isRemoval(sel) ? `Undo ${sel.mode === 'redact' ? 'redaction' : 'deletion'}` : 'Delete';
      acts = [{ k: 'del', label: undoLabel, title: `${undoLabel} (⌫)`, danger: !isRemoval(sel), run: () => { edit.remove(sel.id); onSelect(null); layer.current?.focus({ preventScroll: true }); } }];
    }
    if (area && acts.length) {
      // Above the selection when it fits there (its real height is measured once drawn), else below it.
      // Kept on the page: a box as tall as the page gets it inside its bottom edge.
      const place = (h) => {
        const y = area.top - h - POPUP_GAP >= 0 ? area.top - h - POPUP_GAP : area.bottom + POPUP_GAP;
        return Math.max(4, Math.min(y, vp.height - h - 4));
      };
      const moveFocus = (e) => {
        const btns = [...e.currentTarget.querySelectorAll('button')];
        const at = btns.indexOf(document.activeElement);
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault(); e.stopPropagation(); // arrows here move between the buttons, not the pages
        btns[(at + d + btns.length) % btns.length]?.focus();
      };
      popup = (
        <div className="mk-pdf-popup" role="toolbar" aria-label={label} data-mk-popup data-mk-chip onKeyDown={moveFocus}
          style={{ left: Math.max(4, area.left), top: place(40) }}
          ref={(el) => {
            // Keep it on the page (pulled left at the right edge), and clear of the words: on a phone it wraps taller.
            if (!el) return;
            el.style.left = `${Math.max(4, Math.min(area.left, vp.width - el.offsetWidth - 4))}px`;
            el.style.top = `${place(el.offsetHeight || 40)}px`;
          }}>
          {acts.map((a) => [
            a.gap && <span key={`${a.k}-gap`} className="mk-pdf-popup-gap" aria-hidden />,
            <Button key={a.k} size="sm" variant={a.danger ? 'soft-danger' : 'ghost'} title={a.title} onClick={a.run}
              className={a.k === 'hl' || a.k === 'ul' || a.k === 'st' ? `mk-pdf-popup-${a.k}` : undefined}>{a.label}</Button>,
          ])}
        </div>
      );
    }
  }

  /** A shape as SVG in view pixels; `hit` gives the wide invisible stroke that makes thin lines easy to pick. */
  function shapeSvg(m, hit = false) {
    const sw = (m.width ?? 2) * vp.scale;
    const paint = hit
      ? { stroke: 'transparent', strokeWidth: Math.max(14, sw + 10), fill: 'none', className: 'mk-pdf-ink-hit' }
      : { stroke: m.color, strokeWidth: sw, fill: 'none' };
    const fill = !hit && m.fill ? { fill: m.fill, fillOpacity: m.fillOpacity ?? 1 } : null;
    const hitFill = hit && m.fill ? { fill: 'transparent' } : null;
    const seg = (a, b, k) => {
      const [x1, y1] = vp.toView(a);
      const [x2, y2] = vp.toView(b);
      return <line key={k} x1={x1} y1={y1} x2={x2} y2={y2} {...paint} strokeLinecap="round" />;
    };
    if (m.shape === 'line') return seg(m.pts[0], m.pts[1]);
    if (m.shape === 'arrow') {
      const { end, head } = arrowHead(m.pts[0], m.pts[1], m.width ?? 2);
      if (hit) return seg(m.pts[0], m.pts[1]);
      return (
        <>
          {seg(m.pts[0], end, 'shaft')}
          <polygon points={head.map((q) => vp.toView(q).join(',')).join(' ')} fill={m.color} stroke="none" />
        </>
      );
    }
    const r = rectOf(m.box);
    if (m.shape === 'oval') return <ellipse cx={r.left + r.width / 2} cy={r.top + r.height / 2} rx={r.width / 2} ry={r.height / 2} {...paint} {...fill} {...hitFill} />;
    const box = <rect x={r.left} y={r.top} width={r.width} height={r.height} {...paint} {...fill} {...hitFill} />;
    if (m.shape !== 'callout') return box;
    const from = m.tip && calloutAnchor(m.box, m.tip);
    return <>{from && seg(from, m.tip, 'leader')}{box}</>;
  }
  /** The shape being drawn, as a mark in PDF points (so the preview matches what is made). */
  function draftShape(d) {
    const style = { color: opts.shapeColor, width: opts.shapeWidth, fill: opts.shapeFill || null, fillOpacity: opts.shapeFillOpacity ?? 1 };
    if (d.shape === 'line' || d.shape === 'arrow' || d.shape === 'callout') {
      return { ...style, shape: d.shape === 'callout' ? 'line' : d.shape, pts: [vp.toPdf(d.a), vp.toPdf(d.b)] };
    }
    const box = boxOf({ left: Math.min(d.a[0], d.b[0]), top: Math.min(d.a[1], d.b[1]), width: Math.abs(d.b[0] - d.a[0]), height: Math.abs(d.b[1] - d.a[1]) });
    return { ...style, shape: d.shape, box };
  }

  const fieldValue = (f) => (values?.[f.name] !== undefined ? values[f.name] : f.initial);

  /** A form field I made (PH-230): fillable in place in any tool, with a name tag to pick and move it (Select tool). */
  function fieldEl(m) {
    const r = rectOf(m.box);
    const up = uprightSize(m.box, m.rot || 0);
    const w = up.w * vp.scale;
    const h = up.h * vp.scale;
    const inner = { left: (r.width - w) / 2, top: (r.height - h) / 2, width: w, height: h, transform: `rotate(${turn(m)}deg)` };
    const v = fieldValues?.[m.id];
    const fontSize = m.size ? m.size * vp.scale : Math.max(10, Math.min(h * 0.62, 16));
    const common = {
      'data-mk-field': m.name, 'aria-label': `${m.name}${m.required ? ' (required)' : ''}`, 'aria-required': m.required || undefined,
      className: `mk-pdf-field mk-pdf-field-${m.kind === 'date' ? 'text' : m.kind}`,
    };
    let control;
    if (m.kind === 'checkbox') control = <input type="checkbox" {...common} checked={!!v} onChange={(e) => setFieldValue?.(m.id, e.target.checked)} />;
    else if (m.kind === 'signature' || m.kind === 'initials') {
      control = (
        <button type="button" {...common} className="mk-pdf-field mk-pdf-field-sig" onClick={() => { if (!signers) onSignField?.(m); }}
          style={{ fontSize: Math.max(10, Math.min(h * 0.4, 14)) }}>{m.kind === 'initials' ? 'Initials' : 'Sign here'}</button>
      );
    } else {
      const bad = unsupportedChars(v);
      control = (
        <>
          <input type="text" {...common} value={v ?? ''} style={{ fontSize }} placeholder={m.kind === 'date' ? datePlaceholder(m.format) : undefined}
            onChange={(e) => setFieldValue?.(m.id, e.target.value)} />
          {bad && <span className="mk-pdf-warn" role="status">The PDF font can’t draw {bad}; other apps may show it blank</span>}
        </>
      );
    }
    const on = selected === m.id;
    const who = signers ? signerOf(m) : null;
    return (
      <div key={m.id} data-mk-mark={m.id} className={cx('mk-pdf-mark', 'mk-pdf-mark-field', on && 'mk-pdf-mark-field-on', m.required && 'mk-pdf-mark-field-req', who && 'mk-pdf-mark-field-signer')}
        style={{ left: r.left, top: r.top, width: r.width, height: r.height, ...(who ? { '--mk-signer': who.color } : {}) }} onPointerDown={(e) => onMarkDown(e, m)}>
        <div className="mk-pdf-mark-in" style={inner}>{control}</div>
        {tool === 'select' && !placing && (
          <span className="mk-pdf-fieldtag" role="button" tabIndex={0} aria-pressed={on}
            aria-label={`${fieldLabel(m.kind)} ${m.name}: pick to move, resize or change it`} title="Drag to move"
            onFocus={() => { setPick(null); onSelect(m.id); }}>{who ? `${who.label} · ${m.name}` : m.name}</span>
        )}
      </div>
    );
  }

  return (
    // The layer is the drawing surface; marks inside are reachable by keyboard.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div ref={layer} tabIndex={0} role="application" aria-label="Page markup" aria-roledescription="markup layer"
      className={cx('mk-pdf-layer', tool === 'edittext' ? 'mk-pdf-layer-edit' : tool !== 'select' && 'mk-pdf-layer-draw', placing && 'mk-pdf-layer-place')}
      style={{ width: vp.width, height: vp.height }} onPointerDown={onDown} onKeyDown={onKeyDown} onPointerMove={onHover}
      onMouseDown={(e) => {
        // No browser text selection or image drag: the tools (and the Select tool's own text selection) handle presses.
        if (e.target.closest?.('textarea,input,select,[data-mk-chip]')) return;
        if (tool !== 'select' || placing || !e.target.closest?.('[data-mk-mark],[data-mk-field]')) e.preventDefault();
      }}>
      {popup}
      {fields.filter((f) => !(f.readOnly && f.kind === 'text')).map((f) => {
        const r = rectOf(boxFrom([f.rect[0], f.rect[1]], [f.rect[2], f.rect[3]]));
        // On a turned page the field turns with it: size it upright, then rotate it into its box.
        const uw = Math.abs(f.rect[2] - f.rect[0]) * vp.scale;
        const uh = Math.abs(f.rect[3] - f.rect[1]) * vp.scale;
        const style = vp.angle && f.kind !== 'checkbox' && f.kind !== 'radio'
          ? { left: r.left + (r.width - uw) / 2, top: r.top + (r.height - uh) / 2, width: uw, height: uh, transform: `rotate(${vp.angle}deg)`, fontSize: Math.max(10, Math.min(uh * 0.62, 16)) }
          : { left: r.left, top: r.top, width: r.width, height: r.height, fontSize: Math.max(10, Math.min(r.height * 0.62, 16)) };
        const common = { 'data-mk-field': f.name, 'aria-label': f.name, disabled: f.readOnly, className: `mk-pdf-field mk-pdf-field-${f.kind}`, style };
        if (f.kind === 'checkbox') return <input key={f.id} type="checkbox" {...common} checked={!!fieldValue(f)} onChange={(e) => setValue(f.name, e.target.checked)} />;
        if (f.kind === 'radio') return <input key={f.id} type="radio" {...common} name={`${uid}-${f.name}`} checked={fieldValue(f) === f.exportValue} onChange={() => setValue(f.name, f.exportValue)} />;
        if (f.kind === 'select') {
          return (
            <select key={f.id} {...common} value={fieldValue(f) || ''} onChange={(e) => setValue(f.name, e.target.value)}>
              <option value="">—</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          );
        }
        const Tag = f.multiline ? 'textarea' : 'input';
        const bad = unsupportedChars(fieldValue(f));
        return [
          <Tag key={f.id} {...common} value={fieldValue(f) ?? ''} maxLength={f.maxLen || undefined} onChange={(e) => setValue(f.name, e.target.value)} />,
          bad && <span key={`${f.id}-warn`} className="mk-pdf-warn" role="status" style={{ left: r.left, top: r.top + r.height }}>The PDF font can’t draw {bad}; other apps may show it blank</span>,
        ];
      })}

      <svg className="mk-pdf-ink" width={vp.width} height={vp.height} aria-hidden>
        {marks.filter((m) => m.type === 'ink').map((m) => {
          const d = m.points.map((q, i) => `${i ? 'L' : 'M'}${vp.toView(q).join(' ')}`).join(' ');
          return (
            <g key={m.id} data-mk-mark={m.id} onPointerDown={(e) => onMarkDown(e, m)}>
              <path d={d} stroke="transparent" strokeWidth={14} fill="none" className="mk-pdf-ink-hit" />
              <path d={d} stroke={m.color} strokeWidth={(m.width || 2) * vp.scale} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          );
        })}
        {draft?.type === 'shape' && shapeSvg(draftShape(draft))}
        {draft?.type === 'ink' && (
          <path d={draft.pts.map((q, i) => `${i ? 'L' : 'M'}${q.join(' ')}`).join(' ')} stroke={opts.inkColor} strokeWidth={2 * vp.scale} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>

      {textPick && selRects(lines, textPick.a, textPick.b).map((q, k) => (
        <div key={`ts${k}`} className="mk-pdf-textsel" style={rectOf(q)} />
      ))}
      {pick?.kind === 'image' && <div className="mk-pdf-objsel" style={rectOf(pick.image.box)} />}
      {pick?.kind === 'box' && (
        <>
          <div className="mk-pdf-boxsel" style={rectOf(pick.box)} />
          {pick.imageIds.map((id) => images.find((i) => i.id === id)).filter(Boolean).map((i) => <div key={i.id} className="mk-pdf-objsel" style={rectOf(i.box)} />)}
          {pick.markIds.map((id) => marks.find((m) => m.id === id)).filter(Boolean).map((m) => <div key={m.id} className="mk-pdf-objsel" style={rectOf(m.box)} />)}
        </>
      )}
      {draft?.type === 'box' && (
        <div className="mk-pdf-boxdraft" style={{
          left: Math.min(draft.a[0], draft.b[0]), top: Math.min(draft.a[1], draft.b[1]),
          width: Math.abs(draft.b[0] - draft.a[0]), height: Math.abs(draft.b[1] - draft.a[1]),
        }} />
      )}

      {marks.filter((m) => m.type !== 'ink').map((m) => {
        if (m.type === 'field') return fieldEl(m);
        // Shapes get their own SVG in the marks' order, so what is on top on screen is on top in the download.
        const shapeLayer = m.type === 'shape' && (
          <svg key={`${m.id}-svg`} className="mk-pdf-ink mk-pdf-shape-svg" width={vp.width} height={vp.height} aria-hidden={isCallout(m) || undefined}>
            <g data-mk-mark={m.id} className={cx('mk-pdf-shape', m.fill && !isLine(m) && 'mk-pdf-shape-fill')} onPointerDown={(e) => onMarkDown(e, m)}
              {...(isCallout(m) ? null : {
                role: 'button', tabIndex: tool === 'select' ? 0 : -1, 'aria-label': markName(m), 'aria-pressed': selected === m.id,
                onFocus: () => { if (tool === 'select') { setPick(null); onSelect(m.id); } },
              })}>
              {shapeSvg(m, true)}
              {shapeSvg(m)}
            </g>
          </svg>
        );
        if (m.type === 'shape' && !isCallout(m)) return shapeLayer;
        const r = rectOf(m.box);
        const up = uprightSize(m.box, m.rot || 0);
        const w = up.w * vp.scale;
        const h = up.h * vp.scale;
        const inner = { left: (r.width - w) / 2, top: (r.height - h) / 2, width: w, height: h, transform: `rotate(${turn(m)}deg)` };
        const isEditing = editing?.id === m.id;
        const bad = m.type === 'text' || isCallout(m) ? unsupportedChars(m.text) : '';
        return [shapeLayer, (
          <div key={m.id} data-mk-mark={m.id} role="button" tabIndex={tool === 'select' || (tool === 'edittext' && m.type === 'edit') ? 0 : -1}
            onKeyDown={(e) => { if (tool === 'edittext' && m.type === 'edit' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); openEdit(m); } }}
            aria-label={`${markName(m)}${m.text ? `: ${m.text}` : m.label ? `: ${m.label}` : ''}`} aria-pressed={selected === m.id}
            className={cx('mk-pdf-mark', `mk-pdf-mark-${m.type}`, m.type === 'markup' && `mk-pdf-markup-${m.style}`, m.type === 'remove' && `mk-pdf-remove-${m.mode}`)}
            style={{ left: r.left, top: r.top, width: r.width, height: r.height, ...(m.type === 'hl' ? { background: m.color } : null), ...(m.type === 'edit' && lineOpen?.line.id === m.lineId ? { visibility: 'hidden' } : null) }}
            onPointerDown={(e) => onMarkDown(e, m)}
            onFocus={() => { if (tool === 'select') { setPick(null); onSelect(m.id); } }}
            onDoubleClick={() => { if (isEditing) return; if (m.type === 'text' || isCallout(m)) { edit.begin(); setEditing({ id: m.id, isNew: false, orig: m.text }); } if (m.type === 'note') onNote(m, false); }}>
            {m.type === 'markup' && (m.rects || []).map((q, k) => {
              const v = rectOf(q);
              return <span key={k} className="mk-pdf-markup-bar" style={{ left: v.left - r.left, top: v.top - r.top, width: v.width, height: Math.max(v.height, 1), background: m.color }} />;
            })}
            {m.type === 'remove' && (m.rects || []).map((q, k) => {
              const v = rectOf(q);
              return <span key={k} className="mk-pdf-remove-bar" style={{ left: v.left - r.left, top: v.top - r.top, width: v.width, height: v.height }} />;
            })}
            {m.type !== 'hl' && m.type !== 'markup' && m.type !== 'remove' && (
              <div className="mk-pdf-mark-in" style={inner}>
                {m.type === 'text' && (isEditing
                  ? <textarea autoFocus aria-label="Text" className="mk-pdf-text-edit" value={m.text}
                      style={{ fontSize: m.size * vp.scale, lineHeight: `${m.size * vp.scale}px`, color: m.color }}
                      onChange={(e) => edit.patch(m.id, (old) => withText(old, e.target.value))}
                      onKeyDown={(e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) e.currentTarget.blur(); }}
                      onBlur={finishEditing} />
                  : <span className="mk-pdf-text" style={{ fontSize: m.size * vp.scale, lineHeight: `${m.size * vp.scale}px`, color: m.color }}>{m.text}</span>)}
                {m.type === 'stamp' && (
                  <span className="mk-pdf-stamp" style={{ fontSize: h * 0.4 }}>{m.label}<small style={{ fontSize: h * 0.19 }}>{m.date}</small></span>
                )}
                {m.type === 'image' && <img src={m.src} alt="" draggable={false} />}
                {m.type === 'note' && <span className="mk-pdf-note" title={m.text}>!</span>}
                {m.type === 'edit' && <EditedLine m={m} scale={vp.scale} />}
                {isCallout(m) && (isEditing
                  ? <textarea autoFocus aria-label="Callout text" className="mk-pdf-text-edit mk-pdf-callout-edit" value={m.text}
                      style={{ fontSize: m.size * vp.scale, lineHeight: `${m.size * LINE_HEIGHT * vp.scale}px`, color: m.color, padding: CALLOUT_PAD * vp.scale }}
                      onChange={(e) => edit.patch(m.id, (old) => withCalloutText(old, e.target.value))}
                      onKeyDown={(e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) e.currentTarget.blur(); }}
                      onBlur={finishEditing} />
                  : (
                    <span className="mk-pdf-callout-text" style={{ fontSize: m.size * vp.scale, lineHeight: `${m.size * LINE_HEIGHT * vp.scale}px`, color: m.color, padding: CALLOUT_PAD * vp.scale }}>
                      {calloutLines(m.text, m.size || 12, up.w).map((ln, k) => <span key={k}>{ln || '\u00a0'}</span>)}
                    </span>
                  ))}
              </div>
            )}
            {isEditing && bad && <span className="mk-pdf-warn" role="status">PDF text can’t show {bad}; it becomes ?</span>}
          </div>
        )];
      })}

      {tool === 'edittext' && text && (
        <TextLines lines={text.lines} view={text.view} marks={marks} vp={vp} rectOf={rectOf} open={lineOpen}
          setOpen={setLineOpen} onStart={(v) => { saveLine(); setLineOpen(v); }}
          onSave={saveLine} onRevert={(m) => { setLineOpen(null); edit.remove(m.id); }} />
      )}

      {draft?.type === 'hl' && (
        <div className="mk-pdf-draft" style={{
          left: Math.min(draft.a[0], draft.b[0]), top: Math.min(draft.a[1], draft.b[1]),
          width: Math.abs(draft.b[0] - draft.a[0]), height: Math.max(Math.abs(draft.b[1] - draft.a[1]), 3), background: opts.hlColor,
        }} />
      )}

      {draft?.type === 'field' && (
        <div className="mk-pdf-fielddraft" style={{
          left: Math.min(draft.a[0], draft.b[0]), top: Math.min(draft.a[1], draft.b[1]),
          width: Math.abs(draft.b[0] - draft.a[0]), height: Math.abs(draft.b[1] - draft.a[1]),
        }} />
      )}
      {(suggestions || []).map((sg) => (
        <div key={sg.id} className="mk-pdf-suggest" style={rectOf(sg.box)} data-mk-chip>
          <span className="mk-pdf-suggest-bar" role="group" aria-label={`Suggested ${fieldLabel(sg.kind)}: ${sg.name}`}>
            <span className="mk-pdf-suggest-name">{FIELD_KINDS.find((k) => k.value === sg.kind)?.short} · {sg.name}</span>
            <Button size="xs" variant="ghost" icon={CheckIcon} label={`Accept ${sg.name}`} onClick={() => onSuggestion?.('accept', sg)} />
            <Button size="xs" variant="ghost" icon={XIcon} label={`Reject ${sg.name}`} onClick={() => onSuggestion?.('reject', sg)} />
          </span>
        </div>
      ))}

      {sel && selRect && tool === 'select' && hasBoxHandles(sel) && HANDLES.map((h) => {
        const [x, y] = handlePoint(rectOf(sel.box), h);
        return <span key={h} className={`mk-pdf-handle mk-pdf-handle-pt mk-pdf-handle-${h}`} role="presentation" style={{ left: x, top: y }}
          onPointerDown={(e) => onShapeResize(e, sel, h)} />;
      })}
      {sel && tool === 'select' && isLine(sel) && sel.pts.map((q, k) => {
        const [x, y] = vp.toView(q);
        return <span key={k} className="mk-pdf-handle mk-pdf-handle-pt mk-pdf-handle-end" role="presentation" style={{ left: x, top: y }}
          onPointerDown={(e) => onPointDrag(e, sel, k)} />;
      })}
      {sel && tool === 'select' && isCallout(sel) && sel.tip && (() => {
        const [x, y] = vp.toView(sel.tip);
        return <span className="mk-pdf-handle mk-pdf-handle-pt mk-pdf-handle-tip" role="presentation" style={{ left: x, top: y }}
          onPointerDown={(e) => onPointDrag(e, sel, 'tip')} />;
      })()}
      {sel && selRect && !isLine(sel) && (
        <div className="mk-pdf-selbox" style={{ left: selRect.left - 3, top: selRect.top - 3, width: selRect.width + 6, height: selRect.height + 6 }}>
          {RESIZABLE.has(sel.type) && tool === 'select' && (
            <span className="mk-pdf-handle" role="presentation" onPointerDown={(e) => onResizeDown(e, sel)} />
          )}
        </div>
      )}
    </div>
  );
}
