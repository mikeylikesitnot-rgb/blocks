import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '../cx.js';
import { pageFields, pageViewport } from './render.js';
import {
  boxFrom, editMark, inkBox, newMarkId, shiftMark, shortDate, stampDate, unsupportedChars, uprightSize,
} from './marks.js';
import { EditedLine, TextLines, lineBox } from './TextLines.jsx';

const RESIZABLE = new Set(['hl', 'image', 'stamp']);
const KEEP_RATIO = new Set(['image', 'stamp']);
const NAMES = { hl: 'Highlight', ink: 'Drawing', text: 'Text', stamp: 'Stamp', note: 'Note', image: 'Signature', edit: 'Edited line' };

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
  getLines, sampleFor, onLines, linesVersion,
}) {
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

  useEffect(() => {
    let gone = false;
    if (tool !== 'edittext' || !doc || !getLines) return undefined;
    getLines(page).then((t) => { if (!gone) { setText(t); onLines?.(t.lines.length); } }).catch(() => { if (!gone) { setText({ lines: [], view: [0, 0, 612, 792] }); onLines?.(0); } });
    return () => { gone = true; };
  }, [tool, doc, page.src, page.index, linesVersion]);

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
    if (tool === 'select') { onSelect(null); return; }
    e.preventDefault();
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

  /** Reopen an edited line in the editor (Edit text tool). */
  const openEdit = (m) => {
    const line = text?.lines.find((l) => l.id === m.lineId)
      || { id: m.lineId, text: m.orig, x: m.base[0], y: m.base[1], w: m.box.w - 2, size: m.size, family: m.family, bold: m.bold, italic: m.italic, ascent: (m.box.y + m.box.h - 1 - m.base[1]) / m.size, descent: (m.box.y + 1 - m.base[1]) / m.size };
    saveLine();
    setLineOpen({ line, mark: m, text: m.text, family: m.family, bold: m.bold, italic: m.italic });
  };

  const onMarkDown = (e, m) => {
    if (m.type === 'edit' && tool === 'edittext' && !placing) { e.stopPropagation(); openEdit(m); return; }
    if (tool !== 'select' || placing) return;
    e.stopPropagation();
    onSelect(m.id);
    if (m.type === 'edit') return; // an edited line stays where the old words are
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

  const onKeyDown = (e) => {
    if (e.target.tagName === 'TEXTAREA' || e.target.closest?.('[data-mk-field]')) return;
    if (e.key === 'Escape') { if (placing) onPlaced(); onSelect(null); e.stopPropagation(); return; }
    const m = marks.find((x) => x.id === selected);
    if (!m) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); edit.remove(m.id); onSelect(null); return; }
    if (e.key === 'Enter' && (m.type === 'text' || m.type === 'note')) { e.preventDefault(); if (m.type === 'text') { edit.begin(); setEditing({ id: m.id, isNew: false }); } else onNote(m, false); return; }
    if (m.type === 'edit') return;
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
    if (m && !m.text.trim()) { if (open.isNew) edit.cancelAdd(m.id); else edit.discard(m.id); }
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
    edit.add(editMark(line, o.text, { ...colors, view: text?.view, family: o.family, bold: o.bold, italic: o.italic }));
  }

  const fieldValue = (f) => (values?.[f.name] !== undefined ? values[f.name] : f.initial);
  const sel = marks.find((m) => m.id === selected);
  const selRect = sel && rectOf(sel.type === 'ink' ? inkBox(sel.points, sel.width) : sel.box);

  return (
    // The layer is the drawing surface; marks inside are reachable by keyboard.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div ref={layer} tabIndex={0} role="application" aria-label="Page markup" aria-roledescription="markup layer"
      className={cx('mk-pdf-layer', tool === 'edittext' ? 'mk-pdf-layer-edit' : tool !== 'select' && 'mk-pdf-layer-draw', placing && 'mk-pdf-layer-place')}
      style={{ width: vp.width, height: vp.height }} onPointerDown={onDown} onKeyDown={onKeyDown}
      onMouseDown={(e) => { if ((tool !== 'select' || placing) && !e.target.closest?.('textarea,input,select,[data-mk-chip]')) e.preventDefault(); }}>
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
        {draft?.type === 'ink' && (
          <path d={draft.pts.map((q, i) => `${i ? 'L' : 'M'}${q.join(' ')}`).join(' ')} stroke={opts.inkColor} strokeWidth={2 * vp.scale} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>

      {marks.filter((m) => m.type !== 'ink').map((m) => {
        const r = rectOf(m.box);
        const up = uprightSize(m.box, m.rot || 0);
        const w = up.w * vp.scale;
        const h = up.h * vp.scale;
        const inner = { left: (r.width - w) / 2, top: (r.height - h) / 2, width: w, height: h, transform: `rotate(${turn(m)}deg)` };
        const isEditing = editing?.id === m.id;
        const bad = m.type === 'text' ? unsupportedChars(m.text) : '';
        return (
          <div key={m.id} data-mk-mark={m.id} role="button" tabIndex={tool === 'select' || (tool === 'edittext' && m.type === 'edit') ? 0 : -1}
            onKeyDown={(e) => { if (tool === 'edittext' && m.type === 'edit' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); openEdit(m); } }}
            aria-label={`${NAMES[m.type]}${m.text ? `: ${m.text}` : m.label ? `: ${m.label}` : ''}`} aria-pressed={selected === m.id}
            className={cx('mk-pdf-mark', `mk-pdf-mark-${m.type}`)}
            style={{ left: r.left, top: r.top, width: r.width, height: r.height, ...(m.type === 'hl' ? { background: m.color } : null), ...(m.type === 'edit' && lineOpen?.line.id === m.lineId ? { visibility: 'hidden' } : null) }}
            onPointerDown={(e) => onMarkDown(e, m)}
            onFocus={() => { if (tool === 'select') onSelect(m.id); }}
            onDoubleClick={() => { if (m.type === 'text') { edit.begin(); setEditing({ id: m.id, isNew: false }); } if (m.type === 'note') onNote(m, false); }}>
            {m.type !== 'hl' && (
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
              </div>
            )}
            {isEditing && bad && <span className="mk-pdf-warn" role="status">PDF text can’t show {bad}; it becomes ?</span>}
          </div>
        );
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

      {sel && selRect && (
        <div className="mk-pdf-selbox" style={{ left: selRect.left - 3, top: selRect.top - 3, width: selRect.width + 6, height: selRect.height + 6 }}>
          {RESIZABLE.has(sel.type) && tool === 'select' && (
            <span className="mk-pdf-handle" role="presentation" onPointerDown={(e) => onResizeDown(e, sel)} />
          )}
        </div>
      )}
    </div>
  );
}
