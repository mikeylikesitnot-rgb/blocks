import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { Input, Select } from '../Inputs.jsx';
import { DATE_FORMATS, FIELD_SIZES, cleanName, fieldLabel } from './fields.js';

/*
 * The properties popover for a picked form field I made (PH-230): name (unique), required, font size (text and date)
 * and date format (date), plus Delete. Each change is one undo step (`onChange(patch)`); the name is saved on Enter or
 * when the box loses focus, and only when it is a new, non-empty name.
 */
export function FieldProps({ mark, taken, onChange, onDelete, style, popRef, signers = null }) {
  const id = useId();
  const [name, setName] = useState(mark.name);
  const cancelled = useRef(false); // Esc: the blur that follows must not save the typed name
  useEffect(() => { setName(mark.name); }, [mark.id, mark.name]);
  const clean = cleanName(name);
  const error = !clean ? 'A field needs a name.' : clean !== mark.name && taken.has(clean) ? 'Another field has this name.' : '';
  const saveName = () => {
    if (cancelled.current) { cancelled.current = false; setName(mark.name); return; }
    if (error) { setName(mark.name); return; }
    if (clean !== mark.name) onChange({ name: clean });
    else setName(mark.name);
  };
  const textLike = mark.kind === 'text' || mark.kind === 'date';
  return (
    <div className="mk-pdf-popup mk-pdf-fieldprops" role="group" aria-label={`${fieldLabel(mark.kind)} properties`} data-mk-popup data-mk-chip
      style={style} ref={popRef}>
      <b className="mk-pdf-fieldprops-kind">{fieldLabel(mark.kind)}</b>
      <label className="mk-pdf-fieldprops-name" htmlFor={`${id}-name`}>
        <span>Name</span>
        <Input id={`${id}-name`} size={14} value={name} invalid={!!error} aria-invalid={!!error || undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          onChange={(e) => { cancelled.current = false; setName(e.target.value); }} onBlur={saveName}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveName(); } if (e.key === 'Escape') { cancelled.current = true; setName(mark.name); } }} />
      </label>
      {signers && (
        <Select aria-label="Signer" className="mk-pdf-size-pick" value={mark.signer ?? ''} onChange={(e) => onChange({ signer: e.target.value })}>
          {signers.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </Select>
      )}
      <label className="mk-pdf-fieldprops-check">
        <input type="checkbox" checked={!!mark.required} onChange={(e) => onChange({ required: e.target.checked })} /> Required
      </label>
      {textLike && (
        <Select aria-label="Font size" className="mk-pdf-size-pick" value={mark.size || 0} onChange={(e) => onChange({ size: Number(e.target.value) })}>
          {FIELD_SIZES.map((s) => <option key={s} value={s}>{s ? `${s} pt` : 'Auto size'}</option>)}
        </Select>
      )}
      {mark.kind === 'date' && (
        <Select aria-label="Date format" className="mk-pdf-size-pick" value={mark.format || DATE_FORMATS[0]} onChange={(e) => onChange({ format: e.target.value })}>
          {DATE_FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
        </Select>
      )}
      <Button size="sm" variant="soft-danger" onClick={onDelete} title="Delete this field (⌫)">Delete</Button>
      {error && <span id={`${id}-err`} className="mk-pdf-fieldprops-err" role="alert">{error}</span>}
    </div>
  );
}
