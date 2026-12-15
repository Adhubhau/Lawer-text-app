import {
  getDocument,
  GlobalWorkerOptions,
  InvalidPDFException,
  PasswordException,
  PDFDocumentProxy,
  RenderingCancelledException,
  TextLayer,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { DocumentPage, DocumentParagraph } from '../../types/workspace';

let workerConfigured = false;

/**
 * Configures PDF.js GlobalWorkerOptions once using Vite's bundled asset URL
 * for the exact installed version of pdfjs-dist. Works offline, in Vite dev,
 * in Netlify production builds, and inside sandboxed iframes without CDN calls.
 */
export function ensurePdfJsWorkerConfigured(): void {
  if (workerConfigured) return;
  GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  workerConfigured = true;
}

export function isRenderingCancelledError(error: unknown): boolean {
  if (error instanceof RenderingCancelledException) return true;
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'RenderingCancelledException'
  ) {
    return true;
  }
  return false;
}

export function formatPdfJsError(error: unknown): string {
  if (
    error instanceof PasswordException ||
    (typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      (error as { name?: unknown }).name === 'PasswordException')
  ) {
    return 'This PDF is password-protected and cannot be opened until unlocked.';
  }

  if (
    error instanceof InvalidPDFException ||
    (typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      (error as { name?: unknown }).name === 'InvalidPDFException')
  ) {
    return 'This file does not appear to be a valid or readable PDF document. Please re-upload an uncorrupted PDF.';
  }

  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/invalid pdf|missing pdf|corrupt|bad xref|stream must have data/i.test(message)) {
    return 'Unable to parse this PDF file because it is corrupted or malformed. Please try another copy.';
  }
  if (/worker/i.test(message)) {
    return 'PDF rendering worker failed to initialize. Refresh the page and try again.';
  }
  return message || 'Unable to render this PDF document.';
}

/**
 * Verifies that raw bytes contain the PDF header signature (%PDF-) within the first 1024 bytes.
 * Per PDF 1.7 / ISO 32000-1 spec, %PDF- must appear within the first 1024 bytes of a valid file.
 */
export function hasValidPdfSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  const searchLimit = Math.min(bytes.byteLength, 1024);
  for (let i = 0; i <= searchLimit - 5; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

export interface PdfJsResourceConfig {
  cMapUrl: string;
  cMapPacked: boolean;
  standardFontDataUrl: string;
}

/**
 * Returns local offline PDF.js CMap and Standard Font URLs for both browser
 * (staged at `/cmaps/` and `/standard_fonts/` by Vite + PWA Workbox) and Node
 * test/verification environments (`node_modules/pdfjs-dist/.../`).
 */
export function getPdfJsResourceUrls(): PdfJsResourceConfig {
  if (typeof window === 'undefined') {
    return {
      cMapUrl: 'node_modules/pdfjs-dist/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/',
    };
  }

  const rawBase =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL === 'string'
      ? (import.meta as { env?: { BASE_URL?: string } }).env!.BASE_URL!
      : '/';
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

  return {
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
  };
}

/**
 * Loads a PDF Blob into a PDF.js PDFDocumentProxy using raw binary data (Uint8Array).
 * Avoids blob: URLs and Chrome's built-in iframe PDF plugin entirely, and loads
 * CMaps and standard PDF fonts strictly from local staged assets for offline support.
 */
export async function loadPdfDocumentFromBlob(blob: Blob): Promise<PDFDocumentProxy> {
  ensurePdfJsWorkerConfigured();

  if (!blob || blob.size === 0) {
    throw new Error('The stored PDF file is empty (0 bytes). Please upload the document again.');
  }

  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (!hasValidPdfSignature(bytes)) {
    throw new Error(
      'Invalid PDF file: missing %PDF- header. Please upload a valid PDF document.'
    );
  }

  const { cMapUrl, cMapPacked, standardFontDataUrl } = getPdfJsResourceUrls();
  const loadingTask = getDocument({
    data: bytes,
    cMapUrl,
    cMapPacked,
    standardFontDataUrl,
    useSystemFonts: true,
  });

  try {
    return await loadingTask.promise;
  } catch (error) {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup error
    }
    throw new Error(formatPdfJsError(error));
  }
}

export interface ExtractedPdfSummary {
  totalPages: number;
  pages: DocumentPage[];
}

const MAX_INDEXED_TEXT_PAGES = 40;
const MAX_PARAGRAPHS_PER_PAGE = 30;

/**
 * Validates an uploaded PDF Blob via PDF.js, determines its real page count,
 * and extracts readable paragraph text for search, bookmarks, and Annotated View.
 * Never invents sample text when a PDF is scanned/image-only.
 */
export async function extractPdfDocumentSummary(
  blob: Blob,
  docId: string,
  options?: {
    filename?: string;
    courtHeader?: string;
    caseTitle?: string;
    citationLine?: string;
  }
): Promise<ExtractedPdfSummary> {
  const pdfDoc = await loadPdfDocumentFromBlob(blob);
  try {
    const totalPages = Math.max(1, pdfDoc.numPages);
    const pagesToExtract = Math.min(totalPages, MAX_INDEXED_TEXT_PAGES);
    const pages: DocumentPage[] = [];

    for (let pageNumber = 1; pageNumber <= pagesToExtract; pageNumber++) {
      const page = await pdfDoc.getPage(pageNumber);
      const textContent = await page.getTextContent();

      const lines: string[] = [];
      let currentLine = '';

      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const chunk = item.str;
        if (chunk) {
          currentLine += currentLine && !currentLine.endsWith(' ') && !chunk.startsWith(' ')
            ? ` ${chunk}`
            : chunk;
        }
        if (item.hasEOL) {
          const trimmed = currentLine.trim();
          if (trimmed) lines.push(trimmed);
          currentLine = '';
        }
      }
      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }

      // Group consecutive lines into clean paragraphs
      const rawParagraphs: string[] = [];
      let buffer = '';
      for (const line of lines) {
        if (!buffer) {
          buffer = line;
        } else if (buffer.length > 260 && /[.?!:;"”)]$/.test(buffer)) {
          rawParagraphs.push(buffer);
          buffer = line;
        } else {
          buffer = `${buffer} ${line}`;
        }
      }
      if (buffer.trim()) {
        rawParagraphs.push(buffer.trim());
      }

      const paragraphs: DocumentParagraph[] =
        rawParagraphs.length > 0
          ? rawParagraphs.slice(0, MAX_PARAGRAPHS_PER_PAGE).map((text, idx) => ({
              id: `${docId}-p${pageNumber}-para-${idx + 1}`,
              number: `${pageNumber}.${idx + 1}`,
              text: text.slice(0, 4000),
              annotations: [],
            }))
          : [
              {
                id: `${docId}-p${pageNumber}-para-1`,
                number: `${pageNumber}.1`,
                text: `Page ${pageNumber} of ${options?.filename ?? 'PDF document'} (rendered from local PDF; no selectable embedded text layer detected on this page).`,
                annotations: [],
              },
            ];

      pages.push({
        pageNumber,
        courtHeader: pageNumber === 1 ? options?.courtHeader : undefined,
        caseTitle:
          pageNumber === 1
            ? options?.caseTitle || (options?.filename ?? 'Document').replace(/\.pdf$/i, '')
            : undefined,
        citationLine: pageNumber === 1 ? options?.citationLine : undefined,
        paragraphs,
      });

      page.cleanup();
    }

    return { totalPages, pages };
  } finally {
    await pdfDoc.loadingTask.destroy();
  }
}

export { TextLayer };
export type { PDFDocumentProxy };
