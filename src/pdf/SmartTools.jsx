import { useEffect, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { CopyButton } from '../CopyButton.jsx';
import { Input, Textarea } from '../Inputs.jsx';
import { Segmented } from '../Layout.jsx';
import { Modal, useConfirm } from '../Overlay.jsx';
import { Banner } from '../States.jsx';
import { VEHICLE_FIELDS, fieldValue, fieldsText, sendsLabel } from './smart.js';

export const SMART_MODES = [
  { value: 'summary', label: 'Summary' },
  { value: 'ask', label: 'Ask the document' },
  { value: 'vehicle', label: 'Vehicle fields' },
];
const AGREED_KEY = 'mk-pdf-ai-agreed';
let agreedHere = false; // when sessionStorage is blocked
function agreed() {
  try { return agreedHere || window.sessionStorage.getItem(AGREED_KEY) === '1'; } catch { return agreedHere; }
}
function agree() {
  agreedHere = true;
  try { window.sessionStorage.setItem(AGREED_KEY, '1'); } catch { /* the module flag covers this tab */ }
}
/** Tests: forget the session's "yes". */
export function resetSmartConsent() {
  agreedHere = false;
  try { window.sessionStorage.removeItem(AGREED_KEY); } catch { /* nothing kept */ }
}
const why = (e) => (e && e.message) || String(e || 'Something went wrong.');
/** A value as shown: big numbers (mileage) with commas, a year as typed. */
const shown = (v) => (v == null || v === '' ? '—' : typeof v === 'number' && v >= 10000 ? v.toLocaleString('en-US') : String(v));

/*
 * The Smart Tools drawer (PH-234): Summarise, Ask the document (a chat) and Pull vehicle fields. Nothing is sent
 * until a button is clicked; each button says what it sends (the text only, never the file), and the first send in
 * a browser session asks first (useConfirm). `collect()` gives the document's text ({ text, chars, pages,
 * textPages, unread }) built from what is on screen now, removals left out. `ai` is the app's: summarise(text,
 * meta), ask(text, question, history, meta), extract(text, fields, meta), optional match(values) and send(change).
 */
export function SmartTools({ open, mode, onMode, onClose, ai, collect, file, canRead, onReadScans, busy, removalKey = '' }) {
  const confirm = useConfirm();
  const [doc, setDoc] = useState(null); // what collect() gave when the drawer opened (refreshed before each send)
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [summary, setSummary] = useState('');
  const [chat, setChat] = useState([]); // [{ role: 'user'|'assistant', text }]
  const [question, setQuestion] = useState('');
  const [values, setValues] = useState(null); // vehicle form: { key: string }
  const [match, setMatch] = useState(null); // { car: { id, title, url, values } | null, writable: [], note }
  const [ticks, setTicks] = useState({});
  const [sent, setSent] = useState(null); // [{ key, label, from, to }]
  const [lookedVin, setLookedVin] = useState(null); // the VIN the last lookup used
  const chatEnd = useRef(null);
  const lookups = useRef(0); // the newest VIN lookup; older answers are ignored
  const [note, setNote] = useState(''); // e.g. "only the first 200,000 characters were read"
  const firstRemoval = useRef(removalKey);
  const to = ai?.label || 'AI';
  const site = ai?.target || 'your inventory'; // where Pull vehicle fields sends, e.g. "AutoDealer"

  // Read the text when the drawer opens and after a scan is read (busy ends).
  useEffect(() => {
    if (!open) return undefined;
    let gone = false;
    collect().then((d) => { if (!gone) setDoc(d); }).catch(() => { if (!gone) setDoc({ text: '', chars: 0, pages: 0, textPages: 0, unread: 0 }); });
    return () => { gone = true; };
  }, [open, busy]);
  useEffect(() => { setError(''); }, [mode]);
  // A deletion or redaction added (or undone) since: earlier answers may quote what was removed, and the chat would send
  // them again with the next question. Start over.
  useEffect(() => {
    if (removalKey === firstRemoval.current) return;
    firstRemoval.current = removalKey;
    setChat([]); setSummary('');
  }, [removalKey]);
  useEffect(() => { chatEnd.current?.scrollIntoView?.({ block: 'nearest' }); }, [chat.length]);

  /** Fresh text, the session's consent, then the call. Returns null when nothing was sent. */
  const send = async (call) => {
    setError('');
    const d = await collect();
    setDoc(d);
    if (!d.text.trim()) return null;
    if (!agreed()) {
      const ok = await confirm({
        title: `Send this document's text to ${to}?`,
        body: `${sendsLabel(d, to)}. The file itself is never sent. You won't be asked again in this browser session.`,
        confirmLabel: 'Send',
      });
      if (!ok) return null;
      agree();
    }
    setWorking(true);
    try {
      return await call(d.text, { pages: d.pages, textPages: d.textPages, chars: d.chars, file: file || '' });
    } catch (e) {
      setError(why(e));
      return null;
    } finally { setWorking(false); }
  };

  const summarise = async () => {
    const out = await send((text, meta) => ai.summarise(text, meta));
    if (out != null) setSummary(String(out));
  };

  const ask = async () => {
    const q = question.trim();
    if (!q || working || busy) return;
    const history = chat;
    const out = await send((text, meta) => ai.ask(text, q, history, meta));
    if (out == null) return;
    setChat((c) => [...c, { role: 'user', text: q }, { role: 'assistant', text: String(out) }]);
    setQuestion((cur) => (cur.trim() === q ? '' : cur)); // keep a question typed while waiting
  };

  const lookUp = async (vals) => {
    if (!ai.match) return;
    const mine = ++lookups.current;
    setMatch(null); setTicks({}); setSent(null);
    const vin = fieldValue(VEHICLE_FIELDS[0], vals.vin);
    setLookedVin(vin);
    if (!vin) { setMatch({ car: null, writable: [], note: `No VIN, so no car in ${site} to compare with.` }); return; }
    setWorking(true);
    try {
      const found = await ai.match(Object.fromEntries(VEHICLE_FIELDS.map((f) => [f.key, fieldValue(f, vals[f.key])])));
      if (mine === lookups.current) setMatch(found);
    } catch (e) {
      if (mine === lookups.current) setMatch({ car: null, writable: [], note: why(e), failed: true });
    } finally { if (mine === lookups.current) setWorking(false); }
  };

  const pull = async () => {
    const out = await send((text, meta) => ai.extract(text, VEHICLE_FIELDS, meta));
    if (out == null) return;
    setNote(typeof out.note === 'string' ? out.note : '');
    const next = Object.fromEntries(VEHICLE_FIELDS.map((f) => [f.key, out[f.key] == null ? '' : String(out[f.key])]));
    setValues(next);
    await lookUp(next);
  };

  const car = match?.car || null;
  const writable = new Set(match?.writable || []);
  const differs = (f) => {
    const v = fieldValue(f, values?.[f.key]);
    return v != null && car && String(v) !== String(car.values?.[f.key] ?? '');
  };
  const canTick = (f) => !!ai?.send && writable.has(f.key) && differs(f);
  const ticked = VEHICLE_FIELDS.filter((f) => ticks[f.key] && canTick(f));

  const sendToSite = async () => {
    if (!ticked.length || !car) return;
    setError(''); setWorking(true);
    try {
      const fields = Object.fromEntries(ticked.map((f) => [f.key, fieldValue(f, values[f.key])]));
      const res = await ai.send({ id: car.id, vin: lookedVin, fields }); // vin: the one the car was matched by
      const changed = res?.changed || [];
      setSent(changed);
      setTicks({});
      setMatch((m) => (m?.car ? { ...m, car: { ...m.car, values: { ...m.car.values, ...Object.fromEntries(changed.map((c) => [c.key, c.to])) } } } : m));
    } catch (e) {
      setError(why(e));
    } finally { setWorking(false); }
  };

  const noText = doc && !doc.text.trim();
  const sends = doc && !noText ? sendsLabel(doc, to, ai?.maxChars) : '';
  const idle = working || busy; // busy: the workbench is reading scans, so the text isn't complete yet
  const readMore = doc?.unread > 0 && canRead && (
    <Banner tone="warning">
      {doc.unread} scanned page{doc.unread === 1 ? ' has' : 's have'} not been read, so {doc.unread === 1 ? 'its' : 'their'} words are not included.{' '}
      <Button variant="ghost" size="sm" onClick={onReadScans} disabled={busy}>Read scans first</Button>
    </Banner>
  );

  let body;
  if (!doc) body = <p className="mk-pdf-hint">Reading the document's text…</p>;
  else if (noText) {
    body = (
      <div className="mk-pdf-smart-empty" role="status">
        <p><b>This document has no text to send.</b></p>
        <p className="mk-pdf-hint">
          {doc.unread > 0 && canRead ? 'Its pages look scanned. Read them first, then try again.'
            : doc.unread > 0 ? 'Its pages look scanned, and reading scans is not set up here.' : 'Nothing on its pages can be read as text.'}
        </p>
        {doc.unread > 0 && canRead && <Button onClick={onReadScans} loading={busy}>Read scans first</Button>}
      </div>
    );
  } else if (mode === 'summary') {
    body = (
      <>
        <div className="mk-pdf-smart-go">
          <Button onClick={summarise} loading={working} disabled={busy} aria-describedby="mk-pdf-smart-sends">Summarise</Button>
          <span className="mk-pdf-hint" id="mk-pdf-smart-sends">{sends}</span>
        </div>
        <div aria-live="polite">
          {summary && (
            <div className="mk-pdf-smart-out">
              <div className="mk-pdf-smart-outhead"><b>Summary</b><CopyButton text={summary} label="Copy summary" /></div>
              <p className="mk-pdf-smart-text">{summary}</p>
            </div>
          )}
        </div>
      </>
    );
  } else if (mode === 'ask') {
    body = (
      <>
        <ul className="mk-pdf-smart-chat" aria-live="polite" aria-label="Conversation">
          {chat.length === 0 && <li className="mk-pdf-hint">Ask anything about this document: "What is the sale price?", "Who signed it?"</li>}
          {chat.map((t, i) => (
            <li key={i} className={t.role === 'user' ? 'mk-pdf-smart-q' : 'mk-pdf-smart-a'}>
              <span className="mk-sr-only">{t.role === 'user' ? 'You: ' : `${to}: `}</span>{t.text}
            </li>
          ))}
          <li ref={chatEnd} aria-hidden />
        </ul>
        <form className="mk-pdf-smart-ask" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <Textarea aria-label="Your question" rows={2} value={question} placeholder="Ask about this document"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) { e.preventDefault(); ask(); } }} />
          <div className="mk-pdf-smart-go">
            <Button type="submit" loading={working} disabled={!question.trim() || busy} aria-describedby="mk-pdf-smart-sends">Ask</Button>
            {chat.length > 0 && <Button variant="ghost" size="sm" onClick={() => setChat([])} disabled={working}>New chat</Button>}
            <span className="mk-pdf-hint" id="mk-pdf-smart-sends">{sends} with each question</span>
          </div>
        </form>
      </>
    );
  } else {
    body = (
      <>
        <div className="mk-pdf-smart-go">
          <Button onClick={pull} loading={working && !values} disabled={idle} aria-describedby="mk-pdf-smart-sends">{values ? 'Pull again' : 'Pull vehicle fields'}</Button>
          <span className="mk-pdf-hint" id="mk-pdf-smart-sends">{sends}</span>
        </div>
        {values && note && <Banner tone="info">{note}</Banner>}
        {values && (
          <div className="mk-pdf-smart-out">
            <div className="mk-pdf-smart-outhead">
              <b>Check and edit</b>
              <CopyButton text={() => fieldsText(Object.fromEntries(VEHICLE_FIELDS.map((f) => [f.key, fieldValue(f, values[f.key])])))} label="Copy fields" toast="Copied vehicle fields">Copy</CopyButton>
            </div>
            {match && !car && <Banner tone={match.failed ? 'danger' : 'info'}>{match.note || `No car in ${site} has this VIN.`}</Banner>}
            {car && (
              <p className="mk-pdf-hint">
                Matched by VIN: {car.url ? <a href={car.url} target="_blank" rel="noreferrer">{car.title}</a> : car.title}
                {match.note ? ` · ${match.note}` : ''}
              </p>
            )}
            <table className="mk-pdf-smart-fields">
              <colgroup>
                <col className="mk-pdf-smart-c-name" /><col className="mk-pdf-smart-c-doc" />
                {car && <col className="mk-pdf-smart-c-site" />}{car && ai.send && <col className="mk-pdf-smart-c-tick" />}
              </colgroup>
              <thead>
                <tr><th scope="col">Field</th><th scope="col">From the document</th>{car && <th scope="col">In {site}</th>}{car && ai.send && <th scope="col">Update</th>}</tr>
              </thead>
              <tbody>
                {VEHICLE_FIELDS.map((f) => (
                  <tr key={f.key}>
                    <th scope="row"><label htmlFor={`mk-pdf-vf-${f.key}`}>{f.label}</label></th>
                    <td>
                      <Input id={`mk-pdf-vf-${f.key}`} value={values[f.key]} inputMode={f.kind === 'number' ? 'numeric' : undefined}
                        onChange={(e) => { const v = e.target.value; setValues((x) => ({ ...x, [f.key]: v })); setSent(null); }}
                        onBlur={f.key === 'vin' && ai.match && fieldValue(f, values.vin) !== lookedVin ? () => lookUp(values) : undefined} />
                    </td>
                    {car && <td className={differs(f) ? 'mk-pdf-smart-diff' : undefined}>{shown(car.values?.[f.key])}</td>}
                    {car && ai.send && (
                      <td>
                        {writable.has(f.key)
                          ? (
                            <label className="mk-pdf-smart-tick">
                              <input type="checkbox" aria-label={`Update ${f.label} in ${site}`} checked={!!ticks[f.key] && canTick(f)} disabled={!canTick(f)}
                                onChange={(e) => setTicks((t) => ({ ...t, [f.key]: e.target.checked }))} />
                            </label>
                          )
                          : <span className="mk-sr-only">Copy only</span>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {car && ai.send && (
              <div className="mk-pdf-smart-go">
                <Button variant="accent" onClick={sendToSite} loading={working} disabled={!ticked.length}>
                  {ticked.length ? `Send ${ticked.length} field${ticked.length === 1 ? '' : 's'} to ${site}` : `Send to ${site}`}
                </Button>
                <span className="mk-pdf-hint">
                  Only ticked fields are changed, and nothing is written until you click Send.
                  {` ${site} can take ${VEHICLE_FIELDS.filter((f) => writable.has(f.key)).map((f) => f.label).join(', ') || 'none of these'} from here; copy the rest.`}
                </span>
              </div>
            )}
            {sent && (
              <Banner tone="success">
                {sent.length ? <>Updated in {site}: {sent.map((c) => `${c.label || c.key} ${shown(c.from)} → ${shown(c.to)}`).join(', ')}.</> : 'Nothing needed changing.'}
              </Banner>
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <Modal open={open} onClose={onClose} side="right" title="Smart Tools"
      subtitle={`Uses ${to} on this document's text only. Nothing is sent until you click.`}>
      <div className="mk-pdf-smart">
        <Segmented label="Smart tool" items={SMART_MODES} value={mode} onChange={onMode} />
        {error && <Banner>{error}</Banner>}
        {!noText && readMore}
        {body}
      </div>
    </Modal>
  );
}
