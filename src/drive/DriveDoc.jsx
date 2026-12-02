import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../Button.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { SaveStatus } from '../SaveStatus.jsx';
import { Banner, Skeleton } from '../States.jsx';
import { useConfirm, useToast } from '../Overlay.jsx';
import { useAutosave } from '../autosave.js';
import { ChevronLeftIcon } from '../icons.jsx';

const DOC_EXT = /\.(md|markdown)$/i;

/** "Notes.md" → "Notes" for the title box; the extension is put back on rename. */
export const docTitleOf = (name) => String(name || '').replace(DOC_EXT, '');

/**
 * A short, safe file name from pasted text: its first non-empty line with Markdown
 * symbols and the characters Drive refuses in names stripped, at most `max` characters.
 */
export function docNameFromText(text, max = 60) {
  const line = String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  let name = line
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[/\\<>:"|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length > max) name = name.slice(0, max).replace(/\s+\S*$/, '').trim() || name.slice(0, max);
  name = name.replace(/^\.+/, '').trim();
  return name || 'Pasted text';
}

/**
 * What in a Markdown file the doc editor can't keep (it would be dropped on the first save):
 * tables, images, raw HTML, footnotes. Empty list = safe to edit. Code blocks are skipped.
 */
export function docUnsupported(md) {
  const text = String(md || '').replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
  const found = [];
  if (/^\s*\|?.*\|.*\n\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/m.test(text)) found.push('tables');
  if (/!\[[^\]]*\]\([^)]*\)/.test(text)) found.push('images');
  if (/<\/?[a-z][a-z0-9-]*(\s[^>]*)?\/?>/i.test(text)) found.push('HTML');
  if (/\[\^[^\]]+\]/.test(text)) found.push('footnotes');
  return found;
}

/**
 * One doc open in the editor: name box (renames the file), autosave with a version
 * check, Share link, Download and Move to trash. Drive renders it for ?doc=<id>.
 */
