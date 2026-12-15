import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import React, { useEffect, useRef, useState } from 'react';
import {
  computeThumbnailDimensions,
  DEFAULT_THUMBNAIL_MAX_WIDTH,
  extractPdfOutline,
  PdfOutlineItem,
} from '../../services/pdf/pdfOutlineService';

interface PdfThumbnailsDrawerProps {
  pdfDoc: PDFDocumentProxy | null;
  totalPages: number;
  activePageNumber: number;
  bookmarkedPages?: Set<number>;
  isOpen: boolean;
  onSelectPage: (pageNumber: number) => void;
  onClose: () => void;
}

const LazyPageThumbnail: React.FC<{
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
  isActive: boolean;
  isBookmarked: boolean;
  onSelect: (pageNumber: number) => void;
}> = ({ pdfDoc, pageNumber, isActive, isBookmarked, onSelect }) => {
  const containerRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [rendered, setRendered] = useState(false);

  // Lazy visibility detection via IntersectionObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setIsVisible(entry.isIntersecting);
        }
      },
      { rootMargin: '160px 0px 160px 0px', threshold: 0.01 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Scroll active thumbnail into view automatically
  useEffect(() => {
    if (isActive && containerRef.current) {
      containerRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [isActive]);

  // Bounded thumbnail render with RenderTask cancellation and off-screen canvas release
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!isVisible || !pdfDoc) {
      // Release off-screen canvas buffer to keep memory bounded on large PDFs
      canvas.width = 0;
      canvas.height = 0;
      setRendered(false);
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;

    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const thumbSize = computeThumbnailDimensions(
          baseViewport.width,
          baseViewport.height,
          DEFAULT_THUMBNAIL_MAX_WIDTH
        );
        const viewport = page.getViewport({ scale: thumbSize.scale });

        canvas.width = thumbSize.width;
        canvas.height = thumbSize.height;
        const ctx = canvas.getContext('2d');
        if (!ctx || cancelled) return;

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        });
        await renderTask.promise;
        if (!cancelled) setRendered(true);
      } catch {
        // Ignore cancellation errors on fast scroll
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [isVisible, pdfDoc, pageNumber]);

  return (
    <button
      ref={containerRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-current={isActive ? 'page' : undefined}
      className={`w-full flex flex-col items-center p-2 rounded-md border transition-colors cursor-pointer ${
        isActive
          ? 'bg-primary/10 border-primary shadow-xs'
          : 'bg-surface-container-lowest border-outline-variant/50 hover:border-primary/50'
      }`}
    >
      <div className="relative w-full flex items-center justify-center bg-surface-container-low rounded overflow-hidden min-h-[120px] border border-outline-variant/30">
        <canvas
          ref={canvasRef}
          className={`max-w-full h-auto block ${rendered ? 'opacity-100' : 'opacity-0'}`}
        />
        {!rendered && (
          <span className="absolute font-mono text-mono-sm text-on-surface-variant">
            p. {pageNumber}
          </span>
        )}
        {isBookmarked && (
          <span
            title="Bookmarked page"
            className="absolute top-1 right-1 w-4 h-4 rounded-full bg-amber-500 text-white flex items-center justify-center shadow-xs"
          >
            <span className="material-symbols-outlined text-[11px]">bookmark</span>
          </span>
        )}
      </div>
      <span
        className={`mt-1.5 font-mono text-[11px] tabular-nums ${
          isActive ? 'font-bold text-primary' : 'text-on-surface-variant'
        }`}
      >
        Page {pageNumber}
      </span>
    </button>
  );
};

