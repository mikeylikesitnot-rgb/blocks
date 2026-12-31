import { useEffect, useState } from 'react';
import { Button } from '../Button.jsx';
import { Field, Input } from '../Inputs.jsx';
import { Modal } from '../Overlay.jsx';
import { findRegex, splitHits } from './marks.js';

const SHOW = 200;

/** One line of text with the matches marked (built as nodes, never HTML). */
function Hit({ text, re }) {
  return <>{splitHits(text, re).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

/*
 * Find & replace across every page (a drawer). Lines come from getLines(page);
 * a line that was already edited is searched as edited. Replace all hands back
 * [{ page, line, text }] for the workbench to apply as one undo step.
 */
export function FindReplace({ open, onClose, pages, getLines, onJump, onReplaceAll, onRevert }) {
  const [find, setFind] = useState('');
  const [repl, setRepl] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const re = findRegex(find, { matchCase, wholeWord });

  useEffect(() => {
    if (!open) return undefined;
    let gone = false;
    const rx = findRegex(find, { matchCase, wholeWord });
    if (!rx) { setHits([]); return undefined; }
    setBusy(true);
    const t = setTimeout(async () => {
      const out = [];
      try {
        for (let i = 0; i < pages.length && !gone; i += 1) {
          const page = pages[i];
          const { lines } = await getLines(page);
          const edits = new Map((page.marks || []).filter((m) => m.type === 'edit').map((m) => [m.lineId, m]));
          for (const line of lines) {
            const textNow = edits.get(line.id)?.text ?? line.text;
            rx.lastIndex = 0;
            if (rx.test(textNow)) out.push({ pageIndex: i, page, line, text: textNow });
          }
        }
        if (!gone) { setHits(out); setError(''); }
      } catch {
        if (!gone) setError('Some pages could not be read.');
      } finally {
        if (!gone) setBusy(false);
      }
    }, 250);
    return () => { gone = true; clearTimeout(t); };
  }, [open, find, matchCase, wholeWord, pages, getLines]);

  const pageCount = new Set(hits.map((h) => h.pageIndex)).size;
  const edits = pages.flatMap((p, i) => (p.marks || []).filter((m) => m.type === 'edit').map((m) => ({ m, p, i })));

  const replaceAll = async () => {
    if (!re || !hits.length) return;
    setBusy(true);
    try {
      const changes = hits.map((h) => ({ page: h.page, line: h.line, text: h.text.replace(findRegex(find, { matchCase, wholeWord }), () => repl) }));
      await onReplaceAll(changes);
    } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} side="right" title="Find & replace"
      subtitle="Searches the text of every page. Replaced lines become edits you can undo."
      footer={<Button onClick={replaceAll} loading={busy} disabled={!hits.length}>Replace all</Button>}>
      <div className="mk-pdf-find">
        <div className="mk-form mk-pdf-find-fields">
          <Field label="Find" htmlFor="mk-pdf-find"><Input id="mk-pdf-find" value={find} autoFocus onChange={(e) => setFind(e.target.value)} /></Field>
          <Field label="Replace with" htmlFor="mk-pdf-repl"><Input id="mk-pdf-repl" value={repl} onChange={(e) => setRepl(e.target.value)} /></Field>
        </div>
        <div className="mk-pdf-find-opts">
          <label><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match case</label>
          <label><input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> Whole word</label>
        </div>
        <p className="mk-pdf-hint" aria-live="polite">
          {!re ? 'Type something to find.' : busy ? 'Searching…' : `${hits.length} match${hits.length === 1 ? '' : 'es'} on ${pageCount} page${pageCount === 1 ? '' : 's'}`}
        </p>
        {error && <p className="mk-pdf-err" role="alert">{error}</p>}
        {hits.length > 0 && (
          <ul className="mk-pdf-hits">
            {hits.slice(0, SHOW).map((h) => (
              <li key={`${h.page.key}-${h.line.id}`}>
                <Button variant="ghost" size="sm" className="mk-pdf-hit" onClick={() => onJump(h.pageIndex)}>
                  <span className="mk-pdf-hit-text"><Hit text={h.text} re={re} /></span>
                  <span className="mk-pdf-hit-page">p{h.pageIndex + 1}</span>
                </Button>
              </li>
            ))}
            {hits.length > SHOW && <li className="mk-pdf-hint">and {hits.length - SHOW} more</li>}
          </ul>
        )}
        <div className="mk-pdf-edits">
          <p className="mk-pdf-hint">Edits in this document</p>
          {edits.length === 0 && <p className="mk-pdf-hint">None yet.</p>}
          <ul className="mk-pdf-hits">
            {edits.map(({ m, p, i }) => (
              <li key={m.id} className="mk-pdf-edit-row">
                <span className="mk-pdf-hit-text"><s>{m.orig}</s> → <b>{m.text || '(removed)'}</b></span>
                <span className="mk-pdf-hit-page">p{i + 1}</span>
                <Button variant="ghost" size="xs" onClick={() => onRevert(p.key, m.id)}>Revert</Button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Modal>
  );
}
