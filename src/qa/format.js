/* Lays out a post when it is shown (QaBoard formatPosts). People and AIs type lists, steps and labels as
   plain lines, which are stored as one <p> with <br>s. This turns those lines into real lists and headings.
   It runs on nodes cleanRichNodes already cleaned, and only moves them or wraps them in fixed tags, so it
   can't let anything new in. The saved post never changes: Edit still opens what was written. */

const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*(\d{1,3})[.)]\s+/;
const HASHES = /^\s*#{2,6}\s+(?=\S)/; // one # is as likely a shell comment
// Never inside a word or path: src/**/*.ts and 2**10 keep their stars.
const BOLD = /(?<![\w*/])\*\*(?=[^\s*])[^\n]*?[^\s*]\*\*(?![\w*/])/g;
const LABEL = /^\s*(\p{Lu}[^:.!?\n]{0,31}:)(?=\s+\S)/u;
const SHORT_ANSWER = /^\s*short answer:/i;

// A preview is cut at a length, which can leave a bold phrase without its closing marks.
const CUT_BOLD = /(?<![\w*/])\*\*(?=[^\s*][^*]*…$)/;
/** Plain text without its ** marks, for a one-line preview. */
export const dropBoldMarks = (text) => String(text ?? '').replace(BOLD, (m) => m.slice(2, -2)).replace(CUT_BOLD, '');

const words = (s) => s.split(/\s+/).filter(Boolean).length;
const textOf = (nodes) => nodes.map((n) => n.textContent).join('');
const make = (tag, nodes = []) => { const el = document.createElement(tag); el.append(...nodes); return el; };
const isList = (el) => el.localName === 'ul' || el.localName === 'ol';

/** The child that starts at `at` in the container's text, splitting a text node when it falls inside one. */
function childAt(node, at) {
  let left = at;
  for (const n of Array.from(node.childNodes)) {
    if (left === 0) return n;
    const size = n.nodeType === 3 ? n.data.length : 1;
    if (left < size) return n.splitText(left);
    left -= size;
  }
  return null;
}

/** **bold** typed as text, outside code; it may hold inline code or a link. */
function boldMarks(node) {
  for (const n of Array.from(node.children)) if (!['code', 'pre', 'strong'].includes(n.localName)) boldMarks(n);
  for (let from = 0; ;) {
    // One character per element, so places in the string are places among the children. A <br> ends a line.
    const text = Array.from(node.childNodes, (n) => (n.nodeType === 3 ? n.data : n.localName === 'br' ? '\n' : '\uFFFC')).join('');
    BOLD.lastIndex = from;
    const m = BOLD.exec(text);
    if (!m) return;
    const start = childAt(node, m.index);
    const after = childAt(node, m.index + m[0].length);
    const strong = make('strong');
    node.insertBefore(strong, start);
    while (strong.nextSibling !== after) strong.append(strong.nextSibling);
    strong.firstChild.data = strong.firstChild.data.slice(2);
    strong.lastChild.data = strong.lastChild.data.slice(0, -2);
    from = m.index + 1;
  }
}

/** Cuts a marker off the front of a line; null when the line doesn't start with one. */
function cut(nodes, re) {
  const first = nodes[0];
  const m = first?.nodeType === 3 ? re.exec(first.data) : null;
  if (m) first.data = first.data.slice(m[0].length);
  return m;
}

/** "Part number: ask the dealer" gets a bold "Part number:". */
function boldLabel(nodes) {
  const first = nodes[0];
  const m = first?.nodeType === 3 ? LABEL.exec(first.data) : null;
  if (!m || words(m[1]) > 4) return nodes;
  first.data = first.data.slice(m[0].length);
  return [make('strong', [m[1]]), ...nodes];
}

/** The post as a flat run: lines of its paragraphs, and every other block as it is. */
function flatten(frag) {
  const items = [];
  Array.from(frag.childNodes).forEach((el, para) => {
    if (el.nodeType === 3 && !el.data.trim()) return;
    if (el.nodeType === 1 && el.localName !== 'p') { items.push({ el }); return; }
    let nodes = [];
    let first = true;
    const end = () => {
      if (textOf(nodes).trim()) { items.push({ nodes, para, first, marked: nodes[0].nodeType === 3 && (BULLET.test(nodes[0].data) || NUMBER.test(nodes[0].data)) }); first = false; }
      nodes = [];
    };
    for (const n of el.nodeType === 3 ? [el] : Array.from(el.childNodes)) {
      if (n.localName === 'br') end(); else nodes.push(n);
    }
    end();
  });
  return items;
}

