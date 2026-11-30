import { useEffect, useState } from 'react';
import { Button } from '../Button.jsx';
import { Field, Input } from '../Inputs.jsx';
import { Modal } from '../Overlay.jsx';
import { formatBytes } from '../Attachments.jsx';
import { Banner } from '../States.jsx';
import { parseRanges } from './model.js';

/* Split: every page, or ranges typed as "1-2, 3, 4-5". */
export function SplitDialog({ open, count, onClose, onSplit }) {
  const [mode, setMode] = useState('each');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setError(''); setBusy(false); } }, [open]);

  const go = async () => {
    let groups;
    try {
      groups = mode === 'each' ? Array.from({ length: count }, (_, i) => [i]) : parseRanges(text, count);
    } catch (err) { setError(err.message); return; }
    setBusy(true);
    try { await onSplit(groups); onClose(); } catch (err) { setError(err.message || 'Split failed.'); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Split" subtitle={`${count} page${count === 1 ? '' : 's'} into separate files, saved as one zip.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go} loading={busy}>Split</Button></>}>
      <div className="mk-pdf-opts" role="radiogroup" aria-label="How to split">
        <label className="mk-pdf-opt"><input type="radio" name="mk-pdf-split" checked={mode === 'each'} onChange={() => setMode('each')} />
          <span><b>Every page</b><small>{count} files, one per page</small></span></label>
        <label className="mk-pdf-opt"><input type="radio" name="mk-pdf-split" checked={mode === 'ranges'} onChange={() => setMode('ranges')} />
          <span><b>By ranges</b><small>One file per range</small></span></label>
      </div>
      {mode === 'ranges' && (
        <Field label="Ranges" hint="For example 1-2, 3, 4-5" error={error} htmlFor="mk-pdf-ranges">
          <Input id="mk-pdf-ranges" value={text} invalid={!!error} autoFocus placeholder="1-2, 3, 4-5"
            onChange={(e) => { setText(e.target.value); setError(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter') go(); }} />
        </Field>
      )}
      {mode === 'each' && error && <p className="mk-pdf-err" role="alert">{error}</p>}
    </Modal>
  );
}

/* Compress: build the smaller file first, show its size, then save it. */
export function CompressDialog({ open, nowSize, scanCount, onClose, onBuild, onSave }) {
  const [mode, setMode] = useState('light');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setResult(null); setError(''); setBusy(false); setMode('light'); } }, [open]);

  const build = async () => {
    setBusy(true); setError('');
    try { setResult({ mode, bytes: await onBuild(mode) }); } catch (err) { setError(err.message || 'Compress failed.'); } finally { setBusy(false); }
  };
  const pick = (m) => { setMode(m); setResult(null); };
  const ready = result && result.mode === mode;

  return (
    <Modal open={open} onClose={onClose} title="Compress" subtitle={`Original file${nowSize.count === 1 ? '' : 's'} as opened: ${formatBytes(nowSize.bytes)}.`}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        {ready
          ? <Button onClick={() => { onSave(result.bytes); onClose(); }}>Download</Button>
          : <Button onClick={build} loading={busy}>Check size</Button>}
      </>}>
      <div className="mk-pdf-opts" role="radiogroup" aria-label="How much to compress">
        <label className="mk-pdf-opt"><input type="radio" name="mk-pdf-comp" checked={mode === 'light'} onChange={() => pick('light')} />
          <span><b>Light</b><small>Re-save the file without changing pages. Text stays selectable.</small></span></label>
        <label className={`mk-pdf-opt${scanCount ? '' : ' mk-pdf-opt-off'}`} aria-busy={scanCount === null}>
          <input type="radio" name="mk-pdf-comp" disabled={!scanCount} checked={mode === 'scans'} onChange={() => pick('scans')} />
          <span><b>Shrink scans</b><small>{scanCount === null
            ? 'Checking for scanned pages…'
            : scanCount
              ? `Redraw ${scanCount} scanned page${scanCount === 1 ? '' : 's'} at 150 dpi. Typed pages are unchanged.`
              : 'No scanned pages in this file.'}</small></span></label>
      </div>
      {ready && (
        <p className="mk-pdf-size" aria-live="polite">
          Original {formatBytes(nowSize.bytes)} → new <b>{formatBytes(result.bytes.length)}</b>
          {result.bytes.length >= nowSize.bytes && ' (no smaller; the original is already tight)'}
        </p>
      )}
      {error && <p className="mk-pdf-err" role="alert">{error}</p>}
    </Modal>
  );
}

/* Download when lines were edited (keep pages as they are, or make the edited pages images so the old
   words are gone) and/or when deletions and redactions are waiting (PH-226: they become permanent). */
export function DownloadDialog({ open, editedPages = 0, permanent = '', onClose, onDownload }) {
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setRemove(false); setBusy(false); } }, [open]);
  const go = async () => {
    setBusy(true);
    try { await onDownload(remove); onClose(); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Download"
      subtitle={editedPages ? `Lines were changed on ${editedPages} page${editedPages === 1 ? '' : 's'}.` : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go} loading={busy}>Download</Button></>}>
      {permanent && (
        <Banner tone="warning" className="mk-pdf-permanent">
          <b>{permanent[0].toUpperCase() + permanent.slice(1)}.</b> The covered content is taken out of the downloaded file
          and can’t be copied, searched or recovered from it. Undo still works here until you close the page.
        </Banner>
      )}
      {editedPages > 0 && (
        <div className="mk-pdf-opts" role="radiogroup" aria-label="Old words">
          <label className="mk-pdf-opt"><input type="radio" name="mk-pdf-dl" checked={!remove} onChange={() => setRemove(false)} />
            <span><b>Keep pages as they are</b><small>Text stays selectable. The old words are covered, but copy and search can still find them.</small></span></label>
          <label className="mk-pdf-opt"><input type="radio" name="mk-pdf-dl" checked={remove} onChange={() => setRemove(true)} />
            <span><b>Remove the old words for good</b><small>Edited pages become images at 200 dpi. Their text can’t be selected or searched, their form fields are printed in as they are, and notes or links on them are dropped.</small></span></label>
        </div>
      )}
    </Modal>
  );
}

