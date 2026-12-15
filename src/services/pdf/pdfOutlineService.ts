import type { PDFDocumentProxy } from 'pdfjs-dist';

export interface PdfOutlineItem {
  id: string;
  title: string;
  pageNumber: number | null;
  level: number;
  items: PdfOutlineItem[];
}

export interface ThumbnailSize {
  width: number;
  height: number;
  scale: number;
}

export const DEFAULT_THUMBNAIL_MAX_WIDTH = 136;

/**
 * Computes bounded thumbnail dimensions and PDF.js scale factor so thumbnails
 * remain crisp and strictly bounded in memory regardless of PDF page size.
 */
export function computeThumbnailDimensions(
  baseWidth: number,
  baseHeight: number,
  maxWidth: number = DEFAULT_THUMBNAIL_MAX_WIDTH
): ThumbnailSize {
  const safeBaseW = Math.max(1, baseWidth);
  const safeBaseH = Math.max(1, baseHeight);
  const safeMaxW = Math.max(48, Math.min(240, maxWidth));
  const scale = Math.min(0.45, safeMaxW / safeBaseW);
  const width = Math.max(1, Math.round(safeBaseW * scale));
  const height = Math.max(1, Math.round(safeBaseH * scale));
  return { width, height, scale };
}

async function resolveOutlineDestToPageNumber(
  pdfDoc: PDFDocumentProxy,
  dest: unknown
): Promise<number | null> {
  try {
    let explicitDest: unknown[] | null = null;
    if (typeof dest === 'string') {
      explicitDest = (await pdfDoc.getDestination(dest)) as unknown[] | null;
    } else if (Array.isArray(dest)) {
      explicitDest = dest;
    }
    if (!explicitDest || explicitDest.length === 0) return null;

    const ref = explicitDest[0];
    if (typeof ref === 'number' && Number.isInteger(ref)) {
      return Math.max(1, ref + 1);
    }
    if (ref && typeof ref === 'object') {
      const pageIndex = await pdfDoc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
      if (Number.isInteger(pageIndex) && pageIndex >= 0) {
        return pageIndex + 1;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extracts and resolves a PDF document's Table of Contents / Outline into a
 * flat-friendly recursive tree with 1-based page numbers.
 */
export async function extractPdfOutline(pdfDoc: PDFDocumentProxy): Promise<PdfOutlineItem[]> {
  try {
    const rawOutline = await pdfDoc.getOutline();
    if (!rawOutline || rawOutline.length === 0) {
      return [];
    }

    let counter = 0;
    const mapNodes = async (
      nodes: Awaited<ReturnType<PDFDocumentProxy['getOutline']>>,
      level: number
    ): Promise<PdfOutlineItem[]> => {
      if (!nodes || nodes.length === 0) return [];
      const result: PdfOutlineItem[] = [];
      for (const node of nodes) {
        counter += 1;
        const pageNumber = await resolveOutlineDestToPageNumber(pdfDoc, node.dest);
        const children = node.items?.length
          ? await mapNodes(node.items, level + 1)
          : [];
        result.push({
          id: `outline-${counter}`,
          title: (node.title || 'Untitled Section').trim(),
          pageNumber,
          level,
          items: children,
        });
      }
      return result;
    };

    return await mapNodes(rawOutline, 0);
  } catch {
    return [];
  }
}
