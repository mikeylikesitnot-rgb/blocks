/* Protect (PH-233): the password prompt for protected PDFs, the Protect dialog (password to open, restrictions, owner
   password) and Remove protection. Passwords live in these dialogs and in the workbench's memory only. */
import { useEffect, useId, useState } from 'react';
import { Button } from '../Button.jsx';
import { Field, Input } from '../Inputs.jsx';
import { Modal } from '../Overlay.jsx';
import { EyeIcon, EyeOffIcon } from '../icons.jsx';

/** A rough strength hint for a password: { level: 0-3, label }. Length and variety, nothing fancier. */
export function passwordStrength(pw) {
  const s = String(pw || '');
  if (!s) return { level: 0, label: '' };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length;
  const common = /^(password|123456|qwerty|letmein|admin|welcome)/i.test(s) || /^(.)\1+$/.test(s);
  if (common || s.length < 8) return { level: 1, label: 'Weak: easy to guess. Use 12+ characters.' };
  if (s.length >= 14 || (s.length >= 12 && kinds >= 3)) return { level: 3, label: 'Strong' };
  return { level: 2, label: kinds >= 3 ? 'Fair: longer is stronger.' : 'Fair: add more characters, numbers or symbols.' };
}

/** A password input with a Show/Hide button. */
export function PasswordInput({ id, value, onChange, label, autoFocus, invalid, onEnter, autoComplete = 'new-password', describedBy }) {
  const [show, setShow] = useState(false);
  return (
    <div className="mk-pdf-pw">
      <Input id={id} type={show ? 'text' : 'password'} value={value} autoFocus={autoFocus} invalid={invalid} autoComplete={autoComplete}
        spellCheck={false} aria-describedby={describedBy} aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }} />
      <Button variant="ghost" size="sm" icon={show ? EyeOffIcon : EyeIcon} label={show ? `Hide ${label}` : `Show ${label}`}
        aria-pressed={show} onClick={() => setShow((v) => !v)} className="mk-pdf-pw-eye" />
    </div>
  );
}

/**
 * Asked when a protected PDF is opened (or reopened after a reload). `ask` is { name, check, cancel }: check(password)
 * resolves true when it opened the file, false when the password is wrong (the prompt says so and stays open).
 */
export function PasswordPrompt({ ask }) {
  const [pw, setPw] = useState('');
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const fid = useId();
  useEffect(() => { setPw(''); setWrong(false); setBusy(false); }, [ask]);
  const go = async () => {
    if (!pw || busy) return;
    setBusy(true);
    try {
      const ok = await ask.check(pw);
      if (!ok) { setWrong(true); setBusy(false); }
    } catch { setBusy(false); }
  };
  return (
    <Modal open={!!ask} onClose={() => ask?.cancel()} title="Password needed"
      subtitle={ask ? `${ask.name} is protected. Enter its password to open it.` : undefined}
      footer={<><Button variant="secondary" onClick={() => ask?.cancel()}>Cancel</Button><Button onClick={go} loading={busy} disabled={!pw}>Open</Button></>}>
      <Field label="Password" htmlFor={fid} error={wrong ? 'That password is not right. Try again.' : undefined}
        hint="The password to open it, or its owner password.">
        <PasswordInput id={fid} label="password" value={pw} autoFocus invalid={wrong} autoComplete="current-password"
          describedBy={`${fid}-msg`} onChange={(v) => { setPw(v); setWrong(false); }} onEnter={go} />
      </Field>
    </Modal>
  );
}

const RESTRICTIONS = [
  ['print', 'No printing'],
  ['copy', 'No copying text and images'],
  ['edit', 'No editing (pages, comments, form fields)'],
];

/**
 * Protect…: a password to open (optional), restrictions, and an owner password (needed for restrictions).
 * `current` describes the protection the download has now ({ kind: 'file' | 'new', open, restrictions, method,
 * needsPasswords }) or null. onApply({ userPassword, ownerPassword, restrictions }); onRemove() opens Remove protection.
 */
