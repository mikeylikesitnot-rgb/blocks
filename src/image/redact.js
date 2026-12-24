/* Finds private details in the words read off a picture and says where they are. Pure. Moved here from SnagIt (SNG-032)
   so every picture editor finds the same things. Input is { lines: [{ text, words: [{ t, x, y, w, h }] }] } in image
   pixels, top-left origin. */

/** @typedef {{ t: string, x: number, y: number, w: number, h: number, conf?: number }} OcrWord */
/** @typedef {{ lines: { text?: string, words: OcrWord[] }[] }} OcrResult */
export const PRIVATE_KINDS = ['Email', 'Phone', 'Card number', 'SSN', 'Routing number', 'Account number', 'VIN', 'Address', 'Name'];

export const luhn = (d) => {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = +d[d.length - 1 - i];
    if (i % 2) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
};
export const aba = (d) => d.length === 9 && (3 * (+d[0] + +d[3] + +d[6]) + 7 * (+d[1] + +d[4] + +d[7]) + (+d[2] + +d[5] + +d[8])) % 10 === 0;

const SUFFIX = 'St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Ct|Court|Way|Pl|Place|Pkwy|Parkway|Hwy|Highway|Cir|Circle|Ter|Terrace|Trl|Trail|Loop|Sq|Square';
const CITY_ST_ZIP = String.raw`[A-Z][A-Za-z.]*(?:\s[A-Z][A-Za-z.]*){0,3},?\s+[A-Z]{2}\s+\d{5}(?:-\d{4})?`;
const CITY_COMMA_ST_ZIP = String.raw`[A-Z][A-Za-z.]*(?: [A-Z][A-Za-z.]*){0,3}, [A-Z]{2} \d{5}(?:-\d{4})?`; // alone: the comma tells it from "Order ID 12345"
const NAME_LABELS = String.raw`(?:full\s+)?name|customer|client|buyer|seller|owner|driver|contact|applicant|co-?applicant|cardholder|account\s+holder|attn|bill\s+to|ship\s+to|sold\s+to|salesperson|employee|patient|tenant`;
const NAME = String.raw`[A-Z][a-zA-Z'’-]+\.?(?: +(?:[A-Z]\.|[A-Z][a-zA-Z'’-]+\.?)){0,3}`; // spaces only: a tab is the next cell

// Any-case version of a pattern's letters ("name" -> "[nN][aA]..."), leaving escapes like \s alone. The rest of the name rule
// must stay case-sensitive, and (?i:...) throws in Safari versions still in use.
const anyCase = (re) => re.replace(/\\.|[a-z]/g, (m) => (m.length > 1 ? m : `[${m}${m.toUpperCase()}]`));

