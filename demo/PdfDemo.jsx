import { PdfWorkbench } from '../src/pdf/index.js';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/* PDF tab: drop any PDF. Nothing leaves the browser. `fill` lets the workbench take this box's full height,
   the way an app gives it the whole page. Try Select → drag over some words → Redact (or Delete), then Download:
   the words are gone from the file, not just covered (PH-226). */
export function PdfDemo() {
  return (
    <div style={{ height: 'min(86vh, 980px)' }}>
      <PdfWorkbench workerSrc={workerSrc} title="Deal paperwork" fill />
    </div>
  );
}
