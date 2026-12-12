import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnnotationColor,
  AnnotationStyle,
  DocumentParagraph,
  LegalDocument,
  PdfTool,
  TextSpanAnnotation,
} from '../../types/workspace';
import { DocumentTabs } from '../ui/DocumentTabs';
import { IconButton } from '../ui/IconButton';

interface PdfReaderPanelProps {
  documents: LegalDocument[];
  closedDocuments?: LegalDocument[];
  activeDocId: string;
  activeTool: PdfTool;
  activeColor: AnnotationColor;
  focusedParagraphId: string | null;
  className?: string;
  onSelectDoc: (docId: string) => void;
  onOpenAddDoc: () => void;
  onRequestRemoveDoc: (doc: LegalDocument) => void;
  onReopenDocument?: (docId: string) => void;
  onChangePage: (docId: string, pageNumber: number) => void;
  onChangeTool: (tool: PdfTool) => void;
  onChangeColor: (color: AnnotationColor) => void;
  onAddAnnotation: (
    docId: string,
    pageNumber: number,
    paragraphId: string,
    annotation: Omit<TextSpanAnnotation, 'id'>
  ) => void;
  onClearParagraphAnnotations: (
    docId: string,
    pageNumber: number,
    paragraphId: string
  ) => void;
  onToggleBookmark: (docId: string, pageNumber: number, paragraphId: string) => void;
  onLinkExcerptToCanvas: (params: {
    docId: string;
    pageNumber: number;
    paragraphId: string;
    paragraphNumber: string;
    quote: string;
    citation: string;
  }) => void;
  onFocusCard: (cardId: string) => void;
  onAddStroke: (
    docId: string,
    pageNumber: number,
    points: Array<{ x: number; y: number }>
  ) => void;
  onClearStrokes: (docId: string, pageNumber: number) => void;
}

interface PendingSelection {
  paragraphId: string;
  paragraphNumber: string;
  start: number;
  end: number;
  text: string;
}

function renderAnnotatedText(
  paragraph: DocumentParagraph,
  searchQuery: string
): React.ReactNode {
  const { text, annotations } = paragraph;
  const query = searchQuery.trim().toLowerCase();

  const boundaries = new Set<number>([0, text.length]);
  for (const ann of annotations) {
    const s = Math.max(0, Math.min(text.length, ann.start));
    const e = Math.max(0, Math.min(text.length, ann.end));
    if (s < e) {
      boundaries.add(s);
      boundaries.add(e);
    }
  }

  const searchRanges: Array<{ start: number; end: number }> = [];
  if (query.length >= 2) {
    const lower = text.toLowerCase();
    let idx = lower.indexOf(query);
    while (idx !== -1) {
      searchRanges.push({ start: idx, end: idx + query.length });
      boundaries.add(idx);
      boundaries.add(idx + query.length);
      idx = lower.indexOf(query, idx + query.length);
    }
  }

  const sorted = Array.from(boundaries).sort((a, b) => a - b);
  const nodes: React.ReactNode[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    if (start >= end) continue;
    const chunk = text.slice(start, end);

    const activeAnns = annotations.filter((a) => a.start <= start && a.end >= end);
    const isSearchHit = searchRanges.some((r) => r.start <= start && r.end >= end);

    const highlightAnn = [...activeAnns].reverse().find((a) => a.style === 'highlight');
    const underlineAnn = [...activeAnns].reverse().find((a) => a.style === 'underline');
    const strikeAnn = [...activeAnns].reverse().find((a) => a.style === 'strikeout');

    let classes = '';
    if (highlightAnn) {
      const bgMap: Record<AnnotationColor, string> = {
        amber: 'bg-highlight-amber text-on-surface px-1 py-0.5 rounded-sm',
        blue: 'bg-highlight-blue text-on-surface px-1 py-0.5 rounded-sm',
        emerald: 'bg-highlight-emerald text-on-surface px-1 py-0.5 rounded-sm',
        rose: 'bg-highlight-rose text-on-surface px-1 py-0.5 rounded-sm',
      };
      classes += ` ${bgMap[highlightAnn.color]}`;
    }
    if (underlineAnn) {
      classes +=
        ' underline decoration-accent-blue decoration-2 underline-offset-4 font-semibold text-primary';
    }
    if (strikeAnn) {
      classes += ' line-through decoration-error decoration-2 text-on-surface-variant';
    }
    if (isSearchHit) {
      classes += ' ring-2 ring-accent-blue bg-accent-blue-soft rounded-sm';
    }

    if (classes.trim()) {
      nodes.push(
        <span key={`${start}-${end}`} className={classes.trim()}>
          {chunk}
        </span>
      );
    } else {
      nodes.push(<React.Fragment key={`${start}-${end}`}>{chunk}</React.Fragment>);
    }
  }

  return nodes;
}