// Each rule: kind, regex (global), and optionally which group holds the private part and a check on it.
const RULES = [
  { kind: 'Email', re: /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi },
  { kind: 'SSN', re: /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/g },
  { kind: 'Card number', re: /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g, ok: (m) => { const d = m.replace(/\D/g, ''); return d.length >= 13 && d.length <= 19 && luhn(d) && !/^(\d)\1+$/.test(d); } },
  { kind: 'Phone', re: /(?<![\d\w])(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?!\d)/g },
  { kind: 'Phone', re: /(?<![\d\w])\+?1?\d{10}(?!\d)/g, label: /\b(phone|tel|cell|mobile|fax|ph)\b/i },
  { kind: 'Routing number', re: /(?<!\d)\d{9}(?!\d)/g, ok: aba, label: /\b(routing|aba|rtn|transit)\b/i },
  { kind: 'Account number', re: /\b(?:acct|account|a\/c|member|policy|loan|iban)\.?(?:\s*(?:no|number|num|#))?\.?\s*[:#]?\s*((?=[\dX*•·\- ]*\d{3})[\dX*•·][\dX*•·\- ]{3,22}[\dX*•·])/gi, group: 1 },
  { kind: 'Account number', re: /(?<![\d\w.-])\d{10,17}(?![\d\w.-])/g, ok: (m) => !/^(\d)\1+$/.test(m) && !/^1[4-9]\d{8}(?:\d{3})?$/.test(m) }, // not Unix times
  { kind: 'VIN', re: /\b[A-HJ-NPR-Z0-9]{17}\b/gi, ok: (m) => /\d/.test(m) && /[A-Z]/i.test(m) && /\d{4,}$/.test(m) },
  { kind: 'Address', re: new RegExp(String.raw`\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Z0-9][\w'.-]*\s+){0,4}(?:${SUFFIX})\b\.?(?:,?\s+(?:Apt|Suite|Ste|Unit|#)\.?\s*[\w-]+)?(?:,?\s+${CITY_ST_ZIP})?`, 'g') },
  { kind: 'Address', re: new RegExp(String.raw`\bP\.?\s?O\.?\s+Box\s+\d+(?:,?\s+${CITY_ST_ZIP})?`, 'gi') },
  { kind: 'Address', re: new RegExp(String.raw`(?<![\w])${CITY_COMMA_ST_ZIP}`, 'g') },
  { kind: 'Address', re: /\b(?:address|addr|street)\.?\s*[:\-]?\s+(\S.{3,80})/gi, group: 1, ok: (m) => /\d/.test(m) }, // a value, not a table header
  { kind: 'Name', re: new RegExp(String.raw`\b(?:${anyCase(NAME_LABELS)})(?: *[:\-] *| {2,}|\t)(${NAME})`, 'g'), group: 1, ok: (m) => !/^(Name|Customer|Address|Email|Phone|Status|Date|Total|None|N\/A|Unknown)$/i.test(m) },
  { kind: 'Name', re: new RegExp(String.raw`\b(?:Dear|Hi|Hello)\s+(${NAME}),`, 'g'), group: 1 },
];

// Observations on the same visual row (a label on the left, its value on the right) become one line of text,
// joined by a tab, so "Customer" + "Dana R." reads as "Customer\tDana R.".
export function ocrRows(lines) {
  const items = lines.filter((l) => l.words && l.words.length).map((l) => {
    const xs = l.words.map((w) => w.x), ys = l.words.map((w) => w.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    const r = Math.max(...l.words.map((w) => w.x + w.w)), b = Math.max(...l.words.map((w) => w.y + w.h));
    return { ...l, x, y, r, b };
  }).sort((a, b) => a.y - b.y || a.x - b.x);
  const out = [];
  for (const it of items) {
    const mid = (it.y + it.b) / 2;
    const row = out.find((r) => mid > r.y && mid < r.b && Math.abs((r.b - r.y) - (it.b - it.y)) < Math.max(r.b - r.y, it.b - it.y));
    if (row) { row.parts.push(it); row.y = Math.min(row.y, it.y); row.b = Math.max(row.b, it.b); } else out.push({ y: it.y, b: it.b, parts: [it] });
  }
  return out.map((r) => {
    r.parts.sort((a, b) => a.x - b.x);
    let text = ''; const words = [];
    r.parts.forEach((p, i) => {
      if (i) text += '\t';
      p.words.forEach((w, j) => {
        if (j) text += ' ';
        words.push({ ...w, from: text.length, to: text.length + w.t.length });
        text += w.t;
      });
    });
    return { text, words };
  });
}

// The box covering characters [from, to) of a row: whole words, or the matching slice of a word the match only
// partly covers ("Email:dana@x.com" is often one OCR word).
function boxFor(row, from, to, pad) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const w of row.words) {
    if (w.to <= from || w.from >= to) continue;
    const n = Math.max(1, w.to - w.from);
    const a = Math.max(0, from - w.from) / n, b = Math.min(n, to - w.from) / n;
    x1 = Math.min(x1, w.x + w.w * a); x2 = Math.max(x2, w.x + w.w * b);
    y1 = Math.min(y1, w.y); y2 = Math.max(y2, w.y + w.h);
  }
  if (!isFinite(x1)) return null;
  const p = Math.round((y2 - y1) * pad);
  return { x: Math.floor(x1 - p), y: Math.floor(y1 - p), w: Math.ceil(x2 - x1 + 2 * p), h: Math.ceil(y2 - y1 + 2 * p) };
}

// Everything private found in the picture: [{ kind, text, box }], top to bottom. Overlapping finds on a row keep
// the first rule's (more specific) kind.
/** @param {OcrResult} ocr @param {{ pad?: number, kinds?: string[] }} options @returns {{ kind: string, text: string, box: { x: number, y: number, w: number, h: number } }[]} */
export function findPrivate(ocr, { pad = 0.15, kinds = PRIVATE_KINDS } = {}) {
  const found = [];
  for (const row of ocrRows((ocr && ocr.lines) || [])) {
    const taken = [];
    for (const rule of RULES) {
      if (!kinds.includes(rule.kind)) continue;
      if (rule.label && !rule.label.test(row.text)) continue;
      rule.re.lastIndex = 0;
      for (let m; (m = rule.re.exec(row.text));) {
        if (m[0] === '') { rule.re.lastIndex++; continue; }
        let text = rule.group ? m[rule.group] : m[0];
        if (!text) continue;
        let from = rule.group ? m.index + m[0].lastIndexOf(text) : m.index;
        const trimmed = text.replace(/[\s,;.:]+$/, ''); // trailing punctuation and spaces stay visible
        let to = from + trimmed.length; text = trimmed;
        if (rule.kind === 'Address' && rule.group) { const cut = text.indexOf('\t'); if (cut > 0) { text = text.slice(0, cut); to = from + cut; } }
        if (rule.ok && !rule.ok(text)) continue;
        if (taken.some(([a, b]) => from < b && to > a)) continue;
        const box = boxFor(row, from, to, pad);
        if (!box) continue;
        taken.push([from, to]);
        found.push({ kind: rule.kind, text, box });
      }
    }
  }
  return found.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

/** What a find shows in a list: only its last two characters, and nothing for names or short ones. @param {string} text @param {string} kind @returns {string} */
export const maskFind = (text, kind) => (kind === 'Name' || text.length < 8 ? '' : `••••${text.slice(-2)}`);
