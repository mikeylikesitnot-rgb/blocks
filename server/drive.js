/*
 * A small private Google Drive for any app: one folder tree everyone signed in can
 * read and write, with upload, rename, move, search, a 30-day trash, inline preview
 * and share links. Promoted from AutoDealer's Files tab; pairs with <Drive> from
 * @mn/blocks/drive.
 *
 *   import { driveRouter, pgDriveStore, driveSchemaSql, purgeDriveTrash } from '@mn/blocks/server/drive';
 *   await pool.query(driveSchemaSql());
 *   const drive = { store: pgDriveStore(pool), filesDir: '/srv/app/files' };
 *   app.use('/api/drive', requireAuth, requireStaff, driveRouter({ ...drive, user: (req) => req.user.email }));
 *   purgeDriveTrash(drive).catch(console.error);   // on boot: hard-delete trash older than 30 days
 *
 * SECURITY
 *   - Mount it behind the gate for the people who may see EVERY file (an admin/staff check,
 *     not just "signed in" when customers can sign in too): there are no per-file permissions,
 *     and a share link is a pointer, not access control. Mount it behind the app's sign-in. The router refuses (401) any request whose
 *     user(req) is empty, so a forgotten requireAuth fails closed.
 *   - Bytes live in filesDir, which must NOT be served as static files: the only ways
 *     out are /download (always an attachment) and /preview (allowlisted types, locked
 *     down with CSP sandbox). SVG is never previewable: it can carry script.
 *   - The uploaded name is never used on disk: a random UUID plus a conservative
 *     extension, so "../../app.js" can't escape filesDir and two "invoice.pdf" can't collide.
 *   - Share links are random 192-bit tokens, open only to signed-in people (the same
 *     door as the rest of the drive), and can expire or be revoked. A share of a trashed
 *     or purged item stops working.
 *
 * Routes (JSON unless noted):
 *   GET    /?folderId=&search=                -> {folderId, searching, breadcrumb, folders, files, usage, trashCount}
 *   GET    /folders                           -> [{id, name, parentId, depth}]   live folders, for Move
 *   POST   /folders {name, parentId}          -> folder
 *   PUT    /folders/:id {name?, parentId?}    -> folder
 *   DELETE /folders/:id                       -> to the trash
 *   POST   /files?folderId=&name=             raw body = the file bytes (send Content-Type
 *                                             application/octet-stream and X-File-Type: its type) -> file
 *   PUT    /files/:id {name?, folderId?}      -> file
 *   DELETE /files/:id                         -> to the trash
 *   GET    /files/:id/download                the bytes, as an attachment
 *   GET    /files/:id/preview                 the bytes inline (images and PDF only)
 *   GET    /files/:id/text                    -> {file, text, version}   a live .md doc as UTF-8 (2 MB max)
 *   PUT    /files/:id/text  raw text body, X-Doc-Version header (or JSON {text, version}) -> {file, version}; 409 when stale
 *   GET    /trash                             -> {folders, files, retentionDays}
 *   POST   /trash/:type/:id/restore           -> {success, movedToRoot}
 *   DELETE /trash/:type/:id                   permanent (a folder takes its whole subtree)
 *   GET    /shares?type=&id=                  -> [share] live links for one item
 *   POST   /shares {type, id, expiresInDays}  -> share   (expiresInDays null/0 = never)
 *   DELETE /shares/:id                        revoke
 *   GET    /shares/open/:token                -> {share, type, item, folderId, breadcrumb}; 404 removed, 410 expired or trashed
 */
import express from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

export { memoryDriveStore, pgDriveStore, sqliteDriveStore, driveSchemaSql, driveSqliteSchemaSql } from './driveStores.js';

export const DRIVE_PREVIEWABLE = Object.freeze([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'application/pdf',
]);
const PREVIEWABLE = new Set(DRIVE_PREVIEWABLE);
export const DRIVE_LIMITS = Object.freeze({ maxBytes: 50 * 1024 * 1024, nameMax: 255, retentionDays: 30, shareDaysMax: 365, docMaxBytes: 2 * 1024 * 1024 });

