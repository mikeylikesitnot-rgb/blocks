import { PdfWorkbench } from '../src/pdf/index.js';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/* PDF tab: drop any PDF. Nothing leaves the browser. `fill` lets the workbench take this box's full height,
   the way an app gives it the whole page. Try Select → drag over some words → Redact (or Delete), then Download:
   the words are gone from the file, not just covered (PH-226). Work is kept in this browser (PH-227): reload and the
   document comes back; Close shows Recent files. The demo keeps its own database (storageKey "demo"). Read view scrolls
   through every page; ⌘+wheel or a pinch zooms at the cursor, the zoom menu has Fit page; Redo (⇧⌘Z) and Print (⌘P) are
   in the top bar (PH-228). Edit tab → Shapes draws rectangles, ovals, lines, arrows and callouts; the Comments
   icon in the left rail lists every mark by page (PH-229). Sign tab → Form adds text, checkbox, date and signature
   fields you can fill straight away; Detect fields proposes fields for blank lines and boxes (PH-230). Pages tab →
   Stamp adds page numbers, headers and footers, a watermark or Bates numbers, previewed on the pages (PH-231).
   Home → Combine (or Combine files… on the empty screen) merges several PDFs and photos in an order you set; Pages tab →
   Blank page, Duplicate, Replace, Crop (drag a box) and Resize (Letter/A4); right-click a thumbnail, or its ⋯ button,
   for the same tools (PH-232). Convert tab → Protect sets a password to open and no printing / copying / editing on
   download (AES-256); opening a protected PDF asks for its password; Remove protection takes it off (PH-233). */
export function PdfDemo() {
  return (
    <div style={{ height: 'min(86vh, 980px)' }}>
      <PdfWorkbench workerSrc={workerSrc} title="Deal paperwork" storageKey="demo" fill />
    </div>
  );
}
