import { useRef, useState } from 'react';
import { Panel, Button, Badge, FindBar, useFindText } from '../src/index.js';
// The lite entry: RichTextField pulls Tiptap in as its own chunk when this tab first renders.
import { MARKDOWN_EXTENSIONS, MARKDOWN_TOOLBAR, notePictures } from '../src/editor/markdown.js';
import { RichText, RichTextField, isBlankHtml } from '../src/editor/lite.js';

const GUEST_HTML = '<p>Guest post with <strong>bold</strong>, a <a href="javascript:alert(1)">bad link</a>, an <img src=x onerror="alert(1)"> image and <span style="color:red">styles</span>.</p><script>alert(1)</script>';

const START = '<p>Picked up at <strong>9:30</strong>, returned with a <em>full tank</em>.</p>'
  + '<ul><li><p>Small scratch on the rear bumper</p></li><li><p>Guest left a phone charger</p></li></ul>'
  + '<p>Claim filed: <a target="_blank" rel="noopener noreferrer" href="https://example.com/claim/123">claim 123</a></p>';

const SAMPLE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#0f766e"/><circle cx="320" cy="180" r="90" fill="#fff"/></svg>')}`;
const PICTURE_TOOLBAR = [...MARKDOWN_TOOLBAR, '|', 'picture'];

function PicturesDemo() {
  const [md, setMd] = useState('Paste or drop a picture here, or use the last button.\n\n![Sample|480](#pic-sample)\n\nWords after it.\n');
  const [pictures] = useState(() => {
    const urls = new Map([['sample', SAMPLE]]);
    return [...MARKDOWN_EXTENSIONS, notePictures({
      add: (file) => { const id = crypto.randomUUID(); urls.set(id, URL.createObjectURL(file)); return { id, name: file.name }; },
      load: (id) => { if (!urls.has(id)) throw new Error('This picture isn’t here.'); return urls.get(id); },
    })];
  });
  return (
    <Panel title="Pictures in a note" subtitle="notePictures: paste, drop, pick, resize. The note keeps only a reference.">
      <RichTextField value={md} onChange={setMd} ariaLabel="Note with pictures" look="page" format="markdown" toolbar={PICTURE_TOOLBAR} disable={NO_UNDERLINE} extensions={pictures} />
      <pre style={{ marginTop: 12, padding: 12, background: 'var(--mk-surface-2)', borderRadius: 8, fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{md}</pre>
    </Panel>
  );
}
const NO_UNDERLINE = ['underline'];

function PageDemo() {
  const ref = useRef(null);
  const [slot, setSlot] = useState(null);
  const [words, setWords] = useState('the');
  const [doc, setDoc] = useState(START + '<p>The page look has no border, and the toolbar sits above the title.</p>');
  return (
    <Panel title="Page look with find" subtitle="look=page, toolbarSlot and FindBar. Finding never changes the text.">
      <div ref={setSlot} />
      <div style={{ maxWidth: 360, margin: '12px 0 12px auto' }}><FindBar value={words} onChange={setWords} onClose={() => setWords('')} autoFocus={false} {...useFindText(ref, words)} /></div>
      <h2 style={{ margin: '0 0 12px' }}>Trip report</h2>
      <div ref={ref}><RichTextField value={doc} onChange={setDoc} ariaLabel="Trip report" look="page" toolbarSlot={slot} /></div>
    </Panel>
  );
}

export function EditorDemo() {
  const [notes, setNotes] = useState(START);
  const [note, setNote] = useState('Plain text from before the editor.\nIts line breaks survive.');
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Panel title="Rich text editor" subtitle="Full toolbar (TuroApp), resizable, height remembered in localStorage.">
        <RichTextField value={notes} onChange={setNotes} ariaLabel="Trip notes" storageKey="mk-demo-notes-height" />
        <div style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button variant="secondary" size="sm" onClick={() => setNotes(START)}>Reset from outside</Button>
          <Button variant="ghost" size="sm" onClick={() => setNotes('')}>Clear</Button>
          {isBlankHtml(notes) && <Badge tone="neutral">Empty</Badge>}
        </div>
      </Panel>

      <PageDemo />

      <PicturesDemo />

      <Panel title="Compact note" subtitle="AutoDealer's set: no headings, code blocks or rules; 3 rows.">
        <RichTextField value={note} onChange={setNote} ariaLabel="Note" minRows={3}
          toolbar={['bold', 'italic', 'underline', '|', 'bulletList', 'orderedList', '|', 'link']}
          disable={['heading', 'codeBlock', 'horizontalRule']} />
      </Panel>

      <Panel title="Saved view (RichText)" subtitle="Read-only rendering. No Tiptap needed.">
        <RichText html={notes} />
        <pre style={{ marginTop: 12, padding: 12, background: 'var(--mk-surface-2)', borderRadius: 8, fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{notes || '""'}</pre>
      </Panel>

      <Panel title="Someone else's HTML (RichText clean)" subtitle="Cleaned again in the browser: no script, handlers, styles, images or javascript: links.">
        <RichText html={GUEST_HTML} clean />
        <pre style={{ marginTop: 12, padding: 12, background: 'var(--mk-surface-2)', borderRadius: 8, fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{GUEST_HTML}</pre>
      </Panel>
    </div>
  );
}
