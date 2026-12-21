/* @mn/blocks/pdf/sign: the signature dialog alone, without the workbench, so an
   app can let a customer draw or type a signature without loading pdf.js,
   pdf-lib or fflate. */
export { SignDialog, signDialogLabels } from './SignDialog.jsx';
export { INK, loadSignatureFonts, trimToPng, typedToPng, imageToPng } from './sigImage.js';
