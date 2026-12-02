import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '../cx.js';
import { Button } from '../Button.jsx';
import { Input, SearchInput, Select, Field } from '../Inputs.jsx';
import { MenuButton } from '../MenuButton.jsx';
import { SortTh, useSort } from '../SortTh.jsx';
import { Banner, EmptyState, SkeletonRows } from '../States.jsx';
import { Modal, useConfirm, useToast } from '../Overlay.jsx';
import { formatBytes, usePasteFiles } from '../Attachments.jsx';
import { copyText } from '../CopyButton.jsx';
import { patchUrl, URL_EVENT } from '../search.js';
import { FileIcon, FileTextIcon, PlusIcon, TrashIcon } from '../icons.jsx';
import { driveClient } from './client.js';
import { DriveDoc, docNameFromText } from './DriveDoc.jsx';
import './drive.css';

const FolderIcon = (p) => (
  <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);

export const SHARE_EXPIRY = Object.freeze([
  { value: '', label: 'Never expires' },
  { value: '1', label: '1 day' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
]);

const formatDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const sortTime = (iso) => (iso ? new Date(iso).getTime() : null);
const foldersFirst = (rows) => [...rows.filter((r) => r.type === 'folder'), ...rows.filter((r) => r.type === 'file')];
const readParams = () => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);

/** The link a share token opens: this page with ?share=<token> (other drive params dropped). */
export function driveShareUrl(token, { prefix = '', href = typeof window === 'undefined' ? '' : window.location.href } = {}) {
  const url = new URL(href);
  for (const k of ['folder', 'trash', 'share', 'doc']) url.searchParams.delete(`${prefix}${k}`);
  url.searchParams.set(`${prefix}share`, token);
  url.hash = '';
  return url.toString();
}

