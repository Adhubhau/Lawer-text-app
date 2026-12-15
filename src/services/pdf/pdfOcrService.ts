import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Worker as TesseractWorker } from 'tesseract.js';
import { OcrLanguageMode, OcrRecognizedBlock } from '../../types/pdfEditor';

export interface ScannedPageAnalysis {
  pageNumber: number;
  isScanned: boolean;
  extractedCharCount: number;
  hasRasterImages: boolean;
}

export interface OcrProgressUpdate {
  stage: string;
  percent: number;
}

/**
 * Inspects a PDF.js page's text content and paint operator list to determine
 * whether it is an image-based / scanned page (low or zero selectable text + raster image).
 */
export async function analyzePageForScan(
  page: PDFPageProxy,
  pageNumber: number
): Promise<ScannedPageAnalysis> {
  const textContent = await page.getTextContent();
  let extractedCharCount = 0;

  for (const item of textContent.items) {
    if ('str' in item && item.str) {
      extractedCharCount += item.str.replace(/\s+/g, '').length;
    }
  }

  let hasRasterImages = false;
  try {
    const opList = await page.getOperatorList();
    for (const fn of opList.fnArray) {
      if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        hasRasterImages = true;
        break;
      }
    }
  } catch {
    // Some malformed PDFs fail operator list inspection; rely on char count fallback
  }

  const isScanned = extractedCharCount < 25 && hasRasterImages;

  return {
    pageNumber,
    isScanned,
    extractedCharCount,
    hasRasterImages,
  };
}

/**
 * Scans up to the first 30 pages of a PDF document to detect image-based / scanned pages
 * without blocking rendering.
 */
export async function detectScannedPagesInDocument(
  pdfDoc: PDFDocumentProxy,
  maxPagesToInspect = 30
): Promise<number[]> {
  const scanned: number[] = [];
  const limit = Math.min(pdfDoc.numPages, maxPagesToInspect);

  for (let p = 1; p <= limit; p++) {
    try {
      const page = await pdfDoc.getPage(p);
      const analysis = await analyzePageForScan(page, p);
      if (analysis.isScanned) {
        scanned.push(p);
      }
      // Do not call page.cleanup() here: pdfDoc is shared with the live PDF.js viewer
      // and cleaning up an actively rendering page can blank or abort viewer canvas draws.
    } catch {
      // Skip page on inspection error
    }
  }
  return scanned;
}

/**
 * Renders a PDF.js page onto a high-resolution offscreen canvas and runs real
 * client-side OCR via Tesseract.js supporting English (eng), Hindi (hin), and Marathi (mar).
 * Returns normalized line-level text blocks with bounding boxes so users can edit/replace
 * scanned text directly over the preserved scanned page background.
 */
export async function runOcrOnPdfPage(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  language: OcrLanguageMode,
  onProgress?: (update: OcrProgressUpdate) => void
): Promise<OcrRecognizedBlock[]> {
  if (typeof document === 'undefined') {
    throw new Error('Browser canvas is required for PDF page OCR.');
  }

  onProgress?.({ stage: `Rendering page ${pageNumber} for OCR...`, percent: 5 });

  const page = await pdfDoc.getPage(pageNumber);
  const ocrScale = 2.2;
  const viewport = page.getViewport({ scale: ocrScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  let worker: TesseractWorker | null = null;

  try {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Unable to create offscreen 2D canvas for OCR.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    });
    await renderTask.promise;

    onProgress?.({
      stage: `Loading OCR engine (${language})...`,
      percent: 15,
    });

    const { createWorker } = await import('tesseract.js');

    try {
      worker = await createWorker(language, 1, {
        logger: (msg) => {
          if (msg.status === 'loading tesseract core') {
            onProgress?.({ stage: 'Loading OCR WebAssembly core...', percent: 20 });
          } else if (msg.status === 'loading language traineddata') {
            onProgress?.({
              stage: `Downloading ${language} OCR language model...`,
              percent: 25 + Math.round((msg.progress || 0) * 30),
            });
          } else if (msg.status === 'recognizing text') {
            onProgress?.({
              stage: `Recognizing text on page ${pageNumber}...`,
              percent: 55 + Math.round((msg.progress || 0) * 42),
            });
          }
        },
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Unable to initialize OCR language model (${language}). Please check your internet connection and retry. (${detail})`
      );
    }

    const result = await worker.recognize(canvas, {}, { blocks: true });
    const imgWidth = Math.max(1, canvas.width);
    const imgHeight = Math.max(1, canvas.height);

    const blocks: OcrRecognizedBlock[] = [];
    const tesseractBlocks = result.data.blocks ?? [];
    let idx = 0;

    for (const block of tesseractBlocks) {
      for (const paragraph of block.paragraphs ?? []) {
        for (const line of paragraph.lines ?? []) {
          const text = (line.text ?? '').replace(/\s+/g, ' ').trim();
          if (!text) continue;
          const { x0, y0, x1, y1 } = line.bbox;
          const x = Math.max(0, Math.min(1, x0 / imgWidth));
          const y = Math.max(0, Math.min(1, y0 / imgHeight));
          const width = Math.max(0.02, Math.min(1 - x, (x1 - x0) / imgWidth));
          const height = Math.max(0.012, Math.min(1 - y, (y1 - y0) / imgHeight));

          idx++;
          blocks.push({
            id: `ocr-p${pageNumber}-${Date.now()}-${idx}`,
            pageNumber,
            text,
            confidence: Math.round(line.confidence ?? result.data.confidence ?? 0),
            x,
            y,
            width,
            height,
            language,
          });
        }
      }
    }

    onProgress?.({
      stage:
        blocks.length > 0
          ? `OCR complete: recognized ${blocks.length} text ${blocks.length === 1 ? 'line' : 'lines'}.`
          : 'OCR complete: no readable text detected on this page.',
      percent: 100,
    });

    return blocks;
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}
