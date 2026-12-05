/*
 * Stores for marketplaceRouter (./marketplace.js). The router does the rules; a store only reads and
 * writes rows. Every store returns rows in the database's own names, with numbers as numbers, times
 * as ISO strings and days as YYYY-MM-DD:
 *
 *   profile  {id, name, fb_user_id, fb_name, hidden, created_at}
 *   item     {id, title, price, category, item_condition, description, images [..], owner, status, notes, sold_at, created_at, updated_at}
 *   listing  {id, subject_type, subject_id, profile_id, relist_of, title, status, started_by, started_at, finished_at,
 *             posted_at, listing_url, listed_price, removed_at}
 *   event    {id, listing_id, kind, happened_at, old_price, new_price, created_by}
 *   stat     {id, listing_id, profile_id, fb_item_id, title, captured_at, clicks, saves, shares, messages, fb_status,
 *             fb_price, fb_original_price, fb_listed_on, renew_suggested, source, captured_by}
 *
 * Methods (all async): profiles() addProfile(row) updateProfile(id, patch) removeProfile(id)
 *   items() item(id) addItem(row) updateItem(id, patch) removeItem(id)
 *   listings() listing(id) addListing(row) updateListing(id, patch)
 *   events() addEvent(row)   stats() addStat(row)
 *
 * Tables default to marketplace_items, marketplace_listings, marketplace_listing_events,
 * marketplace_listing_stats (AutoDealer's names, so it switches without moving data) plus
 * marketplace_profiles (AutoDealer passes tables: {profiles: 'fb_profiles'}, its F-120 table). A listing names what it lists with one column per kind: `subjects` maps a
 * kind to its column ({item: 'item_id'} by default; AutoDealer adds {vehicle: 'vehicle_id'}).
 */

const IDENT = /^[a-z_][a-z0-9_]*$/i;

