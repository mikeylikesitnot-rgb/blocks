import { forwardRef, useId, useRef, useState, cloneElement, isValidElement } from 'react';
import { cx } from './cx.js';
import { groupDigits, stripGrouping } from './format.js';
import { SearchIcon, XIcon, ChevronDownIcon } from './icons.jsx';

/** Text input. Same height as Select and md Button. */
export const Input = forwardRef(function Input({ className = '', invalid, ...rest }, ref) {
  return <input ref={ref} className={cx('mk-input', className)} aria-invalid={invalid || undefined} {...rest} />;
});

/**
 * A money or mileage field that shows its thousands separators: "455,637.00". `value` and what onChange gives are the
 * plain digits ("455637.00"), as { target: { name, value } } like any input. prefix and suffix sit inside the box.
 *   <NumberInput name="price" prefix="$" value={price} onChange={(e) => setPrice(e.target.value)} />
 *   <NumberInput suffix="mi" decimals={0} … />
 * It is a text field because a browser's number field throws away anything with a comma. The commas go while the field
 * has focus: putting them in under a moving cursor makes editing the middle of a figure jump. decimals={0} takes whole
 * numbers only; min={0} takes no minus.
 */
export const NumberInput = forwardRef(function NumberInput(
  { value, onChange, name, prefix, suffix, decimals, min, onFocus, onBlur, className = '', invalid, ...rest }, ref,
) {
  const [editing, setEditing] = useState(false);
  const clean = (v) => {
    let s = stripGrouping(v);
    if (min != null && min >= 0) s = s.replace('-', '');
    if (decimals === 0) s = s.split('.')[0];
    else if (decimals > 0 && s.includes('.')) s = s.slice(0, s.indexOf('.') + 1 + decimals);
    return s;
  };
  const input = (
    <input
      {...rest}
      ref={ref}
      type="text"
      inputMode={decimals === 0 ? 'numeric' : 'decimal'}
      autoComplete={rest.autoComplete ?? 'off'}
      name={name}
      className={cx('mk-input', className)}
      aria-invalid={invalid || rest['aria-invalid'] || undefined}
      value={editing ? stripGrouping(value) : groupDigits(value)}
      onFocus={(e) => { setEditing(true); onFocus?.(e); }}
      onBlur={(e) => { setEditing(false); onBlur?.(e); }}
      onChange={(e) => onChange?.({ target: { name, value: clean(e.target.value), type: 'text' } })}
    />
  );
  if (prefix == null && suffix == null) return input;
  return (
    <span className="mk-affix">
      {prefix != null && <span className="mk-affix-text" aria-hidden="true">{prefix}</span>}
      {input}
      {suffix != null && <span className="mk-affix-text mk-affix-end" aria-hidden="true">{suffix}</span>}
    </span>
  );
});

export const Textarea = forwardRef(function Textarea({ className = '', invalid, ...rest }, ref) {
  return <textarea ref={ref} className={cx('mk-input', className)} aria-invalid={invalid || undefined} {...rest} />;
});

/**
 * Search box with magnifier and clear button. Controlled; Esc clears.
 *   <SearchInput value={q} onChange={setQ} placeholder="Name, phone, VIN" />
 */
export const SearchInput = forwardRef(function SearchInput(
  { value, onChange, placeholder = 'Search', className = '', onKeyDown, ...rest }, ref,
) {
  const inner = useRef(null);
  const el = ref || inner;
  return (
    <div className={cx('mk-search', className)}>
      <SearchIcon className="mk-search-icon" />
      <input
        ref={el}
        type="search"
        className="mk-input"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) { e.preventDefault(); onChange(''); }
          onKeyDown?.(e);
        }}
        placeholder={placeholder}
        aria-label={rest['aria-label'] || placeholder}
        {...rest}
      />
      {value ? (
        <button type="button" className="mk-icon-btn" aria-label="Clear search" onClick={() => { onChange(''); el.current?.focus(); }}>
          <XIcon />
        </button>
      ) : null}
    </div>
  );
});

/**
 * Styled native <select>. `active` tints it when a filter is applied.
 *   <Select value={v} onChange={(e) => setV(e.target.value)} active={v !== 'all'}>…</Select>
 */
export const Select = forwardRef(function Select({ className = '', active = false, children, ...rest }, ref) {
  return (
    <div className={cx('mk-select-wrap', className)}>
      <select ref={ref} className={cx('mk-select', active && 'mk-select-active')} {...rest}>{children}</select>
      <ChevronDownIcon className="mk-select-chevron" />
    </div>
  );
});

const NATIVE_CONTROLS = ['input', 'select', 'textarea'];

/**
 * Label above, hint or error below. Wires id/aria onto a single child control
 * (a native input/select/textarea or the kit's Input, NumberInput, Textarea, Select,
 * SearchInput, Combobox, ChipInput). Any other child, such as a wrapper div, is left alone: give the
 * real input an id and pass the same id as htmlFor.
 *   <Field label="Email" hint="We never share it" error={err}><Input type="email" /></Field>
 *   <Field label="Price" htmlFor="price"><div className="row"><input id="price" /></div></Field>
 */
export function Field({ label, hint, error, htmlFor, children, className = '' }) {
  const auto = useId();
  const control = isValidElement(children)
    && (NATIVE_CONTROLS.includes(children.type) || [Input, NumberInput, Textarea, Select, SearchInput].includes(children.type) || children.type?.mkField === true);
  const id = htmlFor || (control ? children.props.id || auto : undefined);
  const msgId = `${id || auto}-msg`;
  const child = control
    ? cloneElement(children, {
        id: children.props.id || id,
        // Keeps an aria-describedby the control already has (e.g. a form-level error).
        'aria-describedby': [children.props['aria-describedby'], error || hint ? msgId : null].filter(Boolean).join(' ') || undefined,
        ...(error ? { 'aria-invalid': true } : {}),
      })
    : children;
  return (
    <div className={cx('mk-field', className)}>
      {label && <label htmlFor={id} className="mk-label">{label}</label>}
      {child}
      {error ? <p id={msgId} className="mk-error-text">{error}</p> : hint ? <p id={msgId} className="mk-hint">{hint}</p> : null}
    </div>
  );
}
