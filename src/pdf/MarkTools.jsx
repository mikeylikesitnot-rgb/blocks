import { useId } from 'react';
import { Button } from '../Button.jsx';
import { Select } from '../Inputs.jsx';
import { MARK_COLORS, STAMPS, TEXT_SIZES } from './marks.js';
import { FILL_OPACITIES, SHAPE_TOOLS, STROKE_WIDTHS } from './shapes.js';
import { fieldLabel } from './fields.js';

const FILL_COLORS = [...MARK_COLORS, { value: '#ffffff', label: 'White' }];

export const TOOLS = [
  { value: 'select', label: 'Select', hint: 'Drag across words to select them (double-click a word, triple-click a line, Shift-click to extend); click an image or a mark to pick it, drag a mark to move it (arrow keys for highlights, underlines and strikes); drag on empty space for a box. Esc clears. Blue boxes are form fields.' },
  { value: 'edittext', label: 'Edit text', hint: 'Click any line of the page to change it. Enter saves, Esc cancels.' },
  { value: 'hl', label: 'Highlight', hint: 'Drag across the text to highlight it.' },
  { value: 'ink', label: 'Draw', hint: 'Draw with a mouse, trackpad, finger or pen.' },
  { value: 'text', label: 'Text', hint: 'Click where the text goes, then type. ⌘Enter or Esc finishes.' },
  { value: 'note', label: 'Note', hint: 'Click to pin a note. Other PDF apps show it as a comment.' },
  { value: 'stamp', label: 'Stamp', hint: 'Pick a stamp, then click to place it with today’s date.' },
  { value: 'date', label: 'Date', hint: 'Click to put today’s date.' },
  { value: 'rect', label: 'Rectangle', hint: 'Drag to draw (Shift for a square), or click for one. Then drag its handles to resize.' },
  { value: 'oval', label: 'Oval', hint: 'Drag to draw (Shift for a circle), or click for one. Then drag its handles to resize.' },
  { value: 'line', label: 'Line', hint: 'Drag from one end to the other (Shift snaps to 45°).' },
  { value: 'arrow', label: 'Arrow', hint: 'Drag from the tail to the point (Shift snaps to 45°).' },
  { value: 'callout', label: 'Callout', hint: 'Drag from what you are pointing at to where the box goes, then type. ⌘Enter or Esc finishes.' },
  { value: 'field-text', label: 'Text field', hint: 'Drag a box where the answer goes (or click). Then name it, and type in it to fill it.' },
  { value: 'field-checkbox', label: 'Checkbox', hint: 'Click where the checkbox goes (or drag its size).' },
  { value: 'field-date', label: 'Date field', hint: 'Drag a box for the date (or click). Acrobat checks and formats the date typed into it.' },
  { value: 'field-signature', label: 'Signature field', hint: 'Drag a box where the signature goes. Other apps offer to sign there; here, click Sign here to sign it.' },
  { value: 'field-initials', label: 'Initials field', hint: 'Drag a box where the initials go.' },
  { value: 'crop', label: 'Crop', hint: 'Drag a box on a page around the part to keep (drag it to move, its corners to resize), then apply it. Marks outside the crop are hidden, not deleted.' },
];

export function Swatches({ value, onChange, label, colors = MARK_COLORS, none }) {
  // Unique per group: the Format tab and the Properties panel can show the same swatches at once (PH-236).
  const name = `mk-pdf-${useId()}`;
  return (
    <div className="mk-pdf-swatches" role="radiogroup" aria-label={label}>
      {none && (
        <label className="mk-pdf-swatch mk-pdf-swatch-none" title={none}>
          <input type="radio" name={name} checked={!value} onChange={() => onChange(null)} aria-label={none} />
        </label>
      )}
      {colors.map((c) => (
        <label key={c.value} className="mk-pdf-swatch" title={c.label} style={{ '--mk-pdf-swatch': c.value }}>
          <input type="radio" name={name} checked={value === c.value} onChange={() => onChange(c.value)} aria-label={c.label} />
        </label>
      ))}
    </div>
  );
}

