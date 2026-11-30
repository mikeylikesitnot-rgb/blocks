import { useEffect, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { Field, Input } from '../Inputs.jsx';
import { Segmented } from '../Layout.jsx';
import { Modal } from '../Overlay.jsx';
import { FileDrop } from '../Attachments.jsx';
import { imageToPng, INK, loadSignatureFonts, trimToPng, typedToPng } from './sigImage.js';
import { listSignatures, removeSignature, saveSignature } from './signatures.js';

/* Make or pick a signature (or initials): draw, type in a handwriting font, or
   upload a photo. onPick({ src, w, h, kind }) hands back a trimmed PNG. */
export function SignDialog({ open, kind = 'signature', onClose, onPick }) {
  const [mode, setMode] = useState('draw');
  const [name, setName] = useState('');
  const [fonts, setFonts] = useState([]);
  const [font, setFont] = useState(0);
  const [upload, setUpload] = useState(null);
  const [remember, setRemember] = useState(false);
  const [saved, setSaved] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pad = useRef(null);
  const drawn = useRef(false);
  const label = kind === 'initials' ? 'initials' : 'signature';

  useEffect(() => {
    if (!open) return;
    setError(''); setBusy(false); setUpload(null); setRemember(false); drawn.current = false;
    setSaved(listSignatures().filter((s) => s.kind === kind));
  }, [open, kind]);

  useEffect(() => {
    if (!open || mode !== 'type' || fonts.length) return;
    loadSignatureFonts().then(setFonts).catch(() => setError('The handwriting fonts could not load. Draw instead.'));
  }, [open, mode, fonts.length]);

  // Size the pad's pixels to its box once it is on screen.
  useEffect(() => {
    if (!open || mode !== 'draw') return undefined;
    const id = requestAnimationFrame(() => {
      const c = pad.current;
      if (!c) return;
      const r = c.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      c.width = Math.max(1, Math.round(r.width * ratio));
      c.height = Math.max(1, Math.round(r.height * ratio));
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.scale(ratio, ratio);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = INK;
      drawn.current = false;
    });
    return () => cancelAnimationFrame(id);
  }, [open, mode]);

  const clearPad = () => {
    const c = pad.current;
    const ctx = c?.getContext('2d');
    if (!ctx) return;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height); ctx.restore();
    drawn.current = false;
  };

  const onPadDown = (e) => {
    const c = pad.current;
    const ctx = c?.getContext('2d');
    if (!ctx) return;
    c.setPointerCapture?.(e.pointerId);
    const r = c.getBoundingClientRect();
    let last = [e.clientX - r.left, e.clientY - r.top];
    const width = e.pointerType === 'pen' ? 1.6 + (e.pressure || 0.5) * 2 : 2.6;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.arc(last[0], last[1], width / 2, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
    const move = (ev) => {
      const p = [ev.clientX - r.left, ev.clientY - r.top];
      ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
      last = p;
      drawn.current = true;
    };
    const up = () => { c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); };
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    drawn.current = true;
  };

  const make = async () => {
    if (mode === 'draw') return drawn.current ? trimToPng(pad.current) : null;
    if (mode === 'type') return name.trim() && fonts[font] ? typedToPng(name.trim(), fonts[font]) : null;
    return upload;
  };

  const place = async () => {
    setBusy(true); setError('');
    try {
      const sig = await make();
      if (!sig) { setError(mode === 'draw' ? `Draw your ${label} in the box.` : mode === 'type' ? 'Type your name.' : 'Add a photo of your signature.'); return; }
      if (remember) saveSignature({ ...sig, kind });
      onPick({ ...sig, kind });
    } catch (err) {
      setError(err.message || `Could not make the ${label}.`);
    } finally { setBusy(false); }
  };

  const pickUpload = async (files) => {
    setError('');
    try {
      const sig = await imageToPng(files[0]);
      if (!sig) setError('No signature found in that image.');
      setUpload(sig);
    } catch { setError('That image could not be read.'); }
  };

  return (
    <Modal open={open} onClose={onClose} title={kind === 'initials' ? 'Your initials' : 'Your signature'}
      footer={<>
        <label className="mk-pdf-remember"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember on this browser</label>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={place} loading={busy}>Place {label}</Button>
      </>}>
      <div className="mk-pdf-sign">
        <Segmented label="How to sign" value={mode} onChange={(m) => { setMode(m); setError(''); }}
          items={[{ value: 'draw', label: 'Draw' }, { value: 'type', label: 'Type' }, { value: 'image', label: 'Image' }]} />
        {mode === 'draw' && (
          <div className="mk-pdf-pad">
            <canvas ref={pad} onPointerDown={onPadDown} aria-label={`Draw your ${label} here`} role="img" />
            <span className="mk-pdf-pad-line" aria-hidden />
            <Button variant="ghost" size="xs" className="mk-pdf-pad-clear" onClick={clearPad}>Clear</Button>
          </div>
        )}
        {mode === 'type' && (
          <>
            <Field label={kind === 'initials' ? 'Initials' : 'Full name'} htmlFor="mk-pdf-sign-name">
              <Input id="mk-pdf-sign-name" value={name} autoFocus onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </Field>
            <div className="mk-pdf-fonts" role="radiogroup" aria-label="Handwriting">
              {fonts.length === 0 && !error && <p className="mk-pdf-hint">Loading handwriting…</p>}
              {fonts.map((f, i) => (
                <label key={f.family} className="mk-pdf-font">
                  <input type="radio" name="mk-pdf-font" checked={font === i} onChange={() => setFont(i)} />
                  <span style={{ fontFamily: `"${f.family}"`, fontWeight: f.weight }}>{name || (kind === 'initials' ? 'MN' : 'Your name')}</span>
                </label>
              ))}
            </div>
          </>
        )}
        {mode === 'image' && (
          upload
            ? <div className="mk-pdf-upload"><img src={upload.src} alt={`Uploaded ${label}`} /><Button variant="ghost" size="sm" onClick={() => setUpload(null)}>Choose another</Button></div>
            : <FileDrop accept={['image/png', 'image/jpeg', 'image/webp', 'image/heic']} multiple={false} maxSize={15e6}
                label="Add a photo" hint="Sign on white paper and take a photo. The white is removed." onFiles={pickUpload}
                onReject={(r) => setError(r[0].reason)} />
        )}
        {error && <p className="mk-pdf-err" role="alert">{error}</p>}
        {saved.length > 0 && (
          <div className="mk-pdf-saved">
            <p className="mk-pdf-hint">Saved on this browser</p>
            <div className="mk-pdf-saved-list">
              {saved.map((s) => (
                <span key={s.id} className="mk-pdf-saved-item">
                  <Button variant="secondary" className="mk-pdf-saved-use" onClick={() => onPick({ src: s.src, w: s.w, h: s.h, kind })} aria-label={`Use saved ${label}`}>
                    <img src={s.src} alt="" />
                  </Button>
                  <Button variant="ghost" size="xs" aria-label={`Delete saved ${label}`}
                    onClick={() => { removeSignature(s.id); setSaved((l) => l.filter((x) => x.id !== s.id)); }}>Delete</Button>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
