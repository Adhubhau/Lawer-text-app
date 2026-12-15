import React, { useEffect, useMemo, useState } from 'react';
import {
  buildPdfCollapseSummary,
  PdfCollapseCategory,
  PdfCollapseItem,
} from '../../services/pdf/pdfCollapseService';
import { loadRegionClipBlob } from '../../services/pdf/pdfRegionClipService';
import { DocumentCanvasState, LegalDocument } from '../../types/workspace';

interface PdfCollapseViewProps {
  userId: string | null;
  document: LegalDocument;
  canvas: DocumentCanvasState | null;
  searchQuery: string;
  onJumpToPage: (pageNumber: number, paragraphId?: string) => void;
  onFocusCard?: (cardId: string) => void;
  onExpandPdf: () => void;
}

const CollapseClipThumbnail: React.FC<{
  ownerId: string | null;
  clipBlobId?: string;
  alt: string;
}> = ({ ownerId, clipBlobId, alt }) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    if (!ownerId || !clipBlobId) {
      setUrl(null);
      return;
    }
    void loadRegionClipBlob(ownerId, clipBlobId)
      .then((rec) => {
        if (cancelled || !rec?.blob) return;
        objectUrl = URL.createObjectURL(rec.blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [ownerId, clipBlobId]);

  if (!url) return null;
  return (
    <div className="mt-2 rounded border border-outline-variant/60 bg-white overflow-hidden max-w-sm">
      <img src={url} alt={alt} className="w-full h-auto max-h-40 object-contain block" />
    </div>
  );
};

function categoryBadgeClass(item: PdfCollapseItem): string {
  switch (item.category) {
    case 'highlight':
      if (item.annotationColor === 'blue') return 'bg-highlight-blue/50 text-accent-blue';
      if (item.annotationColor === 'emerald') return 'bg-highlight-emerald/50 text-accent-emerald';
      if (item.annotationColor === 'rose') return 'bg-highlight-rose/50 text-accent-rose';
      return 'bg-highlight-amber/70 text-primary';
    case 'bookmark':
      return 'bg-amber-100 text-amber-800';
    case 'excerpt':
      return 'bg-primary/10 text-primary';
    case 'search':
      return 'bg-emerald-100 text-emerald-800';
  }
}

export const PdfCollapseView: React.FC<PdfCollapseViewProps> = ({
  userId,
  document,
  canvas,
  searchQuery,
  onJumpToPage,
  onFocusCard,
  onExpandPdf,
}) => {
  const [filter, setFilter] = useState<'all' | PdfCollapseCategory>('all');

  const summary = useMemo(
    () =>
      buildPdfCollapseSummary({
        document,
        canvas,
        searchQuery,
      }),
    [document, canvas, searchQuery]
  );

  const visibleItems = useMemo(() => {
    if (filter === 'all') return summary.items;
    return summary.items.filter((item) => item.category === filter);
  }, [summary.items, filter]);

  const groupedByPage = useMemo(() => {
    const map = new Map<number, PdfCollapseItem[]>();
    for (const item of visibleItems) {
      const list = map.get(item.pageNumber) ?? [];
      list.push(item);
      map.set(item.pageNumber, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [visibleItems]);

  const filterTabs: Array<{ id: 'all' | PdfCollapseCategory; label: string; count: number }> = [
    { id: 'all', label: 'All', count: summary.counts.all },
    { id: 'highlight', label: 'Highlights', count: summary.counts.highlight },
    { id: 'excerpt', label: 'Excerpts', count: summary.counts.excerpt },
    { id: 'bookmark', label: 'Bookmarks', count: summary.counts.bookmark },
    { id: 'search', label: 'Search', count: summary.counts.search },
  ];

  return (
    <div
      className="flex-1 overflow-y-auto bg-surface-container-low/70 p-4 sm:p-5"
      data-testid="pdf-collapse-view"
    >
      <div className="max-w-3xl mx-auto space-y-4">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-container-lowest border border-outline-variant/60 rounded-lg px-4 py-3 shadow-xs">
          <div>
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-primary">
                unfold_less
              </span>
              <h3 className="font-headline text-sm font-semibold text-primary">
                Focus Compare View — {document.filename}
              </h3>
            </div>
            <p className="font-body text-body-xs text-on-surface-variant mt-0.5">
              Compact overview of highlights, excerpts, bookmarks, and search matches across{' '}
              {summary.pagesCovered.length} page{summary.pagesCovered.length === 1 ? '' : 's'}. Original PDF layout is preserved.
            </p>
          </div>
          <button
            type="button"
            onClick={onExpandPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-primary text-on-primary font-label text-label-sm font-medium hover:bg-primary/90 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">unfold_more</span>
            Expand Full PDF
          </button>
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 rounded text-label-sm font-label border transition-colors cursor-pointer ${
                  active
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant/60 hover:text-primary'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>

        {/* Grouped Items */}
        {groupedByPage.length === 0 ? (
          <div className="bg-surface-container-lowest border border-dashed border-outline-variant rounded-lg p-8 text-center">
            <span className="material-symbols-outlined text-[28px] text-on-surface-variant/60">
              filter_none
            </span>
            <p className="font-body text-body-sm font-medium text-primary mt-2">
              No focused items match this filter yet
            </p>
            <p className="font-body text-body-xs text-on-surface-variant mt-1">
              Highlight passages, bookmark paragraphs, clip regions to the Research Canvas, or search within this PDF to compare them side-by-side here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {groupedByPage.map(([pageNum, items]) => (
              <section
                key={pageNum}
                className="bg-surface-container-lowest border border-outline-variant/60 rounded-lg overflow-hidden shadow-xs"
              >
                <header className="flex items-center justify-between px-3.5 py-2 bg-surface-container-low/80 border-b border-outline-variant/40">
                  <span className="font-mono text-mono-sm font-semibold text-primary">
                    Page {pageNum} of {document.totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => onJumpToPage(pageNum)}
                    className="inline-flex items-center gap-1 font-label text-label-sm font-semibold text-accent-blue hover:underline cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                    Jump to Page {pageNum}
                  </button>
                </header>

                <ul className="divide-y divide-outline-variant/30">
                  {items.map((item) => (
                    <li key={item.id} className="px-3.5 py-2.5 hover:bg-surface-container-low/40">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span
                            className={`inline-block px-2 py-0.5 rounded font-mono text-[10px] font-semibold uppercase tracking-wide ${categoryBadgeClass(
                              item
                            )}`}
                          >
                            {item.title}
                          </span>
                          {item.snippet && (
                            <p className="font-body text-body-xs text-on-surface mt-1.5 leading-relaxed">
                              {item.snippet}
                            </p>
                          )}
                          {item.cardType === 'image_clip' && item.clipBlobId && (
                            <CollapseClipThumbnail
                              ownerId={userId}
                              clipBlobId={item.clipBlobId}
                              alt={item.title}
                            />
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {item.cardId && onFocusCard && (
                            <button
                              type="button"
                              onClick={() => onFocusCard(item.cardId!)}
                              title="Focus card on Research Canvas"
                              className="px-2 py-1 rounded border border-outline-variant/60 text-on-surface-variant hover:text-primary font-label text-[11px] cursor-pointer"
                            >
                              Canvas
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onJumpToPage(item.pageNumber, item.paragraphId)}
                            title={`Open page ${item.pageNumber} in full PDF`}
                            className="px-2 py-1 rounded bg-primary/10 text-primary hover:bg-primary/20 font-label text-[11px] font-semibold cursor-pointer"
                          >
                            p. {item.pageNumber}
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
