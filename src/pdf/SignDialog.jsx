import { useEffect, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { Field, Input } from '../Inputs.jsx';
import { Segmented } from '../Layout.jsx';
import { Modal } from '../Overlay.jsx';
import { FileDrop } from '../Attachments.jsx';
import { imageToPng, INK, loadSignatureFonts, trimToPng, typedToPng } from './sigImage.js';
import { listSignatures, removeSignature, saveSignature } from './signatures.js';
import './sign.css';

const ALL_MODES = ['draw', 'type', 'image'];

/** The dialog's words; `labels` overrides any of them (e.g. another language). */
export function signDialogLabels(kind = 'signature', labels = {}) {
  const initials = kind === 'initials';
  const what = initials ? 'initials' : 'signature';
  return {
    title: initials ? 'Your initials' : 'Your signature',
    howToSign: 'How to sign',
    draw: 'Draw',
    type: 'Type',
    image: 'Image',
    drawHere: `Draw your ${what} here`,
    clear: 'Clear',
    nameLabel: initials ? 'Initials' : 'Full name',
    namePlaceholder: initials ? 'MN' : 'Your name',
    handwriting: 'Handwriting',
    loadingFonts: 'Loading handwriting…',
    fontsFailed: 'The handwriting fonts could not load. Draw instead.',
    addPhoto: 'Add a photo',
    photoHint: 'Sign on white paper and take a photo. The white is removed.',
    chooseAnother: 'Choose another',
    uploaded: `Uploaded ${what}`,
    noneInImage: 'No signature found in that image.',
    badImage: 'That image could not be read.',
    needDraw: `Draw your ${what} in the box.`,
    needType: 'Type your name.',
    needImage: 'Add a photo of your signature.',
    needAgree: 'Tick the box to agree first.',
    failed: `Could not make the ${what}.`,
    remember: 'Remember on this browser',
    saved: 'Saved on this browser',
    useSaved: `Use saved ${what}`,
    deleteSaved: `Delete saved ${what}`,
    delete: 'Delete',
    cancel: 'Cancel',
    place: `Place ${what}`,
    ...labels,
  };
}

/* Make or pick a signature (or initials): draw, type in a handwriting font, or
   upload a photo. onPick({ src, w, h, kind, method, name }) hands back a trimmed
   PNG, how it was made (draw | type | image) and the typed name (type only).
   remember={false} hides "Remember on this browser" and the saved list (a
   customer signing on a shared phone); agree="I agree…" adds a box that must be
   ticked first; modes limits the ways to sign; defaultName fills Type. */
export function SignDialog({
  open, kind = 'signature', onClose, onPick, remember: canRemember = true, modes = ALL_MODES,
  agree = '', defaultName = '', labels: labelsIn,
}) {
  const ways = (Array.isArray(modes) ? modes : ALL_MODES).filter((m) => ALL_MODES.includes(m));
  const L = signDialogLabels(kind, labelsIn);
  const [mode, setMode] = useState(ways[0] || 'draw');
  const [name, setName] = useState(defaultName);
  const [agreed, setAgreed] = useState(false);
  const [fonts, setFonts] = useState([]);
  const [font, setFont] = useState(0);
  const [upload, setUpload] = useState(null);
  const [remember, setRemember] = useState(false);
  const [saved, setSaved] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pad = useRef(null);
  const drawn = useRef(false);
  const fontsFailed = L.fontsFailed;

  useEffect(() => {
    if (!open) return;
    setError(''); setBusy(false); setUpload(null); setRemember(false); setAgreed(false); drawn.current = false;
    if (defaultName) setName(defaultName);
    setSaved(canRemember ? listSignatures().filter((s) => s.kind === kind) : []);
  }, [open, kind, canRemember, defaultName]);

  useEffect(() => {
    if (!open || mode !== 'type' || fonts.length) return;
    loadSignatureFonts().then(setFonts).catch(() => setError(fontsFailed));
  }, [open, mode, fonts.length, fontsFailed]);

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
      if (agree && !agreed) { setError(L.needAgree); return; }
      const sig = await make();
      if (!sig) { setError(mode === 'draw' ? L.needDraw : mode === 'type' ? L.needType : L.needImage); return; }
      if (canRemember && remember) saveSignature({ ...sig, kind });
      onPick({ ...sig, kind, method: mode, name: mode === 'type' ? name.trim() : '' });
    } catch (err) {
      setError(err.message || L.failed);
    } finally { setBusy(false); }
  };

  const pickSaved = (s) => {
    if (agree && !agreed) { setError(L.needAgree); return; }
    onPick({ src: s.src, w: s.w, h: s.h, kind, method: 'saved', name: '' });
  };

  const pickUpload = async (files) => {
    setError('');
    try {
      const sig = await imageToPng(files[0]);
      if (!sig) setError(L.noneInImage);
      setUpload(sig);
    } catch { setError(L.badImage); }
  };

  const wayLabels = { draw: L.draw, type: L.type, image: L.image };

  return (
    <Modal open={open} onClose={onClose} title={L.title}
      footer={<>
        {canRemember && <label className="mk-pdf-remember"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {L.remember}</label>}
        <Button variant="secondary" onClick={onClose}>{L.cancel}</Button>
        <Button onClick={place} loading={busy}>{L.place}</Button>
      </>}>
      <div className="mk-pdf-sign">
        {ways.length > 1 && (
          <Segmented label={L.howToSign} value={mode} onChange={(m) => { setMode(m); setError(''); }}
            items={ways.map((w) => ({ value: w, label: wayLabels[w] }))} />
        )}
        {mode === 'draw' && (
          <div className="mk-pdf-pad">
            <canvas ref={pad} onPointerDown={onPadDown} aria-label={L.drawHere} role="img" />
            <span className="mk-pdf-pad-line" aria-hidden />
            <Button variant="ghost" size="xs" className="mk-pdf-pad-clear" onClick={clearPad}>{L.clear}</Button>
          </div>
        )}
        {mode === 'type' && (
          <>
            <Field label={L.nameLabel} htmlFor="mk-pdf-sign-name">
              <Input id="mk-pdf-sign-name" value={name} autoFocus onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </Field>
            <div className="mk-pdf-fonts" role="radiogroup" aria-label={L.handwriting}>
              {fonts.length === 0 && !error && <p className="mk-pdf-hint">{L.loadingFonts}</p>}
              {fonts.map((f, i) => (
                <label key={f.family} className="mk-pdf-font">
                  <input type="radio" name="mk-pdf-font" checked={font === i} onChange={() => setFont(i)} />
                  <span style={{ fontFamily: `"${f.family}"`, fontWeight: f.weight }}>{name || L.namePlaceholder}</span>
                </label>
              ))}
            </div>
          </>
        )}
        {mode === 'image' && (
          upload
            ? <div className="mk-pdf-upload"><img src={upload.src} alt={L.uploaded} /><Button variant="ghost" size="sm" onClick={() => setUpload(null)}>{L.chooseAnother}</Button></div>
            : <FileDrop accept={['image/png', 'image/jpeg', 'image/webp', 'image/heic']} multiple={false} maxSize={15e6}
                label={L.addPhoto} hint={L.photoHint} onFiles={pickUpload}
                onReject={(r) => setError(r[0].reason)} />
        )}
        {agree && (
          <label className="mk-pdf-agree"><input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); setError(''); }} /> {agree}</label>
        )}
        {error && <p className="mk-pdf-err" role="alert">{error}</p>}
        {saved.length > 0 && (
          <div className="mk-pdf-saved">
            <p className="mk-pdf-hint">{L.saved}</p>
            <div className="mk-pdf-saved-list">
              {saved.map((s) => (
                <span key={s.id} className="mk-pdf-saved-item">
                  <Button variant="secondary" className="mk-pdf-saved-use" onClick={() => pickSaved(s)} aria-label={L.useSaved}>
                    <img src={s.src} alt="" />
                  </Button>
                  <Button variant="ghost" size="xs" aria-label={L.deleteSaved}
                    onClick={() => { removeSignature(s.id); setSaved((l) => l.filter((x) => x.id !== s.id)); }}>{L.delete}</Button>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
