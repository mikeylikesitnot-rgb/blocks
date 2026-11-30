import { useEffect, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { Field, Input, Select } from '../Inputs.jsx';
import { Segmented, Tabs } from '../Layout.jsx';
import { Modal } from '../Overlay.jsx';
import { Banner } from '../States.jsx';
import { cx } from '../cx.js';
import { Swatches } from './MarkTools.jsx';
import {
  PAGE_FORMATS, POSITIONS, STAMP_COLORS, STAMP_KINDS, cleanStamp, defaultStamp, fillTokens, rangeError, stampSummary,
  stampUnsupported,
} from './stamps.js';
import { DeleteIcon, EditIcon } from './icons.jsx';

const RANGES = [{ value: 'all', label: 'All' }, { value: 'odd', label: 'Odd' }, { value: 'even', label: 'Even' }, { value: 'custom', label: 'Custom' }];
const LAYERS = [{ value: 'over', label: 'Over content' }, { value: 'behind', label: 'Behind content' }];
const kindLabel = (k) => STAMP_KINDS.find((x) => x.value === k)?.label || k;

/** A number box that lets the person clear it or type through out-of-range values; leaving it clamps to the limits. */
function NumberField({ label, value, onChange, min, max, step = 1, id, suffix }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { if (Number(text) !== value) setText(String(value)); }, [value]);
  return (
    <Field label={suffix ? `${label} (${suffix})` : label} htmlFor={id}>
      <Input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={text}
        onChange={(e) => {
          setText(e.target.value);
          // Only values inside the limits count while typing ("1" on the way to "12" is not clamped to the minimum).
          const n = Number(e.target.value);
          if (e.target.value !== '' && Number.isFinite(n) && n >= min && n <= max) onChange(n);
        }}
        onBlur={() => {
          const n = Number(text);
          const v = text !== '' && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : value;
          setText(String(v));
          if (v !== value) onChange(v);
        }} />
    </Field>
  );
}

/*
 * Stamp every page (PH-231): one dialog (a side drawer, so the pages stay in view) with a tab per kind: Page numbers,
 * Header & footer, Watermark, Bates numbers. Every change is previewed on the pages in view (onPreview); Apply adds
 * the stamp (or saves the one being edited) as one undo step. The Stamps list edits or removes applied stamps.
 */