/** A doc is a Markdown file by name: <Drive docEditor> opens it in the editor; GET/PUT /files/:id/text read and save it. */
export const isDriveDoc = (name) => /\.(md|markdown)$/i.test(String(name || ''));
const DAY = 24 * 60 * 60 * 1000;
const mb = (n) => (n >= 1024 * 1024 ? `${Math.round(n / 1024 / 1024)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);

class DriveError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new DriveError(status, message); };

/**
 * Display names are shown and used as the download name, so separators and control
 * characters are refused outright: silently renaming someone's file is worse.
 */
export function cleanDriveName(raw, max = DRIVE_LIMITS.nameMax) {
  const name = String(raw ?? '').trim();
  if (!name) return { error: 'Name is required' };
  if (name.length > max) return { error: `Name must be ${max} characters or fewer` };
  // eslint-disable-next-line no-control-regex
  if (/[/\\<>:"|?*\u0000-\u001f]/.test(name)) return { error: 'Name can\'t contain / \\ : * ? " < > |' };
  if (name === '.' || name === '..') return { error: "That name isn't allowed" };
  return { name };
}

const safeExtension = (originalName) => {
  const ext = path.extname(String(originalName || '')).toLowerCase();
  return /^\.[a-z0-9]{1,12}$/.test(ext) ? ext : '';
};

/** null = root; undefined = malformed. */
const toId = (raw) => {
  if (raw === undefined || raw === null || raw === '' || raw === 'null' || raw === 'root') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.id - b.id;
const typeOf = (raw) => (raw === 'folder' || raw === 'file' ? raw : fail(404, 'Unknown item type'));

// ---- Tree helpers ------------------------------------------------------------------
// The whole tree is loaded per request and walked here: a drive has tens of folders,
// not millions, and it keeps every store to plain row reads and writes.

function treeOf({ folders, files }) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  return { folders, files, byId };
}

/** Live = neither it nor any ancestor is trashed (trashing a folder doesn't stamp its contents). */
function isLive(folder, byId) {
  const seen = new Set();
  let node = folder;
  while (node) {
    if (node.deletedAt || seen.has(node.id)) return false;
    seen.add(node.id);
    if (node.parentId == null) return true;
    node = byId.get(node.parentId);
    if (!node) return false;
  }
  return true;
}
const fileIsLive = (file, byId) => {
  if (file.deletedAt) return false;
  if (file.folderId == null) return true;
  const parent = byId.get(file.folderId);
  return !!parent && isLive(parent, byId);
};

function ancestorsOf(folder, byId) {
  const chain = [];
  const seen = new Set();
  let node = folder;
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    chain.unshift({ id: node.id, name: node.name });
    node = node.parentId == null ? null : byId.get(node.parentId);
  }
  return chain;
}

function descendantIds(folderId, folders) {
  const ids = [folderId];
  for (let i = 0; i < ids.length; i++) {
    for (const f of folders) if (f.parentId === ids[i] && !ids.includes(f.id)) ids.push(f.id);
  }
  return ids;
}

/**
 * Hard-deletes everything trashed longer than retentionDays (rows, bytes and their
 * share links). Run it on boot or from a daily timer; it never throws for a missing file.
 * -> {folders, files} counts removed.
 */
export async function purgeDriveTrash({ store, filesDir, retentionDays = DRIVE_LIMITS.retentionDays, now = () => new Date(), log = console } = {}) {
  const cutoff = now().getTime() - retentionDays * DAY;
  const expired = (row) => row.deletedAt && new Date(row.deletedAt).getTime() < cutoff;
  const { folders, files } = await store.tree();
  const folderIds = new Set(folders.filter(expired).flatMap((f) => descendantIds(f.id, folders)));
  const doomed = files.filter((f) => expired(f) || folderIds.has(f.folderId));
  await purgeFiles(store, filesDir, doomed, log);
  await sweepTempFiles(filesDir, now(), log);
  for (const id of [...folderIds].reverse()) {
    await store.removeSharesFor('folder', id);
    await store.removeFolder(id);
  }
  return { folders: folderIds.size, files: doomed.length };
}

// A doc save writes <stored>.<uuid>.tmp then renames it; a crash in between leaves the temp file. Drop ones over a day old.
async function sweepTempFiles(filesDir, at, log) {
  let names = [];
  try { names = await readdir(filesDir); } catch { return; }
  for (const name of names.filter((n) => n.endsWith('.tmp'))) {
    const full = path.join(filesDir, name);
    try {
      const st = await stat(full);
      if (at.getTime() - st.mtimeMs > DAY) await unlink(full);
    } catch (err) {
      if (err.code !== 'ENOENT') log?.warn?.('[drive] could not remove a stale temp file', err);
    }
  }
}

async function purgeFiles(store, filesDir, rows, log) {
  for (const row of rows) {
    try {
      await unlink(path.join(filesDir, path.basename(row.storedName)));
    } catch (err) {
      if (err.code !== 'ENOENT') log?.warn?.('[drive] could not delete file from disk', err);
    }
    await store.removeSharesFor('file', row.id);
    await store.removeFile(row.id);
  }
}

/**
 * Express router for <Drive>. Mount behind the app's sign-in; it parses its own JSON.
 * Options:
 *   store          memoryDriveStore | sqliteDriveStore | pgDriveStore (or your own, same methods)
 *   filesDir       where the bytes go (created on first upload); never serve it statically
 *   user           (req) -> who is acting, shown as "Added by" (req.user name/email by default;
 *                  AutoDealer passes (req) => req.admin?.username);
 *                  empty = 401
 *   maxBytes       per upload (50 MB)
 *   retentionDays  how long the trash keeps things (30), shown in the UI
 *   rootName       what the top of the tree is called ('My Drive')
 *   onError        (err, req) for 500s (console.error)
 */
export function driveRouter({
  store,
  filesDir,
  user = (req) => req.user?.name || req.user?.email || req.user?.username || null,
  maxBytes = DRIVE_LIMITS.maxBytes,
  retentionDays = DRIVE_LIMITS.retentionDays,
  rootName = 'My Drive',
  now = () => new Date(),
  onError = (err) => console.error('[drive]', err),
} = {}) {
  if (!store || typeof store.tree !== 'function') throw new Error('driveRouter needs a store (pgDriveStore, sqliteDriveStore or memoryDriveStore)');
  if (!filesDir) throw new Error('driveRouter needs filesDir');
  const dir = path.resolve(filesDir);
  const router = express.Router();
  const json = express.json({ limit: '100kb' });

  const pathLabel = (folderId, byId) => {
    const folder = folderId == null ? null : byId.get(folderId);
    if (!folder) return rootName;
    return [rootName, ...ancestorsOf(folder, byId).map((f) => f.name)].join(' / ');
  };
  const formatFolder = (row, byId) => ({
    id: row.id, name: row.name, parentId: row.parentId, createdBy: row.createdBy, createdAt: row.createdAt,
    deletedAt: row.deletedAt ?? null, path: pathLabel(row.parentId, byId),
  });
  const formatFile = (row, byId) => ({
    id: row.id, name: row.name, folderId: row.folderId, mimeType: row.mimeType, size: row.size,
    uploadedBy: row.uploadedBy, createdAt: row.createdAt, deletedAt: row.deletedAt ?? null,
    previewable: PREVIEWABLE.has(row.mimeType), doc: isDriveDoc(row.name), path: pathLabel(row.folderId, byId),
  });
  const formatShare = (s) => ({ id: s.id, token: s.token, type: s.type, itemId: s.itemId, createdBy: s.createdBy, createdAt: s.createdAt, expiresAt: s.expiresAt });
  const shareExpired = (s) => s.expiresAt && new Date(s.expiresAt).getTime() <= now().getTime();

  const load = async () => treeOf(await store.tree());
  const liveFolder = (byId, id, message = 'Folder not found') => {
    const f = byId.get(id);
    return f && isLive(f, byId) ? f : fail(404, message);
  };
  const liveFile = (tree, id) => {
    const f = tree.files.find((x) => x.id === id);
    return f && fileIsLive(f, tree.byId) ? f : fail(404, 'File not found');
  };
  const idParam = (req, what = 'item') => toId(req.params.id) || fail(400, `Invalid ${what}`);
  const has = (req, field) => Object.prototype.hasOwnProperty.call(req.body ?? {}, field);

  // Signed in or nothing: a drive mounted without requireAuth still refuses.
  router.use((req, res, next) => {
    const who = user(req);
    if (who == null || who === '') return res.status(401).json({ error: 'Sign in first' });
    req.driveUser = String(who);
    next();
  });

  const handle = (fn) => async (req, res) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { success: true });
    } catch (err) {
      // A failed upload may still be sending its body: close the connection instead of reading up to maxBytes.
      if (!req.complete && !res.headersSent) res.set('Connection', 'close');
      if (err instanceof DriveError) { if (!res.headersSent) res.status(err.status).json({ error: err.message }); return; }
      try { onError(err, req); } catch { /* a broken logger must not hang the request */ }
      if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Try again.' });
    }
  };

  // One call renders the view. With search, the whole live tree is matched by name.
  router.get('/', handle(async (req) => {
    const folderId = toId(req.query.folderId);
    if (folderId === undefined) fail(400, 'Invalid folder');
    const search = String(req.query.search || '').trim().toLowerCase();
    const { folders, files, byId } = await load();
    if (folderId !== null) liveFolder(byId, folderId);
    const liveFolders = folders.filter((f) => isLive(f, byId));
    const liveFiles = files.filter((f) => fileIsLive(f, byId));
    const inView = (parent) => (search ? true : parent === folderId);
    const matches = (name) => !search || name.toLowerCase().includes(search);
    return {
      folderId,
      searching: !!search,
      rootName,
      breadcrumb: folderId === null ? [] : ancestorsOf(byId.get(folderId), byId),
      folders: liveFolders.filter((f) => inView(f.parentId) && matches(f.name)).sort(byName).map((f) => formatFolder(f, byId)),
      files: liveFiles.filter((f) => inView(f.folderId) && matches(f.name)).sort(byName).map((f) => formatFile(f, byId)),
      usage: { fileCount: liveFiles.length, totalBytes: liveFiles.reduce((s, f) => s + f.size, 0), maxUploadBytes: maxBytes },
      trashCount: folders.filter((f) => f.deletedAt).length + files.filter((f) => f.deletedAt).length,
      retentionDays,
    };
  }));

  router.get('/folders', handle(async () => {
    const { folders, byId } = await load();
    return folders.filter((f) => isLive(f, byId))
      .map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, depth: ancestorsOf(f, byId).length - 1, path: ancestorsOf(f, byId).map((a) => a.name).join(' / ') }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }));

  router.post('/folders', json, handle(async (req, res) => {
    const { name, error } = cleanDriveName(req.body?.name);
    if (error) fail(400, error);
    const parentId = toId(req.body?.parentId);
    if (parentId === undefined) fail(400, 'Invalid parent folder');
    const { byId } = await load();
    if (parentId !== null) liveFolder(byId, parentId, 'Parent folder not found');
    const row = await store.addFolder({ name, parentId, createdBy: req.driveUser });
    res.status(201);
    return formatFolder(row, byId);
  }));

  router.put('/folders/:id', json, handle(async (req) => {
    const id = idParam(req, 'folder');
    const { folders, byId } = await load();
    const folder = liveFolder(byId, id);
    const patch = {};
    if (has(req, 'name')) {
      const c = cleanDriveName(req.body.name);
      if (c.error) fail(400, c.error);
      patch.name = c.name;
    }
    if (has(req, 'parentId')) {
      const parentId = toId(req.body.parentId);
      if (parentId === undefined) fail(400, 'Invalid destination folder');
      if (parentId !== null) {
        liveFolder(byId, parentId, 'Destination folder not found');
        if (descendantIds(id, folders).includes(parentId)) fail(400, "Can't move a folder into itself");
      }
      patch.parentId = parentId;
    }
    const row = await store.updateFolder(folder.id, patch);
    return formatFolder(row, byId);
  }));

  router.delete('/folders/:id', handle(async (req) => {
    const id = idParam(req, 'folder');
    const { byId } = await load();
    liveFolder(byId, id);
    await store.updateFolder(id, { deletedAt: now().toISOString() });
  }));

  // Raw body upload: no multipart parser needed, and the browser can still show progress.
  router.post('/files', handle(async (req, res) => {
    const folderId = toId(req.query.folderId);
    if (folderId === undefined) fail(400, 'Invalid folder');
    const { name, error } = cleanDriveName(req.query.name);
    if (error) fail(400, error);
    const declared = Number(req.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      res.set('Connection', 'close');
      fail(413, `That file is larger than the ${mb(maxBytes)} limit`);
    }
    const { byId } = await load();
    if (folderId !== null) liveFolder(byId, folderId);

    await mkdir(dir, { recursive: true });
    const storedName = `${randomUUID()}${safeExtension(name)}`;
    const absolute = path.join(dir, storedName);
    const discard = () => unlink(absolute).catch(() => {});
    const size = await new Promise((resolve, reject) => {
      let bytes = 0;
      let done = false;
      const out = createWriteStream(absolute);
      const stop = (err) => { if (done) return; done = true; req.unpipe(out); out.destroy(); discard().finally(() => reject(err)); };
      req.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > maxBytes) { res.set('Connection', 'close'); stop(new DriveError(413, `That file is larger than the ${mb(maxBytes)} limit`)); }
      });
      req.on('aborted', () => stop(new DriveError(400, 'Upload was interrupted')));
      req.on('error', stop);
      out.on('error', stop);
      out.on('finish', () => { if (!done) { done = true; resolve(bytes); } });
      req.pipe(out);
    });
    try {
      // The client sends Content-Type octet-stream (so an app-wide express.json() never
      // eats a .json upload) and the file's real type in X-File-Type.
      const mimeType = String(req.get('x-file-type') || req.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase().slice(0, 150) || 'application/octet-stream';
      const row = await store.addFile({ folderId, name, storedName, mimeType, size, uploadedBy: req.driveUser });
      res.status(201);
      return formatFile(row, byId);
    } catch (err) {
      await discard();
      throw err;
    }
  }));

  router.put('/files/:id', json, handle(async (req) => {
    const id = idParam(req, 'file');
    const tree = await load();
    liveFile(tree, id);
    const patch = {};
    if (has(req, 'name')) {
      const c = cleanDriveName(req.body.name);
      if (c.error) fail(400, c.error);
      patch.name = c.name;
    }
    if (has(req, 'folderId')) {
      const folderId = toId(req.body.folderId);
      if (folderId === undefined) fail(400, 'Invalid destination folder');
      if (folderId !== null) liveFolder(tree.byId, folderId, 'Destination folder not found');
      patch.folderId = folderId;
    }
    return formatFile(await store.updateFile(id, patch), tree.byId);
  }));

  router.delete('/files/:id', handle(async (req) => {
    const id = idParam(req, 'file');
    liveFile(await load(), id);
    await store.updateFile(id, { deletedAt: now().toISOString() });
  }));

  // Trashed files stay downloadable (check before restoring); a purged parent makes them gone.
  async function resolveFile(req) {
    const id = idParam(req, 'file');
    const { files, byId } = await load();
    const file = files.find((f) => f.id === id);
    if (!file || (file.folderId != null && !byId.has(file.folderId))) fail(404, 'File not found');
    const absolute = path.join(dir, path.basename(file.storedName));
    try { await stat(absolute); } catch { fail(410, "This file's contents are missing from the server"); }
    return { file, absolute };
  }
  // Relative to root: send's dotfiles rule then only looks below filesDir, so a filesDir
  // under ~/.config or a .claude/worktrees checkout still serves.
  const send = (res, file, headers) => new Promise((resolve, reject) => {
    res.sendFile(path.basename(file.storedName), { root: dir, headers }, (err) => (err ? reject(err) : resolve()));
  });

  // ---- Docs: a Markdown file read and saved as text --------------------------------
  // version = the stored bytes' mtime, so a save made from a stale copy (another tab)
  // is refused with 409 instead of silently overwriting. No schema change needed.
  // The text goes as the raw body (text/markdown) with the version in X-Doc-Version, so an app-wide
  // express.json() (100 KB by default) never sees it. A JSON {text, version} body still works.
  const docBody = express.text({ type: () => true, limit: DRIVE_LIMITS.docMaxBytes + 1024 });
  const docRaw = (req, res, next) => (req.is('application/json') && req.body && typeof req.body === 'object' ? next() : docBody(req, res, next));
  // One save per doc at a time, so two tabs can't both pass the version check before either renames.
  const docLocks = new Map();
  const withDocLock = async (id, fn) => {
    const prev = docLocks.get(id) || Promise.resolve();
    let release;
    const mine = new Promise((r) => { release = r; });
    const chain = prev.then(() => mine);
    docLocks.set(id, chain);
    await prev;
    try { return await fn(); } finally {
      release();
      if (docLocks.get(id) === chain) docLocks.delete(id);
    }
  };
  const versionOf = (st) => String(Math.round(st.mtimeMs * 1000));
  async function liveDoc(req) {
    const id = idParam(req, 'file');
    const tree = await load();
    const file = liveFile(tree, id);
    if (!isDriveDoc(file.name)) fail(415, 'Only .md files open as docs');
    const absolute = path.join(dir, path.basename(file.storedName));
    let st;
    try { st = await stat(absolute); } catch { fail(410, "This file's contents are missing from the server"); }
    return { file, absolute, st, byId: tree.byId };
  }

  router.get('/files/:id/text', handle(async (req) => {
    const { file, absolute, st, byId } = await liveDoc(req);
    if (st.size > DRIVE_LIMITS.docMaxBytes) fail(413, `Docs open up to ${mb(DRIVE_LIMITS.docMaxBytes)}; download this one instead`);
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(absolute)); } catch { fail(415, "This file isn't UTF-8 text"); }
    return { file: formatFile(file, byId), text: text.replace(/^\uFEFF/, ''), version: versionOf(st) };
  }));

  router.put('/files/:id/text', docRaw, handle(async (req) => {
    const raw = typeof req.body === 'string';
    const text = raw ? req.body : req.body?.text;
    if (typeof text !== 'string') fail(400, 'text is required');
    const version = raw ? req.get('x-doc-version') : req.body.version;
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length > DRIVE_LIMITS.docMaxBytes || bytes.length > maxBytes) fail(413, `Docs can be up to ${mb(Math.min(DRIVE_LIMITS.docMaxBytes, maxBytes))}`);
    return withDocLock(idParam(req, 'file'), () => saveDoc(req, bytes, version));
  }));

  async function saveDoc(req, bytes, version) {
    const { file, absolute, st, byId } = await liveDoc(req);
    if (version != null && version !== '' && String(version) !== versionOf(st)) fail(409, 'This doc was changed somewhere else. Reload to see the latest.');
    // Write beside it, then rename over: a crash mid-write never leaves half a doc.
    const temp = `${absolute}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, bytes);
      await rename(temp, absolute);
    } catch (err) {
      await unlink(temp).catch(() => {});
      throw err;
    }
    // A coarse clock (1 s on some file systems) could give the same version twice: always move it on.
    let after = await stat(absolute);
    if (versionOf(after) === versionOf(st)) {
      await utimes(absolute, after.atime, new Date(st.mtimeMs + 1000));
      after = await stat(absolute);
    }
    const row = await store.updateFile(file.id, { size: bytes.length });
    return { file: formatFile(row, byId), version: versionOf(after) };
  }

  router.get('/files/:id/download', handle(async (req, res) => {
    const { file } = await resolveFile(req);
    res.set('X-Content-Type-Options', 'nosniff');
    res.attachment(file.name);
    res.type('application/octet-stream');
    await send(res, file, { 'Content-Type': 'application/octet-stream' });
  }));

  router.get('/files/:id/preview', handle(async (req, res) => {
    const { file } = await resolveFile(req);
    if (!PREVIEWABLE.has(file.mimeType)) fail(415, "This file type can't be previewed");
    res.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      // Chrome's PDF viewer refuses a sandboxed document, so PDFs get the CSP without it.
      'Content-Security-Policy': file.mimeType === 'application/pdf'
        ? "default-src 'none'; img-src 'self'; object-src 'none'"
        : "default-src 'none'; img-src 'self'; object-src 'none'; sandbox",
    });
    await send(res, file, { 'Content-Type': file.mimeType });
  }));

  // Items trashed directly; a trashed folder's contents come back with it.
  router.get('/trash', handle(async () => {
    const { folders, files, byId } = await load();
    return {
      folders: folders.filter((f) => f.deletedAt).map((f) => formatFolder(f, byId)),
      files: files.filter((f) => f.deletedAt).map((f) => formatFile(f, byId)),
      retentionDays,
    };
  }));

  // Back where it was, or to the root when that parent is trashed or gone.
  router.post('/trash/:type/:id/restore', handle(async (req) => {
    const type = typeOf(req.params.type);
    const id = idParam(req);
    const { files, byId } = await load();
    const row = type === 'folder' ? byId.get(id) : files.find((f) => f.id === id);
    if (!row || !row.deletedAt) fail(404, 'Item not found in the trash');
    const parentId = type === 'folder' ? row.parentId : row.folderId;
    const parent = parentId == null ? null : byId.get(parentId);
    const restoredParent = parentId == null || (parent && isLive(parent, byId)) ? parentId : null;
    if (type === 'folder') await store.updateFolder(id, { deletedAt: null, parentId: restoredParent });
    else await store.updateFile(id, { deletedAt: null, folderId: restoredParent });
    return { success: true, movedToRoot: restoredParent !== parentId };
  }));

  router.delete('/trash/:type/:id', handle(async (req) => {
    const type = typeOf(req.params.type);
    const id = idParam(req);
    const { folders, files, byId } = await load();
    const row = type === 'folder' ? byId.get(id) : files.find((f) => f.id === id);
    if (!row || !row.deletedAt) fail(404, 'Item not found in the trash');
    if (type === 'folder') {
      const ids = descendantIds(id, folders);
      await purgeFiles(store, dir, files.filter((f) => ids.includes(f.folderId)), console);
      for (const fid of ids.reverse()) {
        await store.removeSharesFor('folder', fid);
        await store.removeFolder(fid);
      }
    } else {
      await purgeFiles(store, dir, [row], console);
    }
  }));

  // ---- Share links -------------------------------------------------------------------

  const liveItem = (tree, type, id) => (type === 'folder' ? liveFolder(tree.byId, id) : liveFile(tree, id));

  router.get('/shares', handle(async (req) => {
    const type = typeOf(req.query.type);
    const id = toId(req.query.id) || fail(400, 'Invalid item');
    const shares = await store.listShares({ type, itemId: id });
    return shares.filter((s) => !shareExpired(s)).map(formatShare);
  }));

  router.post('/shares', json, handle(async (req, res) => {
    const type = typeOf(req.body?.type);
    const id = toId(req.body?.id) || fail(400, 'Invalid item');
    liveItem(await load(), type, id);
    const days = req.body?.expiresInDays == null || req.body.expiresInDays === '' ? 0 : Number(req.body.expiresInDays);
    if (!Number.isFinite(days) || days < 0 || days > DRIVE_LIMITS.shareDaysMax) fail(400, `Pick an expiry of up to ${DRIVE_LIMITS.shareDaysMax} days`);
    const expiresAt = days ? new Date(now().getTime() + days * DAY).toISOString() : null;
    const row = await store.addShare({ token: randomBytes(24).toString('base64url'), type, itemId: id, createdBy: req.driveUser, expiresAt });
    res.status(201);
    return formatShare(row);
  }));

  router.delete('/shares/:id', handle(async (req) => {
    const id = idParam(req, 'link');
    const all = await store.listShares();
    if (!all.some((s) => s.id === id)) fail(404, 'That link is already gone');
    await store.removeShare(id);
  }));

  router.get('/shares/open/:token', handle(async (req) => {
    const token = String(req.params.token || '');
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) fail(404, 'This link was removed or never existed');
    const share = await store.getShare(token);
    if (!share) fail(404, 'This link was removed or never existed');
    if (shareExpired(share)) fail(410, `This link expired on ${new Date(share.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`);
    const tree = await load();
    const row = share.type === 'folder' ? tree.byId.get(share.itemId) : tree.files.find((f) => f.id === share.itemId);
    const live = row && (share.type === 'folder' ? isLive(row, tree.byId) : fileIsLive(row, tree.byId));
    if (!live) fail(410, `This ${share.type} was moved to the trash or deleted`);
    const folderId = share.type === 'folder' ? row.id : row.folderId;
    return {
      share: formatShare(share),
      type: share.type,
      item: share.type === 'folder' ? formatFolder(row, tree.byId) : formatFile(row, tree.byId),
      folderId,
      breadcrumb: folderId == null ? [] : ancestorsOf(tree.byId.get(folderId), tree.byId),
    };
  }));

  return router;
}