/** Whether a line is a heading: "Safety:" over a list, or a line that is all bold. */
function isHeading(item, prev, next) {
  if (item.marked || !next) return false;
  const text = textOf(item.nodes).trim();
  const alone = item.first && next.para !== item.para;
  const solid = item.nodes.filter((n) => n.textContent.trim());
  if (alone && solid.length === 1 && solid[0].localName === 'strong' && text.length <= 60) return true;
  if (!text.endsWith(':') || text.length > 60 || /[.!?;]\s/.test(text)) return false;
  const overList = next.el ? isList(next.el) : next.marked;
  // Mid-paragraph, "…these steps:" is the end of a sentence; "Steps:" over a list is a heading.
  if (!item.first && !prev?.marked && !(overList && words(text) <= 4 && /^\p{Lu}/u.test(text))) return false;
  return overList ? words(text) <= 8 : Boolean(alone && next.nodes && words(text) <= 4);
}

/** The heading itself, keeping its links and code, without the closing colon. */
function headingFrom(nodes) {
  const h = make('h3', nodes);
  let end = h;
  while (end.lastChild) end = end.lastChild;
  if (end.nodeType === 3) end.data = end.data.replace(/:\s*$/, '');
  const only = h.children.length === 1 && h.firstElementChild;
  if (only && only.localName === 'strong' && h.textContent.trim() === only.textContent.trim()) only.replaceWith(...only.childNodes);
  return h;
}

/** Cleaned post nodes, laid out: headings, bullets, numbered steps, bold, and a "Short answer:" that stands out. */
export function formatPostNodes(frag) {
  boldMarks(frag);
  const items = flatten(frag);
  const out = document.createDocumentFragment();
  let list = null; // the open ul or ol
  let li = null; // its last item
  let last = 0; // its last number
  let indent = 0; // how far its bullets are indented
  let p = null; // the open paragraph
  let para = null; // which paragraph the last line came from
  const close = () => { list = null; li = null; p = null; };

  items.forEach((item, i) => {
    if (item.el) { close(); para = null; out.append(item.el); return; }
    const { nodes } = item;
    const same = item.para === para;
    const heading = isHeading(item, items[i - 1], items[i + 1]);
    para = item.para;

    if (heading) { close(); out.append(headingFrom(nodes)); return; }
    if (cut(nodes, HASHES)) { close(); out.append(headingFrom(nodes)); return; }

    // A sentence that wraps onto "100. That is fine" isn't a list.
    const wrapped = same && p && Number(NUMBER.exec(nodes[0].data ?? '')?.[1]) > 1;
    const num = wrapped ? null : cut(nodes, NUMBER);
    if (num) {
      const n = Number(num[1]);
      const goesOn = list?.localName === 'ol' && (n === last + 1 || (same && n === 1 && last === 1));
      if (!goesOn) {
        close();
        list = make('ol');
        if (n !== 1) list.start = n;
        out.append(list);
      }
      last = n;
      li = make('li', boldLabel(nodes));
      list.append(li);
      p = null;
      return;
    }
    const bullet = cut(nodes, BULLET);
    if (bullet) {
      const deep = /^\s*/.exec(bullet[0])[0].length;
      const item2 = make('li', boldLabel(nodes));
      if (list && same && (list.localName === 'ol' || deep >= indent + 2)) { // bullets under a step, or indented under a bullet
        if (li.lastElementChild?.localName !== 'ul') li.append(make('ul'));
        li.lastElementChild.append(item2);
      } else {
        if (list?.localName !== 'ul') { close(); list = make('ul'); out.append(list); }
        list.append(item2);
        indent = deep;
        li = item2;
      }
      p = null;
      return;
    }
    if (li && same) { // a line under an item: its second line, or the answer to a numbered question
      const into = li.lastElementChild?.localName === 'ul' ? li.lastElementChild.lastElementChild : li;
      into.append(make('br'), ...nodes);
      return;
    }
    if (p && same) { p.append(make('br'), ...boldLabel(nodes)); return; }
    close();
    p = make('p', boldLabel(nodes));
    out.append(p);
  });

  const lead = out.firstElementChild;
  if (lead?.localName === 'p' && SHORT_ANSWER.test(lead.textContent)) lead.className = 'mk-qa-lead';
  return out;
}