function configOf({ prefix = 'marketplace_', tables = {}, subjects = {} } = {}) {
  const t = {
    profiles: `${prefix}profiles`, items: `${prefix}items`, listings: `${prefix}listings`,
    events: `${prefix}listing_events`, stats: `${prefix}listing_stats`, ...tables,
  };
  const cols = { item: 'item_id', ...subjects };
  for (const name of [...Object.values(t), ...Object.values(cols), ...Object.keys(cols)]) {
    if (!IDENT.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  }
  return { t, cols };
}

const iso = (d) => (d == null ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString());
// pg reads a DATE as local midnight; read it back in local time so the day doesn't shift.
const day = (d) => {
  if (d == null) return null;
  if (d instanceof Date) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return String(d).slice(0, 10);
};
const num = (v) => (v == null ? null : Number(v));
const json = (s) => { if (Array.isArray(s)) return s; try { const v = s ? JSON.parse(s) : []; return Array.isArray(v) ? v : []; } catch { return []; } };

const shapeProfile = (r) => ({ id: Number(r.id), name: r.name, fb_user_id: r.fb_user_id ?? null, fb_name: r.fb_name ?? null, hidden: r.hidden === true || r.hidden === 1, created_at: iso(r.created_at) });
const shapeItem = (r) => ({
  id: Number(r.id), title: r.title, price: Number(r.price), category: r.category ?? null, item_condition: r.item_condition ?? null,
  description: r.description ?? null, images: json(r.images), owner: r.owner ?? null, status: r.status, notes: r.notes ?? null,
  sold_at: day(r.sold_at), created_at: iso(r.created_at), updated_at: iso(r.updated_at),
});
const shapeListing = (cols) => (r) => {
  let subjectType = null;
  let subjectId = null;
  for (const [kind, col] of Object.entries(cols)) if (r[col] != null) { subjectType = kind; subjectId = Number(r[col]); break; }
  return {
    id: Number(r.id), subject_type: subjectType, subject_id: subjectId, profile_id: num(r.profile_id), relist_of: num(r.relist_of),
    title: r.title ?? null, status: r.status, started_by: r.started_by ?? null, started_at: iso(r.started_at), finished_at: iso(r.finished_at),
    posted_at: iso(r.posted_at), listing_url: r.listing_url ?? null, listed_price: num(r.listed_price), removed_at: iso(r.removed_at),
  };
};
const shapeEvent = (r) => ({
  id: Number(r.id), listing_id: Number(r.listing_id), kind: r.kind, happened_at: iso(r.happened_at),
  old_price: num(r.old_price), new_price: num(r.new_price), created_by: r.created_by ?? null,
});
const shapeStat = (r) => ({
  id: Number(r.id), listing_id: num(r.listing_id), profile_id: num(r.profile_id), fb_item_id: r.fb_item_id ?? null, title: r.title ?? null,
  captured_at: iso(r.captured_at), clicks: num(r.clicks), saves: num(r.saves), shares: num(r.shares), messages: num(r.messages),
  fb_status: r.fb_status ?? null, fb_price: num(r.fb_price), fb_original_price: num(r.fb_original_price), fb_listed_on: day(r.fb_listed_on),
  renew_suggested: r.renew_suggested === true || r.renew_suggested === 1, source: r.source ?? 'manual', captured_by: r.captured_by ?? null,
});

const ITEM_FIELDS = ['title', 'price', 'category', 'item_condition', 'description', 'images', 'owner', 'status', 'notes', 'sold_at', 'updated_at'];
const LISTING_FIELDS = ['profile_id', 'title', 'status', 'finished_at', 'posted_at', 'listing_url', 'listed_price', 'removed_at'];
const PROFILE_FIELDS = ['name', 'fb_user_id', 'fb_name', 'hidden'];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

// ---- Memory -------------------------------------------------------------------------------

/** In-memory store, for tests, the demo and prototypes. */
export function memoryMarketplaceStore({ now = () => new Date() } = {}) {
  const db = { profiles: [], items: [], listings: [], events: [], stats: [], seq: 0 };
  const stamp = () => now().toISOString();
  const copy = (r) => (r ? JSON.parse(JSON.stringify(r)) : null);
  const find = (list, id) => list.find((r) => r.id === Number(id)) || null;
  const patchRow = (row, patch, keys) => { if (!row) return null; for (const k of keys) if (has(patch, k)) row[k] = patch[k] ?? null; return copy(row); };
  return {
    db,
    async profiles() { return db.profiles.map(copy); },
    async addProfile(row) { const r = { id: ++db.seq, name: row.name, fb_user_id: row.fb_user_id ?? null, fb_name: row.fb_name ?? null, hidden: !!row.hidden, created_at: stamp() }; db.profiles.push(r); return copy(r); },
    async updateProfile(id, patch) { return patchRow(find(db.profiles, id), patch, PROFILE_FIELDS); },
    async removeProfile(id) { db.profiles = db.profiles.filter((r) => r.id !== Number(id)); },

    async items() { return db.items.map(copy).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id); },
    async item(id) { return copy(find(db.items, id)); },
    async addItem(row) {
      const at = stamp();
      const r = {
        id: ++db.seq, title: row.title, price: Number(row.price), category: row.category ?? null, item_condition: row.item_condition ?? null,
        description: row.description ?? null, images: row.images ?? [], owner: row.owner ?? null, status: row.status ?? 'Available',
        notes: row.notes ?? null, sold_at: row.sold_at ?? null, created_at: row.created_at ?? at, updated_at: at,
      };
      db.items.push(r);
      return copy(r);
    },
    async updateItem(id, patch) { return patchRow(find(db.items, id), { ...patch, updated_at: stamp() }, ITEM_FIELDS); },
    async removeItem(id) { db.items = db.items.filter((r) => r.id !== Number(id)); },

    async listings() { return db.listings.map(copy).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || b.id - a.id); },
    async listing(id) { return copy(find(db.listings, id)); },
    async addListing(row) {
      const r = {
        id: ++db.seq, subject_type: row.subject_type ?? null, subject_id: row.subject_id ?? null, profile_id: row.profile_id ?? null,
        relist_of: row.relist_of ?? null, title: row.title ?? null, status: row.status ?? 'running', started_by: row.started_by ?? null,
        started_at: row.started_at ?? stamp(), finished_at: row.finished_at ?? null, posted_at: row.posted_at ?? null,
        listing_url: row.listing_url ?? null, listed_price: row.listed_price ?? null, removed_at: row.removed_at ?? null,
      };
      db.listings.push(r);
      return copy(r);
    },
    async updateListing(id, patch) { return patchRow(find(db.listings, id), patch, LISTING_FIELDS); },

    async events() { return db.events.map(copy).sort((a, b) => a.happened_at.localeCompare(b.happened_at) || a.id - b.id); },
    async addEvent(row) {
      const r = { id: ++db.seq, listing_id: row.listing_id, kind: row.kind, happened_at: row.happened_at ?? stamp(), old_price: row.old_price ?? null, new_price: row.new_price ?? null, created_by: row.created_by ?? null };
      db.events.push(r);
      return copy(r);
    },
    async stats() { return db.stats.map(copy).sort((a, b) => a.captured_at.localeCompare(b.captured_at) || a.id - b.id); },
    async addStat(row) {
      const r = { id: ++db.seq, ...statDefaults(row, stamp) };
      db.stats.push(r);
      return copy(r);
    },
  };
}

