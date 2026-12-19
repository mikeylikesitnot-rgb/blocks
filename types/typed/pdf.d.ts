// Copied from typed/pdf.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks/pdf. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in Project Hub (web/src/blocks.d.ts) and moved here (BLK-107).

import type { ReactNode } from "react";

/** PH-216: read and organise PDFs in the browser (needs pdfjs-dist, pdf-lib, fflate). */
export function PdfWorkbench(p: { workerSrc: string; ocr?: { workerPath: string; corePath: string; langPath: string } | null; maxSize?: number; maxPages?: number; warnSize?: number; title?: ReactNode; /** v0.63.0: take the container's full height. */ fill?: boolean; className?: string;
  /** v0.66.0: where work is kept (default IndexedDB, per `storageKey`); false keeps nothing. */ store?: unknown | false; storageKey?: string;
  /** v0.73.0 (PH-234): Smart Tools. Only the document's text is passed, never the file. */
  ai?: PdfAi }): ReactNode;
export interface PdfAiMeta { pages: number; textPages: number; chars: number; file: string }
export interface PdfAi {
  label?: string; target?: string; maxChars?: number;
  summarise(text: string, meta: PdfAiMeta): Promise<string>;
  ask(text: string, question: string, history: { role: "user" | "assistant"; text: string }[], meta: PdfAiMeta): Promise<string>;
  extract(text: string, fields: { key: string; label: string; kind: string }[], meta: PdfAiMeta): Promise<Record<string, string | number | null> & { note?: string }>;
  match?(values: Record<string, string | number | null>): Promise<{ car: { id: number; title: string; url: string; values: Record<string, string | number | null> } | null; writable: string[]; note: string }>;
  send?(change: { id: number; vin: string; fields: Record<string, string | number | null> }): Promise<{ changed: { key: string; label: string; from: number | null; to: number | null }[] }>;
}
