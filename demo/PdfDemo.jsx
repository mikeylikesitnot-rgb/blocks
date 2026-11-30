import { PdfWorkbench } from '../src/pdf/index.js';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/* PDF tab: drop any PDF. Nothing leaves the browser. */
export function PdfDemo() {
  return <PdfWorkbench workerSrc={workerSrc} title="Deal paperwork" />;
}
