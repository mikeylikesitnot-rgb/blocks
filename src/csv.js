/*
 * CSV files made and read in the browser or on the server (BLK-103), from AutoDealer's csv.js and TuroApp's csv-parser.js.
 *   downloadCsv('leads.csv', rows, [{ key: 'name', label: 'Name' }, { key: 'vin', label: 'VIN', text: true },
 *                                   { label: 'Total', value: (r) => r.price - r.down }]);
 */

// A spreadsheet runs a cell that starts with one of these as a formula.
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** One cell. Text that would run as a formula gets a ' in front; numbers, negative ones too, stay numbers. */
function cell(value) {
  let s = value == null ? '' : value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A cell kept exactly as typed (a VIN of digits, a stock number with a leading zero): ="0042", which can only ever be that text. */
function textCell(value) {
  const s = value == null ? '' : String(value);
  if (s === '') return '';
  // A line break inside ="…" breaks the row in Excel.
  const formula = `="${s.replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`;
  return `"${formula.replace(/"/g, '""')}"`;
}

/**
 * Rows to CSV text. cols: [{ key, label, value?: (row) => any, text? }], the shape DataTable takes; `value` beats `key`,
 * `text` keeps the cell as typed. DataTable's `render` is not used: it draws, a file needs the figure.
 */
export function toCsv(rows, cols) {
  const read = (c, row) => (c.value ? c.value(row) : row[c.key]);
  const lines = [cols.map((c) => cell(c.label ?? c.key)).join(',')];
  for (const row of rows) lines.push(cols.map((c) => (c.text ? textCell : cell)(read(c, row))).join(','));
  return `${lines.join('\r\n')}\r\n`; // CRLF, as Excel expects
}

/** Saves rows as a file. The mark at the start makes Excel read accents and dashes right. */
export function downloadCsv(name, rows, cols) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', toCsv(rows, cols)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = /\.csv$/i.test(name) ? name : `${name}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * CSV text to rows. Quoted cells may hold commas, quotes and line breaks; empty lines are skipped.
 * header: true (default) gives objects keyed by the first line; false gives arrays.
 * @param {string} text
 * @param {{header?: boolean, separator?: string}} [options]
 * @returns {any[]}
 */
export function parseCsv(text, { header = true, separator = ',' } = {}) {
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = []; let field = ''; let quoted = false; let any = false;
  const endRow = () => {
    row.push(field);
    if (any || row.length > 1) rows.push(row);
    row = []; field = ''; any = false;
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
    } else if (ch === '"' && field.trim() === '') { quoted = true; any = true; field = ''; } else if (ch === separator) { row.push(field); field = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      endRow();
    } else { field += ch; any = any || ch.trim() !== ''; }
  }
  if (field !== '' || row.length || any) endRow();
  if (!header) return rows;
  const [names = [], ...rest] = rows;
  const keys = names.map((n) => n.trim());
  return rest.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ''])));
}
