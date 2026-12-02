/*
 * Stores for driveRouter (./drive.js). The router does all the tree math and the
 * rules; a store only reads and writes rows. Every store returns the same shapes:
 *
 *   folder  {id, name, parentId, createdBy, deletedAt, createdAt}
 *   file    {id, folderId, name, storedName, mimeType, size, uploadedBy, deletedAt, createdAt}
 *   share   {id, token, type 'file'|'folder', itemId, createdBy, createdAt, expiresAt}
 * Ids are integers (parentId / folderId null = the drive root); dates are ISO strings.
 *
 * Methods (all async):
 *   tree() -> {folders, files}               every row, trashed ones included
 *   addFolder({name, parentId, createdBy}) -> folder
 *   updateFolder(id, {name?, parentId?, deletedAt?}) -> folder
 *   removeFolder(id)
 *   addFile({folderId, name, storedName, mimeType, size, uploadedBy}) -> file
 *   updateFile(id, {name?, folderId?, deletedAt?, size?}) -> file
 *   removeFile(id)
 *   listShares({type?, itemId?}) -> [share]
 *   addShare({token, type, itemId, createdBy, expiresAt}) -> share
 *   getShare(token) -> share | null
 *   removeShare(id)
 *   removeSharesFor(type, itemId)
 *
 * Postgres table names default to drive_folders, drive_files and drive_shares, the
 * names AutoDealer's Files tab already uses, so it can switch without moving data.
 */

const iso = (d) => (d == null ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString());
const num = (v) => (v == null ? null : Number(v));
const pick = (patch, keys) => keys.filter((k) => Object.prototype.hasOwnProperty.call(patch || {}, k));

