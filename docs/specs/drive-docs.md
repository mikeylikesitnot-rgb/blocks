# Drive docs (BLK-082)

Approved in Project Hub's chat 2026-12-01 ("ship it") as PH-250. Mockup: https://claude.ai/artifact/9oSYNXVcsrXPqFndcbBdMR

- `<Drive docEditor={MarkdownEditor}>`: New doc ("Untitled doc.md" in the current folder), .md rows open in the editor at `?doc=<id>`, plain text pasted onto the drive (not into a field) becomes a doc named from its first line, with Undo.
- Doc page: back to its folder, name box (renames, keeps .md), Saves as you type / Saved / Couldn't save, Share link, ⋯ Download .md / Move to trash. A save from a stale copy is refused (409) and the page says so with Reload.
- Server: `GET /files/:id/text`, `PUT /files/:id/text {text, version}`; live .md only, UTF-8, 2 MB (and maxBytes); written to a temp file then renamed; version = the bytes' mtime, always moved on by a save. No schema change (stores gained `size` on updateFile).
- `@mn/blocks/editor/markdown`: MarkdownEditor (StarterKit + Markdown + TaskList/TaskItem, no underline). Optional peers `@tiptap/markdown`, `@tiptap/extension-list`.
- Without docEditor Drive is unchanged and never loads Tiptap.
- Not doing: live co-editing, comments, version history, tables/images in docs, .txt in the editor.
