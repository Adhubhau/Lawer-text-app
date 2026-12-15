// `@pdf-lib/fontkit`'s OpenType Devanagari syllable shaper (StateMachine.match)
// requires `globalThis.regeneratorRuntime`. Previously this was accidentally
// provided by static `tesseract.js` in the main bundle; loading it right here
// inside the lazy PDF export chunk keeps the initial bundle clean AND guarantees
// Marathi/Hindi PDF exports work even when OCR has never been loaded.
import 'regenerator-runtime/runtime';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

/**
 * Isolated lazy-loaded PDF export engine wrapper.
 * Loaded via dynamic `import('./pdfExportEngine')` inside `exportEditedPdf()` so
 * `pdf-lib` and `@pdf-lib/fontkit` (~1.1 MB raw) stay completely outside the
 * initial application bundle while resolving cleanly in both browser ESM and
 * Vite SSR test runs.
 */
export function getPdfExportEngine() {
  return {
    PDFDocument,
    rgb,
    StandardFonts,
    fontkit,
  };
}