const IDENT = /^[a-z_][a-z0-9_]*$/i;
function tablesOf({ prefix = 'drive_', tables = {} } = {}) {
  const t = { folders: `${prefix}folders`, files: `${prefix}files`, shares: `${prefix}shares`, ...tables };
  for (const name of Object.values(t)) if (!IDENT.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return t;
}

const folderRow = (r) => ({
  id: Number(r.id), name: r.name, parentId: num(r.parent_id), createdBy: r.created_by ?? null,
  deletedAt: iso(r.deleted_at), createdAt: iso(r.created_at),
});
const fileRow = (r) => ({
  id: Number(r.id), folderId: num(r.folder_id), name: r.name, storedName: r.stored_name, mimeType: r.mime_type,
  size: Number(r.size_bytes), uploadedBy: r.uploaded_by ?? null, deletedAt: iso(r.deleted_at), createdAt: iso(r.created_at),
});
const shareRow = (r) => ({
  id: Number(r.id), token: r.token, type: r.item_type, itemId: Number(r.item_id), createdBy: r.created_by ?? null,
  createdAt: iso(r.created_at), expiresAt: iso(r.expires_at),
});

// Column names for the patchable fields, shared by the SQL stores.
const FOLDER_COLS = { name: 'name', parentId: 'parent_id', deletedAt: 'deleted_at' };
const FILE_COLS = { name: 'name', folderId: 'folder_id', deletedAt: 'deleted_at', size: 'size_bytes' };

// ---- Memory ------------------------------------------------------------------------

/** In-memory store, for tests, the demo and prototypes. `now` can be faked in tests. */
export function memoryDriveStore({ now = () => new Date() } = {}) {
  const db = { folders: [], files: [], shares: [], seq: 0 };
  const stamp = () => now().toISOString();
  const copy = (r) => (r ? { ...r } : r);
  const find = (list, id) => list.find((r) => r.id === Number(id));
  const patchRow = (row, patch, keys) => { for (const k of pick(patch, keys)) row[k] = patch[k] ?? null; return copy(row); };
  return {
    db,
    async tree() { return { folders: db.folders.map(copy), files: db.files.map(copy) }; },
    async addFolder({ name, parentId = null, createdBy = null }) {
      const row = { id: ++db.seq, name, parentId, createdBy, deletedAt: null, createdAt: stamp() };
      db.folders.push(row);
      return copy(row);
    },
    async updateFolder(id, patch) { const r = find(db.folders, id); return r ? patchRow(r, patch, Object.keys(FOLDER_COLS)) : null; },
    async removeFolder(id) { db.folders = db.folders.filter((r) => r.id !== Number(id)); },
    async addFile({ folderId = null, name, storedName, mimeType, size, uploadedBy = null }) {
      const row = { id: ++db.seq, folderId, name, storedName, mimeType, size: Number(size), uploadedBy, deletedAt: null, createdAt: stamp() };
      db.files.push(row);
      return copy(row);
    },
    async updateFile(id, patch) { const r = find(db.files, id); return r ? patchRow(r, patch, Object.keys(FILE_COLS)) : null; },
    async removeFile(id) { db.files = db.files.filter((r) => r.id !== Number(id)); },
    async listShares({ type, itemId } = {}) {
      return db.shares
        .filter((s) => (type == null || s.type === type) && (itemId == null || s.itemId === Number(itemId)))
        .map(copy);
    },
    async addShare({ token, type, itemId, createdBy = null, expiresAt = null }) {
      const row = { id: ++db.seq, token, type, itemId: Number(itemId), createdBy, createdAt: stamp(), expiresAt };
      db.shares.push(row);
      return copy(row);
    },
    async getShare(token) { return copy(db.shares.find((s) => s.token === token)) || null; },
    async removeShare(id) { db.shares = db.shares.filter((s) => s.id !== Number(id)); },
    async removeSharesFor(type, itemId) { db.shares = db.shares.filter((s) => !(s.type === type && s.itemId === Number(itemId))); },
  };
}

// ---- Postgres ----------------------------------------------------------------------

/**
 * Postgres SQL for the drive's tables (idempotent: run it on every boot).
 *   await pool.query(driveSchemaSql());
 */
export function driveSchemaSql(opts = {}) {
  const t = tablesOf(opts);
  return `
CREATE TABLE IF NOT EXISTS ${t.folders} (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  parent_id INT NULL REFERENCES ${t.folders}(id) ON DELETE CASCADE,
  created_by VARCHAR(255) NULL,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_${t.folders}_parent ON ${t.folders} (parent_id);
CREATE TABLE IF NOT EXISTS ${t.files} (
  id SERIAL PRIMARY KEY,
  folder_id INT NULL REFERENCES ${t.folders}(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  stored_name VARCHAR(80) NOT NULL UNIQUE,
  mime_type VARCHAR(150) NOT NULL,
  size_bytes BIGINT NOT NULL,
  uploaded_by VARCHAR(255) NULL,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_${t.files}_folder ON ${t.files} (folder_id);
CREATE TABLE IF NOT EXISTS ${t.shares} (
  id SERIAL PRIMARY KEY,
  token VARCHAR(64) NOT NULL UNIQUE,
  item_type VARCHAR(10) NOT NULL CHECK (item_type IN ('file', 'folder')),
  item_id INT NOT NULL,
  created_by VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.shares}_item ON ${t.shares} (item_type, item_id);`;
}

/**
 * Postgres store on a pg Pool. Run driveSchemaSql() first.
 * Options: {prefix 'drive_'} or {tables: {folders, files, shares}} for existing tables.
 */
export function pgDriveStore(pool, opts = {}) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pgDriveStore needs a pg Pool');
  const t = tablesOf(opts);
  const q = async (sql, args) => (await pool.query(sql, args)).rows;
  const update = async (table, cols, id, patch, shape) => {
    const keys = pick(patch, Object.keys(cols));
    if (!keys.length) { const [r] = await q(`SELECT * FROM ${table} WHERE id = $1`, [id]); return r ? shape(r) : null; }
    const sets = keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(', ');
    const [r] = await q(`UPDATE ${table} SET ${sets} WHERE id = $1 RETURNING *`, [id, ...keys.map((k) => patch[k] ?? null)]);
    return r ? shape(r) : null;
  };
  return {
    async tree() {
      const [folders, files] = await Promise.all([
        q(`SELECT * FROM ${t.folders} ORDER BY name ASC`),
        q(`SELECT * FROM ${t.files} ORDER BY name ASC`),
      ]);
      return { folders: folders.map(folderRow), files: files.map(fileRow) };
    },
    async addFolder({ name, parentId = null, createdBy = null }) {
      const [r] = await q(`INSERT INTO ${t.folders} (name, parent_id, created_by) VALUES ($1, $2, $3) RETURNING *`, [name, parentId, createdBy]);
      return folderRow(r);
    },
    updateFolder: (id, patch) => update(t.folders, FOLDER_COLS, id, patch, folderRow),
    async removeFolder(id) { await q(`DELETE FROM ${t.folders} WHERE id = $1`, [id]); },
    async addFile({ folderId = null, name, storedName, mimeType, size, uploadedBy = null }) {
      const [r] = await q(
        `INSERT INTO ${t.files} (folder_id, name, stored_name, mime_type, size_bytes, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [folderId, name, storedName, mimeType, size, uploadedBy],
      );
      return fileRow(r);
    },
    updateFile: (id, patch) => update(t.files, FILE_COLS, id, patch, fileRow),
    async removeFile(id) { await q(`DELETE FROM ${t.files} WHERE id = $1`, [id]); },
    async listShares({ type, itemId } = {}) {
      const rows = await q(`SELECT * FROM ${t.shares} ORDER BY id`);
      return rows.map(shareRow).filter((s) => (type == null || s.type === type) && (itemId == null || s.itemId === Number(itemId)));
    },
    async addShare({ token, type, itemId, createdBy = null, expiresAt = null }) {
      const [r] = await q(
        `INSERT INTO ${t.shares} (token, item_type, item_id, created_by, expires_at) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [token, type, itemId, createdBy, expiresAt],
      );
      return shareRow(r);
    },
    async getShare(token) { const [r] = await q(`SELECT * FROM ${t.shares} WHERE token = $1`, [token]); return r ? shareRow(r) : null; },
    async removeShare(id) { await q(`DELETE FROM ${t.shares} WHERE id = $1`, [id]); },
    async removeSharesFor(type, itemId) { await q(`DELETE FROM ${t.shares} WHERE item_type = $1 AND item_id = $2`, [type, itemId]); },
  };
}

