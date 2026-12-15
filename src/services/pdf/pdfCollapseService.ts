import {
  AnnotationColor,
  AnnotationStyle,
  CanvasCard,
  DocumentCanvasState,
  LegalDocument,
} from '../../types/workspace';

export type PdfCollapseCategory = 'highlight' | 'bookmark' | 'excerpt' | 'search';

export interface PdfCollapseItem {
  id: string;
  category: PdfCollapseCategory;
  docId: string;
  pageNumber: number;
  paragraphId: string;
  title: string;
  snippet: string;
  annotationStyle?: AnnotationStyle;
  annotationColor?: AnnotationColor;
  cardId?: string;
  cardType?: CanvasCard['type'];
  clipBlobId?: string;
  imageWidth?: number;
  imageHeight?: number;
}

export interface PdfCollapseSummary {
  docId: string;
  items: PdfCollapseItem[];
  counts: {
    all: number;
    highlight: number;
    bookmark: number;
    excerpt: number;
    search: number;
  };
  pagesCovered: number[];
}

export interface VerticalPinchInput {
  startDistanceY: number;
  currentDistanceY: number;
  isCollapsed: boolean;
  thresholdPx?: number;
}

/**
 * Evaluates a two-finger vertical pinch gesture to determine whether to
 * collapse the PDF into Focus Compare View or expand back to full PDF reading.
 */
export function evaluateVerticalPinchGesture(
  input: VerticalPinchInput
): 'collapse' | 'expand' | null {
  const threshold = Math.max(24, input.thresholdPx ?? 56);
  const deltaY = input.currentDistanceY - input.startDistanceY;

  if (!input.isCollapsed && deltaY <= -threshold) {
    return 'collapse';
  }
  if (input.isCollapsed && deltaY >= threshold) {
    return 'expand';
  }
  return null;
}

/**
 * Pure, non-mutating builder that collects all important research signals
 * across the active PDF document (highlights/underlines/strikeouts, bookmarks,
 * canvas text & image-clip excerpts for this document, and search matches)
 * sorted by page number for the reversible Collapse / Focus Compare View.
 */
export function buildPdfCollapseSummary(params: {
  document: LegalDocument;
  canvas: DocumentCanvasState | null;
  searchQuery?: string;
}): PdfCollapseSummary {
  const { document: doc, canvas } = params;
  const query = (params.searchQuery ?? '').trim().toLowerCase();
  const items: PdfCollapseItem[] = [];

  for (const page of doc.pages ?? []) {
    for (const para of page.paragraphs ?? []) {
      // 1. Highlights, underlines, and strikeouts
      for (const ann of para.annotations ?? []) {
        const excerptText = (
          ann.selectedText?.trim() ||
          para.text.slice(ann.start, ann.end).trim() ||
          para.text.trim()
        ).slice(0, 260);
        items.push({
          id: `col-ann-${page.pageNumber}-${para.id}-${ann.id}`,
          category: 'highlight',
          docId: doc.id,
          pageNumber: page.pageNumber,
          paragraphId: para.id,
          title: `${ann.style.charAt(0).toUpperCase()}${ann.style.slice(1)} • Para ${para.number}`,
          snippet: excerptText,
          annotationStyle: ann.style,
          annotationColor: ann.color,
        });
      }

      // 2. Bookmarks
      if (para.bookmarked) {
        items.push({
          id: `col-bm-${page.pageNumber}-${para.id}`,
          category: 'bookmark',
          docId: doc.id,
          pageNumber: page.pageNumber,
          paragraphId: para.id,
          title: `Bookmark • Para ${para.number}`,
          snippet: para.text.trim().slice(0, 240),
          cardId: para.linkedCardId,
        });
      }

      // 3. Search matches
      if (query.length > 0 && para.text.toLowerCase().includes(query)) {
        const idx = para.text.toLowerCase().indexOf(query);
        const start = Math.max(0, idx - 60);
        const end = Math.min(para.text.length, idx + query.length + 120);
        const prefix = start > 0 ? '…' : '';
        const suffix = end < para.text.length ? '…' : '';
        items.push({
          id: `col-search-${page.pageNumber}-${para.id}`,
          category: 'search',
          docId: doc.id,
          pageNumber: page.pageNumber,
          paragraphId: para.id,
          title: `Search Match • Para ${para.number}`,
          snippet: `${prefix}${para.text.slice(start, end).trim()}${suffix}`,
        });
      }
    }
  }

  // 4. Canvas excerpts (text excerpts + region image clips) strictly scoped to active docId
  if (canvas && canvas.documentId === doc.id) {
    for (const card of canvas.cards ?? []) {
      if (card.type !== 'excerpt' && card.type !== 'image_clip') continue;
      if (card.documentId && card.documentId !== doc.id) continue;
      if (card.jumpTarget?.docId && card.jumpTarget.docId !== doc.id) continue;

      const pageNumber = card.jumpTarget?.pageNumber ?? 1;
      items.push({
        id: `col-card-${card.id}`,
        category: 'excerpt',
        docId: doc.id,
        pageNumber,
        paragraphId: card.jumpTarget?.paragraphId ?? '',
        title:
          card.type === 'image_clip'
            ? card.title || card.badgeText || `Region Clip • p. ${pageNumber}`
            : card.categoryLabel || card.badgeText || `Canvas Excerpt • p. ${pageNumber}`,
        snippet:
          card.type === 'image_clip'
            ? card.footerMeta || `Visual PDF region clip on page ${pageNumber}`
            : (card.body || card.title || '').trim().slice(0, 260),
        cardId: card.id,
        cardType: card.type,
        clipBlobId: card.clipBlobId,
        imageWidth: card.imageWidth,
        imageHeight: card.imageHeight,
      });
    }
  }

  // Sort deterministically by page number, then category priority
  const categoryOrder: Record<PdfCollapseCategory, number> = {
    search: 0,
    highlight: 1,
    excerpt: 2,
    bookmark: 3,
  };
  items.sort((a, b) => {
    if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
    return categoryOrder[a.category] - categoryOrder[b.category];
  });

  const counts = {
    all: items.length,
    highlight: 0,
    bookmark: 0,
    excerpt: 0,
    search: 0,
  };
  const pagesSet = new Set<number>();
  for (const item of items) {
    counts[item.category] += 1;
    pagesSet.add(item.pageNumber);
  }

  return {
    docId: doc.id,
    items,
    counts,
    pagesCovered: Array.from(pagesSet).sort((a, b) => a - b),
  };
}
