/* @mn/blocks/pdf: read and organise PDFs in the browser. Kept out of src/index.js
   so apps that never touch PDFs never load pdf.js. Needs pdfjs-dist, pdf-lib and
   fflate installed by the app (optional peer dependencies). */
export { PdfWorkbench } from './PdfWorkbench.jsx';
export { SignDialog, signDialogLabels } from './SignDialog.jsx';
export { exportFields, importFields, isSignKind, FIELD_KINDS } from './fields.js';
export { INK, loadSignatureFonts, trimToPng, typedToPng, imageToPng } from './sigImage.js';
export { buildPdf, splitPdf, zipFiles, pageCount, formFieldCount, replacePages } from './ops.js';
export {
  pagesFor, rotatePages, removePages, movePage, insertPages, selectedInOrder, parseRanges, baseName, pushHistory, nextZoom, parsePageBox, ZOOM_STEPS,
  clampZoom, keptZoom, scrollWindow, undoStep, redoStep,
} from './model.js';
export { printPdf } from './print.js';
export { outlineItems } from './outline.js';
export { pdfStore, memoryPdfStore } from './keep.js';
export { toDocx, toXlsx, toText } from './export.js';
export { encryptPdf, decryptPdf, newProtection, readProtection, permissionBits, restrictionsOf } from './crypt.js';
export { docText, pageTextFor, sendsLabel, VEHICLE_FIELDS } from './smart.js';