const statDefaults = (row, stamp) => ({
  listing_id: row.listing_id ?? null, profile_id: row.profile_id ?? null, fb_item_id: row.fb_item_id ?? null, title: row.title ?? null,
  captured_at: row.captured_at ?? stamp(), clicks: row.clicks ?? null, saves: row.saves ?? null, shares: row.shares ?? null,
  messages: row.messages ?? null, fb_status: row.fb_status ?? null, fb_price: row.fb_price ?? null, fb_original_price: row.fb_original_price ?? null,
  fb_listed_on: row.fb_listed_on ?? null, renew_suggested: row.renew_suggested === true, source: row.source || 'manual', captured_by: row.captured_by ?? null,
});

// ---- SQL (Postgres and SQLite share it) ----------------------------------------------------

function sqlStore(q, { t, cols }, { now, sqlite }) {
  const stamp = () => now().toISOString();
  const listingRow = shapeListing(cols);
  const val = (v) => (sqlite && typeof v === 'boolean' ? (v ? 1 : 0) : v instanceof Date ? v.toISOString() : v);
  const one = async (sql, params) => (await q(sql, params.map(val)))[0] || null;
  const insert = async (table, row) => {
    const keys = Object.keys(row);
    return one(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING *`, keys.map((k) => row[k]));
  };
  const update = async (table, id, patch, fields) => {
    const keys = fields.filter((k) => has(patch, k));
    if (!keys.length) return one(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    return one(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? RETURNING *`, [...keys.map((k) => patch[k] ?? null), id]);
  };
  const subjectCols = (kind, id) => {
    if (kind == null) return {};
    const col = cols[kind];
    if (!col) throw new Error(`No column for listings of kind "${kind}"`);
    return { [col]: id };
  };
  const itemValues = (row) => {
    const out = { ...row };
    if (has(out, 'images')) out.images = JSON.stringify(out.images ?? []);
    if (has(out, 'owner') && out.owner == null) delete out.owner; // let the column's default apply (AutoDealer: 'dealership')
    return out;
  };
  return {
    async profiles() { return (await q(`SELECT * FROM ${t.profiles} ORDER BY id`, [])).map(shapeProfile); },
    async addProfile(row) { return shapeProfile(await insert(t.profiles, { name: row.name, fb_user_id: row.fb_user_id ?? null, fb_name: row.fb_name ?? null, hidden: !!row.hidden, created_at: stamp() })); },
    async updateProfile(id, patch) { const r = await update(t.profiles, id, patch, PROFILE_FIELDS); return r ? shapeProfile(r) : null; },
    async removeProfile(id) { await q(`DELETE FROM ${t.profiles} WHERE id = ?`, [id]); },

    async items() { return (await q(`SELECT * FROM ${t.items} ORDER BY created_at DESC, id DESC`, [])).map(shapeItem); },
    async item(id) { const r = await one(`SELECT * FROM ${t.items} WHERE id = ?`, [id]); return r ? shapeItem(r) : null; },
    async addItem(row) {
      const at = stamp();
      const base = { title: row.title, price: row.price, category: row.category ?? null, item_condition: row.item_condition ?? null, description: row.description ?? null, images: row.images ?? [], owner: row.owner ?? null, status: row.status ?? 'Available', notes: row.notes ?? null, sold_at: row.sold_at ?? null, created_at: row.created_at ?? at, updated_at: at };
      return shapeItem(await insert(t.items, itemValues(base)));
    },
    async updateItem(id, patch) { const r = await update(t.items, id, itemValues({ ...patch, updated_at: stamp() }), ITEM_FIELDS); return r ? shapeItem(r) : null; },
    async removeItem(id) { await q(`DELETE FROM ${t.items} WHERE id = ?`, [id]); },

    async listings() { return (await q(`SELECT * FROM ${t.listings} ORDER BY started_at DESC, id DESC`, [])).map(listingRow); },
    async listing(id) { const r = await one(`SELECT * FROM ${t.listings} WHERE id = ?`, [id]); return r ? listingRow(r) : null; },
    async addListing(row) {
      const base = {
        ...subjectCols(row.subject_type, row.subject_id), profile_id: row.profile_id ?? null, relist_of: row.relist_of ?? null, title: row.title ?? null,
        status: row.status ?? 'running', started_by: row.started_by ?? null, started_at: row.started_at ?? stamp(), finished_at: row.finished_at ?? null,
        posted_at: row.posted_at ?? null, listing_url: row.listing_url ?? null, listed_price: row.listed_price ?? null, removed_at: row.removed_at ?? null,
      };
      return listingRow(await insert(t.listings, base));
    },
    async updateListing(id, patch) { const r = await update(t.listings, id, patch, LISTING_FIELDS); return r ? listingRow(r) : null; },

    async events() { return (await q(`SELECT * FROM ${t.events} ORDER BY happened_at, id`, [])).map(shapeEvent); },
    async addEvent(row) {
      return shapeEvent(await insert(t.events, { listing_id: row.listing_id, kind: row.kind, happened_at: row.happened_at ?? stamp(), old_price: row.old_price ?? null, new_price: row.new_price ?? null, created_by: row.created_by ?? null }));
    },
    async stats() { return (await q(`SELECT * FROM ${t.stats} ORDER BY captured_at, id`, [])).map(shapeStat); },
    async addStat(row) { return shapeStat(await insert(t.stats, statDefaults(row, stamp))); },
  };
}

