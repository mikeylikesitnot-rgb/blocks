// Copied from typed/drive.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks/drive. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in Project Hub (web/src/blocks.d.ts) and moved here (BLK-107).

import type { ComponentType, ReactNode } from "react";

/** PH-246: a private file drive with share links (Blocks v0.75.0); PH-250: Markdown docs (v0.76.0). */
export interface DocEditorProps { value: string; onChange: (markdown: string) => void; ariaLabel?: string; disabled?: boolean; minHeight?: number; autoFocus?: boolean | "start"; className?: string }
export function Drive(p: { apiBase?: string; /** In place of apiBase: a driveClient() with its own fetch or headers. */ client?: unknown; urlPrefix?: string; appName?: string; shareUrl?: (token: string) => string; onTitle?: (name: string | null) => void; docEditor?: ComponentType<DocEditorProps>; className?: string }): ReactNode;
