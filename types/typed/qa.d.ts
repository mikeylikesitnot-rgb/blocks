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
/** v0.101.0: what answerExtra and questionExtra get (first written in Project Hub for its Forum, PH-346). */
export interface QaBoardAnswer { id: number; authorId: string; authorName: string; accepted: boolean; createdAt: string }
export interface QaBoardQuestion { id: number; authorId: string; closed: boolean; accepted: boolean; /** v0.141.0 */ archived?: boolean; answers: QaBoardAnswer[] }
export function QaBoard(p: { apiBase?: string; /** In place of apiBase: a qaClient() with its own fetch or headers. */ client?: QaClient; title?: ReactNode; subtitle?: ReactNode; urlKey?: string; onSignIn?: () => void; askLabel?: string;
  /** v0.101.0: more buttons beside Ask in the list header. */ actions?: ReactNode;
  /** v0.101.0: an app's own part under an answer or a question; `reload` fetches the question again. */
  answerExtra?: ((answer: QaBoardAnswer, ctx: { question: QaBoardQuestion; reload: () => void }) => ReactNode) | null;
  questionExtra?: ((question: QaBoardQuestion, ctx: { reload: () => void }) => ReactNode) | null; statuses?: QaStatusItem[] | null;
  /** v0.123.0: show typed lists, steps, labels and bold as real ones; saved text doesn't change. */ formatPosts?: boolean;
  /** v0.123.0: a long question shows about 6 lines and Show more once it has an answer. */ collapseAnswered?: boolean;
  /** v0.126.0: a short list, two lines a question with its status first. */ compact?: boolean;
  /** v0.141.0 (BLK-155): moderators archive and unarchive, one question or ticked rows, and Archive answered. */ archivable?: boolean;
  /** v0.141.0: after any archive, unarchive or Undo on the board (refresh an app's own count). */ onArchive?: ((ids: number[], archived: boolean) => void) | null; className?: string }): ReactNode;
