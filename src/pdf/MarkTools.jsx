import { Button } from '../Button.jsx';
import { Select } from '../Inputs.jsx';
import { MARK_COLORS, STAMPS, TEXT_SIZES } from './marks.js';

export const TOOLS = [
  { value: 'select', label: 'Select', hint: 'Drag across words to select them (double-click a word, triple-click a line, Shift-click to extend); click an image or a mark to pick it, drag a mark to move it (arrow keys for highlights, underlines and strikes); drag on empty space for a box. Esc clears. Blue boxes are form fields.' },
  { value: 'edittext', label: 'Edit text', hint: 'Click any line of the page to change it. Enter saves, Esc cancels.' },
  { value: 'hl', label: 'Highlight', hint: 'Drag across the text to highlight it.' },
  { value: 'ink', label: 'Draw', hint: 'Draw with a mouse, trackpad, finger or pen.' },
  { value: 'text', label: 'Text', hint: 'Click where the text goes, then type. ⌘Enter or Esc finishes.' },
  { value: 'note', label: 'Note', hint: 'Click to pin a note. Other PDF apps show it as a comment.' },
  { value: 'stamp', label: 'Stamp', hint: 'Pick a stamp, then click to place it with today’s date.' },
  { value: 'date', label: 'Date', hint: 'Click to put today’s date.' },
];

function Swatches({ value, onChange, label }) {
  return (
    <div className="mk-pdf-swatches" role="radiogroup" aria-label={label}>
      {MARK_COLORS.map((c) => (
        <label key={c.value} className="mk-pdf-swatch" title={c.label} style={{ '--mk-pdf-swatch': c.value }}>
          <input type="radio" name={`mk-pdf-${label}`} checked={value === c.value} onChange={() => onChange(c.value)} aria-label={c.label} />
        </label>
      ))}
    </div>
  );
}

/* The thin strip under the ribbon: the active tool's name, hint and options (colours, size, stamp),
   the placing prompt for a signature, Delete mark, and Lock form. The tools themselves are in the Ribbon. */
export function MarkTools({ tool, view = 'read', opts, setOpts, selected, onDeleteMark, placing, onCancelPlace, hasForm, lockForms, setLockForms, lineCount, onFind, canRead, turnedRead }) {
  const active = TOOLS.find((t) => t.value === tool) || TOOLS[0];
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
            {tool === 'stamp' && (
              <Select aria-label="Stamp" className="mk-pdf-size-pick" value={opts.stamp} onChange={(e) => set('stamp')(e.target.value)}>
                {STAMPS.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            )}
            {tool === 'edittext' && <Button size="xs" variant="secondary" onClick={onFind}>Find &amp; replace</Button>}
            <span className="mk-pdf-hint">{tool === 'edittext' && lineCount === 0
              ? (turnedRead ? 'This page was read, but it is turned: Edit text works on upright pages only.'
                : canRead ? 'No text on this page yet: it’s a scan. Use Read this page above.' : 'No text on this page: it’s a scan.')
              : active.hint}</span>
            {tool === 'edittext' && lineCount !== 0 && (
              <span className="mk-pdf-note-chip">Changed lines cover the old words. Copy and search can still find them unless you remove them on Download.</span>
            )}
            {selected && tool === 'select' && <Button size="xs" variant="soft-danger" onClick={onDeleteMark}>Delete mark</Button>}
          </>
        )}
        {hasForm && (
          <label className="mk-pdf-lock"><input type="checkbox" checked={lockForms} onChange={(e) => setLockForms(e.target.checked)} /> Lock form on download</label>
        )}
      </div>
    </div>
  );
}
