/* Pictures in a Markdown note (@mn/blocks/editor/markdown): paste, drop or pick one and it sits between the
   paragraphs. The note keeps only a short reference, `![name|480](#pic-<id>)`; the app stores the picture itself and
   hands it back by id, so nothing in a note can load a picture from elsewhere. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import { filesFromPaste, isImage } from '../Attachments.jsx';
import { cx } from '../cx.js';
import { MenuButton } from '../MenuButton.jsx';

export const PICTURE_SIZES = Object.freeze({ small: 240, medium: 480 });
const TOP = 1; // a top-level list, as Tiptap counts; further in it writes the stand-in itself
const MIN = 80, MAX = 4000;
// Bounded and without brackets in the name, so no text can make it slow.
const REF = /!\[([^[\]\\\n|]{0,200})(?:\|(\d{1,4}|full))?\]\(#pic-([\w-]{1,64})\)/;
// A numbered list leaves a space or so before each line under its first, which would grow with every save: it goes, before
// the picture and before words under it, but not before another list, whose depth it is.
const AT_START = new RegExp(`^ {0,3}${REF.source}(?:[ \\t]*(?:\\n\\s{0,20}\\n {1,3}(?![-*+>#\\s]|\\d{1,9}[.)]|[a-z]{1,5}[.)])|\\n|$))?`, 'i');

const cleanName = (name) => String(name || '').replace(/[[\]\\|\s]+/g, ' ').trim().slice(0, 200);
const cleanWidth = (w) => (w === 'full' ? 'full' : Number(w) > 0 ? Math.max(MIN, Math.min(MAX, Math.round(Number(w)))) : null);
/** How wide a picture shows: never past its column. */
export const pictureStyle = (width) => ({ width: width === 'full' ? '100%' : width ? `${width}px` : undefined, maxWidth: '100%' });
/** The Markdown for one picture. */
export const pictureMarkdown = ({ id, name, width }) => `![${cleanName(name)}${width ? `|${width}` : ''}](#pic-${id})`;

/* What a picture in a list item needs above it to be read back. A blank line, or a numbered item takes the reference for
   more of its own sentence. Under an item with no words, a stand-in for them, or the picture leaves the list. */
function inList({ level = 1, parentType, previousNode } = {}) {
  if (parentType !== 'listItem' && parentType !== 'taskItem') return '';
  const bare = parentType === 'listItem' && level <= TOP && previousNode?.type === 'paragraph' && !previousNode.content?.length;
  return bare ? '&nbsp;\n\n' : '\n';
}

function PictureView({ editor, extension, node, selected, updateAttributes, deleteNode }) {
  const { id, name, width } = node.attrs;
  const { load } = extension.options.host;
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(null);
  const [turn, setTurn] = useState(0);
  const [drag, setDrag] = useState(null); // the width while a corner is being dragged
  const box = useRef(null);
  useEffect(() => {
    let on = true;
    setFailed(null);
    Promise.resolve().then(() => load(id)).then((url) => { if (on) setSrc(url); }, (e) => { if (on) setFailed(e?.message || 'Couldn’t load this picture.'); });
    return () => { on = false; };
  }, [id, load, turn]);

  const resize = useCallback((e) => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    const grip = e.currentTarget, from = e.clientX, start = box.current.getBoundingClientRect().width;
    const column = box.current.parentElement.getBoundingClientRect().width || start;
    let now = null;
    grip.setPointerCapture?.(e.pointerId);
    const move = (m) => { const w = start + m.clientX - from; now = w >= column - 4 ? 'full' : Math.max(MIN, Math.round(w)); setDrag(now); };
    const end = (m) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      setDrag(null);
      if (now && m.type === 'pointerup') updateAttributes({ width: now });
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }, [updateAttributes]);

  const size = (label, value) => ({ label, radio: true, checked: width === value, onClick: () => updateAttributes({ width: value }) });
  return (
    <NodeViewWrapper className={cx('mk-rte-pic', selected && 'mk-rte-pic-on')} data-pic={id}>
      <span ref={box} className="mk-rte-pic-box" style={pictureStyle(drag ?? width)}>
        {failed ? (
          <span className="mk-rte-pic-gap" role="alert">{failed} <button type="button" className="mk-btn mk-btn-ghost mk-btn-sm" onClick={() => setTurn((t) => t + 1)}>Try again</button></span>
        ) : src ? <img src={src} alt={name || 'Picture'} draggable={false} onError={() => setFailed('This picture can’t be shown here yet.')} />
          : <span className="mk-rte-pic-gap" role="status">Loading picture…</span>}
        {editor.isEditable && <>
          <span className="mk-rte-pic-menu">
            <MenuButton label="⋯" caret={false} ariaLabel="Picture options" items={[
              size('Small', PICTURE_SIZES.small), size('Medium', PICTURE_SIZES.medium), size('Full width', 'full'), size('Original size', null),
              'sep', { label: 'Remove', danger: true, onClick: deleteNode },
            ]} />
          </span>
          {src && !failed && <span className="mk-rte-pic-grip" aria-hidden="true" onPointerDown={resize} />}
        </>}
      </span>
    </NodeViewWrapper>
  );
}