export function ProtectDialog({ open, current, onClose, onApply, onRemove }) {
  const [user, setUser] = useState('');
  const [owner, setOwner] = useState('');
  const [r, setR] = useState({ print: false, copy: false, edit: false });
  const [error, setError] = useState('');
  const [changing, setChanging] = useState(false);
  const ids = { user: useId(), owner: useId() };
  useEffect(() => {
    if (!open) return;
    setUser(''); setOwner(''); setError('');
    setR(current?.restrictions ? { ...current.restrictions } : { print: false, copy: false, edit: false });
    setChanging(!current || current.kind !== 'file');
  }, [open]);
  const restricted = r.print || r.copy || r.edit;
  const strength = passwordStrength(user);
  const go = () => {
    if (!user && !restricted) { setError('Set a password to open, or pick at least one restriction.'); return; }
    if (restricted && !owner) { setError('Set an owner password: it is what lifts the restrictions.'); return; }
    if (restricted && user && owner === user) { setError('The owner password must differ from the password to open, or anyone who can open it could lift the restrictions.'); return; }
    onApply({ userPassword: user, ownerPassword: owner, restrictions: r });
  };
  const fileKept = current?.kind === 'file' && !changing;
  const describe = (c) => {
    const bits = [c.open ? 'a password to open' : 'no password to open'];
    const no = RESTRICTIONS.filter(([k]) => c.restrictions?.[k]).map(([, l]) => l.toLowerCase().replace(/ \(.*\)/, ''));
    if (no.length) bits.push(no.join(', '));
    return bits.join('; ');
  };
  return (
    <Modal open={open} onClose={onClose} title="Protect"
      subtitle={fileKept ? 'This PDF came protected. Downloads keep its protection.' : 'Downloads are encrypted with AES-256. Passwords are never saved: after a reload you are asked again.'}
      footer={fileKept
        ? <><Button variant="soft-danger" onClick={onRemove}>Remove protection</Button><Button variant="secondary" onClick={() => setChanging(true)}>Change…</Button><Button onClick={onClose}>Keep it</Button></>
        : <>
          {current && <Button variant="soft-danger" onClick={onRemove}>Remove protection</Button>}
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={go}>{current ? 'Save' : 'Protect'}</Button>
        </>}>
      {fileKept ? (
        <p className="mk-pdf-protect-now">
          <b>{current.method}</b>, {describe(current)}. The same passwords open the downloaded file. Change… sets new passwords
          (AES-256) instead.
        </p>
      ) : (
        <div className="mk-pdf-protect">
          {current?.needsPasswords && (
            <p className="mk-pdf-protect-now" role="status">This PDF is set to download protected, but passwords aren’t kept after a reload. Enter them again.</p>
          )}
          <Field label="Password to open (optional)" htmlFor={ids.user}
            hint={user ? strength.label : 'Anyone opening the file must type it. Leave empty to only restrict.'}>
            <PasswordInput id={ids.user} label="password to open" value={user} autoFocus describedBy={`${ids.user}-msg`}
              onChange={(v) => { setUser(v); setError(''); }} onEnter={go} />
          </Field>
          {user && <div className="mk-pdf-strength" data-level={strength.level} aria-hidden><span /><span /><span /></div>}
          <fieldset className="mk-pdf-protect-rules">
            <legend className="mk-label">Restrictions</legend>
            {RESTRICTIONS.map(([k, label]) => (
              <label key={k} className="mk-pdf-check">
                <input type="checkbox" checked={r[k]} onChange={(e) => { setR((x) => ({ ...x, [k]: e.target.checked })); setError(''); }} />
                <span>{label}</span>
              </label>
            ))}
            <p className="mk-hint">PDF readers such as Acrobat and Preview honour these; they are a request, not a lock.</p>
          </fieldset>
          <Field label={restricted ? 'Owner password' : 'Owner password (optional)'} htmlFor={ids.owner}
            hint={restricted ? 'Needed to lift the restrictions later. Keep it somewhere safe.' : 'Without restrictions, a random one is made.'}>
            <PasswordInput id={ids.owner} label="owner password" value={owner} describedBy={`${ids.owner}-msg`}
              onChange={(v) => { setOwner(v); setError(''); }} onEnter={go} />
          </Field>
          {error && <p className="mk-pdf-err" role="alert">{error}</p>}
        </div>
      )}
    </Modal>
  );
}

/**
 * Remove protection. For the file's own protection it asks for the file's password (`check(pw)` resolves true when
 * right); for protection set here it just confirms. onRemoved() runs once it is off.
 */
export function UnprotectDialog({ open, needsPassword, ownerOnly, onClose, check, onRemoved }) {
  const [pw, setPw] = useState('');
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const fid = useId();
  useEffect(() => { if (open) { setPw(''); setWrong(false); setBusy(false); } }, [open]);
  const go = async () => {
    if (!needsPassword) { onRemoved(); return; }
    if (!pw || busy) return;
    setBusy(true);
    try {
      if (await check(pw)) onRemoved(); else setWrong(true);
    } catch { setWrong(true); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Remove protection"
      subtitle={needsPassword ? 'Downloads will open without a password and with no restrictions.' : 'Downloads will open without a password and with no restrictions. You can protect it again from Convert → Protect.'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" onClick={go} loading={busy} disabled={needsPassword && !pw}>Remove protection</Button></>}>
      {needsPassword && (
        <Field label={ownerOnly ? 'Owner password' : 'The file’s password'} htmlFor={fid}
          error={wrong ? 'That password is not right.' : undefined}
          hint={ownerOnly ? 'This file opens without a password; its owner password lifts its restrictions.' : 'The password to open it, or its owner password.'}>
          <PasswordInput id={fid} label="password" value={pw} autoFocus invalid={wrong} autoComplete="current-password"
            describedBy={`${fid}-msg`} onChange={(v) => { setPw(v); setWrong(false); }} onEnter={go} />
        </Field>
      )}
    </Modal>
  );
}