/**
 * Idempotent Postgres SQL. Safe on AutoDealer's existing tables: it only adds what's missing
 * (profiles, the profile and relist columns, a column per extra kind).
 */
export function marketplaceSchemaSql(opts = {}) {
  const { t, cols } = configOf(opts);
  // Index names match AutoDealer's own (ix_marketplace_listings_vehicle, _item), so none is made twice.
  const kindCols = Object.entries(cols).map(([kind, c]) => `ALTER TABLE ${t.listings} ADD COLUMN IF NOT EXISTS ${c} INT NULL;\nCREATE INDEX IF NOT EXISTS ix_${t.listings}_${kind} ON ${t.listings} (${c}, started_at DESC);`).join('\n');
  return `
CREATE TABLE IF NOT EXISTS ${t.profiles} (
  id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  hidden BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ${t.profiles} ADD COLUMN IF NOT EXISTS fb_user_id VARCHAR(30) NULL;
ALTER TABLE ${t.profiles} ADD COLUMN IF NOT EXISTS fb_name VARCHAR(120) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_${t.profiles}_name ON ${t.profiles} (lower(name));
CREATE TABLE IF NOT EXISTS ${t.items} (
  id SERIAL PRIMARY KEY,
  title VARCHAR(150) NOT NULL,
  price DECIMAL(10,2) NOT NULL,
  category VARCHAR(80) NULL,
  item_condition VARCHAR(40) NULL,
  description TEXT NULL,
  images TEXT NULL,
  owner VARCHAR(20) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Available',
  notes TEXT NULL,
  sold_at DATE NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ${t.listings} (
  id SERIAL PRIMARY KEY,
  status VARCHAR(20) NOT NULL DEFAULT 'running',
  started_by VARCHAR(255) NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ NULL
);
ALTER TABLE ${t.listings} ADD COLUMN IF NOT EXISTS title VARCHAR(150) NULL;
ALTER TABLE ${t.listings} ADD COLUMN IF NOT EXISTS posted_at TIMESTAMPTZ NULL;
ALTER TABLE ${t.listings} ADD COLUMN IF NOT EXISTS listing_url VARCHAR(500) NULL;
ALTER TABLE ${t.listings} ADD COLUMN IF NOT EXISTS listed_price DECIMAL(10,2) NULL;
ALTER TABLE ${t.listings} ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ NULL;
ALTER TABLE ${t.listings} ADD COLUMN IF NOT EXISTS profile_id INT NULL;
ALTER TABLE ${t.listings} ADD COLUMN IF NOT EXISTS relist_of INT NULL;
${kindCols}
CREATE TABLE IF NOT EXISTS ${t.events} (
  id SERIAL PRIMARY KEY,
  listing_id INT NOT NULL,
  kind VARCHAR(20) NOT NULL,
  happened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  old_price DECIMAL(10,2) NULL,
  new_price DECIMAL(10,2) NULL,
  created_by VARCHAR(255) NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.events}_listing ON ${t.events} (listing_id, happened_at);
CREATE TABLE IF NOT EXISTS ${t.stats} (
  id SERIAL PRIMARY KEY,
  listing_id INT NULL,
  fb_item_id VARCHAR(40) NULL,
  title VARCHAR(150) NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  clicks INT NULL,
  saves INT NULL,
  shares INT NULL,
  messages INT NULL,
  fb_status VARCHAR(30) NULL,
  fb_price DECIMAL(10,2) NULL,
  fb_original_price DECIMAL(10,2) NULL,
  fb_listed_on DATE NULL,
  renew_suggested BOOLEAN NOT NULL DEFAULT false,
  source VARCHAR(10) NOT NULL DEFAULT 'manual',
  captured_by VARCHAR(255) NULL
);
ALTER TABLE ${t.stats} ADD COLUMN IF NOT EXISTS profile_id INT NULL;
CREATE INDEX IF NOT EXISTS ix_${t.stats}_listing ON ${t.stats} (listing_id, captured_at);`;
}