function triggerDownload(href) {
  const a = document.createElement('a');
  a.href = href;
  a.download = '';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * A whole private drive on one page: folders, upload (button, drag anywhere, paste),
 * search, rename, move, trash with restore, preview and share links.
 * Where you are lives in the URL (?folder=12, ?trash=1); a ?share=<token> link opens
 * the shared folder or file. Needs OverlayProvider.
 *
 * docEditor (optional): a Markdown editor component (MarkdownEditor from
 * '@mn/blocks/editor/markdown', or a lazy wrapper of it). With it, Drive gets New doc,
 * .md files open in that editor (?doc=<id>), and plain text pasted onto the drive becomes
 * a new doc. Without it nothing changes, and Drive never loads Tiptap.
 */
export function Drive({
  apiBase = '/api/drive',
  client: clientProp,
  urlPrefix = '',
  appName = 'this app',
  shareUrl,
  onTitle,
  docEditor,
  className,
}) {
  const client = useMemo(() => clientProp || driveClient(apiBase), [clientProp, apiBase]);
  const confirm = useConfirm();
  const toast = useToast();
  const K = useMemo(() => ({ folder: `${urlPrefix}folder`, trash: `${urlPrefix}trash`, share: `${urlPrefix}share`, doc: `${urlPrefix}doc` }), [urlPrefix]);
  const linkFor = useCallback((token) => (shareUrl ? shareUrl(token) : driveShareUrl(token, { prefix: urlPrefix })), [shareUrl, urlPrefix]);

  const [params, setParams] = useState(readParams);
  useEffect(() => {
    const sync = () => setParams(readParams());
    window.addEventListener('popstate', sync);
    window.addEventListener(URL_EVENT, sync);
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener(URL_EVENT, sync); };
  }, []);
  const folderRaw = Number(params.get(K.folder));
  const folderId = Number.isInteger(folderRaw) && folderRaw > 0 ? folderRaw : null;
  const docRaw = Number(params.get(K.doc));
  const docId = docEditor && Number.isInteger(docRaw) && docRaw > 0 ? docRaw : null;
  const view = docId ? 'doc' : params.get(K.trash) === '1' ? 'trash' : 'drive';
  const shareToken = params.get(K.share);

  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [trash, setTrash] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [shareError, setShareError] = useState('');
  const [uploads, setUploads] = useState([]);
  const [dropActive, setDropActive] = useState(false);
  const [naming, setNaming] = useState(null);   // {mode: 'new'|'rename', type, id, name}
  const [moving, setMoving] = useState(null);   // {type, id, name, destination}
  const [folderChoices, setFolderChoices] = useState([]);
  const [preview, setPreview] = useState(null);
  const [sharing, setSharing] = useState(null); // {type, id, name}
  const [hit, setHit] = useState(null);         // 'file-3': row a share link pointed at
  const fileInput = useRef(null);
  const root = useRef(null);

  const go = useCallback((changes) => { patchUrl(changes); setParams(readParams()); }, []);
  const openFolder = (id) => { setSearch(''); setHit(null); go({ [K.folder]: id ? String(id) : null }); };

  const reqId = useRef(0);
  const load = useCallback(async () => {
    if (view === 'doc') return;
    const id = ++reqId.current; // only the newest request may change the screen
    setLoading(true);
    setError('');
    try {
      const res = view === 'trash' ? await client.trash() : await client.list({ folderId, search: search.trim() });
      if (id !== reqId.current) return;
      if (view === 'trash') setTrash(res); else setData(res);
    } catch (err) {
      if (id !== reqId.current) return;
      setError(err.message);
      if (folderId != null && err.status === 404) go({ [K.folder]: null });
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [client, view, folderId, search, go, K]);

  useEffect(() => {
    const t = setTimeout(load, search.trim() ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, search]);

  useEffect(() => {
    if (!onTitle || view === 'doc') return; // DriveDoc reports the doc's name
    onTitle(view === 'trash' ? 'Trash' : folderId != null ? data?.breadcrumb?.at(-1)?.name ?? null : null);
  }, [onTitle, view, folderId, data]);

  // A share link: resolve it, go there, then drop ?share= so a reload doesn't repeat it.
  useEffect(() => {
    if (!shareToken) return undefined;
    let live = true;
    client.openShare(shareToken).then((res) => {
      if (!live) return;
      setShareError('');
      setSearch('');
      go({ [K.share]: null, [K.trash]: null, [K.folder]: res.folderId ? String(res.folderId) : null });
      if (res.type === 'file' && docEditor && res.item.doc) {
        go({ [K.doc]: String(res.item.id) });
      } else if (res.type === 'file') {
        setHit(`file-${res.item.id}`);
        if (res.item.previewable) setPreview(res.item);
        else toast.info(`Shared with you: ${res.item.name}`);
      }
    }).catch((err) => {
      if (!live) return;
      setShareError(err.message);
      go({ [K.share]: null });
    });
    return () => { live = false; };
  }, [shareToken, client, go, K, toast, docEditor]);

  useEffect(() => {
    if (!hit || loading) return;
    root.current?.querySelector(`[data-row="${hit}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [hit, loading]);

  const uploadFiles = useCallback(async (list) => {
    const files = [...(list || [])];
    if (!files.length || view !== 'drive') return;
    const max = data?.usage?.maxUploadBytes;
    setUploads(files.map((f) => ({ name: f.name, percent: 0, failed: false })));
    let ok = 0;
    for (const [i, file] of files.entries()) {
      try {
        if (max && file.size > max) throw new Error(`larger than the ${formatBytes(max)} limit`);
        await client.upload(file, folderId, {
          onProgress: (percent) => setUploads((prev) => prev.map((u, j) => (j === i ? { ...u, percent } : u))),
        });
        ok += 1;
      } catch (err) {
        setUploads((prev) => prev.map((u, j) => (j === i ? { ...u, failed: true } : u)));
        toast.error(`${file.name}: ${err.message}`);
      }
    }
    setUploads([]);
    if (ok) toast(`Uploaded ${ok} file${ok === 1 ? '' : 's'}`);
    await load();
  }, [client, folderId, view, data, toast, load]);

  const openDoc = useCallback((id) => { setHit(null); go({ [K.doc]: String(id) }); }, [go, K]);
  const closeDoc = useCallback((toFolder) => {
    go({ [K.doc]: null, [K.trash]: null, [K.folder]: toFolder ? String(toFolder) : null });
  }, [go, K]);

  const [creatingDoc, setCreatingDoc] = useState(false);
  const [pastedDoc, setPastedDoc] = useState(null); // id of a doc just made from pasted text (offers Undo)
  const newDoc = useCallback(async (text = '', name = 'Untitled doc') => {
    if (creatingDoc) return;
    setCreatingDoc(true);
    try {
      const file = await client.createDoc(`${name}.md`, text, folderId);
      setPastedDoc(text ? file.id : null);
      openDoc(file.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCreatingDoc(false);
    }
  }, [client, folderId, openDoc, toast, creatingDoc]);

  // Listens on the whole page while the drive list is showing, so a paste works before anything inside it has focus.
  usePasteFiles(null, uploadFiles, {
    enabled: view === 'drive',
    onText: docEditor ? (text) => newDoc(text, docNameFromText(text)) : undefined,
  });

  const act = async (fn) => {
    try { await fn(); } catch (err) { toast.error(err.message); }
  };

  const submitName = (e) => {
    e.preventDefault();
    act(async () => {
      if (naming.mode === 'new') await client.createFolder(naming.name, folderId);
      else if (naming.type === 'folder') await client.updateFolder(naming.id, { name: naming.name });
      else await client.updateFile(naming.id, { name: naming.name });
      setNaming(null);
      await load();
    });
  };

  const openMove = (type, item) => {
    setMoving({ type, id: item.id, name: item.name, destination: String((type === 'folder' ? item.parentId : item.folderId) ?? '') });
    act(async () => setFolderChoices(await client.folders()));
  };
  const submitMove = (e) => {
    e.preventDefault();
    const dest = moving.destination === '' ? null : Number(moving.destination);
    act(async () => {
      if (moving.type === 'folder') await client.updateFolder(moving.id, { parentId: dest });
      else await client.updateFile(moving.id, { folderId: dest });
      setMoving(null);
      toast(`Moved "${moving.name}"`);
      await load();
    });
  };

  const trashItem = async (type, item) => {
    const ok = await confirm({
      title: `Move "${item.name}" to the trash?`,
      body: type === 'folder'
        ? `Everything inside it goes too. Trashed items are kept for ${data?.retentionDays ?? 30} days and can be restored. Its share links stop working.`
        : `Trashed items are kept for ${data?.retentionDays ?? 30} days and can be restored. Its share links stop working.`,
      confirmLabel: 'Move to trash',
    });
    if (!ok) return;
    act(async () => {
      if (type === 'folder') await client.deleteFolder(item.id);
      else await client.deleteFile(item.id);
      toast(`"${item.name}" moved to the trash`);
      await load();
    });
  };

  const restore = (item) => act(async () => {
    const res = await client.restore(item.type, item.id);
    toast(res?.movedToRoot ? `Its folder is gone, so "${item.name}" is back in ${data?.rootName || 'My Drive'}` : `Restored "${item.name}"`);
    await load();
  });

  const purge = async (item) => {
    const ok = await confirm({
      title: `Delete "${item.name}" forever?`,
      body: `This removes ${item.type === 'folder' ? 'the folder and everything inside it' : 'the file'} from the server. It can't be undone.`,
      confirmLabel: 'Delete forever',
      danger: true,
    });
    if (!ok) return;
    act(async () => { await client.purge(item.type, item.id); await load(); });
  };

  const menuFor = (type, item) => [
    type === 'file' && docEditor && item.doc && { label: 'Open', onClick: () => openDoc(item.id) },
    type === 'file' && item.previewable && { label: 'Preview', onClick: () => setPreview(item) },
    type === 'file' && { label: 'Download', onClick: () => triggerDownload(client.downloadUrl(item.id)) },
    { label: 'Share link…', onClick: () => setSharing({ type, id: item.id, name: item.name }) },
    'sep',
    { label: 'Rename', onClick: () => setNaming({ mode: 'rename', type, id: item.id, name: item.name }) },
    { label: 'Move…', onClick: () => openMove(type, item) },
    'sep',
    { label: 'Move to trash', danger: true, onClick: () => trashItem(type, item) },
  ].filter(Boolean);

  const driveRows = useMemo(() => (data ? [
    ...data.folders.map((f) => ({ ...f, type: 'folder', by: data.searching ? f.path : f.createdBy })),
    ...data.files.map((f) => ({ ...f, type: 'file', by: data.searching ? f.path : f.uploadedBy })),
  ] : []), [data]);
  const driveSort = useSort(driveRows, {
    values: { name: (r) => r.name.toLowerCase(), by: (r) => r.by || '', size: (r) => (r.type === 'folder' ? null : r.size), added: (r) => sortTime(r.createdAt) },
    defaultSort: { key: 'name', dir: 'asc' },
  });
  const trashRows = useMemo(() => (trash ? [
    ...trash.folders.map((f) => ({ ...f, type: 'folder' })),
    ...trash.files.map((f) => ({ ...f, type: 'file' })),
  ] : []), [trash]);
  const trashSort = useSort(trashRows, {
    values: { name: (r) => r.name.toLowerCase(), path: (r) => r.path, deleted: (r) => sortTime(r.deletedAt) },
    defaultSort: { key: 'deleted', dir: 'desc' },
  });

  const rootName = data?.rootName || 'My Drive';
  const glyph = (r) => (r.type === 'folder' ? <FolderIcon className="mk-drive-glyph mk-drive-glyph-folder" />
    : docEditor && r.doc ? <FileTextIcon className="mk-drive-glyph mk-drive-glyph-doc" /> : <FileIcon className="mk-drive-glyph" />);

  const nameCell = (r) => {
    const sub = r.type === 'folder' ? (r.by || '') : [formatBytes(r.size), formatDate(r.createdAt)].filter(Boolean).join(' · ');
    const inner = <>{glyph(r)}<span className="mk-drive-name-text">{r.name}</span></>;
    return (
      <div className="mk-drive-name-cell">
        {r.type === 'folder'
          ? <button type="button" className="mk-drive-name" onClick={() => openFolder(r.id)}>{inner}</button>
          : docEditor && r.doc
            ? <button type="button" className="mk-drive-name" onClick={() => openDoc(r.id)}>{inner}</button>
          : r.previewable
            ? <button type="button" className="mk-drive-name" onClick={() => setPreview(r)}>{inner}</button>
            : <a className="mk-drive-name" href={client.downloadUrl(r.id)} download>{inner}</a>}
        {sub && <span className="mk-drive-sub">{sub}</span>}
      </div>
    );
  };

  const onDragOver = (e) => {
    if (view !== 'drive' || !Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    setDropActive(true);
  };

  if (view === 'doc') {
    return (
      <div ref={root} className={cx('mk-drive', className)}>
        <DriveDoc
          key={docId}
          id={docId}
          client={client}
          Editor={docEditor}
          rootName={rootName}
          fromPaste={pastedDoc === docId}
          onBack={(toFolder) => { setPastedDoc(null); closeDoc(toFolder); }}
          onShare={setSharing}
          onTitle={onTitle}
        />
        <ShareDialog item={sharing} client={client} appName={appName} linkFor={linkFor} onClose={() => setSharing(null)} />
      </div>
    );
  }

  return (
    <div
      ref={root}
      className={cx('mk-drive', dropActive && 'mk-drive-dropping', className)}
      onDragOver={onDragOver}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropActive(false); }}
      onDrop={(e) => { if (view !== 'drive') return; e.preventDefault(); setDropActive(false); uploadFiles(e.dataTransfer.files); }}
    >
      <div className="mk-drive-bar">
        <nav className="mk-drive-crumbs" aria-label="Folder path">
          {view === 'trash' ? (
            <span className="mk-drive-crumb mk-drive-crumb-current" aria-current="page">Trash</span>
          ) : (
            <>
              {folderId == null
                ? <span className="mk-drive-crumb mk-drive-crumb-current" aria-current="page">{rootName}</span>
                : <button type="button" className="mk-drive-crumb" onClick={() => openFolder(null)}>{rootName}</button>}
              {(data?.breadcrumb || []).map((c, i, all) => (
                <span key={c.id} className="mk-drive-crumb-wrap">
                  <span className="mk-drive-crumb-sep" aria-hidden="true">/</span>
                  {i === all.length - 1
                    ? <span className="mk-drive-crumb mk-drive-crumb-current" aria-current="page">{c.name}</span>
                    : <button type="button" className="mk-drive-crumb" onClick={() => openFolder(c.id)}>{c.name}</button>}
                </span>
              ))}
            </>
          )}
        </nav>
        <div className="mk-drive-actions">
          {view === 'drive' && (
            <>
              <SearchInput className="mk-drive-search" value={search} onChange={setSearch} placeholder="Search all files" aria-label="Search all files" />
              <Button variant="secondary" size="sm" icon={PlusIcon} onClick={() => setNaming({ mode: 'new', name: '' })}>Folder</Button>
              {docEditor && <Button variant="secondary" size="sm" icon={FileTextIcon} loading={creatingDoc} onClick={() => newDoc()}>New doc</Button>}
              <Button variant="primary" size="sm" onClick={() => fileInput.current?.click()}>Upload</Button>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => { uploadFiles(e.target.files); e.target.value = ''; }} />
            </>
          )}
          <Button
            variant={view === 'trash' ? 'soft' : 'ghost'}
            size="sm"
            icon={view === 'trash' ? undefined : TrashIcon}
            onClick={() => { setHit(null); go({ [K.trash]: view === 'trash' ? null : '1', [K.folder]: null }); }}
          >
            {view === 'trash' ? `Back to ${rootName}` : `Trash${data?.trashCount ? ` (${data.trashCount})` : ''}`}
          </Button>
        </div>
      </div>

      {shareError && <Banner className="mk-drive-banner">{shareError}</Banner>}
      {error && <Banner className="mk-drive-banner" onRetry={load}>{error}</Banner>}

      <p className="mk-sr-only" aria-live="polite">{uploads.length ? `Uploading ${uploads.length} file${uploads.length === 1 ? '' : 's'}` : ''}</p>
      {uploads.length > 0 && (
        <ul className="mk-drive-uploads" aria-label="Uploads">
          {uploads.map((u, i) => (
            <li key={`${u.name}-${i}`} className={cx('mk-drive-upload', u.failed && 'mk-drive-upload-failed')}>
              <span className="mk-drive-upload-name">{u.name}</span>
              <span className="mk-drive-upload-bar" role="progressbar" aria-valuenow={u.percent} aria-valuemin={0} aria-valuemax={100} aria-label={u.name}>
                <span style={{ width: `${u.percent}%` }} />
              </span>
              <span className="mk-drive-upload-pct">{u.failed ? 'failed' : `${u.percent}%`}</span>
            </li>
          ))}
        </ul>
      )}

      {view === 'drive' && (
        <>
          {data && !loading && (
            <p className="mk-drive-meta">
              {data.searching
                ? `${driveRows.length} match${driveRows.length === 1 ? '' : 'es'} for "${search.trim()}"`
                : `${data.usage.fileCount} file${data.usage.fileCount === 1 ? '' : 's'} · ${formatBytes(data.usage.totalBytes)} stored · ${formatBytes(data.usage.maxUploadBytes)} max per upload · ${docEditor ? 'drop or paste files, or paste text for a new doc' : 'drop or paste files anywhere here'}`}
            </p>
          )}
          {loading && !data ? <div className="mk-dt"><SkeletonRows rows={4} cols={4} /></div>
            : data && !driveRows.length ? (
              data.searching
                ? <EmptyState variant="filtered" title="Nothing matched" body={`No file or folder name has "${search.trim()}".`} onClear={() => setSearch('')} />
                : <EmptyState title="This folder is empty" body={docEditor ? 'Drag files here, paste a screenshot or text, or start a New doc.' : 'Drag files here, paste a screenshot, or use Upload.'} />
            ) : data && (
              <div className="mk-dt mk-drive-table" aria-busy={loading || undefined}>
                <div className="mk-dt-scroll">
                  <table className="mk-dt-table">
                    <thead>
                      <tr>
                        <SortTh col="name" sort={driveSort}>Name</SortTh>
                        <SortTh col="by" sort={driveSort} className="mk-drive-col-wide">{data.searching ? 'Location' : 'Added by'}</SortTh>
                        <SortTh col="size" sort={driveSort} align="right" className="mk-drive-col-wide">Size</SortTh>
                        <SortTh col="added" sort={driveSort} className="mk-drive-col-wide">Added</SortTh>
                        <th scope="col" className="mk-drive-col-act"><span className="mk-sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {foldersFirst(driveSort.rows).map((r) => (
                        <tr key={`${r.type}-${r.id}`} data-row={`${r.type}-${r.id}`} className={cx(hit === `${r.type}-${r.id}` && 'mk-drive-hit')}>
                          <td>{nameCell(r)}</td>
                          <td className="mk-drive-col-wide">{r.by || <span className="mk-dt-blank">—</span>}</td>
                          <td className="mk-drive-col-wide mk-dt-right mk-tabular">{r.type === 'folder' ? <span className="mk-dt-blank">—</span> : formatBytes(r.size)}</td>
                          <td className="mk-drive-col-wide">{formatDate(r.createdAt)}</td>
                          <td className="mk-drive-col-act">
                            <MenuButton label="⋯" caret={false} variant="ghost" ariaLabel={`Actions for ${r.name}`} items={menuFor(r.type, r)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </>
      )}

      {view === 'trash' && (
        <>
          {trash && !loading && (
            <p className="mk-drive-meta">
              Items here are deleted for good {trash.retentionDays} days after they were trashed. Restoring a folder brings back everything that was inside it.
            </p>
          )}
          {loading && !trash ? <div className="mk-dt"><SkeletonRows rows={3} cols={3} /></div>
            : trash && !trashRows.length ? <EmptyState title="The trash is empty" />
            : trash && (
              <div className="mk-dt mk-drive-table" aria-busy={loading || undefined}>
                <div className="mk-dt-scroll">
                  <table className="mk-dt-table">
                    <thead>
                      <tr>
                        <SortTh col="name" sort={trashSort}>Name</SortTh>
                        <SortTh col="path" sort={trashSort} className="mk-drive-col-wide">Was in</SortTh>
                        <SortTh col="deleted" sort={trashSort} className="mk-drive-col-wide">Deleted</SortTh>
                        <th scope="col" className="mk-drive-col-act"><span className="mk-sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {foldersFirst(trashSort.rows).map((r) => (
                        <tr key={`${r.type}-${r.id}`}>
                          <td>
                            <div className="mk-drive-name-cell">
                              <span className="mk-drive-name mk-drive-name-static">{glyph(r)}<span className="mk-drive-name-text">{r.name}</span></span>
                              <span className="mk-drive-sub">{r.path} · deleted {formatDate(r.deletedAt)}</span>
                            </div>
                          </td>
                          <td className="mk-drive-col-wide">{r.path}</td>
                          <td className="mk-drive-col-wide">{formatDate(r.deletedAt)}</td>
                          <td className="mk-drive-col-act">
                            <div className="mk-drive-row-btns">
                              <Button size="sm" variant="soft" onClick={() => restore(r)}>Restore</Button>
                              <Button size="sm" variant="soft-danger" onClick={() => purge(r)}>Delete forever</Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </>
      )}

      {dropActive && <div className="mk-drive-drop" aria-hidden="true"><span>Drop to upload to {data?.breadcrumb?.at(-1)?.name || rootName}</span></div>}

      <Modal
        open={Boolean(naming)}
        onClose={() => setNaming(null)}
        title={naming?.mode === 'new' ? 'New folder' : 'Rename'}
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setNaming(null)}>Cancel</Button>
            <Button variant="primary" type="submit" form="mk-drive-name-form">{naming?.mode === 'new' ? 'Create' : 'Save'}</Button>
          </>
        )}
      >
        {naming && (
          <form id="mk-drive-name-form" onSubmit={submitName}>
            <Field label="Name" htmlFor="mk-drive-name-input">
              <Input id="mk-drive-name-input" value={naming.name} maxLength={255} required autoFocus onChange={(e) => setNaming({ ...naming, name: e.target.value })} />
            </Field>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(moving)}
        onClose={() => setMoving(null)}
        title={moving ? `Move "${moving.name}"` : 'Move'}
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setMoving(null)}>Cancel</Button>
            <Button variant="primary" type="submit" form="mk-drive-move-form">Move</Button>
          </>
        )}
      >
        {moving && (
          <form id="mk-drive-move-form" onSubmit={submitMove}>
            <Field label="To folder" htmlFor="mk-drive-move-select">
              <Select id="mk-drive-move-select" value={moving.destination} onChange={(e) => setMoving({ ...moving, destination: e.target.value })}>
                <option value="">{rootName}</option>
                {folderChoices
                  .filter((f) => !(moving.type === 'folder' && f.id === moving.id))
                  .map((f) => <option key={f.id} value={String(f.id)}>{`${'  '.repeat(f.depth + 1)}${f.name}`}</option>)}
              </Select>
            </Field>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={preview?.name}
        size="lg"
        footer={preview && (
          <>
            <Button variant="secondary" onClick={() => { setSharing({ type: 'file', id: preview.id, name: preview.name }); setPreview(null); }}>Share link…</Button>
            <Button variant="primary" href={client.downloadUrl(preview.id)} download>Download</Button>
          </>
        )}
      >
        {preview && (
          <div className="mk-drive-preview">
            {preview.mimeType === 'application/pdf'
              ? <iframe title={preview.name} src={client.previewUrl(preview.id)} />
              : <img src={client.previewUrl(preview.id)} alt={preview.name} decoding="async" />}
          </div>
        )}
      </Modal>

      <ShareDialog item={sharing} client={client} appName={appName} linkFor={linkFor} onClose={() => setSharing(null)} />
    </div>
  );
}

/** Make, copy and revoke share links for one file or folder. */
export function ShareDialog({ item, client, appName = 'this app', linkFor, onClose }) {
  const toast = useToast();
  const [links, setLinks] = useState(null);
  const [expiry, setExpiry] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const urlOf = linkFor || ((t) => driveShareUrl(t));

  useEffect(() => {
    setLinks(null); setError(''); setExpiry('');
    if (!item) return undefined;
    let live = true;
    client.shares(item.type, item.id).then((l) => { if (live) setLinks(l); }).catch((err) => { if (live) setError(err.message); });
    return () => { live = false; };
  }, [item, client]);

  const copy = async (token) => {
    const ok = await copyText(urlOf(token));
    if (ok) toast('Link copied');
    else toast.error("Couldn't copy. Select the link and copy it.");
  };

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const s = await client.share(item.type, item.id, expiry ? Number(expiry) : null);
      setLinks((l) => [...(l || []), s]);
      setBusy(false);
      // Not awaited: a clipboard permission prompt must not leave the button spinning.
      copy(s.token);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const revoke = async (s) => {
    try {
      await client.revoke(s.id);
      setLinks((l) => l.filter((x) => x.id !== s.id));
      toast('Link removed. It no longer opens.');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal
      open={Boolean(item)}
      onClose={onClose}
      title={item ? `Share "${item.name}"` : 'Share'}
      subtitle={`Only people signed in to ${appName} can open these links.`}
      size="md"
      footer={<Button variant="secondary" onClick={onClose}>Done</Button>}
    >
      {item && (
        <div className="mk-drive-share">
          {error && <Banner>{error}</Banner>}
          <div className="mk-drive-share-new">
            <Field label="Link expires" htmlFor="mk-drive-share-expiry">
              <Select id="mk-drive-share-expiry" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
                {SHARE_EXPIRY.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Button variant="primary" loading={busy} onClick={create}>Create and copy link</Button>
          </div>
          {links == null ? <p className="mk-drive-meta">Loading links…</p>
            : links.length === 0 ? <p className="mk-drive-meta">No links yet.</p>
            : (
              <ul className="mk-drive-links" aria-label="Active links">
                {links.map((s) => (
                  <li key={s.id} className="mk-drive-link">
                    <Input readOnly value={urlOf(s.token)} aria-label="Share link" onFocus={(e) => e.target.select()} />
                    <span className="mk-drive-link-meta">
                      {s.expiresAt ? `Expires ${formatDate(s.expiresAt)}` : 'Never expires'}
                      {s.createdBy ? ` · by ${s.createdBy}` : ''}
                    </span>
                    <span className="mk-drive-row-btns">
                      <Button size="sm" variant="secondary" onClick={() => copy(s.token)}>Copy</Button>
                      <Button size="sm" variant="soft-danger" onClick={() => revoke(s)}>Remove</Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
        </div>
      )}
    </Modal>
  );
}