export function StampDialog({ open, kind: openKind, stamps, total, file, onApply, onRemove, onPreview, onClose }) {
  const [draft, setDraft] = useState(() => defaultStamp('pages'));
  const [error, setError] = useState('');
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) { setDraft(defaultStamp(openKind || 'pages')); setError(''); }
    wasOpen.current = open;
  }, [open, openKind]);
  useEffect(() => { onPreview(open ? draft : null); }, [open, draft]);

  const set = (patch) => { setDraft((d) => ({ ...d, ...patch })); setError(''); };
  const editing = !!draft.id;
  const pickKind = (k) => { if (k !== draft.kind) { setDraft(defaultStamp(k)); setError(''); } };
  const rangeErr = rangeError(draft.range, total);
  const bad = stampUnsupported(draft, file);
  const id = (k) => `mk-pdf-stamp-${k}`;

  const apply = () => {
    if (rangeErr) { setError(rangeErr); return; }
    const s = cleanStamp(draft);
    if (s.kind === 'watermark' && !s.text.trim()) { setError('Type the watermark text.'); return; }
    if (s.kind === 'hf' && ![...s.header, ...s.footer].some((t) => t.trim())) { setError('Type a header or footer.'); return; }
    if (s.kind === 'pages' && !s.format.trim()) { setError('Pick a format.'); return; }
    onApply(s);
    onClose();
  };
  const edit = (s) => { setDraft({ ...s }); setError(''); };

  const position = (
    <Field label="Position" htmlFor={id('pos')}>
      <Select id={id('pos')} value={draft.pos} onChange={(e) => set({ pos: e.target.value })}>
        {POSITIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
      </Select>
    </Field>
  );
  const slots = (which, title) => (
    <>
      <p className="mk-eyebrow">{title}</p>
      <div className="mk-pdf-stampgrid mk-pdf-stampgrid-3">
        {['Left', 'Centre', 'Right'].map((side, i) => (
          <Field key={side} label={side} htmlFor={id(`${which}${i}`)}>
            <Input id={id(`${which}${i}`)} value={draft[which][i]}
              onChange={(e) => set({ [which]: draft[which].map((t, j) => (j === i ? e.target.value : t)) })} />
          </Field>
        ))}
      </div>
    </>
  );
  const ctx = { n: 1, total, date: 'today', file, bates: '' };

  return (
    <Modal open={open} onClose={onClose} side="right" className="mk-pdf-stampmodal" title={editing ? `Edit ${kindLabel(draft.kind).toLowerCase()}` : 'Stamp every page'}
      subtitle="Shown on the pages now; written into the PDF when you download or print."
      footer={<>
        {editing && <Button variant="secondary" onClick={() => setDraft(defaultStamp(draft.kind))}>New instead</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={apply}>{editing ? 'Save changes' : 'Apply'}</Button>
      </>}>
      <div className="mk-pdf-stampdlg">
        {!editing && <Tabs label="Stamp kind" items={STAMP_KINDS} value={draft.kind} onChange={pickKind} />}

        {draft.kind === 'pages' && (
          <div className="mk-pdf-stampgrid">
            <Field label="Format" htmlFor={id('format')}>
              <Select id={id('format')} value={draft.format} onChange={(e) => set({ format: e.target.value })}>
                {PAGE_FORMATS.map((f) => <option key={f} value={f}>{fillTokens(f, { ...ctx, n: 1, total: Math.max(total, 1) })}</option>)}
              </Select>
            </Field>
            {position}
          </div>
        )}

        {draft.kind === 'hf' && (
          <>
            {slots('header', 'Header')}
            {slots('footer', 'Footer')}
            <p className="mk-hint">Use {'{page}'} {'{pages}'} {'{date}'} {'{file}'} {'{bates}'} for the page number, page count, today’s date, the file name and the Bates number.</p>
          </>
        )}

        {draft.kind === 'watermark' && (
          <>
            <Field label="Text" htmlFor={id('text')}>
              <Input id={id('text')} value={draft.text} onChange={(e) => set({ text: e.target.value })} />
            </Field>
            <div className="mk-pdf-stampgrid">
              <NumberField id={id('angle')} label="Angle" suffix="°" value={draft.angle} min={-180} max={180} onChange={(v) => set({ angle: v })} />
              <NumberField id={id('opacity')} label="Opacity" suffix="%" value={Math.round(draft.opacity * 100)} min={5} max={100} step={5}
                onChange={(v) => set({ opacity: v / 100 })} />
            </div>
            <Field label="Layer" hint={draft.layer === 'behind' ? 'Drawn before the page’s own content, so words print over it. A scanned page’s picture hides it: use Over there.' : 'Drawn on top of the page, see-through at this opacity.'}>
              <Segmented label="Layer" items={LAYERS} value={draft.layer} onChange={(v) => set({ layer: v })} />
            </Field>
          </>
        )}

        {draft.kind === 'bates' && (
          <div className="mk-pdf-stampgrid">
            <Field label="Prefix" htmlFor={id('prefix')}><Input id={id('prefix')} value={draft.prefix} placeholder="e.g. NG" onChange={(e) => set({ prefix: e.target.value })} /></Field>
            <NumberField id={id('start')} label="Start at" value={draft.start} min={0} max={1e12} onChange={(v) => set({ start: Math.floor(v) })} />
            <NumberField id={id('digits')} label="Digits" value={draft.digits} min={1} max={12} onChange={(v) => set({ digits: Math.floor(v) })} />
            <Field label="Suffix" htmlFor={id('suffix')}><Input id={id('suffix')} value={draft.suffix} onChange={(e) => set({ suffix: e.target.value })} /></Field>
            {position}
          </div>
        )}

        <div className="mk-pdf-stampgrid">
          <NumberField id={id('size')} label="Font size" suffix="pt" value={draft.size} min={4} max={200} onChange={(v) => set({ size: v })} />
          {draft.kind !== 'watermark' && (
            <>
              <NumberField id={id('mx')} label="Side margin" suffix="pt" value={draft.mx} min={0} max={300} onChange={(v) => set({ mx: v })} />
              <NumberField id={id('my')} label="Top/bottom margin" suffix="pt" value={draft.my} min={0} max={300} onChange={(v) => set({ my: v })} />
            </>
          )}
        </div>
        <Field label="Colour">
          <Swatches label="Stamp colour" colors={STAMP_COLORS} value={draft.color} onChange={(v) => set({ color: v })} />
        </Field>
        <Field label="Pages" htmlFor={draft.range.mode === 'custom' ? id('custom') : undefined}>
          <div className="mk-pdf-stamprow">
            <Segmented label="Pages" items={RANGES} value={draft.range.mode} onChange={(v) => set({ range: { ...draft.range, mode: v } })} />
            {draft.range.mode === 'custom' && (
              <Input id={id('custom')} value={draft.range.custom} placeholder="1-3, 7" aria-label="Custom pages" style={{ maxWidth: 160 }}
                invalid={!!rangeErr} aria-describedby={rangeErr ? id('custom-err') : undefined} onChange={(e) => set({ range: { ...draft.range, custom: e.target.value } })} />
            )}
          </div>
          {draft.range.mode === 'custom' && (error || rangeErr) && <p id={id('custom-err')} className="mk-error-text" role="alert">{error || rangeErr}</p>}
        </Field>
        {bad && <Banner tone="warning">Helvetica can’t draw “{bad}”: {bad.length === 1 ? 'it prints' : 'they print'} as “?”.</Banner>}
        {error && draft.range.mode !== 'custom' && <p className="mk-pdf-err" role="alert">{error}</p>}

        {stamps.length > 0 && (
          <>
            <p className="mk-eyebrow">Stamps on this document</p>
            <ul className="mk-pdf-stamplist" aria-label="Applied stamps">
              {stamps.map((s) => (
                <li key={s.id} className={cx(draft.id === s.id && 'mk-pdf-stamp-editing')}>
                  <span className="mk-pdf-stampinfo"><b>{kindLabel(s.kind)}</b><small title={stampSummary(s)}>{stampSummary(s)}</small></span>
                  <Button variant="ghost" size="sm" icon={EditIcon} label={`Edit ${kindLabel(s.kind).toLowerCase()}`} onClick={() => edit(s)} />
                  <Button variant="ghost" size="sm" icon={DeleteIcon} label={`Remove ${kindLabel(s.kind).toLowerCase()}`}
                    onClick={() => { onRemove(s.id); if (draft.id === s.id) setDraft(defaultStamp(s.kind)); }} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
