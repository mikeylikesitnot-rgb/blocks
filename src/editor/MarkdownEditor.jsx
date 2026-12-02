import { Markdown } from '@tiptap/markdown';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { RichTextEditor } from './RichTextEditor.jsx';
import './editor.css';

/* Built once: a new array each render would make the editor rebuild itself. */
export const MARKDOWN_EXTENSIONS = Object.freeze([Markdown, TaskList, TaskItem.configure({ nested: true })]);

/* A document toolbar: headings and checklists on top of the note toolbar. */
export const MARKDOWN_TOOLBAR = Object.freeze([
  'undo', 'redo', '|', 'heading1', 'heading2', '|', 'bold', 'italic', 'strike', 'link', '|',
  'bulletList', 'orderedList', 'taskList', '|', 'blockquote', 'codeBlock',
]);

/**
 * RichTextEditor that reads and writes Markdown (headings, bold, italic, strike, links,
 * lists, checklists, quotes, code). value / onChange are Markdown text.
 *   <MarkdownEditor value={md} onChange={setMd} ariaLabel="Doc" minHeight={480} />
 * Underline is off: Markdown has no underline. Needs @tiptap/markdown and
 * @tiptap/extension-list besides the usual editor peers.
 */
export function MarkdownEditor({ toolbar = MARKDOWN_TOOLBAR, disable = [], ...props }) {
  return (
    <RichTextEditor
      {...props}
      toolbar={toolbar}
      disable={disable.includes('underline') ? disable : [...disable, 'underline']}
      extensions={MARKDOWN_EXTENSIONS}
      format="markdown"
    />
  );
}

export default MarkdownEditor;