/** Postgres store on a pg Pool. Run marketplaceSchemaSql(opts) once at boot. */
export function pgMarketplaceStore(pool, { now = () => new Date(), ...opts } = {}) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pgMarketplaceStore needs a pg Pool');
  const cfg = configOf(opts);
  const q = async (sql, params) => {
    let n = 0;
    return (await pool.query(sql.replace(/\?/g, () => `$${++n}`), params)).rows;
  };
  return sqlStore(q, cfg, { now, sqlite: false });
}

export function marketplaceSqliteSchemaSql(opts = {}) {
  const { t, cols } = configOf(opts);
  const kindCols = Object.values(cols).map((c) => `  ${c} INTEGER NULL,`).join('\n');
  return `
CREATE TABLE IF NOT EXISTS ${t.profiles} (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, fb_user_id TEXT NULL, fb_name TEXT NULL, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_${t.profiles}_name ON ${t.profiles} (lower(name));
CREATE TABLE IF NOT EXISTS ${t.items} (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, price REAL NOT NULL, category TEXT NULL, item_condition TEXT NULL,
  description TEXT NULL, images TEXT NULL, owner TEXT NULL, status TEXT NOT NULL DEFAULT 'Available', notes TEXT NULL,
  sold_at TEXT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ${t.listings} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
${kindCols}
  profile_id INTEGER NULL, relist_of INTEGER NULL, title TEXT NULL, status TEXT NOT NULL DEFAULT 'running', started_by TEXT NULL,
  started_at TEXT NOT NULL, finished_at TEXT NULL, posted_at TEXT NULL, listing_url TEXT NULL, listed_price REAL NULL, removed_at TEXT NULL
);
CREATE TABLE IF NOT EXISTS ${t.events} (
  id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NOT NULL, kind TEXT NOT NULL, happened_at TEXT NOT NULL,
  old_price REAL NULL, new_price REAL NULL, created_by TEXT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.events}_listing ON ${t.events} (listing_id, happened_at);
CREATE TABLE IF NOT EXISTS ${t.stats} (
  id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NULL, profile_id INTEGER NULL, fb_item_id TEXT NULL, title TEXT NULL,
  captured_at TEXT NOT NULL, clicks INTEGER NULL, saves INTEGER NULL, shares INTEGER NULL, messages INTEGER NULL, fb_status TEXT NULL,
  fb_price REAL NULL, fb_original_price REAL NULL, fb_listed_on TEXT NULL, renew_suggested INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual', captured_by TEXT NULL
);
CREATE INDEX IF NOT EXISTS ix_${t.stats}_listing ON ${t.stats} (listing_id, captured_at);`;
}

/** SQLite store on a better-sqlite3 Database (creates its tables on first use). */
export function sqliteMarketplaceStore(db, { now = () => new Date(), ...opts } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('sqliteMarketplaceStore needs a better-sqlite3 Database');
  const cfg = configOf(opts);
  db.exec(marketplaceSqliteSchemaSql(opts));
  // A kind added after the table was made gets its column now.
  const have = new Set(db.prepare(`PRAGMA table_info(${cfg.t.listings})`).all().map((c) => c.name));
  for (const col of Object.values(cfg.cols)) if (!have.has(col)) db.exec(`ALTER TABLE ${cfg.t.listings} ADD COLUMN ${col} INTEGER NULL`);
  const q = async (sql, params) => {
    const st = db.prepare(sql);
    return st.reader ? st.all(...params) : (st.run(...params), []);
  };
  return sqlStore(q, cfg, { now, sqlite: true });
}
