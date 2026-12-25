/** One labelled on/off switch (a native checkbox with role="switch"). */
export function SwitchRow({ label, hint, checked, disabled, onChange }) {
  return (
    <label className="mk-switch-row">
      <span className="mk-switch-text">
        <span className="mk-switch-label">{label}</span>
        {hint && <span className="mk-switch-hint">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="mk-switch" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