/** Put pictures between the paragraphs at `at` (default: the caret), and the caret in the line after them. */
function place(state, tr, pictures, at) {
  const type = state.schema.nodes.picture;
  const nodes = pictures.map((p) => type.create(p));
  if (at === undefined && !(tr.selection instanceof NodeSelection)) tr.deleteSelection();
  const $at = at === undefined ? (tr.selection instanceof NodeSelection ? tr.selection.$to : tr.selection.$from) : tr.doc.resolve(Math.min(at, tr.doc.content.size));
  let pos = $at.pos;
  if ($at.parent.isTextblock) {
    const { parent } = $at, code = parent.type.spec.code;
    const outer = $at.node(-1), index = $at.index(-1), fits = (i, j = i) => outer.canReplaceWith(i, j, type);
    if (!parent.content.size && !code && fits(index, index + 1)) {
      pos = $at.before();
      tr.delete(pos, $at.after());
    } else if (code || $at.parentOffset === parent.content.size || !parent.content.size) pos = $at.after();
    else if ($at.parentOffset === 0 && fits(index)) pos = $at.before();
    else if ($at.parentOffset === 0) pos = $at.after();
    else { tr.split($at.pos); pos = $at.pos + 1; }
  }
  // A bullet with no words before its picture can't be read back as a bullet: a mark that shows as nothing.
  if ($at.parent.isTextblock && !$at.parent.content.size && $at.node(-1).type.name === 'listItem' && $at.node(-2).type.name === 'bulletList' && pos === $at.after()) { tr.insertText('\u200b', $at.pos); pos += 1; }
  // Somewhere a picture can't stand (nothing in the kit's own schema): the end of the note.
  const $pos = tr.doc.resolve(pos);
  if (!$pos.parent.canReplaceWith($pos.index(), $pos.index(), type)) pos = tr.doc.content.size;
  tr.insert(pos, nodes);
  const after = pos + nodes.reduce((n, x) => n + x.nodeSize, 0);
  if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, state.schema.nodes.paragraph.create());
  // In the words, never on the picture: the next key would replace it.
  tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView();
}

/**
 * Pictures for a Markdown editor. Put it in `extensions` beside MARKDOWN_EXTENSIONS, built once per editor, and add
 * 'picture' to `toolbar` for the button.
 *   const [pictures] = useState(() => notePictures({ add: (file) => ({ id }), load: (id) => url }));
 *
 * `host` is read at the moment it is needed, so an app may change its functions later:
 * - add(file): keep this picture and answer at once with `{ id, name }` (id: letters, digits, - and _); store it in the
 *   background. Null leaves it out. If storing fails, take it out again with `editor.commands.removePicture(id)`.
 * - load(id): a URL for the picture, or a promise of one. A rejection's message shows in its place, with Try again.
 * - other(files): files dropped with it, or alone, that aren't pictures. Without it they are left to the page.
 * Text wins when a paste holds both: Word and Excel put a picture of the words on the clipboard too.
 */