export const PdfReaderPanel: React.FC<PdfReaderPanelProps> = ({
  documents,
  closedDocuments = [],
  activeDocId,
  activeTool,
  activeColor,
  focusedParagraphId,
  className = '',
  onSelectDoc,
  onOpenAddDoc,
  onRequestRemoveDoc,
  onReopenDocument,
  onChangePage,
  onChangeTool,
  onChangeColor,
  onAddAnnotation,
  onClearParagraphAnnotations,
  onToggleBookmark,
  onLinkExcerptToCanvas,
  onFocusCard,
  onAddStroke,
  onClearStrokes,
}) => {
  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) ?? documents[0],
    [documents, activeDocId]
  );

  const [zoomPercent, setZoomPercent] = useState(115);
  const [selectedParagraphId, setSelectedParagraphId] = useState<string>('');
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [showPageMenu, setShowPageMenu] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentStroke, setCurrentStroke] = useState<Array<{ x: number; y: number }>>([]);
  const [isDrawing, setIsDrawing] = useState(false);

  const pageArticleRef = useRef<HTMLElement | null>(null);
  const paragraphRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const currentPageObj = useMemo(() => {
    if (!activeDoc) return undefined;
    return (
      activeDoc.pages.find((p) => p.pageNumber === activeDoc.currentPage) ??
      activeDoc.pages[0]
    );
  }, [activeDoc]);

  const currentPageIdx = useMemo(() => {
    if (!activeDoc || !currentPageObj) return 0;
    return activeDoc.pages.findIndex((p) => p.pageNumber === currentPageObj.pageNumber);
  }, [activeDoc, currentPageObj]);

  useEffect(() => {
    if (focusedParagraphId && paragraphRefs.current[focusedParagraphId]) {
      paragraphRefs.current[focusedParagraphId]?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      setSelectedParagraphId(focusedParagraphId);
    }
  }, [focusedParagraphId, activeDocId, activeDoc?.currentPage]);

  useEffect(() => {
    setPendingSelection(null);
  }, [activeDocId, activeDoc?.currentPage]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!activeDoc || q.length < 2) return [];
    const matches: Array<{ pageNumber: number; paragraphId: string; number: string }> = [];
    for (const page of activeDoc.pages) {
      for (const p of page.paragraphs) {
        if (p.text.toLowerCase().includes(q)) {
          matches.push({ pageNumber: page.pageNumber, paragraphId: p.id, number: p.number });
        }
      }
    }
    return matches;
  }, [activeDoc, searchQuery]);

  if (!activeDoc || !currentPageObj) {
    return (
      <section
        aria-label="PDF Document Reader"
        className={`flex flex-col lg:border-r border-outline-variant bg-surface-container-low min-h-0 ${className}`}
      >
        <DocumentTabs
          documents={documents}
          activeDocId={activeDocId}
          onSelectDoc={onSelectDoc}
          onAddDoc={onOpenAddDoc}
          onRequestRemoveDoc={onRequestRemoveDoc}
        />

        <div className="flex-1 p-gutter-md sm:p-gutter-lg overflow-y-auto flex items-center justify-center">
          <div className="w-full max-w-md bg-surface-container-lowest border border-outline-variant rounded-lg p-6 sm:p-8 shadow-[0_2px_10px_rgba(0,32,70,0.05)] flex flex-col items-center text-center gap-4">
            <div className="w-12 h-12 rounded bg-surface-container-low border border-outline-variant text-primary flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                picture_as_pdf
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <h2 className="font-headline text-headline-md text-primary">
                {closedDocuments.length > 0
                  ? 'No PDF tabs currently open'
                  : 'Your document library is empty'}
              </h2>
              <p className="font-body text-body-md text-on-surface-variant">
                Upload a legal PDF judgment, brief, or statute to read, highlight paragraphs, and link excerpts directly to your research canvas.
              </p>
            </div>

            <button
              type="button"
              onClick={onOpenAddDoc}
              className="inline-flex items-center justify-center gap-2 px-5 h-10 rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                upload_file
              </span>
              <span>Upload PDF</span>
            </button>

            {closedDocuments.length > 0 && (
              <div className="w-full border-t border-outline-variant/70 pt-4 mt-1 text-left flex flex-col gap-2">
                <span className="font-label text-label-sm text-on-surface-variant uppercase tracking-wider">
                  Closed Tabs (Saved in Your Library)
                </span>
                <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto">
                  {closedDocuments.map((closedDoc) => (
                    <div
                      key={closedDoc.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-surface-container-low border border-outline-variant/60"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="material-symbols-outlined text-[16px] text-primary shrink-0"
                          aria-hidden="true"
                        >
                          {closedDoc.icon}
                        </span>
                        <span className="font-mono text-mono-sm text-on-surface truncate">
                          {closedDoc.filename}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {onReopenDocument && (
                          <button
                            type="button"
                            onClick={() => onReopenDocument(closedDoc.id)}
                            className="font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
                          >
                            Reopen
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRequestRemoveDoc(closedDoc)}
                          className="font-label text-label-sm text-error hover:underline cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  const handleParagraphMouseUp = (paragraph: DocumentParagraph) => {
    if (activeTool === 'draw') return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const selectedText = sel.toString().trim();
    if (!selectedText || selectedText.length < 3) return;

    const index = paragraph.text.indexOf(selectedText);
    const start = index >= 0 ? index : 0;
    const end =
      index >= 0
        ? index + selectedText.length
        : Math.min(paragraph.text.length, selectedText.length);

    if (activeTool === 'highlight' || activeTool === 'underline' || activeTool === 'strikeout') {
      const style: AnnotationStyle = activeTool;
      onAddAnnotation(activeDoc.id, currentPageObj.pageNumber, paragraph.id, {
        start,
        end,
        style,
        color:
          activeTool === 'strikeout'
            ? 'rose'
            : activeTool === 'underline'
            ? 'blue'
            : activeColor,
      });
      setPendingSelection({
        paragraphId: paragraph.id,
        paragraphNumber: paragraph.number,
        start,
        end,
        text: selectedText,
      });
      sel.removeAllRanges();
    } else {
      setPendingSelection({
        paragraphId: paragraph.id,
        paragraphNumber: paragraph.number,
        start,
        end,
        text: selectedText,
      });
    }
  };

  const handlePrevPage = () => {
    if (currentPageIdx > 0) {
      onChangePage(activeDoc.id, activeDoc.pages[currentPageIdx - 1].pageNumber);
    }
  };

  const handleNextPage = () => {
    if (currentPageIdx < activeDoc.pages.length - 1) {
      onChangePage(activeDoc.id, activeDoc.pages[currentPageIdx + 1].pageNumber);
    }
  };

  const handleDrawPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool !== 'draw' || !pageArticleRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 1000;
    const y = ((e.clientY - rect.top) / rect.height) * 1000;
    setIsDrawing(true);
    setCurrentStroke([{ x, y }]);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleDrawPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawing || activeTool !== 'draw') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 1000;
    const y = ((e.clientY - rect.top) / rect.height) * 1000;
    setCurrentStroke((prev) => [...prev, { x, y }]);
  };

  const handleDrawPointerUp = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    if (currentStroke.length > 1) {
      onAddStroke(activeDoc.id, currentPageObj.pageNumber, currentStroke);
    }
    setCurrentStroke([]);
  };

  const pageStrokes = activeDoc.strokes.filter(
    (s) => s.pageNumber === currentPageObj.pageNumber
  );
  const currentScale = zoomPercent / 115;

  const activeParagraph =
    currentPageObj.paragraphs.find((p) => p.id === selectedParagraphId) ??
    currentPageObj.paragraphs[0];

  return (
    <section
      aria-label="PDF Document Reader"
      className={`flex flex-col lg:border-r border-outline-variant bg-surface-container-low min-h-0 ${className}`}
    >
      {/* Document Tabs */}
      <DocumentTabs
        documents={documents}
        activeDocId={activeDoc.id}
        onSelectDoc={onSelectDoc}
        onAddDoc={onOpenAddDoc}
        onRequestRemoveDoc={onRequestRemoveDoc}
      />

      {/* PDF Controls & Annotation Toolbar */}
      <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-sm sm:px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm shrink-0 relative">
        {/* Page Nav & Zoom */}
        <div className="flex items-center gap-gutter-sm">
          <div className="relative flex items-center gap-gutter-xs bg-surface-container-low px-gutter-sm py-gutter-xs rounded border border-outline-variant">
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={currentPageIdx <= 0}
              aria-label="Previous page"
              className={`inline-flex items-center ${
                currentPageIdx > 0
                  ? 'text-on-surface-variant hover:text-primary cursor-pointer'
                  : 'text-outline-variant cursor-not-allowed'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">chevron_left</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPageMenu((prev) => !prev)}
              className="font-mono text-mono-sm text-on-surface tabular-nums px-0.5 hover:text-accent-blue cursor-pointer whitespace-nowrap"
              title="Jump to indexed page"
            >
              p. {currentPageObj.pageNumber} / {activeDoc.totalPages}
            </button>
            <button
              type="button"
              onClick={handleNextPage}
              disabled={currentPageIdx >= activeDoc.pages.length - 1}
              aria-label="Next page"
              className={`inline-flex items-center ${
                currentPageIdx < activeDoc.pages.length - 1
                  ? 'text-on-surface-variant hover:text-primary cursor-pointer'
                  : 'text-outline-variant cursor-not-allowed'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">chevron_right</span>
            </button>

            {showPageMenu && (
              <div className="absolute top-full left-0 mt-1 w-48 bg-surface-container-lowest border border-outline-variant rounded shadow-lg py-1 z-30">
                <div className="px-3 py-1 font-label text-label-sm text-on-surface-variant border-b border-surface-container">
                  Indexed Pages
                </div>
                {activeDoc.pages.map((p) => (
                  <button
                    key={p.pageNumber}
                    type="button"
                    onClick={() => {
                      onChangePage(activeDoc.id, p.pageNumber);
                      setShowPageMenu(false);
                    }}
                    className={`w-full text-left px-3 py-1.5 font-mono text-mono-sm flex items-center justify-between hover:bg-surface-container-low cursor-pointer ${
                      p.pageNumber === currentPageObj.pageNumber
                        ? 'text-accent-blue font-semibold bg-accent-blue-soft/60'
                        : 'text-on-surface'
                    }`}
                  >
                    <span>Page {p.pageNumber}</span>
                    <span className="text-on-surface-variant">{p.paragraphs.length} paras</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-gutter-xs bg-surface-container-low px-gutter-sm py-gutter-xs rounded border border-outline-variant">
            <button
              type="button"
              onClick={() => setZoomPercent((z) => Math.max(75, z - 10))}
              aria-label="Zoom out"
              className="text-on-surface-variant hover:text-primary cursor-pointer inline-flex items-center"
            >
              <span className="material-symbols-outlined text-[16px]">zoom_out</span>
            </button>
            <span className="font-mono text-mono-sm text-on-surface tabular-nums px-0.5 whitespace-nowrap">
              {zoomPercent}%
            </span>
            <button
              type="button"
              onClick={() => setZoomPercent((z) => Math.min(150, z + 10))}
              aria-label="Zoom in"
              className="text-on-surface-variant hover:text-primary cursor-pointer inline-flex items-center"
            >
              <span className="material-symbols-outlined text-[16px]">zoom_in</span>
            </button>
          </div>
        </div>

        {/* Annotation Tools */}
        <div className="flex items-center gap-gutter-xs overflow-x-auto">
          {(
            [
              { id: 'select', icon: 'text_select_start', label: 'Select text' },
              { id: 'highlight', icon: 'ink_highlighter', label: 'Highlight text' },
              { id: 'underline', icon: 'format_underlined', label: 'Underline text' },
              { id: 'strikeout', icon: 'strikethrough_s', label: 'Strikeout text' },
              { id: 'draw', icon: 'draw', label: 'Freehand draw' },
            ] as Array<{ id: PdfTool; icon: string; label: string }>
          ).map((tool) => (
            <IconButton
              key={tool.id}
              icon={tool.icon}
              size="sm"
              active={activeTool === tool.id}
              aria-label={tool.label}
              title={tool.label}
              onClick={() => onChangeTool(tool.id)}
            />
          ))}

          {activeTool === 'highlight' && (
            <div className="hidden sm:flex items-center gap-1 ml-0.5 px-1.5 py-1 bg-surface-container-low rounded border border-outline-variant">
              {(
                [
                  { id: 'amber', cls: 'bg-amber-300' },
                  { id: 'blue', cls: 'bg-blue-300' },
                  { id: 'emerald', cls: 'bg-emerald-300' },
                  { id: 'rose', cls: 'bg-rose-300' },
                ] as Array<{ id: AnnotationColor; cls: string }>
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onChangeColor(c.id)}
                  aria-label={`Highlight color ${c.id}`}
                  className={`w-3.5 h-3.5 rounded-full ${c.cls} cursor-pointer transition-transform ${
                    activeColor === c.id ? 'ring-2 ring-primary ring-offset-1 scale-110' : ''
                  }`}
                />
              ))}
            </div>
          )}

          {pageStrokes.length > 0 && (
            <button
              type="button"
              onClick={() => onClearStrokes(activeDoc.id, currentPageObj.pageNumber)}
              title="Clear ink drawings on this page"
              className="px-2 py-1 text-label-sm font-label text-error hover:bg-error-container/50 rounded cursor-pointer whitespace-nowrap"
            >
              Clear Ink
            </button>
          )}

          <div className="h-5 w-px bg-outline-variant mx-gutter-xs" />

          <IconButton
            icon="bookmark"
            size="sm"
            filledIcon={Boolean(activeParagraph?.bookmarked)}
            aria-label="Bookmark paragraph"
            title={
              activeParagraph
                ? `Toggle bookmark on Para ${activeParagraph.number}`
                : 'Bookmark paragraph'
            }
            className={activeParagraph?.bookmarked ? 'text-primary' : ''}
            onClick={() => {
              if (activeParagraph) {
                onToggleBookmark(activeDoc.id, currentPageObj.pageNumber, activeParagraph.id);
              }
            }}
          />

          <IconButton
            icon="search"
            size="sm"
            active={searchOpen}
            aria-label="Search within PDF"
            title="Search in PDF"
            onClick={() => setSearchOpen((prev) => !prev)}
          />
        </div>
      </div>

      {/* Inline PDF Search Bar */}
      {searchOpen && (
        <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-md py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <span className="material-symbols-outlined text-[16px] text-on-surface-variant">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search paragraphs (e.g., proportionality, Article 21)..."
              autoFocus
              className="flex-1 text-body-sm text-on-surface bg-transparent focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {searchQuery.trim().length >= 2 && (
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {searchMatches.length} {searchMatches.length === 1 ? 'match' : 'matches'}
              </span>
            )}
            {searchMatches.slice(0, 3).map((m) => (
              <button
                key={m.paragraphId}
                type="button"
                onClick={() => {
                  onChangePage(activeDoc.id, m.pageNumber);
                  setSelectedParagraphId(m.paragraphId);
                  setTimeout(() => {
                    paragraphRefs.current[m.paragraphId]?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'center',
                    });
                  }, 50);
                }}
                className="px-2 py-0.5 rounded bg-accent-blue-soft text-accent-blue font-mono text-mono-sm hover:underline cursor-pointer"
              >
                p.{m.pageNumber} ¶{m.number}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchOpen(false);
              }}
              aria-label="Close search"
              className="text-on-surface-variant hover:text-primary cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>
      )}

      {/* Selection Floating Action Banner */}
      {pendingSelection && (
        <div className="bg-primary text-on-primary px-gutter-md py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="font-mono text-mono-sm bg-primary-container px-2 py-0.5 rounded shrink-0">
              Para {pendingSelection.paragraphNumber}
            </span>
            <span className="text-body-sm truncate">“{pendingSelection.text}”</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onLinkExcerptToCanvas({
                  docId: activeDoc.id,
                  pageNumber: currentPageObj.pageNumber,
                  paragraphId: pendingSelection.paragraphId,
                  paragraphNumber: pendingSelection.paragraphNumber,
                  quote: pendingSelection.text,
                  citation: activeDoc.filename.replace('.pdf', '').replace(/_/g, ' '),
                });
                setPendingSelection(null);
              }}
              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-accent-blue text-on-primary font-label text-label-sm hover:bg-blue-500 cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[14px]">add_link</span>
              Link to Canvas
            </button>
            <button
              type="button"
              onClick={() => setPendingSelection(null)}
              aria-label="Dismiss selection bar"
              className="text-on-primary-container hover:text-white cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>
      )}

      {/* PDF Document Viewport */}
      <div className="flex-1 p-gutter-md sm:p-gutter-lg overflow-y-auto flex justify-center">
        <article
          ref={pageArticleRef}
          style={{
            fontSize: `${currentScale * 100}%`,
          }}
          className={`relative w-full max-w-2xl h-fit bg-surface-container-lowest border border-outline-variant rounded-sm p-5 sm:p-gutter-xl shadow-[0_2px_10px_rgba(0,32,70,0.05)] flex flex-col gap-gutter-md ${
            activeTool === 'draw' ? 'select-none' : ''
          }`}
        >
          {/* Freehand Drawing Overlay */}
          {(activeTool === 'draw' || pageStrokes.length > 0) && (
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              onPointerDown={handleDrawPointerDown}
              onPointerMove={handleDrawPointerMove}
              onPointerUp={handleDrawPointerUp}
              className={`absolute inset-0 w-full h-full z-10 ${
                activeTool === 'draw'
                  ? 'cursor-crosshair pointer-events-auto touch-none'
                  : 'pointer-events-none'
              }`}
            >
              {pageStrokes.map((stroke) => (
                <polyline
                  key={stroke.id}
                  fill="none"
                  stroke={stroke.color}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={stroke.points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                />
              ))}
              {currentStroke.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={currentStroke.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                />
              )}
            </svg>
          )}

          {/* Court Header */}
          {currentPageObj.courtHeader && (
            <header className="border-b border-outline-variant pb-gutter-md text-center flex flex-col gap-gutter-xs">
              <span className="font-mono text-mono-sm text-on-surface-variant tracking-wider uppercase">
                {currentPageObj.courtHeader}
              </span>
              <h2 className="font-headline text-headline-md text-primary text-balance">
                {currentPageObj.caseTitle}
              </h2>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {currentPageObj.citationLine}
              </span>
            </header>
          )}

          {/* Judgment Paragraphs */}
          <div className="flex flex-col gap-gutter-md font-body text-body-md text-on-surface leading-relaxed">
            {currentPageObj.paragraphs.map((paragraph, idx) => {
              const isBookmarkedOrLinked = Boolean(
                paragraph.bookmarked || paragraph.linkedCardId
              );
              const isFocused = focusedParagraphId === paragraph.id;
              const isSelectedPara = selectedParagraphId === paragraph.id;
              const isTrailingMutedPara = false;

              if (isBookmarkedOrLinked) {
                return (
                  <div
                    key={paragraph.id}
                    ref={(el) => {
                      paragraphRefs.current[paragraph.id] = el;
                    }}
                    onClick={() => setSelectedParagraphId(paragraph.id)}
                    onMouseUp={() => handleParagraphMouseUp(paragraph)}
                    className={`group relative pl-gutter-md border-l-2 border-accent-blue bg-accent-blue-soft/30 py-gutter-sm pr-gutter-sm rounded-r transition-shadow ${
                      isFocused ? 'animate-pulse-focus' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between mb-gutter-xs gap-2">
                      <span className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-accent-blue tabular-nums">
                        <span
                          className="material-symbols-outlined text-[14px]"
                          style={{ fontVariationSettings: "'FILL' 1" }}
                          aria-hidden="true"
                        >
                          bookmark
                        </span>
                        Para {paragraph.number} •{' '}
                        {paragraph.linkedCardId ? 'Linked to Workspace' : 'Bookmarked'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {paragraph.annotations.length > 0 && isSelectedPara && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onClearParagraphAnnotations(
                                activeDoc.id,
                                currentPageObj.pageNumber,
                                paragraph.id
                              );
                            }}
                            title="Clear annotations in this paragraph"
                            className="font-label text-label-sm text-on-surface-variant hover:text-error px-1.5 py-0.5 rounded bg-surface-container-lowest border border-outline-variant cursor-pointer"
                          >
                            Clear marks
                          </button>
                        )}
                        {paragraph.linkedCardId ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (paragraph.linkedCardId) {
                                onFocusCard(paragraph.linkedCardId);
                              }
                            }}
                            className="font-label text-label-sm text-primary bg-surface-container-lowest border border-outline-variant px-gutter-sm py-0.5 rounded-sm hover:border-accent-blue hover:text-accent-blue transition-colors cursor-pointer"
                          >
                            {paragraph.linkedLabel ?? 'View Card →'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onLinkExcerptToCanvas({
                                docId: activeDoc.id,
                                pageNumber: currentPageObj.pageNumber,
                                paragraphId: paragraph.id,
                                paragraphNumber: paragraph.number,
                                quote: paragraph.text,
                                citation: activeDoc.filename
                                  .replace('.pdf', '')
                                  .replace(/_/g, ' '),
                              });
                            }}
                            className="font-label text-label-sm text-accent-blue bg-surface-container-lowest border border-outline-variant px-gutter-sm py-0.5 rounded-sm hover:border-accent-blue cursor-pointer"
                          >
                            + Link to Canvas
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-pretty">
                      <span className="font-mono text-mono-sm text-on-surface-variant mr-gutter-sm tabular-nums">
                        {paragraph.number}.
                      </span>
                      {renderAnnotatedText(paragraph, searchQuery)}
                    </p>
                  </div>
                );
              }

              return (
                <div
                  key={paragraph.id}
                  ref={(el) => {
                    paragraphRefs.current[paragraph.id] = el;
                  }}
                  onClick={() => setSelectedParagraphId(paragraph.id)}
                  onMouseUp={() => handleParagraphMouseUp(paragraph)}
                  className={`group relative rounded px-2 py-1 -mx-2 transition-colors ${
                    isSelectedPara
                      ? 'bg-surface-container-low/70'
                      : 'hover:bg-surface-container-low/40'
                  } ${isFocused ? 'animate-pulse-focus ring-1 ring-accent-blue' : ''}`}
                >
                  <p
                    className={`text-pretty ${
                      isTrailingMutedPara ? 'text-on-surface-variant' : ''
                    }`}
                  >
                    <span className="font-mono text-mono-sm text-on-surface-variant mr-gutter-sm tabular-nums">
                      {paragraph.number}.
                    </span>
                    {renderAnnotatedText(paragraph, searchQuery)}
                  </p>
                  <div className="mt-1 hidden group-hover:flex items-center justify-end gap-2">
                    {paragraph.annotations.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClearParagraphAnnotations(
                            activeDoc.id,
                            currentPageObj.pageNumber,
                            paragraph.id
                          );
                        }}
                        className="font-label text-label-sm text-on-surface-variant hover:text-error cursor-pointer"
                      >
                        Clear marks
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onLinkExcerptToCanvas({
                          docId: activeDoc.id,
                          pageNumber: currentPageObj.pageNumber,
                          paragraphId: paragraph.id,
                          paragraphNumber: paragraph.number,
                          quote: paragraph.text,
                          citation: activeDoc.filename.replace('.pdf', '').replace(/_/g, ' '),
                        });
                      }}
                      className="font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
                    >
                      + Send Para {paragraph.number} to Canvas
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </article>
      </div>
    </section>
  );
};
