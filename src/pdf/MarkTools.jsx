import { Button } from '../Button.jsx';
import { Select } from '../Inputs.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { MARK_COLORS, STAMPS, TEXT_SIZES } from './marks.js';

const TOOLS = [
  { value: 'select', label: 'Select', hint: 'Click a mark to pick it; drag to move. Delete removes it. Blue boxes are form fields: click and type.' },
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

/* The markup tools above the page: tool buttons, Sign, and the active tool's options. */
export function MarkTools({ tool, setTool, opts, setOpts, onSign, selected, onDeleteMark, placing, onCancelPlace, hasForm, lockForms, setLockForms, lineCount, onFind, canRead, turnedRead }) {
  const active = TOOLS.find((t) => t.value === tool) || TOOLS[0];
  const set = (k) => (v) => setOpts((o) => ({ ...o, [k]: v }));
  return (
    <div className="mk-pdf-tools">
      <div className="mk-pdf-toolrow">
        {/* The tools scroll sideways on phones; Sign stays outside so its menu isn't clipped. */}
        <div className="mk-pdf-toolscroll" role="toolbar" aria-label="Mark up">
          {TOOLS.map((t) => (
            <Button key={t.value} size="sm" variant={tool === t.value ? 'soft' : 'ghost'} aria-pressed={tool === t.value}
              className={tool === t.value ? 'mk-pdf-tool-on' : ''} onClick={() => setTool(t.value)}>{t.label}</Button>
          ))}
        </div>
        <MenuButton label="Sign" variant="primary" size="sm" align="end"
          items={[{ label: 'Signature', onClick: () => onSign('signature') }, { label: 'Initials', onClick: () => onSign('initials') }]} />
      </div>
      <div className="mk-pdf-optrow">
        {placing ? (
          <>
            <span className="mk-pdf-hint">Click on the page where the {placing.kind === 'initials' ? 'initials go' : 'signature goes'}. Drag it after to adjust.</span>
            <Button size="xs" variant="ghost" onClick={onCancelPlace}>Cancel</Button>
          </>
        ) : (
          <>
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