// ---- SQLite (better-sqlite3) -------------------------------------------------------

/** SQLite SQL for the drive's tables (idempotent). sqliteDriveStore runs it for you. */
export function driveSqliteSchemaSql(opts = {}) {
  const t = tablesOf(opts);
  return `
CREATE TABLE IF NOT EXISTS ${t.folders} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  parent_id INTEGER NULL REFERENCES ${t.folders}(id) ON DELETE CASCADE,
  created_by TEXT NULL,
  deleted_at TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.folders}_parent ON ${t.folders} (parent_id);
CREATE TABLE IF NOT EXISTS ${t.files} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folder_id INTEGER NULL REFERENCES ${t.folders}(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by TEXT NULL,
  deleted_at TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.files}_folder ON ${t.files} (folder_id);
CREATE TABLE IF NOT EXISTS ${t.shares} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  item_type TEXT NOT NULL CHECK (item_type IN ('file', 'folder')),
  item_id INTEGER NOT NULL,
  created_by TEXT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.shares}_item ON ${t.shares} (item_type, item_id);`;
}

/** SQLite store on a better-sqlite3 Database (creates its tables on first use). */
export function sqliteDriveStore(db, { now = () => new Date(), ...opts } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('sqliteDriveStore needs a better-sqlite3 Database');
  const t = tablesOf(opts);
  db.exec(driveSqliteSchemaSql(opts));
  const stamp = () => now().toISOString();
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const update = (table, cols, id, patch, shape) => {
    const keys = pick(patch, Object.keys(cols));
    if (keys.length) run(`UPDATE ${table} SET ${keys.map((k) => `${cols[k]} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => patch[k] ?? null), id);
    const r = one(`SELECT * FROM ${table} WHERE id = ?`, id);
    return r ? shape(r) : null;
  };
  return {
    async tree() {
      return {
        folders: all(`SELECT * FROM ${t.folders} ORDER BY name COLLATE NOCASE`).map(folderRow),
        files: all(`SELECT * FROM ${t.files} ORDER BY name COLLATE NOCASE`).map(fileRow),
      };
    },
    async addFolder({ name, parentId = null, createdBy = null }) {
      const { lastInsertRowid } = run(`INSERT INTO ${t.folders} (name, parent_id, created_by, created_at) VALUES (?, ?, ?, ?)`, name, parentId, createdBy, stamp());
      return folderRow(one(`SELECT * FROM ${t.folders} WHERE id = ?`, lastInsertRowid));
    },
    async updateFolder(id, patch) { return update(t.folders, FOLDER_COLS, id, patch, folderRow); },
    async removeFolder(id) { run(`DELETE FROM ${t.folders} WHERE id = ?`, id); },
    async addFile({ folderId = null, name, storedName, mimeType, size, uploadedBy = null }) {
      const { lastInsertRowid } = run(
        `INSERT INTO ${t.files} (folder_id, name, stored_name, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        folderId, name, storedName, mimeType, size, uploadedBy, stamp(),
      );
      return fileRow(one(`SELECT * FROM ${t.files} WHERE id = ?`, lastInsertRowid));
    },
    async updateFile(id, patch) { return update(t.files, FILE_COLS, id, patch, fileRow); },
    async removeFile(id) { run(`DELETE FROM ${t.files} WHERE id = ?`, id); },
    async listShares({ type, itemId } = {}) {
      return all(`SELECT * FROM ${t.shares} ORDER BY id`).map(shareRow)
        .filter((s) => (type == null || s.type === type) && (itemId == null || s.itemId === Number(itemId)));
    },
    async addShare({ token, type, itemId, createdBy = null, expiresAt = null }) {
      const { lastInsertRowid } = run(
        `INSERT INTO ${t.shares} (token, item_type, item_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
        token, type, itemId, createdBy, stamp(), expiresAt,
      );
      return shareRow(one(`SELECT * FROM ${t.shares} WHERE id = ?`, lastInsertRowid));
    },
    async getShare(token) { const r = one(`SELECT * FROM ${t.shares} WHERE token = ?`, token); return r ? shareRow(r) : null; },
    async removeShare(id) { run(`DELETE FROM ${t.shares} WHERE id = ?`, id); },
    async removeSharesFor(type, itemId) { run(`DELETE FROM ${t.shares} WHERE item_type = ? AND item_id = ?`, type, itemId); },
  };
}
