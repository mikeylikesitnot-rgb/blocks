/*
 * Internal: one set of store queries for Postgres and SQLite. A store is written once with $1, $2, …
 * and SQL both databases take, over a runner: (sql, params) -> rows.
 */
const IDENT = /^[a-z_][a-z0-9_]*$/i;
export const ident = (name) => {
  if (!IDENT.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return name;
};

/** Runner on a pg Pool. */
export const pgRunner = (pool) => async (sql, params = []) => (await pool.query(sql, params)).rows;

const forSqlite = (v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v);

/** Runner on a better-sqlite3 Database. */
export const sqliteRunner = (db) => async (sql, params = []) => {
  const values = [];
  const text = sql.replace(/\$(\d+)/g, (_, n) => { values.push(forSqlite(params[n - 1])); return '?'; });
  const st = db.prepare(text);
  if (st.reader) return st.all(...values);
  st.run(...values);
  return [];
};