export function DriveDoc({ id, client, Editor, onBack, onShare, onTitle, rootName = 'My Drive', fromPaste = false }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [unsupported, setUnsupported] = useState([]); // tables, images… the editor would drop: read-only until "Edit anyway"
  const version = useRef(null);
  const conflictRef = useRef(false);
  const pastedText = useRef(null);

  const autosave = useAutosave({
    keysEnabled: false, // the editor has its own ⌘Z; ⌘S still isn't needed: it saves as you type
    save: async (patch) => {
      try {
        const res = await client.saveText(id, patch.text, version.current);
        version.current = res.version;
        setFile(res.file);
      } catch (err) {
        if (err.status === 409) { conflictRef.current = true; setConflict(true); }
        throw err;
      }
    },
  });
  const { reset, setField, flush } = autosave;

  const load = useCallback(async () => {
    setError('');
    setConflict(false);
    conflictRef.current = false;
    setLoaded(false);
    try {
      const res = await client.readText(id);
      version.current = res.version;
      setFile(res.file);
      setTitle(docTitleOf(res.file.name));
      reset({ text: res.text });
      if (pastedText.current == null) pastedText.current = res.text;
      setUnsupported(docUnsupported(res.text));
      setLoaded(true);
    } catch (err) {
      setError(err.message || "Couldn't open this doc");
    }
  }, [client, id, reset]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { onTitle?.(file ? docTitleOf(file.name) : null); }, [onTitle, file]);

  const folderName = useMemo(() => (file?.path ? file.path.split(' / ').at(-1) : rootName), [file, rootName]);

  // After a 409 the pending edit is stale: don't send it again on the way out.
  const flushSafe = () => (conflictRef.current ? Promise.resolve() : flush());

  const back = async () => {
    await flushSafe();
    onBack(file?.folderId ?? null);
  };

  const rename = async () => {
    if (!file) return;
    const next = title.trim();
    if (!next || `${next}.md` === file.name || next === docTitleOf(file.name)) { setTitle(docTitleOf(file.name)); return; }
    try {
      const ext = (DOC_EXT.exec(file.name) || ['.md'])[0];
      const res = await client.updateFile(file.id, { name: `${next}${ext}` });
      setFile((f) => ({ ...f, ...res }));
      setTitle(docTitleOf(res.name));
    } catch (err) {
      toast.error(err.message);
      setTitle(docTitleOf(file.name));
    }
  };

  // Undo for a doc just made from pasted text: trash it and go back, no question asked.
  const undoPaste = async () => {
    const edited = (autosave.form.text ?? '') !== (pastedText.current ?? '');
    if (edited) {
      const ok = await confirm({
        title: 'Remove this doc?',
        body: 'You have typed in it since pasting. It goes to the Trash, where it can be restored.',
        confirmLabel: 'Move to trash',
      });
      if (!ok) return;
    }
    try {
      conflictRef.current = true; // drop any pending save: the doc is going away
      reset({ text: autosave.form.text ?? '' });
      await client.deleteFile(id);
      toast('Removed the doc made from your paste');
      onBack(file?.folderId ?? null);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const trash = async () => {
    const ok = await confirm({
      title: `Move "${file.name}" to the trash?`,
      body: 'Trashed items can be restored from the Trash. Its share links stop working.',
      confirmLabel: 'Move to trash',
    });
    if (!ok) return;
    try {
      await flushSafe();
      await client.deleteFile(file.id);
      toast(`"${file.name}" moved to the trash`);
      onBack(file.folderId ?? null);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const download = async () => {
    await flushSafe();
    const a = document.createElement('a');
    a.href = client.downloadUrl(file.id);
    a.download = '';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const skeleton = (
    <div className="mk-drive-doc-loading" aria-busy="true">
      <Skeleton style={{ height: 40 }} />
      <Skeleton style={{ height: 320 }} />
    </div>
  );

  // SaveStatus without its Undo link: the editor's own undo is the one to use.
  const status = { ...autosave, canUndo: false };

  return (
    <div className="mk-drive-doc">
      <div className="mk-drive-doc-bar">
        <Button variant="ghost" size="sm" icon={ChevronLeftIcon} onClick={back} className="mk-drive-doc-back">{folderName}</Button>
        <input
          className="mk-drive-doc-title"
          aria-label="Doc name"
          value={title}
          maxLength={250}
          disabled={!file}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
            if (e.key === 'Escape') { setTitle(docTitleOf(file?.name)); e.currentTarget.blur(); }
          }}
        />
        {loaded && !conflict && <SaveStatus autosave={status} revert={false} idleText="Saves as you type" className="mk-drive-doc-status" />}
        <div className="mk-drive-doc-actions">
          <Button variant="secondary" size="sm" disabled={!file} onClick={() => onShare({ type: 'file', id: file.id, name: file.name })}>Share link</Button>
          <MenuButton
            label="⋯"
            caret={false}
            variant="ghost"
            ariaLabel="More actions for this doc"
            disabled={!file}
            items={[
              { label: 'Download .md', onClick: download },
              'sep',
              { label: 'Move to trash', danger: true, onClick: trash },
            ]}
          />
        </div>
      </div>

      {fromPaste && (
        <Banner tone="info" className="mk-drive-banner">
          Made a doc from your pasted text.{' '}
          <button type="button" className="mk-link-btn" onClick={undoPaste}>Undo</button>
        </Banner>
      )}
      {conflict && (
        <Banner tone="warning" className="mk-drive-banner">
          This doc was changed somewhere else (another tab or device), so this copy wasn&apos;t saved.{' '}
          <button type="button" className="mk-link-btn" onClick={load}>Reload the latest</button>
        </Banner>
      )}
      {error && <Banner className="mk-drive-banner" onRetry={load}>{error}</Banner>}
      {loaded && unsupported.length > 0 && (
        <Banner tone="warning" className="mk-drive-banner">
          This file has {unsupported.join(', ')} the editor can&apos;t keep, so it&apos;s read-only here. Download it to edit elsewhere, or{' '}
          <button type="button" className="mk-link-btn" onClick={() => setUnsupported([])}>edit anyway</button> (they&apos;ll be lost when it saves).
        </Banner>
      )}

      {!loaded && !error && skeleton}
      {loaded && (
        <Suspense fallback={skeleton}>
        <Editor
          key={id}
          value={autosave.form.text ?? ''}
          onChange={(md) => { if (!conflictRef.current) setField('text', md); }}
          ariaLabel={title || 'Doc'}
          disabled={conflict || unsupported.length > 0}
          minHeight={420}
          autoFocus={unsupported.length === 0}
          className="mk-drive-doc-editor"
        />
        </Suspense>
      )}
    </div>
  );
}