export function notePictures(host) {
  const take = (files) => files.map((f) => host.add(f)).filter(Boolean).map((p) => ({ id: p.id, name: cleanName(p.name), width: null }));
  return Node.create({
    name: 'picture',
    group: 'block',
    atom: true,
    selectable: true,
    draggable: false,
    addOptions: () => ({ host }),
    addAttributes: () => ({ id: { default: null }, name: { default: '' }, width: { default: null } }),
    parseHTML: () => [{
      tag: 'img[data-pic]',
      getAttrs: (el) => { const id = el.getAttribute('data-pic'); return /^[\w-]{1,64}$/.test(id) ? { id, name: cleanName(el.getAttribute('alt')), width: cleanWidth(el.getAttribute('data-width')) } : false; },
    }],
    renderHTML: ({ node }) => ['img', { 'data-pic': node.attrs.id, alt: node.attrs.name, ...(node.attrs.width ? { 'data-width': node.attrs.width } : {}) }],
    renderText: ({ node }) => node.attrs.name,
    addNodeView: () => ReactNodeViewRenderer(PictureView),

    markdownTokenName: 'picture',
    markdownTokenizer: {
      name: 'picture',
      level: 'block',
      start: (src) => src.search(REF),
      tokenize(src) {
        const m = AT_START.exec(src);
        if (!m) return undefined;
        const [, name, width, id] = m;
        return { type: 'picture', raw: m[0], id, name, width };
      },
    },
    parseMarkdown: (token) => ({ type: 'picture', attrs: { id: token.id, name: cleanName(token.name), width: cleanWidth(token.width) } }),
    renderMarkdown: (node, _h, ctx) => inList(ctx) + pictureMarkdown(node.attrs),

    addCommands: () => ({
      /** Put these picture files in the note: at `at`, or at the caret. */
      addPictures: (files, at) => ({ dispatch, state, tr }) => {
        if (!dispatch) return true;
        const got = take(files.filter((f) => isImage(f.type)));
        if (got.length) place(state, tr, got, at);
        return got.length > 0;
      },
      removePicture: (id) => ({ dispatch, tr }) => {
        const at = [];
        tr.doc.descendants((n, pos) => { if (n.type.name === 'picture' && n.attrs.id === id) at.push(pos); });
        if (dispatch) for (const pos of at.reverse()) tr.delete(pos, pos + 1);
        return at.length > 0;
      },
      /** Let me pick pictures from this device. */
      pickPictures: () => ({ dispatch, editor }) => {
        if (!dispatch) return true;
        const input = document.createElement('input');
        Object.assign(input, { type: 'file', accept: 'image/*', multiple: true, hidden: true });
        input.setAttribute('aria-label', 'Choose pictures');
        input.onchange = () => { const files = [...(input.files || [])]; input.remove(); if (files.length && !editor.isDestroyed) editor.chain().focus().addPictures(files).run(); };
        input.oncancel = () => input.remove();
        document.body.append(input); // Safari forgets an input that is in no page
        input.click();
        return true;
      },
    }),

    addProseMirrorPlugins() {
      const { editor } = this;
      return [new Plugin({ props: {
        handlePaste: (_view, e) => {
          const files = filesFromPaste(e).filter((f) => isImage(f.type));
          if (!files.length || !editor.isEditable || e.clipboardData.getData('text/plain')?.trim()) return false;
          e.preventDefault();
          editor.commands.addPictures(files);
          return true;
        },
        // Not handleDrop: that one never hears of a drop below the last line.
        handleDOMEvents: { drop: (view, e) => {
          const files = [...(e.dataTransfer?.files || [])];
          // Dragged from inside the note: the editor moves it itself.
          if (!files.length || view.dragging || !editor.isEditable) return false;
          const pictures = files.filter((f) => isImage(f.type)), rest = files.filter((f) => !isImage(f.type));
          if (!pictures.length && !host.other) return false;
          e.preventDefault();
          if (pictures.length) editor.chain().focus().addPictures(pictures, view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? view.state.doc.content.size).run();
          if (rest.length) host.other?.(rest);
          return true;
        } },
      } })];
    },
  });
}
