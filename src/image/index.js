/* @mn/blocks/image: the logic behind the picture editors in Project Hub (Images) and SnagIt. No libraries and no
   framework, so a plain page can load this file directly. Each app keeps its own screens. */
export { MAX_STRAIGHTEN, clampDeg, straightenScale, straightenSize, turnedSize, resizeTo, shrinkSteps, IMAGE_SIZES } from './geometry.js';
export { turnImage, scaleImage, pixelateBox, coverBoxes, drawHighlight, drawStep, drawCallout, inkOn } from './draw.js';
export { findPrivate, maskFind, ocrRows, luhn, aba, PRIVATE_KINDS } from './redact.js';
export { fromTesseract, readingOrder, wordAt, wordRange, wordsText, readScale, UNSURE } from './text.js';
export { codeLink, cleanCodes } from './codes.js';
