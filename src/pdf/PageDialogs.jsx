import { useEffect, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { Modal } from '../Overlay.jsx';
import { FileDrop, formatBytes } from '../Attachments.jsx';
import { Banner } from '../States.jsx';
import { PageCanvas } from './PageCanvas.jsx';
import { PAPERS } from './pagetools.js';
import { CloseIcon, DownIcon, UpIcon } from './icons.jsx';

/* PH-232 dialogs: Combine files, Insert blank page, Resize pages, Replace pages. */

const ACCEPT = ['application/pdf', '.pdf', 'image/jpeg', 'image/png', '.jpg', '.jpeg', '.png'];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
let nextRow = 1;

function Choice({ name, value, onChange, items, label }) {
  return (
    <div className="mk-pdf-opts" role="radiogroup" aria-label={label}>
      {items.map((it) => (
        <label key={it.value} className={`mk-pdf-opt${it.disabled ? ' mk-pdf-opt-off' : ''}`}>
          <input type="radio" name={name} checked={value === it.value} disabled={it.disabled} onChange={() => onChange(it.value)} />
          <span><b>{it.label}</b>{it.hint && <small>{it.hint}</small>}</span>
        </label>
      ))}
    </div>
  );
}

/**
 * Combine: pick several PDFs and photos (button or drop), see each one's name, pages and size, put them in order
 * (drag a row, or its ↑ ↓ buttons), remove some, then Combine. With a document open, choose to replace it or add
 * the files after the current page. `countPages(file)` resolves to a page count (or throws when it can't be read).
 */
export function CombineDialog({ open, onClose, docOpen, currentPage, maxSize, countPages, onCombine }) {
  const [rows, setRows] = useState([]);
  const [mode, setMode] = useState('replace');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(null);
  const drag = useRef(null);
  const list = useRef(null);
  const refocus = useRef(null); // { id, dir } focus that row's button again after a move
  useEffect(() => { if (open) { setRows([]); setMode('replace'); setBusy(false); setError(''); } }, [open]);
  useEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    const row = list.current?.querySelector(`[data-mk-row="${r.id}"]`);
    const btn = row?.querySelector(`[data-mk-move="${r.dir}"]:not(:disabled)`) || row?.querySelector('[data-mk-move]:not(:disabled)');
    btn?.focus();
  }, [rows]);

  const add = (files) => {
    const fresh = files.map((file) => ({ id: `r${nextRow++}`, file, name: file.name, size: file.size, pages: null, error: '' }));
    setRows((rs) => [...rs, ...fresh]);
    setError('');
    for (const row of fresh) {
      Promise.resolve().then(() => countPages(row.file)).then(
        // A password-protected PDF (PH-233) can't be counted yet: countPages gives { locked: true }; it asks on Combine.
        (n) => setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, pages: n?.locked ? 0 : n, locked: !!n?.locked } : r))),
        (err) => setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, error: err?.message || 'This file could not be read.' } : r))),
      );
    }
  };
  const move = (from, to, dir) => {
    if (to < 0 || to >= rows.length || from === to) return;
    const next = rows.slice();
    const [r] = next.splice(from, 1);
    next.splice(to, 0, r);
    if (dir) refocus.current = { id: r.id, dir };
    setRows(next);
  };
  const remove = (id) => setRows((rs) => rs.filter((r) => r.id !== id));
  const good = rows.filter((r) => !r.error);
  const waiting = rows.some((r) => r.pages === null && !r.error);
  const total = good.reduce((n, r) => n + (r.pages || 0), 0);
  const go = async () => {
    if (!good.length) return;
    setBusy(true); setError('');
    try { await onCombine(good.map((r) => r.file), docOpen ? mode : 'replace'); onClose(); } catch (err) { setError(err.message || 'Combine failed.'); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Combine files" size="lg"
      subtitle="Merge PDFs and photos into one document, in the order below. Nothing is uploaded."
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={go} loading={busy} disabled={!good.length || waiting}>
          {docOpen && mode === 'append' ? `Add after page ${currentPage}` : 'Combine'}
        </Button>
      </>}>
      <FileDrop accept={ACCEPT} maxSize={maxSize} multiple label="Add files" compact
        hint={`Drop PDFs or photos · up to ${formatBytes(maxSize)} each`} onFiles={add}
        onReject={(r) => setError(`${r[0].file.name}: ${r[0].reason}`)} />
      {error && <Banner>{error}</Banner>}
      {rows.length > 0 && (
        <>
          <p className="mk-pdf-combine-sum" aria-live="polite">{plural(good.length, 'file')} · {waiting ? 'counting pages…' : plural(total, 'page')}</p>
          <ol ref={list} className="mk-pdf-combine" aria-label="Files to combine, in order">
            {rows.map((r, i) => (
              <li key={r.id} data-mk-row={r.id} draggable
                className={`mk-pdf-combine-row${over === i ? ' mk-pdf-over' : ''}${r.error ? ' mk-pdf-combine-bad' : ''}`}
                onDragStart={(e) => { drag.current = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}
                onDragOver={(e) => { if (drag.current === null) return; e.preventDefault(); setOver(i); }}
                onDragLeave={() => setOver((o) => (o === i ? null : o))}
                onDragEnd={() => { drag.current = null; setOver(null); }}
                onDrop={(e) => { e.preventDefault(); const from = drag.current; drag.current = null; setOver(null); if (from !== null) move(from, i); }}>
                <span className="mk-pdf-combine-n" aria-hidden>{i + 1}</span>
                <span className="mk-pdf-combine-name">
                  <b>{r.name}</b>
                  <small>{r.error ? r.error : `${r.locked ? 'Password-protected: asks for its password on Combine' : r.pages === null ? 'Counting pages…' : plural(r.pages, 'page')} · ${formatBytes(r.size)}`}</small>
                </span>
                <span className="mk-pdf-combine-acts">
                  <Button variant="ghost" size="sm" icon={UpIcon} label={`Move ${r.name} up`} data-mk-move="up" disabled={i === 0} onClick={() => move(i, i - 1, 'up')} />
                  <Button variant="ghost" size="sm" icon={DownIcon} label={`Move ${r.name} down`} data-mk-move="down" disabled={i === rows.length - 1} onClick={() => move(i, i + 1, 'down')} />
                  <Button variant="ghost" size="sm" icon={CloseIcon} label={`Remove ${r.name}`} onClick={() => remove(r.id)} />
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
      {docOpen && (
        <Choice name="mk-pdf-combine-mode" label="What to do with the open document" value={mode} onChange={setMode} items={[
          { value: 'replace', label: 'Replace the open document', hint: 'The combined file opens in its place (the open one stays in Recent files when work is kept).' },
          { value: 'append', label: `Add after page ${currentPage}`, hint: 'The files go into the open document, in this order. Undo takes them out.' },
        ]} />
      )}
    </Modal>
  );
}

/** Insert blank page: Letter, A4 or the current page's size, before or after the current page. */
export function BlankPageDialog({ open, onClose, currentPage, currentSize, onInsert }) {
  const [size, setSize] = useState('letter');
  const [where, setWhere] = useState('after');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setBusy(false); setWhere('after'); } }, [open]);
  const inch = (pt) => Math.round((pt / 72) * 100) / 100;
  const go = async () => {
    setBusy(true);
    try { await onInsert({ size, where }); onClose(); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Insert blank page"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go} loading={busy}>Insert</Button></>}>
      <Choice name="mk-pdf-blank-size" label="Page size" value={size} onChange={setSize} items={[
        ...PAPERS.map((p) => ({ value: p.value, label: p.label, hint: p.value === 'letter' ? '8.5 × 11 in' : '210 × 297 mm' })),
        { value: 'same', label: 'Same as this page', hint: currentSize ? `${inch(currentSize.w)} × ${inch(currentSize.h)} in, as page ${currentPage} is shown` : `As page ${currentPage}` },
      ]} />
      <Choice name="mk-pdf-blank-where" label="Where" value={where} onChange={setWhere} items={[
        { value: 'before', label: `Before page ${currentPage}` },
        { value: 'after', label: `After page ${currentPage}` },
      ]} />
    </Modal>
  );
}

/** The pages a page tool acts on: this page, the picked pages, or all of them. */
const scopeItems = (currentPage, picked, total) => [
  { value: 'this', label: `This page (${currentPage})` },
  { value: 'selected', label: `Picked pages (${picked})`, disabled: picked < 1, hint: picked < 1 ? 'Pick pages in the Pages panel first' : undefined },
  { value: 'all', label: `All pages (${total})` },
];

/** Resize: Letter or A4 (each page scaled to fit, centred, marks with it), or back to the original size. */
export function ResizeDialog({ open, onClose, currentPage, picked, total, onApply }) {
  const [paper, setPaper] = useState('letter');
  const [scope, setScope] = useState('this');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setBusy(false); setScope(picked > 1 ? 'selected' : 'this'); } }, [open]);
  const go = async () => {
    setBusy(true);
    try { await onApply({ paper, scope }); onClose(); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Resize pages" subtitle="Each page is scaled to fit the paper, centred, with its marks. A wide page gets the paper turned sideways."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go} loading={busy}>Resize</Button></>}>
      <Choice name="mk-pdf-resize-paper" label="Paper" value={paper} onChange={setPaper} items={[
        ...PAPERS.map((p) => ({ value: p.value, label: p.label, hint: p.value === 'letter' ? '8.5 × 11 in' : '210 × 297 mm' })),
        { value: 'original', label: 'Original size', hint: 'Undo a resize: the page goes back to its own size' },
      ]} />
      <Choice name="mk-pdf-resize-scope" label="Pages" value={scope} onChange={setScope} items={scopeItems(currentPage, picked, total)} />
    </Modal>
  );
}

/**
 * Replace pages: pick a file, pick its pages, and they take the place of the picked pages. `onRead(file)` resolves
 * to { doc, count } (the file read but not added yet); `onReplace(indices)` adds it and replaces; `onDiscard()` when
 * the dialog closes without replacing.
 */
export function ReplaceDialog({ open, onClose, targets, maxSize, onRead, onReplace, onDiscard }) {
  const [got, setGot] = useState(null); // { name, doc, count }
  const [pick, setPick] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const done = useRef(false);
  useEffect(() => { if (open) { setGot(null); setPick([]); setBusy(false); setError(''); done.current = false; } }, [open]);
  const close = () => { if (!done.current && got) onDiscard(); onClose(); };
  const read = async (files) => {
    const file = files[0];
    if (!file) return;
    setBusy(true); setError('');
    try {
      if (got) onDiscard();
      const r = await onRead(file);
      setGot({ name: file.name, ...r });
      setPick(Array.from({ length: Math.min(r.count, Math.max(1, targets)) }, (_, i) => i));
    } catch (err) { setGot(null); setError(err.message || 'This file could not be read.'); } finally { setBusy(false); }
  };
  const toggle = (i) => setPick((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i].sort((a, b) => a - b)));
  const go = async () => {
    if (!pick.length) return;
    setBusy(true);
    try { await onReplace(pick); done.current = true; onClose(); } catch (err) { setError(err.message || 'Replace failed.'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={close} title="Replace pages" size="lg"
      subtitle={`Pick pages from another file to take the place of ${targets === 1 ? 'the picked page' : `the ${targets} picked pages`}. Marks on the replaced pages are dropped (Undo brings them back).`}
      footer={<>
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button onClick={go} loading={busy} disabled={!got || !pick.length}>{got ? `Replace with ${plural(pick.length, 'page')}` : 'Replace'}</Button>
      </>}>
      <FileDrop accept={ACCEPT} maxSize={maxSize} multiple={false} compact label={got ? 'Pick another file' : 'Pick a file'}
        hint={got ? `${got.name} · ${plural(got.count, 'page')}` : 'A PDF or a photo'} onFiles={read} disabled={busy}
        onReject={(r) => setError(`${r[0].file.name}: ${r[0].reason}`)} />
      {error && <Banner>{error}</Banner>}
      {got && (
        <>
          <p className="mk-pdf-combine-sum">{pick.length} of {plural(got.count, 'page')} picked{pick.length !== targets ? ` (replacing ${targets})` : ''}</p>
          <div className="mk-pdf-replace-pages" role="group" aria-label={`Pages of ${got.name}`}>
            {Array.from({ length: got.count }, (_, i) => (
              <label key={i} className={`mk-pdf-replace-page${pick.includes(i) ? ' mk-pdf-sel' : ''}`}>
                <PageCanvas doc={got.doc} index={i} rotate={0} width={96} label={`Page ${i + 1} of ${got.name}`} />
                <span><input type="checkbox" checked={pick.includes(i)} onChange={() => toggle(i)} /> Page {i + 1}</span>
              </label>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
