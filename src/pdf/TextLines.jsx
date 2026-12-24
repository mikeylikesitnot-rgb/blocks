import { Button } from '../Button.jsx';
import { Select } from '../Inputs.jsx';
import { cssFont, fitSize, unsupportedChars } from './marks.js';

/** Width of text at size 1 in the font the PDF will use (canvas metrics; a rough guess without a canvas). */
export function textWidth1(text, family, bold, italic) {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.font = cssFont(family, bold, italic, 100);
      return ctx.measureText(String(text)).width / 100;
    }
  } catch { /* fall through */ }
  return String(text).length * (family === 'mono' ? 0.6 : 0.5);
}

/** The box a line of text covers, in PDF points. */
export const lineBox = (l) => ({ x: l.x - 1, y: l.y + l.descent * l.size - 1, w: l.w + 2, h: (l.ascent - l.descent) * l.size + 2 });

const FONT_CHOICES = [
  { value: '', label: 'Matched' },
  { value: 'sans', label: 'Helvetica' },
  { value: 'serif', label: 'Times' },
  { value: 'mono', label: 'Courier' },
];

/** An edited line as it will print: the cover in the page's colour, the new words on the old baseline. */
export function EditedLine({ m, scale }) {
  const fit = fitSize(textWidth1(m.text, m.family, m.bold, m.italic), m.size, m.maxW || Infinity);
  const px = fit.size * scale;
  const at = [(m.base[0] - m.box.x) * scale, (m.box.y + m.box.h - m.base[1]) * scale];
  return (
    <span className="mk-pdf-edited" style={m.strips ? undefined : { background: m.bg }}>
      {(m.strips || []).map((r, k) => (
        <span key={k} className="mk-pdf-edited-strip" style={{ left: (r.x - m.box.x) * scale, top: (m.box.y + m.box.h - r.y - r.h) * scale, width: r.w * scale + 0.5, height: r.h * scale, background: m.bg }} />
      ))}
      <span className="mk-pdf-edited-text" style={{
        left: at[0],
        top: at[1] - px * 0.8,
        font: cssFont(m.family, m.bold, m.italic, px),
        lineHeight: `${px}px`,
        color: m.color,
        ...(m.slope ? { transform: `rotate(${-Math.atan(m.slope)}rad)`, transformOrigin: `0 ${px * 0.8}px` } : null),
      }}>{m.text}</span>
    </span>
  );
}

/*
 * Edit text: every line of the page outlined (click to change it), and the
 * inline editor for the open line. `open` is { line, text, family, bold, italic, mark, range? }
 * (range: [start, end] letters to select on opening, from the Select tool's Edit);
 * onStart opens a line (saving any open one first), setOpen updates the open one.
 * The outlines are invisible click targets over the page's own words, not styled actions.
 */
export function TextLines({ lines, view, marks, vp, rectOf, open, setOpen, onStart, onSave, onRevert }) {
  const edited = new Map(marks.filter((m) => m.type === 'edit').map((m) => [m.lineId, m]));
  const start = (line) => {
    const mark = edited.get(line.id);
    onStart({ line, mark, text: mark ? mark.text : line.text, family: mark?.family ?? line.family, bold: mark?.bold ?? line.bold, italic: mark?.italic ?? line.italic });
  };

  let editor = null;
  if (open) {
    const l = open.line;
    const r = rectOf(lineBox(l));
    const uw = (l.w + 2) * vp.scale;
    const uh = (l.ascent - l.descent) * l.size * vp.scale + 2;
    const maxW = open.mark?.maxW ?? Math.max(l.w, (view?.[2] ?? 612) - l.x - 18); // as editMark sets it
    const fit = fitSize(textWidth1(open.text, open.family, open.bold, open.italic), l.size, maxW);
    const bad = unsupportedChars(open.text);
    const style = {
      left: r.left + (r.width - uw) / 2,
      top: r.top + (r.height - uh) / 2,
      width: Math.max(uw, 120),
      height: uh,
      font: cssFont(open.family, open.bold, open.italic, fit.size * vp.scale),
      transform: vp.angle ? `rotate(${vp.angle}deg)` : undefined,
    };
    const matched = open.family === l.family ? '' : open.family;
    editor = (
      <>
        <input className="mk-pdf-line-input" style={style} value={open.text} autoFocus aria-label="Edit line"
          onFocus={(e) => { if (open.range) e.currentTarget.setSelectionRange(...open.range); else e.currentTarget.select(); }}
          onChange={(e) => setOpen({ ...open, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); onSave(); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(null); }
          }} />
        <div className="mk-pdf-line-chip" style={{ left: r.left, top: r.top + r.height + 6 }} data-mk-chip>
          <span className="mk-pdf-line-meta">{l.size.toFixed(1)} pt</span>
          <Select aria-label="Font" value={matched} onChange={(e) => setOpen({ ...open, family: e.target.value || l.family })}>
            {FONT_CHOICES.map((f) => <option key={f.value} value={f.value}>{f.value ? f.label : `Matched (${FONT_CHOICES.find((x) => x.value === l.family)?.label})`}</option>)}
          </Select>
          <Button size="xs" onClick={onSave}>Save</Button>
          {open.mark && <Button size="xs" variant="ghost" onClick={() => onRevert(open.mark)}>Undo change</Button>}
          {fit.over && <span className="mk-pdf-warn-inline" role="status">Too long for the page: it will run past the edge</span>}
          {bad && <span className="mk-pdf-warn-inline" role="status">The PDF font can’t draw {bad}; it becomes ?</span>}
        </div>
      </>
    );
  }

  return (
    <>
      {lines.filter((l) => !edited.has(l.id) && open?.line.id !== l.id).map((l) => {
        const r = rectOf(lineBox(l));
        return (
          <button key={l.id} type="button" className={l.low ? 'mk-pdf-line mk-pdf-line-low' : 'mk-pdf-line'}
            aria-label={`Edit line: ${l.text}${l.low ? ' (unsure reading)' : ''}`}
            style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => start(l)} />
        );
      })}
      {editor}
    </>
  );
}