const OutlineTree: React.FC<{
  items: PdfOutlineItem[];
  activePageNumber: number;
  onSelectPage: (pageNumber: number) => void;
}> = ({ items, activePageNumber, onSelectPage }) => {
  return (
    <ul className="space-y-0.5">
      {items.map((item) => {
        const isActive = item.pageNumber === activePageNumber;
        return (
          <li key={item.id}>
            <button
              type="button"
              disabled={!item.pageNumber}
              onClick={() => {
                if (item.pageNumber) onSelectPage(item.pageNumber);
              }}
              style={{ paddingLeft: `${8 + item.level * 12}px` }}
              className={`w-full text-left pr-2 py-1.5 rounded text-body-xs font-body flex items-center justify-between gap-2 transition-colors ${
                item.pageNumber ? 'cursor-pointer' : 'cursor-default opacity-60'
              } ${
                isActive
                  ? 'bg-primary/10 text-primary font-semibold'
                  : 'text-on-surface hover:bg-surface-container-low'
              }`}
            >
              <span className="truncate">{item.title}</span>
              {item.pageNumber && (
                <span className="font-mono text-[10px] text-on-surface-variant shrink-0 tabular-nums">
                  {item.pageNumber}
                </span>
              )}
            </button>
            {item.items.length > 0 && (
              <OutlineTree
                items={item.items}
                activePageNumber={activePageNumber}
                onSelectPage={onSelectPage}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
};

export const PdfThumbnailsDrawer: React.FC<PdfThumbnailsDrawerProps> = ({
  pdfDoc,
  totalPages,
  activePageNumber,
  bookmarkedPages,
  isOpen,
  onSelectPage,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'pages' | 'outline'>('pages');
  const [outlineItems, setOutlineItems] = useState<PdfOutlineItem[]>([]);
  const [outlineLoadedForDoc, setOutlineLoadedForDoc] = useState<PDFDocumentProxy | null>(null);

  useEffect(() => {
    if (!isOpen || !pdfDoc || outlineLoadedForDoc === pdfDoc) return;
    let cancelled = false;
    void extractPdfOutline(pdfDoc).then((nodes) => {
      if (!cancelled) {
        setOutlineItems(nodes);
        setOutlineLoadedForDoc(pdfDoc);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, pdfDoc, outlineLoadedForDoc]);

  if (!isOpen) return null;

  const pageNumbers = Array.from({ length: Math.max(1, totalPages) }, (_, i) => i + 1);

  return (
    <aside
      aria-label="PDF pages and outline"
      className="absolute inset-y-0 left-0 z-20 md:relative md:z-auto w-48 sm:w-52 shrink-0 bg-surface-container-lowest border-r border-outline-variant/60 flex flex-col shadow-lg md:shadow-none min-h-0"
    >
      {/* Drawer Header + Tabs */}
      <div className="flex items-center justify-between px-2.5 py-2 border-b border-outline-variant/40 bg-surface-container-low/70 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('pages')}
            className={`px-2 py-1 rounded font-label text-[11px] font-semibold cursor-pointer ${
              activeTab === 'pages'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:text-primary'
            }`}
          >
            Pages ({totalPages})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('outline')}
            className={`px-2 py-1 rounded font-label text-[11px] font-semibold cursor-pointer ${
              activeTab === 'outline'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:text-primary'
            }`}
          >
            Outline
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close pages drawer"
          aria-label="Close pages drawer"
          className="p-1 rounded text-on-surface-variant hover:text-primary cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]">close</span>
        </button>
      </div>

      {/* Drawer Content */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 min-h-0">
        {activeTab === 'pages' ? (
          pageNumbers.map((pageNum) => (
            <LazyPageThumbnail
              key={pageNum}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              isActive={pageNum === activePageNumber}
              isBookmarked={Boolean(bookmarkedPages?.has(pageNum))}
              onSelect={onSelectPage}
            />
          ))
        ) : outlineItems.length > 0 ? (
          <OutlineTree
            items={outlineItems}
            activePageNumber={activePageNumber}
            onSelectPage={onSelectPage}
          />
        ) : (
          <div className="py-8 px-3 text-center text-on-surface-variant font-body text-body-xs">
            <span className="material-symbols-outlined text-[22px] opacity-50 block mb-1">
              toc
            </span>
            This PDF does not contain an embedded outline / table of contents.
          </div>
        )}
      </div>
    </aside>
  );
};
