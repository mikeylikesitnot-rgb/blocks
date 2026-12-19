// Copied from typed/editor/markdown.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks/editor/markdown. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in Project Hub (web/src/blocks.d.ts) and moved here (BLK-107).

import type { ReactNode } from "react";

/** PH-250: the rich text editor reading and writing Markdown, with checklists (Blocks v0.76.0). */
export function MarkdownEditor(p: { value: string; onChange: (markdown: string) => void; ariaLabel?: string; disabled?: boolean; minHeight?: number; autoFocus?: boolean | "start"; className?: string; toolbar?: string[]; /** StarterKit extensions to switch off, e.g. ["codeBlock"]. */ disable?: string[] }): ReactNode;