/** Stroke colour, stroke width, fill (none or a colour) and its opacity, for a shape tool or the picked shape. */
function ShapeOptions({ style, onChange, callout, line, textSize, onTextSize }) {
  return (
    <>
      <span className="mk-pdf-optlabel">Stroke</span>
      <Swatches label="Stroke colour" value={style.color} onChange={(v) => onChange({ color: v })} />
      <Select aria-label="Stroke width" className="mk-pdf-size-pick" value={style.width} onChange={(e) => onChange({ width: Number(e.target.value) })}>
        {STROKE_WIDTHS.map((w) => <option key={w} value={w}>{w} pt</option>)}
      </Select>
      {!line && <span className="mk-pdf-optlabel">Fill</span>}
      {!line && <Swatches label="Fill colour" colors={FILL_COLORS} none="No fill" value={style.fill} onChange={(v) => onChange({ fill: v })} />}
      {!line && style.fill && (
        <Select aria-label="Fill opacity" className="mk-pdf-size-pick" value={style.fillOpacity ?? 1} onChange={(e) => onChange({ fillOpacity: Number(e.target.value) })}>
          {FILL_OPACITIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      )}
      {callout && onTextSize && (
        <Select aria-label="Text size" className="mk-pdf-size-pick" value={textSize} onChange={(e) => onTextSize(Number(e.target.value))}>
          {TEXT_SIZES.map((s) => <option key={s} value={s}>{s} pt</option>)}
        </Select>
      )}
    </>
  );
}

/* The thin strip under the ribbon: the active tool's name, hint and options (colours, size, stamp) for what it will
   make next, the placing prompt for a signature, and Lock form. The tools themselves are in the Ribbon; styling and
   deleting the picked item is in the ribbon's Format tab and the Properties panel (PH-236). */
// Fields only (BLK-121): the field tools place boxes for a signer; nothing is filled or signed here.
const FIELDS_ONLY_HINTS = {
  select: 'Click a field to move, resize or change it: its name, whether it is required and who it is for.',
  'field-signature': 'Drag a box where the picked signer signs (or click).',
  'field-initials': 'Drag a box where the picked signer initials (or click).',
  'field-date': 'Drag a box for the date: it fills with the day they sign.',
  'field-text': 'Drag a box where the picked signer types.',
  'field-checkbox': 'Click where the picked signer ticks a box.',
};

export function MarkTools({ tool, view = 'read', opts, setOpts, selectedMark, placing, onCancelPlace, hasForm, lockForms, setLockForms, lineCount, onFind, canRead, turnedRead, suggest, onAcceptAll, onRejectAll, crop, fieldsOnly = false }) {
  const picked = tool === 'select' && selectedMark?.type === 'shape' ? TOOLS.find((t) => t.value === selectedMark.shape) : null;
  const pickedField = tool === 'select' && selectedMark?.type === 'field';
  const active = picked
    ? { label: picked.label, hint: `Drag to move; drag the handles to resize${selectedMark.shape === 'callout' ? ' or move the point' : ''}. Arrow keys nudge (Shift: 10). ${selectedMark.shape === 'callout' ? 'Double-click or Enter to type. ' : ''}Style it in the Format tab.` }
    : pickedField
      ? { label: fieldLabel(selectedMark.kind), hint: 'Drag the name tag to move it, the handles to resize it. Type in it to fill it.' }
      : TOOLS.find((t) => t.value === tool) || TOOLS[0];
  const set = (k) => (v) => setOpts((o) => ({ ...o, [k]: v }));
  if (view !== 'read') {
    return (
      <div className="mk-pdf-strip">
        <div className="mk-pdf-optrow">
          <b className="mk-pdf-strip-name">Pages grid</b>
          <span className="mk-pdf-hint">Pick pages with ⌘/Ctrl-click, Shift-click or Shift+arrows; drag or Alt+←/→ to move; Delete removes; double-click opens a page.</span>
        </div>
      </div>
    );
  }
  return (
    <div className="mk-pdf-strip">
      <div className="mk-pdf-optrow">
        {placing ? (
          <>
            <b className="mk-pdf-strip-name">{placing.kind === 'initials' ? 'Initials' : 'Signature'}</b>
            <span className="mk-pdf-hint">Click on the page where the {placing.kind === 'initials' ? 'initials go' : 'signature goes'}. Drag it after to adjust.</span>
            <Button size="xs" variant="ghost" onClick={onCancelPlace}>Cancel</Button>
          </>
        ) : (
          <>
            <b className="mk-pdf-strip-name">{active.label}</b>
            {tool === 'hl' && <Swatches label="Highlight colour" value={opts.hlColor} onChange={set('hlColor')} />}
            {tool === 'ink' && <Swatches label="Pen colour" value={opts.inkColor} onChange={set('inkColor')} />}
            {(tool === 'text' || tool === 'date') && (
              <>
                <Swatches label="Text colour" value={opts.textColor} onChange={set('textColor')} />
                <Select aria-label="Text size" className="mk-pdf-size-pick" value={opts.textSize} onChange={(e) => set('textSize')(Number(e.target.value))}>
                  {TEXT_SIZES.map((s) => <option key={s} value={s}>{s} pt</option>)}
                </Select>
              </>
            )}
            {SHAPE_TOOLS.has(tool) && (
              <ShapeOptions callout={tool === 'callout'} line={tool === 'line' || tool === 'arrow'} textSize={opts.textSize} onTextSize={set('textSize')}
                style={{ color: opts.shapeColor, width: opts.shapeWidth, fill: opts.shapeFill, fillOpacity: opts.shapeFillOpacity }}
                onChange={(p) => setOpts((o) => ({
                  ...o,
                  ...('color' in p ? { shapeColor: p.color } : null),
                  ...('width' in p ? { shapeWidth: p.width } : null),
                  ...('fill' in p ? { shapeFill: p.fill } : null),
                  ...('fillOpacity' in p ? { shapeFillOpacity: p.fillOpacity } : null),
                }))} />
            )}
            {tool === 'stamp' && (
              <Select aria-label="Stamp" className="mk-pdf-size-pick" value={opts.stamp} onChange={(e) => set('stamp')(e.target.value)}>
                {STAMPS.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            )}
            {tool === 'edittext' && <Button size="xs" variant="secondary" onClick={onFind}>Find &amp; replace</Button>}
            {tool === 'crop' && crop && (
              <span className="mk-pdf-crop-acts" role="group" aria-label="Apply the crop">
                <Button size="xs" onClick={() => crop.onApply('this')} disabled={!crop.has || crop.busy}>Crop this page</Button>
                <Button size="xs" variant="secondary" onClick={() => crop.onApply('selected')} disabled={!crop.has || crop.busy || crop.picked < 2}
                  title={crop.picked < 2 ? 'Pick pages in the Pages panel first' : undefined}>Picked pages ({crop.picked})</Button>
                <Button size="xs" variant="secondary" onClick={() => crop.onApply('all')} disabled={!crop.has || crop.busy}>All pages</Button>
                {crop.canClear && <Button size="xs" variant="ghost" onClick={crop.onClear}>Remove crop</Button>}
                <Button size="xs" variant="ghost" onClick={crop.onDone}>Done</Button>
              </span>
            )}
            <span className="mk-pdf-hint">{tool === 'edittext' && lineCount === 0
              ? (turnedRead ? 'This page was read, but it is turned: Edit text works on upright pages only.'
                : canRead ? 'No text on this page yet: it’s a scan. Use Read this page above.' : 'No text on this page: it’s a scan.')
              : fieldsOnly && FIELDS_ONLY_HINTS[active.value] ? FIELDS_ONLY_HINTS[active.value] : active.hint}</span>
            {tool === 'edittext' && lineCount !== 0 && (
              <span className="mk-pdf-note-chip">Changed lines cover the old words. Copy and search can still find them unless you remove them on Download.</span>
            )}
          </>
        )}
        {suggest && (
          <span className="mk-pdf-suggest-strip" role="status">
            <b>{suggest.count} suggested field{suggest.count === 1 ? '' : 's'}</b> on page {suggest.page}
            <Button size="xs" onClick={onAcceptAll}>Accept all</Button>
            <Button size="xs" variant="ghost" onClick={onRejectAll}>Reject all</Button>
          </span>
        )}
        {hasForm && (
          <label className="mk-pdf-lock"><input type="checkbox" checked={lockForms} onChange={(e) => setLockForms(e.target.checked)} /> Lock form on download</label>
        )}
      </div>
    </div>
  );
}
