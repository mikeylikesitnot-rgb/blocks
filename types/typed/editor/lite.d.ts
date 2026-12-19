// Copied from typed/editor/lite.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks/editor/lite. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in Project Hub (portal/web/src/blocks.d.ts) and moved here (BLK-107).

/** Trusted Types default policy: every HTML string is cleaned with the Blocks cleaner (Blocks v0.38.0). */
export function installRichTrustedTypes(opts?: { tags?: readonly string[]; scriptUrls?: string[] }): unknown;
export function cleanRichHtml(html: string | null | undefined, opts?: { tags?: readonly string[] }): string;
