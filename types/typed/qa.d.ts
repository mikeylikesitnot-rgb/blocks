// Copied from typed/qa.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks/qa. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in Project Hub (web/src/blocks.d.ts) and moved here (BLK-107).

import type { ReactNode } from "react";

// PH-114: the tag box and tag rule from the Q&A board.
export interface QaClient { [method: string]: (...args: never[]) => Promise<unknown> }
export function qaClient(apiBase?: string, opts?: { fetch?: typeof fetch; headers?: Record<string, string> }): QaClient;
export function TagInput(p: { value: string[]; onChange: (tags: string[]) => void; suggestions?: (string | { tag: string; count?: number })[]; max?: number; placeholder?: string; id?: string; invalid?: boolean; className?: string; "aria-label"?: string; "aria-describedby"?: string }): ReactNode;
export function normalizeTag(raw: string): string | null;
/** PH-334 (Blocks v0.98.0): the whole board, with status tabs for the Forum. */
export interface QaStatusItem { value: string; label: string }
export const QA_STATUS_ITEMS: QaStatusItem[];
export function QaBoard(p: { apiBase?: string; /** In place of apiBase: a qaClient() with its own fetch or headers. */ client?: QaClient; title?: ReactNode; subtitle?: ReactNode; urlKey?: string; onSignIn?: () => void; askLabel?: string;
  /** v0.101.0: more buttons beside Ask in the list header. */ actions?: ReactNode;
  /** v0.101.0: an app's own part under an answer or a question; `reload` fetches the question again. */
  answerExtra?: ((answer: any, ctx: { question: any; reload: () => void }) => ReactNode) | null;
  questionExtra?: ((question: any, ctx: { reload: () => void }) => ReactNode) | null; statuses?: QaStatusItem[] | null; className?: string }): ReactNode;
