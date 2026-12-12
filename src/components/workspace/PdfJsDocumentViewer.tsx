import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  AnnotationColor,
  DocumentPage,
  FreehandStroke,
  PdfHighlightRect,
  PdfTool,
  TextSpanAnnotation,
} from '../../types/workspace';
import {
  formatPdfJsError,
  isRenderingCancelledError,
  loadPdfDocumentFromBlob,
  TextLayer,
} from '../../services/pdf/pdfjsRuntime';
import {
  OcrRecognizedBlock,
  PdfTextEditOperation,
} from '../../types/pdfEditor';
import { PdfEditSubTool } from './PdfEditToolbar';
import { PdfPageEditLayer } from './PdfPageEditLayer';

export interface PdfSelectionPayload {
  pageNumber: number;
  text: string;
  rects: PdfHighlightRect[];
  estimatedFontSizePt?: number;
  sampledBackgroundHex?: string;
}

export interface PdfScrollRequest {
  pageNumber: number;
  nonce: number;
}

interface PdfJsDocumentViewerProps {
  docId: string;
  filename: string;
  pdfBlob: Blob;
  zoomPercent: number;
  fitToWidth: boolean;
  activeTool: PdfTool;
  editMode: boolean;
  editSubTool: PdfEditSubTool;
  edits: PdfTextEditOperation[];
  selectedEditId: string | null;
  ocrBlocksByPage: Record<number, OcrRecognizedBlock[]>;
  scannedPages: number[];
  previewOriginalOnly?: boolean;
  searchQuery: string;
  pagesMetadata: DocumentPage[];
  strokes: FreehandStroke[];
  scrollRequest: PdfScrollRequest | null;
  focusedPageNumber: number | null;
  onDocumentLoaded: (numPages: number) => void;
  onPdfDocReady?: (doc: PDFDocumentProxy | null) => void;
  onVisiblePageChange: (pageNumber: number) => void;
  onComputedFitZoom?: (percent: number) => void;
  onTextSelected: (selection: PdfSelectionPayload) => void;
  onSelectEdit: (editId: string | null) => void;
  onUpdateEdit: (
    editId: string,
    patch: Partial<PdfTextEditOperation>,
    recordHistory?: boolean
  ) => void;
  onClickAddTextAt: (pageNumber: number, x: number, y: number) => void;
  onClickOcrBlock: (block: OcrRecognizedBlock, sampledBackgroundHex?: string) => void;
  onTogglePageBookmark: (pageNumber: number) => void;
  onClearPageAnnotations: (pageNumber: number) => void;
  onAddStroke: (pageNumber: number, points: Array<{ x: number; y: number }>) => void;
  onClearStrokes: (pageNumber: number) => void;
  onFocusCard: (cardId: string) => void;
  onSwitchToAnnotatedView: () => void;
  onReattachLocalPdf?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  reattachingPdf?: boolean;
}

