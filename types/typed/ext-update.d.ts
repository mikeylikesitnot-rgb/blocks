// Copied from typed/ext-update.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks/ext-update. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in edge-workspace-switcher (src/env.d.ts) and moved here (BLK-107).

export type ExtUpdateMode = 'auto' | 'notify' | 'off';
export interface ExtUpdateResult {
  action: 'none' | 'notified' | 'reload';
  current?: string;
  newer?: boolean;
  onDisk?: string;
}
/** Checks the unpacked copy on disk every `intervalMinutes` and reloads, notifies or does nothing per `mode`. */
export function startExtUpdate(options?: {
  intervalMinutes?: number;
  mode?: ExtUpdateMode | (() => ExtUpdateMode | Promise<ExtUpdateMode>);
  /** For tests: the chrome API and fetch to use. */
  chrome?: any;
  fetch?: typeof fetch;
}): { check: () => Promise<ExtUpdateResult>; first: Promise<ExtUpdateResult> };
