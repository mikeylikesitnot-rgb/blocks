/* Exports built from a document's lines (typed or read by OCR): plain text,
   Word (.docx) and Excel (.xlsx). The Office files are written directly as the
   small zip of XML parts each format needs (fflate, already a peer), so no Office
   library is required. Input everywhere: pages = [{ lines: [{ text, x, y, size }] }]. */
import { strToU8, zipSync } from 'fflate';

const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  // XML 1.0 can't hold most control characters.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** Lines grouped into rows (same baseline, top to bottom), each row's cells left to right. */
export function rowsOf(lines) {
  const sorted = [...lines].sort((a, b) => b.y - a.y);
  const rows = [];
  for (const l of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(l.y - row.y) < Math.min(l.size, row.size) * 0.5) row.cells.push(l);
    else rows.push({ y: l.y, size: l.size, cells: [l] });
  }
  return rows.map((r) => ({ y: r.y, cells: r.cells.sort((a, b) => a.x - b.x).map((c) => c.text) }));
}

/** All the text, page by page (pages separated by a form feed). */
export function toText(pages) {
  return pages.map((p) => rowsOf(p.lines).map((r) => r.cells.join('\t')).join('\n')).join('\n\f\n');
}

/* ---------- Word ---------- */

const run = (t) => `<w:r><w:t xml:space="preserve">${xml(t)}</w:t></w:r>`;
const para = (t) => `<w:p>${t ? run(t) : ''}</w:p>`;
const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

function table(rows) {
  const cols = Math.max(...rows.map((r) => r.length));
  const width = Math.floor(9000 / cols);
  const grid = Array.from({ length: cols }, () => `<w:gridCol w:w="${width}"/>`).join('');
  const body = rows.map((r) => `<w:tr>${Array.from({ length: cols }, (_, i) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${para(r[i] || '')}</w:tc>`).join('')}</w:tr>`).join('');
  const border = (s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>${para('')}`;
}

/** A .docx: each row a paragraph, runs of 2+ rows with 2+ cells a table, a page break between pages. */
export function toDocx(pages) {
  const parts = [];
  pages.forEach((p, i) => {
    if (i > 0) parts.push(pageBreak);
    const rows = rowsOf(p.lines);
    for (let r = 0; r < rows.length;) {
      if (rows[r].cells.length > 1 && rows[r + 1]?.cells.length > 1) {
        const run2 = [];
        while (r < rows.length && rows[r].cells.length > 1) { run2.push(rows[r].cells); r += 1; }
        parts.push(table(run2));
      } else {
        parts.push(para(rows[r].cells.join('    ')));
        r += 1;
      }
    }
  });
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${parts.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(doc),
  });
}

/* ---------- Excel ---------- */

/** Column letters: 0 -> A, 25 -> Z, 26 -> AA. */
export function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * What a cell holds: a number ("$27,450.00", "(150)", "12%"), a date ("03/14/2023"
 * as an Excel serial day), or text. VINs, ZIP codes with leading zeros and long digit
 * runs stay text so nothing is lost.
 */
export function cellValue(raw) {
  const t = String(raw).trim();
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
  if (d) {
    const yy = Number(d[3]);
    const year = d[3].length === 2 ? (yy < 50 ? 2000 + yy : 1900 + yy) : yy; // "85" is 1985, "23" is 2023
    const ms = Date.UTC(year, Number(d[1]) - 1, Number(d[2]));
    const back = new Date(ms);
    if (back.getUTCMonth() === Number(d[1]) - 1 && back.getUTCDate() === Number(d[2])) {
      return { type: 'date', value: ms / 86400000 + 25569 };
    }
  }
  const num = /^(-)?\(?(-)?\$?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\)?(%)?$/.exec(t);
  // Plain runs of 12+ digits are account or invoice numbers: Excel would show them as 1.23457E+14.
  const longId = /^\d{12,}$/.test(t);
  if (num && !longId && !/^0\d/.test(num[3]) && num[3].replace(/[,.]/g, '').length <= 15) {
    let v = Number(num[3].replace(/,/g, ''));
    if (num[1] || num[2] || /^\(.*\)$/.test(t)) v = -v;
    if (num[4]) v /= 100;
    return { type: 'number', value: v, percent: !!num[4], decimals: num[3].includes('.'), money: t.includes('$') };
  }
  return { type: 'text', value: t };
}

function sheetXml(rows) {
  const body = rows.map((cells, r) => `<row r="${r + 1}">${cells.map((raw, c) => {
    const ref = `${colName(c)}${r + 1}`;
    const v = cellValue(raw);
    if (v.type === 'number') return `<c r="${ref}"${v.percent ? (v.decimals ? ' s="4"' : ' s="2"') : v.money ? ' s="3"' : ''}><v>${v.value}</v></c>`;
    if (v.type === 'date') return `<c r="${ref}" s="1"><v>${v.value}</v></c>`;
    return v.value ? `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(v.value)}</t></is></c>` : '';
  }).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

/** A .xlsx: one sheet per page ("Page 1"...), each row's cells in columns. */
export function toXlsx(pages) {
  const files = {};
  const sheets = pages.map((p, i) => ({ name: `Page ${i + 1}`, rows: rowsOf(p.lines).map((r) => r.cells) }));
  if (!sheets.length) sheets.push({ name: 'Page 1', rows: [] });
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s.rows)); });
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  files['_rels/.rels'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  files['xl/styles.xml'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  return zipSync(files);
}
