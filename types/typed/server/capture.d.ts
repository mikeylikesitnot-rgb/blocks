// Copied from typed/server/capture.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks/server/capture. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in Project Hub (web/src/blocks.d.ts) and moved here (BLK-107).

export const CAPTURE_KEEP: number;
export const CAPTURE_MAX_BYTES: number;
export const CAPTURE_REDACTED: string;
export function saveCapture(dir: string, name: string, data: unknown, opts?: { keep?: number; maxBytes?: number; now?: Date }): string | null;
export function readCapture<T = unknown>(dir: string, name: string, opts?: { index?: number }): { at: string; name: string; data: T; truncated?: boolean } | null;
export function listCaptures(dir: string, name: string): string[];
export function redactCapture<T>(value: T): T;