const EXPORTS = {
  docx: { title: 'Word document', note: 'Each line becomes a paragraph; rows that line up in columns become a table. Layout and fonts are not kept.' },
  xlsx: { title: 'Excel workbook', note: 'One sheet per page. Rows that line up in columns become cells; amounts, percentages and dates stay numbers.' },
  txt: { title: 'Plain text', note: 'All the text, page by page.' },
  png: { title: 'Page images', note: 'One PNG per page at 150 dpi, with your marks and signatures, in a zip.' },
};

/* Export: which pages, and whether to read scanned ones first (without it they come out empty). */
export function ExportDialog({ kind, onClose, selectedCount, scansIn, canRead, onExport }) {
  const [scope, setScope] = useState('all');
  const [readFirst, setReadFirst] = useState(true);
  useEffect(() => { if (kind) { setScope('all'); setReadFirst(true); } }, [kind]);
  const info = EXPORTS[kind] || EXPORTS.txt;
  const scans = scansIn(scope);
  // Close first: reading scans shows its progress and Cancel in the banner, which the dialog would cover.
  const go = () => {
    const options = { kind, scope, readFirst: canRead && readFirst && scans > 0 };
    onClose();
    onExport(options);
  };
  return (
    <Modal open={!!kind} onClose={onClose} title={`Export as ${info.title.toLowerCase()}`} subtitle={info.note}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go}>Export</Button></>}>
      <div className="mk-pdf-opts" role="radiogroup" aria-label="Pages">
        <label className="mk-pdf-opt"><input type="radio" name="mk-pdf-exp" checked={scope === 'all'} onChange={() => setScope('all')} />
          <span><b>All pages</b></span></label>
        <label className={`mk-pdf-opt${selectedCount ? '' : ' mk-pdf-opt-off'}`}><input type="radio" name="mk-pdf-exp" disabled={!selectedCount} checked={scope === 'selected'} onChange={() => setScope('selected')} />
          <span><b>Selected pages only</b><small>{selectedCount ? `${selectedCount} picked` : 'Pick pages in the rail first'}</small></span></label>
      </div>
      {kind !== 'png' && scans > 0 && (canRead ? (
        <label className="mk-pdf-opt"><input type="checkbox" checked={readFirst} onChange={(e) => setReadFirst(e.target.checked)} />
          <span><b>Read {scans} scanned page{scans === 1 ? '' : 's'} first</b><small>Without reading, scanned pages export empty.</small></span></label>
      ) : <p className="mk-pdf-hint">{scans} scanned page{scans === 1 ? '' : 's'} will export empty: reading scans isn’t set up here.</p>)}
    </Modal>
  );
}

/* Print (PH-228): all pages, the current page, or the picked pages. The document is printed as it would
   download: marks drawn in, form values filled, pending deletions and redactions applied. */
export function PrintDialog({ open, onClose, current, total, selectedCount, removals = 0, onPrint, onOpenTab }) {
  const [scope, setScope] = useState('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  useEffect(() => { if (open) { setScope(selectedCount > 1 ? 'selected' : 'all'); setBusy(false); setError(''); setBlocked(false); } }, [open]);
  const go = async () => {
    setBusy(true); setError(''); setBlocked(false);
    try {
      // 'blocked': the browser stopped both the print and the new tab; a button opens the PDF from a fresh click.
      if (await onPrint(scope) === 'blocked') { setBlocked(true); setError('The browser blocked printing here. Open the PDF in a new tab and print it from there.'); } else onClose();
    } catch (err) { setError(err.message || 'Could not print.'); } finally { setBusy(false); }
  };
  const opt = (value, title, note, disabled = false) => (
    <label className={`mk-pdf-opt${disabled ? ' mk-pdf-opt-off' : ''}`}>
      <input type="radio" name="mk-pdf-print" checked={scope === value} disabled={disabled} onChange={() => setScope(value)} />
      <span><b>{title}</b><small>{note}</small></span>
    </label>
  );
  return (
    <Modal open={open} onClose={onClose} title="Print"
      subtitle={`Prints with your marks and form values${removals ? '; deletions and redactions are applied' : ''}.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go} loading={busy}>Print</Button></>}>
      <div className="mk-pdf-opts" role="radiogroup" aria-label="Pages to print">
        {opt('all', 'All pages', `${total} page${total === 1 ? '' : 's'}`)}
        {opt('current', 'Current page', `Page ${current + 1}`)}
        {opt('selected', 'Picked pages', selectedCount > 1 ? `${selectedCount} pages picked in the Pages panel` : 'Pick pages in the Pages panel first', selectedCount < 2)}
      </div>
      {error && <p className="mk-pdf-err" role="alert">{error}</p>}
      {blocked && onOpenTab && <Button variant="secondary" onClick={() => { if (onOpenTab()) onClose(); }}>Open PDF in a new tab</Button>}
    </Modal>
  );
}