function sampleCanvasBackgroundHex(
  canvas: HTMLCanvasElement | null,
  rect: { x: number; y: number; width: number; height: number } | undefined
): string {
  if (!canvas || !rect || canvas.width <= 4 || canvas.height <= 4) {
    return '#FFFFFF';
  }
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return '#FFFFFF';
    const px = Math.max(1, Math.min(canvas.width - 2, Math.floor(rect.x * canvas.width)));
    const py = Math.max(1, Math.min(canvas.height - 2, Math.floor(rect.y * canvas.height)));
    const rx = Math.max(
      1,
      Math.min(canvas.width - 2, Math.floor((rect.x + rect.width) * canvas.width))
    );
    const by = Math.max(
      1,
      Math.min(canvas.height - 2, Math.floor((rect.y + rect.height) * canvas.height))
    );
    const probePoints = [
      [Math.max(0, px - 2), Math.max(0, py - 2)],
      [Math.min(canvas.width - 1, rx + 2), Math.max(0, py - 2)],
      [Math.max(0, px - 2), Math.min(canvas.height - 1, by + 2)],
      [Math.min(canvas.width - 1, rx + 2), Math.min(canvas.height - 1, by + 2)],
    ];
    let bestLuma = -1;
    let bestHex = '#FFFFFF';
    for (const [sx, sy] of probePoints) {
      const data = ctx.getImageData(sx, sy, 1, 1).data;
      const r = data[0];
      const g = data[1];
      const b = data[2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      // Pick the lightest nearby background pixel (avoids sampling dark ink strokes)
      if (luma > bestLuma) {
        bestLuma = luma;
        bestHex = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b
          .toString(16)
          .padStart(2, '0')}`.toUpperCase();
      }
    }
    return bestLuma >= 140 ? bestHex : '#FFFFFF';
  } catch {
    return '#FFFFFF';
  }
}

const HIGHLIGHT_FILL_MAP: Record<AnnotationColor, string> = {
  amber: 'rgba(253, 224, 71, 0.42)',
  blue: 'rgba(147, 197, 253, 0.42)',
  emerald: 'rgba(110, 231, 183, 0.42)',
  rose: 'rgba(253, 164, 175, 0.42)',
};

const UNDERLINE_COLOR_MAP: Record<AnnotationColor, string> = {
  amber: '#D97706',
  blue: '#2563EB',
  emerald: '#059669',
  rose: '#E11D48',
};

interface PdfPageCanvasCardProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  totalPages: number;
  scale: number;
  estimatedAspectRatio: number;
  estimatedBaseWidth: number;
  activeTool: PdfTool;
  editMode: boolean;
  editSubTool: PdfEditSubTool;
  pageEdits: PdfTextEditOperation[];
  ocrBlocks: OcrRecognizedBlock[];
  isScannedPage: boolean;
  previewOriginalOnly: boolean;
  selectedEditId: string | null;
  searchQuery: string;
  pageMeta?: DocumentPage;
  pageStrokes: FreehandStroke[];
  isFocused: boolean;
  shouldRender: boolean;
  onRegisterElement: (pageNumber: number, el: HTMLDivElement | null) => void;
  onTextSelected: (selection: PdfSelectionPayload) => void;
  onSelectEdit: (editId: string | null) => void;
  onUpdateEdit: (
    editId: string,
    patch: Partial<PdfTextEditOperation>,
    recordHistory?: boolean
  ) => void;
  onClickAddTextAt: (pageNumber: number, x: number, y: number) => void;
  onClickOcrBlock: (block: OcrRecognizedBlock, sampledBackgroundHex?: string) => void;
  onToggleBookmark: () => void;
  onClearPageAnnotations: () => void;
  onAddStroke: (points: Array<{ x: number; y: number }>) => void;
  onClearStrokes: () => void;
  onFocusCard: (cardId: string) => void;
}

const PdfPageCanvasCard: React.FC<PdfPageCanvasCardProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    totalPages,
    scale,
    estimatedAspectRatio,
    estimatedBaseWidth,
    activeTool,
    editMode,
    editSubTool,
    pageEdits,
    ocrBlocks,
    isScannedPage,
    previewOriginalOnly,
    selectedEditId,
    searchQuery,
    pageMeta,
    pageStrokes,
    isFocused,
    shouldRender,
    onRegisterElement,
    onTextSelected,
    onSelectEdit,
    onUpdateEdit,
    onClickAddTextAt,
    onClickOcrBlock,
    onToggleBookmark,
    onClearPageAnnotations,
    onAddStroke,
    onClearStrokes,
    onFocusCard,
  }) => {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const pageSurfaceRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);

    const [pageDimensions, setPageDimensions] = useState<{ width: number; height: number }>(() => ({
      width: Math.round(estimatedBaseWidth * scale),
      height: Math.round(estimatedBaseWidth * scale * estimatedAspectRatio),
    }));
    const [renderStatus, setRenderStatus] = useState<'idle' | 'rendering' | 'rendered' | 'error'>(
      'idle'
    );
    const [pageError, setPageError] = useState<string | null>(null);

    const [isDrawing, setIsDrawing] = useState(false);
    const [currentStroke, setCurrentStroke] = useState<Array<{ x: number; y: number }>>([]);

    const setCardRef = useCallback(
      (el: HTMLDivElement | null) => {
        wrapperRef.current = el;
        onRegisterElement(pageNumber, el);
      },
      [onRegisterElement, pageNumber]
    );

    // Keep placeholder size updated with scale before page renders
    useEffect(() => {
      if (renderStatus === 'idle') {
        setPageDimensions({
          width: Math.round(estimatedBaseWidth * scale),
          height: Math.round(estimatedBaseWidth * scale * estimatedAspectRatio),
        });
      }
    }, [estimatedAspectRatio, estimatedBaseWidth, renderStatus, scale]);

    // Render PDF page canvas + selectable text layer via PDF.js
    useEffect(() => {
      if (!shouldRender) return;

      let cancelled = false;
      let renderTask: RenderTask | null = null;
      let textLayerInstance: TextLayer | null = null;

      const renderPage = async () => {
        setRenderStatus('rendering');
        setPageError(null);

        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const viewport = page.getViewport({ scale });
          const cssWidth = Math.floor(viewport.width);
          const cssHeight = Math.floor(viewport.height);
          setPageDimensions({ width: cssWidth, height: cssHeight });

          const canvas = canvasRef.current;
          if (!canvas || cancelled) return;

          const outputScale = Math.min(window.devicePixelRatio || 1, 2.5);
          canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
          canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
          canvas.style.width = `${cssWidth}px`;
          canvas.style.height = `${cssHeight}px`;

          const canvasContext = canvas.getContext('2d', { alpha: false });
          if (!canvasContext) {
            throw new Error('Unable to acquire 2D canvas context for PDF rendering.');
          }

          canvasContext.setTransform(1, 0, 0, 1, 0, 0);
          canvasContext.fillStyle = '#FFFFFF';
          canvasContext.fillRect(0, 0, canvas.width, canvas.height);

          const transform =
            outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

          renderTask = page.render({
            canvas,
            canvasContext,
            viewport,
            transform,
          });

          await renderTask.promise;
          if (cancelled) return;

          // Build PDF.js selectable text layer aligned pixel-for-pixel over canvas
          const textContainer = textLayerRef.current;
          if (textContainer && !cancelled) {
            textContainer.innerHTML = '';
            textContainer.style.setProperty('--total-scale-factor', String(viewport.scale));
            textContainer.style.setProperty('--scale-round-x', '1px');
            textContainer.style.setProperty('--scale-round-y', '1px');
            textContainer.style.width = `${cssWidth}px`;
            textContainer.style.height = `${cssHeight}px`;

            const textContent = await page.getTextContent();
            if (cancelled) return;

            textLayerInstance = new TextLayer({
              textContentSource: textContent,
              container: textContainer,
              viewport,
            });

            await textLayerInstance.render();
          }

          if (!cancelled) {
            setRenderStatus('rendered');
          }
        } catch (err) {
          if (cancelled || isRenderingCancelledError(err)) return;
          setRenderStatus('error');
          setPageError(formatPdfJsError(err));
        }
      };

      void renderPage();

      return () => {
        cancelled = true;
        if (renderTask) {
          try {
            renderTask.cancel();
          } catch {
            // Ignore cancellation race
          }
        }
        if (textLayerInstance) {
          try {
            textLayerInstance.cancel();
          } catch {
            // Ignore cancellation race
          }
        }
      };
    }, [pdfDoc, pageNumber, scale, shouldRender]);

    // Highlight matching search spans directly in the rendered PDF text layer
    useEffect(() => {
      const container = textLayerRef.current;
      if (!container || renderStatus !== 'rendered') return;
      const query = searchQuery.trim().toLowerCase();
      const spans = container.querySelectorAll('span');
      spans.forEach((span) => {
        const text = (span.textContent ?? '').toLowerCase();
        if (query.length >= 2 && text.includes(query)) {
          span.style.backgroundColor = 'rgba(37, 99, 235, 0.25)';
          span.style.borderRadius = '2px';
        } else {
          span.style.backgroundColor = '';
          span.style.borderRadius = '';
        }
      });
    }, [searchQuery, renderStatus]);

    const handleTextMouseUp = () => {
      if (activeTool === 'draw') return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

      const selectedText = selection.toString().replace(/\s+/g, ' ').trim();
      if (selectedText.length < 2) return;

      const surface = pageSurfaceRef.current;
      const textLayer = textLayerRef.current;
      if (!surface || !textLayer) return;

      const range = selection.getRangeAt(0);
      if (
        !textLayer.contains(range.startContainer) &&
        !textLayer.contains(range.endContainer)
      ) {
        return;
      }

      const surfaceRect = surface.getBoundingClientRect();
      if (surfaceRect.width <= 0 || surfaceRect.height <= 0) return;

      const clientRects = Array.from(range.getClientRects());
      const rects: PdfHighlightRect[] = [];
      let totalLineHeightPx = 0;
      for (const r of clientRects) {
        if (r.width < 1 || r.height < 1) continue;
        const x = Math.max(0, Math.min(1, (r.left - surfaceRect.left) / surfaceRect.width));
        const y = Math.max(0, Math.min(1, (r.top - surfaceRect.top) / surfaceRect.height));
        const width = Math.max(0, Math.min(1 - x, r.width / surfaceRect.width));
        const height = Math.max(0, Math.min(1 - y, r.height / surfaceRect.height));
        if (width > 0.002 && height > 0.002) {
          rects.push({ x, y, width, height });
          totalLineHeightPx += r.height;
        }
      }

      const avgHeightPx = rects.length > 0 ? totalLineHeightPx / rects.length : 14 * scale;
      const estimatedFontSizePt = Math.max(
        8,
        Math.min(48, Math.round((avgHeightPx / Math.max(0.25, scale)) * 0.82))
      );
      const sampledBackgroundHex = sampleCanvasBackgroundHex(canvasRef.current, rects[0]);

      onTextSelected({
        pageNumber,
        text: selectedText,
        rects,
        estimatedFontSizePt,
        sampledBackgroundHex,
      });

      if (
        !editMode &&
        (activeTool === 'highlight' || activeTool === 'underline' || activeTool === 'strikeout')
      ) {
        selection.removeAllRanges();
      }
    };

    const handleDrawPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
      if (activeTool !== 'draw') return;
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
        onAddStroke(currentStroke);
      }
      setCurrentStroke([]);
    };

    // Collect visual overlay annotations & bookmarks for this page
    const pageAnnotations = useMemo(() => {
      const list: TextSpanAnnotation[] = [];
      for (const p of pageMeta?.paragraphs ?? []) {
        for (const ann of p.annotations) {
          if (ann.rects && ann.rects.length > 0) {
            list.push(ann);
          }
        }
      }
      return list;
    }, [pageMeta]);

    const isBookmarked = useMemo(
      () => Boolean(pageMeta?.paragraphs.some((p) => p.bookmarked)),
      [pageMeta]
    );

    const linkedParagraph = useMemo(
      () => pageMeta?.paragraphs.find((p) => Boolean(p.linkedCardId)),
      [pageMeta]
    );

    return (
      <div
        ref={setCardRef}
        data-pdf-page={pageNumber}
        className={`flex flex-col items-center gap-1.5 w-fit max-w-full ${
          isFocused ? 'animate-pulse-focus rounded-sm' : ''
        }`}
      >
        {/* Subtle per-page metadata strip */}
        <div
          style={{ width: `${pageDimensions.width}px` }}
          className="max-w-full flex items-center justify-between gap-2 px-1"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              Page {pageNumber} of {totalPages}
            </span>
            {isScannedPage && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-warning-container/70 text-warning font-mono text-[10px]">
                <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                  document_scanner
                </span>
                Scanned
              </span>
            )}
            {pageEdits.length > 0 && !previewOriginalOnly && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-accent-blue-soft text-accent-blue font-mono text-[10px]">
                {pageEdits.length} {pageEdits.length === 1 ? 'edit' : 'edits'}
              </span>
            )}
            {isBookmarked && (
              <span className="inline-flex items-center gap-0.5 font-mono text-mono-sm text-accent-blue">
                <span
                  className="material-symbols-outlined text-[13px]"
                  style={{ fontVariationSettings: "'FILL' 1" }}
                  aria-hidden="true"
                >
                  bookmark
                </span>
                Bookmarked
              </span>
            )}
            {linkedParagraph?.linkedCardId && (
              <button
                type="button"
                onClick={() => {
                  if (linkedParagraph.linkedCardId) {
                    onFocusCard(linkedParagraph.linkedCardId);
                  }
                }}
                className="font-label text-label-sm text-accent-blue bg-surface-container-lowest border border-outline-variant px-2 py-0.5 rounded-sm hover:border-accent-blue transition-colors cursor-pointer"
              >
                {linkedParagraph.linkedLabel ?? 'View Excerpt →'}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {pageAnnotations.length > 0 && (
              <button
                type="button"
                onClick={onClearPageAnnotations}
                className="font-label text-label-sm text-on-surface-variant hover:text-error cursor-pointer"
                title="Clear highlights and marks on this page"
              >
                Clear marks ({pageAnnotations.length})
              </button>
            )}
            {pageStrokes.length > 0 && (
              <button
                type="button"
                onClick={onClearStrokes}
                className="font-label text-label-sm text-on-surface-variant hover:text-error cursor-pointer"
                title="Clear freehand drawings on this page"
              >
                Clear ink
              </button>
            )}
            <button
              type="button"
              onClick={onToggleBookmark}
              aria-label={`Bookmark page ${pageNumber}`}
              title={isBookmarked ? `Remove bookmark on page ${pageNumber}` : `Bookmark page ${pageNumber}`}
              className={`inline-flex items-center p-0.5 rounded hover:bg-surface-container cursor-pointer ${
                isBookmarked ? 'text-primary' : 'text-on-surface-variant'
              }`}
            >
              <span
                className="material-symbols-outlined text-[16px]"
                style={isBookmarked ? { fontVariationSettings: "'FILL' 1" } : undefined}
              >
                bookmark
              </span>
            </button>
          </div>
        </div>

        {/* Rendered PDF Page Canvas + Overlays */}
        <div
          ref={pageSurfaceRef}
          style={{
            width: `${pageDimensions.width}px`,
            height: `${pageDimensions.height}px`,
          }}
          className={`relative bg-white border border-outline-variant rounded-sm shadow-[0_2px_10px_rgba(0,32,70,0.08)] overflow-hidden ${
            activeTool === 'draw' ? 'select-none' : ''
          }`}
        >
          {/* 1. PDF.js Canvas Layer */}
          <canvas
            ref={canvasRef}
            className="block w-full h-full"
            aria-label={`PDF page ${pageNumber}`}
          />

          {/* 2. Persisted Highlights / Underlines / Strikeouts Overlay */}
          {pageAnnotations.length > 0 && (
            <div className="pointer-events-none absolute inset-0 z-[2]">
              {pageAnnotations.map((ann) =>
                (ann.rects ?? []).map((rect, idx) => {
                  const baseStyle: React.CSSProperties = {
                    left: `${rect.x * 100}%`,
                    top: `${rect.y * 100}%`,
                    width: `${rect.width * 100}%`,
                    height: `${rect.height * 100}%`,
                  };

                  if (ann.style === 'highlight') {
                    return (
                      <div
                        key={`${ann.id}-${idx}`}
                        style={{
                          ...baseStyle,
                          backgroundColor: HIGHLIGHT_FILL_MAP[ann.color],
                          mixBlendMode: 'multiply',
                        }}
                        className="absolute rounded-[2px]"
                      />
                    );
                  }
                  if (ann.style === 'underline') {
                    return (
                      <div
                        key={`${ann.id}-${idx}`}
                        style={{
                          ...baseStyle,
                          borderBottom: `2px solid ${UNDERLINE_COLOR_MAP[ann.color]}`,
                        }}
                        className="absolute"
                      />
                    );
                  }
                  return (
                    <div
                      key={`${ann.id}-${idx}`}
                      style={baseStyle}
                      className="absolute flex items-center"
                    >
                      <div className="w-full h-[2px] bg-error/85" />
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* 3. PDF.js Selectable Text Layer */}
          <div
            ref={textLayerRef}
            onMouseUp={handleTextMouseUp}
            className={`pdfjs-text-layer z-[3] ${
              (!editMode && activeTool === 'draw') || (editMode && editSubTool === 'add_text')
                ? 'pointer-events-none'
                : 'pointer-events-auto'
            }`}
          />

          {/* 4. Freehand Ink Drawing SVG Layer */}
          {((!editMode && activeTool === 'draw') || pageStrokes.length > 0) && (
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              onPointerDown={handleDrawPointerDown}
              onPointerMove={handleDrawPointerMove}
              onPointerUp={handleDrawPointerUp}
              className={`absolute inset-0 w-full h-full z-[4] ${
                !editMode && activeTool === 'draw'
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

          {/* 5. Interactive PDF Text Editing & OCR Layer */}
          {!previewOriginalOnly && (
            <PdfPageEditLayer
              pageNumber={pageNumber}
              pageWidthCss={pageDimensions.width}
              pageHeightCss={pageDimensions.height}
              scale={scale}
              editMode={editMode}
              editSubTool={editSubTool}
              pageEdits={pageEdits}
              ocrBlocks={ocrBlocks}
              selectedEditId={selectedEditId}
              onSelectEdit={onSelectEdit}
              onUpdateEdit={onUpdateEdit}
              onClickAddTextAt={onClickAddTextAt}
              onClickOcrBlock={(block) => {
                const bgHex = sampleCanvasBackgroundHex(canvasRef.current, block);
                onClickOcrBlock(block, bgHex);
              }}
            />
          )}

          {/* Loading placeholder overlay */}
          {renderStatus !== 'rendered' && renderStatus !== 'error' && (
            <div className="absolute inset-0 z-[9] bg-surface-container-lowest/90 flex items-center justify-center">
              <div className="inline-flex items-center gap-2 font-mono text-mono-sm text-on-surface-variant">
                <span
                  className="material-symbols-outlined text-[18px] text-primary animate-spin"
                  aria-hidden="true"
                >
                  progress_activity
                </span>
                <span>Rendering page {pageNumber}...</span>
              </div>
            </div>
          )}

          {/* Per-page error overlay */}
          {renderStatus === 'error' && (
            <div className="absolute inset-0 z-[5] bg-surface-container-lowest flex flex-col items-center justify-center p-6 text-center gap-2">
              <span className="material-symbols-outlined text-[24px] text-error" aria-hidden="true">
                broken_image
              </span>
              <span className="font-title text-title-sm text-error">
                Unable to render page {pageNumber}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant max-w-sm">
                {pageError}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }
);

PdfPageCanvasCard.displayName = 'PdfPageCanvasCard';

export const PdfJsDocumentViewer: React.FC<PdfJsDocumentViewerProps> = ({
  docId,
  filename,
  pdfBlob,
  zoomPercent,
  fitToWidth,
  activeTool,
  editMode,
  editSubTool,
  edits,
  selectedEditId,
  ocrBlocksByPage,
  scannedPages,
  previewOriginalOnly = false,
  searchQuery,
  pagesMetadata,
  strokes,
  scrollRequest,
  focusedPageNumber,
  onDocumentLoaded,
  onPdfDocReady,
  onVisiblePageChange,
  onComputedFitZoom,
  onTextSelected,
  onSelectEdit,
  onUpdateEdit,
  onClickAddTextAt,
  onClickOcrBlock,
  onTogglePageBookmark,
  onClearPageAnnotations,
  onAddStroke,
  onClearStrokes,
  onFocusCard,
  onSwitchToAnnotatedView,
  onReattachLocalPdf,
  reattachingPdf = false,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const lastReportedPageRef = useRef<number>(1);
  const programmaticScrollUntilRef = useRef<number>(0);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [basePageSize, setBasePageSize] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });
  const [containerWidth, setContainerWidth] = useState<number>(720);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renderedPages, setRenderedPages] = useState<Set<number>>(() => new Set([1, 2]));

  // Keep container width measured for responsive Fit-to-Width zoom
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.max(260, el.clientWidth - 40);
      setContainerWidth((prev) => (Math.abs(prev - next) > 2 ? next : prev));
    };

    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Load PDF binary from IndexedDB Blob via PDF.js (no iframe, no blob: URL)
  useEffect(() => {
    let active = true;
    let loadedDoc: PDFDocumentProxy | null = null;

    setLoadState('loading');
    setLoadError(null);
    setPdfDoc(null);
    setNumPages(0);
    setRenderedPages(new Set([1, 2, 3]));
    pageElementsRef.current.clear();

    loadPdfDocumentFromBlob(pdfBlob)
      .then(async (doc) => {
        if (!active) {
          await doc.loadingTask.destroy().catch(() => {});
          return;
        }
        loadedDoc = doc;

        try {
          const firstPage = await doc.getPage(1);
          if (!active) return;
          const baseViewport = firstPage.getViewport({ scale: 1 });
          setBasePageSize({
            width: Math.max(100, baseViewport.width),
            height: Math.max(100, baseViewport.height),
          });
          firstPage.cleanup();
        } catch {
          // Keep standard US Letter fallback aspect ratio
        }

        if (!active) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoadState('ready');
        onDocumentLoaded(doc.numPages);
        onPdfDocReady?.(doc);
      })
      .catch((err) => {
        if (!active) return;
        setLoadState('error');
        setLoadError(formatPdfJsError(err));
        onPdfDocReady?.(null);
      });

    return () => {
      active = false;
      onPdfDocReady?.(null);
      if (loadedDoc) {
        loadedDoc.loadingTask.destroy().catch(() => {});
      }
    };
  }, [docId, pdfBlob, onDocumentLoaded, onPdfDocReady]);

  // Compute effective render scale
  const effectiveScale = useMemo(() => {
    if (fitToWidth) {
      const raw = containerWidth / Math.max(100, basePageSize.width);
      return Math.max(0.5, Math.min(2.5, Number(raw.toFixed(3))));
    }
    return Math.max(0.5, Math.min(2.5, zoomPercent / 100));
  }, [basePageSize.width, containerWidth, fitToWidth, zoomPercent]);

  useEffect(() => {
    if (fitToWidth && onComputedFitZoom) {
      onComputedFitZoom(Math.round(effectiveScale * 100));
    }
  }, [effectiveScale, fitToWidth, onComputedFitZoom]);

  const registerPageElement = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current.set(pageNumber, el);
    } else {
      pageElementsRef.current.delete(pageNumber);
    }
  }, []);

  // Lazy-render visible pages (+ 2 page buffer) and track active page on scroll
  useEffect(() => {
    if (loadState !== 'ready' || numPages <= 0) return;
    const root = scrollContainerRef.current;
    if (!root) return;

    const visibleRatios = new Map<number, number>();

    const observer = new IntersectionObserver(
      (entries) => {
        const newlyNeeded: number[] = [];

        for (const entry of entries) {
          const pageAttr = entry.target.getAttribute('data-pdf-page');
          const pageNum = pageAttr ? Number(pageAttr) : NaN;
          if (!Number.isFinite(pageNum)) continue;

          if (entry.isIntersecting) {
            visibleRatios.set(pageNum, entry.intersectionRatio);
            for (let p = Math.max(1, pageNum - 2); p <= Math.min(numPages, pageNum + 2); p++) {
              newlyNeeded.push(p);
            }
          } else {
            visibleRatios.delete(pageNum);
          }
        }

        if (newlyNeeded.length > 0) {
          setRenderedPages((prev) => {
            let changed = false;
            const next = new Set(prev);
            for (const p of newlyNeeded) {
              if (!next.has(p)) {
                next.add(p);
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }

        if (Date.now() < programmaticScrollUntilRef.current) return;

        // Pick the page occupying the largest intersection ratio
        let bestPage: number | null = null;
        let bestRatio = -1;
        visibleRatios.forEach((ratio, p) => {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = p;
          }
        });

        if (bestPage !== null && bestPage !== lastReportedPageRef.current) {
          lastReportedPageRef.current = bestPage;
          onVisiblePageChange(bestPage);
        }
      },
      {
        root,
        rootMargin: '250px 0px 250px 0px',
        threshold: [0.05, 0.25, 0.5, 0.75],
      }
    );

    pageElementsRef.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [loadState, numPages, onVisiblePageChange]);

  // Smoothly scroll to requested page when toolbar nav or canvas jump is triggered
  useEffect(() => {
    if (!scrollRequest || loadState !== 'ready') return;
    const targetPage = Math.max(1, Math.min(numPages || 1, scrollRequest.pageNumber));
    const el = pageElementsRef.current.get(targetPage);

    setRenderedPages((prev) => {
      const next = new Set(prev);
      for (let p = Math.max(1, targetPage - 1); p <= Math.min(numPages, targetPage + 1); p++) {
        next.add(p);
      }
      return next;
    });

    if (el) {
      lastReportedPageRef.current = targetPage;
      programmaticScrollUntilRef.current = Date.now() + 650;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [scrollRequest, loadState, numPages]);

  const pageNumbers = useMemo(
    () => Array.from({ length: numPages }, (_, idx) => idx + 1),
    [numPages]
  );

  const pageMetaByNumber = useMemo(() => {
    const map = new Map<number, DocumentPage>();
    for (const p of pagesMetadata) {
      map.set(p.pageNumber, p);
    }
    return map;
  }, [pagesMetadata]);

  const estimatedAspectRatio = basePageSize.height / Math.max(1, basePageSize.width);

  return (
    <div className="w-full h-full flex flex-col min-h-0">
      {/* Compact Local Storage & Mode Bar */}
      <div className="px-3 py-1.5 bg-surface-container-low border-b border-outline-variant flex flex-wrap items-center justify-between gap-2 shrink-0">
        <span className="font-mono text-mono-sm text-on-surface-variant inline-flex items-center gap-1.5 truncate">
          <span className="material-symbols-outlined text-[14px] text-primary" aria-hidden="true">
            hard_drive
          </span>
          <span className="truncate">
            Local PDF ({filename}) — stored in this browser (does not sync across devices)
          </span>
        </span>
        <button
          type="button"
          onClick={onSwitchToAnnotatedView}
          className="font-label text-label-sm text-accent-blue hover:underline cursor-pointer shrink-0"
        >
          Switch to Annotated View
        </button>
      </div>

      {/* Scrollable PDF.js Canvas Viewport */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto p-gutter-md sm:p-gutter-lg bg-surface-container-low"
      >
        {loadState === 'loading' && (
          <div className="w-full h-full min-h-[360px] flex flex-col items-center justify-center gap-3 text-center">
            <span
              className="material-symbols-outlined text-[28px] text-primary animate-spin"
              aria-hidden="true"
            >
              progress_activity
            </span>
            <div className="font-title text-title-sm text-primary">
              Rendering PDF document...
            </div>
            <p className="font-body text-body-sm text-on-surface-variant max-w-sm">
              Loading pages directly from local IndexedDB storage with PDF.js.
            </p>
          </div>
        )}

        {loadState === 'error' && (
          <div className="w-full h-full min-h-[360px] flex items-center justify-center">
            <div
              role="alert"
              className="w-full max-w-md bg-surface-container-lowest border border-error/40 rounded-lg p-6 shadow-[0_2px_10px_rgba(0,32,70,0.05)] flex flex-col items-center text-center gap-3"
            >
              <div className="w-11 h-11 rounded bg-error-container text-error flex items-center justify-center">
                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                  error
                </span>
              </div>
              <h3 className="font-title text-title-md text-primary">
                Unable to Display PDF
              </h3>
              <p className="font-body text-body-sm text-on-surface-variant">
                {loadError || 'This PDF file is corrupted, invalid, or cannot be decoded.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {onReattachLocalPdf && (
                  <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer">
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      upload_file
                    </span>
                    <span>{reattachingPdf ? 'Replacing...' : 'Replace PDF File'}</span>
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      disabled={reattachingPdf}
                      onChange={onReattachLocalPdf}
                      className="hidden"
                    />
                  </label>
                )}
                <button
                  type="button"
                  onClick={onSwitchToAnnotatedView}
                  className="px-3.5 py-2 rounded border border-outline-variant bg-surface-container-lowest font-label text-label-sm text-on-surface hover:bg-surface-container cursor-pointer"
                >
                  Open Annotated View
                </button>
              </div>
            </div>
          </div>
        )}

        {loadState === 'ready' && pdfDoc && (
          <div className="flex flex-col items-center gap-6 pb-8 min-w-fit mx-auto">
            {pageNumbers.map((pageNumber) => (
              <PdfPageCanvasCard
                key={`${docId}-p-${pageNumber}`}
                pdfDoc={pdfDoc}
                pageNumber={pageNumber}
                totalPages={numPages}
                scale={effectiveScale}
                estimatedAspectRatio={estimatedAspectRatio}
                estimatedBaseWidth={basePageSize.width}
                activeTool={activeTool}
                editMode={editMode}
                editSubTool={editSubTool}
                pageEdits={edits.filter((e) => e.pageNumber === pageNumber)}
                ocrBlocks={ocrBlocksByPage[pageNumber] ?? []}
                isScannedPage={scannedPages.includes(pageNumber)}
                previewOriginalOnly={previewOriginalOnly}
                selectedEditId={selectedEditId}
                searchQuery={searchQuery}
                pageMeta={pageMetaByNumber.get(pageNumber)}
                pageStrokes={strokes.filter((s) => s.pageNumber === pageNumber)}
                isFocused={focusedPageNumber === pageNumber}
                shouldRender={renderedPages.has(pageNumber)}
                onRegisterElement={registerPageElement}
                onTextSelected={onTextSelected}
                onSelectEdit={onSelectEdit}
                onUpdateEdit={onUpdateEdit}
                onClickAddTextAt={onClickAddTextAt}
                onClickOcrBlock={onClickOcrBlock}
                onToggleBookmark={() => onTogglePageBookmark(pageNumber)}
                onClearPageAnnotations={() => onClearPageAnnotations(pageNumber)}
                onAddStroke={(points) => onAddStroke(pageNumber, points)}
                onClearStrokes={() => onClearStrokes(pageNumber)}
                onFocusCard={onFocusCard}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
