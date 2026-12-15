import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  AnnotationColor,
  DocumentCloudSyncStatus,
  DocumentPage,
  FreehandStroke,
  PdfHighlightRect,
  PdfInkSettings,
  PdfStrokePoint,
  PdfTool,
  StrokeCoordSpace,
  TextSpanAnnotation,
} from '../../types/workspace';
import {
  formatPdfJsError,
  isRenderingCancelledError,
  loadPdfDocumentFromBlob,
  TextLayer,
} from '../../services/pdf/pdfjsRuntime';
import { evaluateVerticalPinchGesture } from '../../services/pdf/pdfCollapseService';
import { DEFAULT_PDF_INK_SETTINGS } from '../../services/pdf/pdfInkEngine';
import { mapClientSelectionToNormalizedRect } from '../../services/pdf/pdfRegionClipService';
import {
  OcrRecognizedBlock,
  PdfTextEditOperation,
} from '../../types/pdfEditor';
import type { PdfEditSubTool } from './PdfEditToolbar';
import { PdfPageInkLayer } from './PdfPageInkLayer';

const LazyPdfPageEditLayer = lazy(() =>
  import('./PdfPageEditLayer').then((m) => ({ default: m.PdfPageEditLayer }))
);

export interface PdfSelectionPayload {
  pageNumber: number;
  text: string;
  rects: PdfHighlightRect[];
  anchorPoint?: { x: number; y: number };
  estimatedFontSizePt?: number;
  sampledBackgroundHex?: string;
}

export interface PdfScrollRequest {
  pageNumber: number;
  sourceRects?: PdfHighlightRect[];
  nonce: number;
}

export interface PdfFocusedSourceHighlight {
  pageNumber: number;
  rects: PdfHighlightRect[];
  cardId?: string;
  nonce: number;
}

interface PdfJsDocumentViewerProps {
  docId: string;
  filename: string;
  pdfBlob: Blob;
  cloudSyncStatus?: DocumentCloudSyncStatus;
  driveFileId?: string;
  driveFolderName?: string;
  editedVersionCount?: number;
  isDriveUploading?: boolean;
  zoomPercent: number;
  fitToWidth: boolean;
  activeTool: PdfTool;
  inkSettings?: PdfInkSettings;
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
  focusedSourceHighlight?: PdfFocusedSourceHighlight | null;
  linkedCardsByPage?: Map<number, Array<{ id: string; label: string }>>;
  isClippingRegion?: boolean;
  onDocumentLoaded: (numPages: number) => void;
  onPdfDocReady?: (doc: PDFDocumentProxy | null) => void;
  onVisiblePageChange: (pageNumber: number) => void;
  onComputedFitZoom?: (percent: number) => void;
  onTextSelected: (selection: PdfSelectionPayload) => void;
  onCreateRegionClip?: (params: { pageNumber: number; normalizedRect: PdfHighlightRect }) => Promise<void> | void;
  onRequestCollapse?: () => void;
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
  onAddStroke: (
    pageNumber: number,
    points: PdfStrokePoint[],
    options?: {
      color?: string;
      width?: number;
      opacity?: number;
      tool?: 'pen' | 'highlighter';
      coordSpace?: StrokeCoordSpace;
    }
  ) => void;
  onDeleteStrokes?: (pageNumber: number, strokeIds: string[]) => void;
  onClearStrokes: (pageNumber: number) => void;
  onFocusCard: (cardId: string) => void;
  onSwitchToAnnotatedView: () => void;
  onReattachLocalPdf?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  reattachingPdf?: boolean;
}

const EMPTY_EDITS: PdfTextEditOperation[] = [];
const EMPTY_OCR_BLOCKS: OcrRecognizedBlock[] = [];
const EMPTY_STROKES: FreehandStroke[] = [];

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
  inkSettings: PdfInkSettings;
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
  focusedHighlightRects?: PdfHighlightRect[] | null;
  pageLinkedCards?: Array<{ id: string; label: string }>;
  shouldRender: boolean;
  isClippingRegion: boolean;
  onRegisterElement: (pageNumber: number, el: HTMLDivElement | null) => void;
  onTextSelected: (selection: PdfSelectionPayload) => void;
  onCreateRegionClip?: (params: { pageNumber: number; normalizedRect: PdfHighlightRect }) => Promise<void> | void;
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
  onAddStroke: (
    pageNumber: number,
    points: PdfStrokePoint[],
    options?: {
      color?: string;
      width?: number;
      opacity?: number;
      tool?: 'pen' | 'highlighter';
      coordSpace?: StrokeCoordSpace;
    }
  ) => void;
  onDeleteStrokes?: (pageNumber: number, strokeIds: string[]) => void;
  onClearStrokes: (pageNumber: number) => void;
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
    inkSettings,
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
    focusedHighlightRects,
    pageLinkedCards,
    shouldRender,
    isClippingRegion,
    onRegisterElement,
    onTextSelected,
    onCreateRegionClip,
    onSelectEdit,
    onUpdateEdit,
    onClickAddTextAt,
    onClickOcrBlock,
    onTogglePageBookmark,
    onClearPageAnnotations,
    onAddStroke,
    onDeleteStrokes,
    onClearStrokes,
    onFocusCard,
  }) => {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const pageSurfaceRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);

    // Serialize per-page render operations so PDF.js never renders twice onto the same canvas
    const activeRenderTaskRef = useRef<RenderTask | null>(null);
    const activeTextLayerRef = useRef<TextLayer | null>(null);
    const renderSeqRef = useRef<number>(0);

    const [pageDimensions, setPageDimensions] = useState<{ width: number; height: number }>(() => ({
      width: Math.round(estimatedBaseWidth * scale),
      height: Math.round(estimatedBaseWidth * scale * estimatedAspectRatio),
    }));
    const [renderStatus, setRenderStatus] = useState<'idle' | 'rendering' | 'rendered' | 'error'>(
      'idle'
    );
    const [pageError, setPageError] = useState<string | null>(null);
    const [retryNonce, setRetryNonce] = useState<number>(0);

    // Region Clipping drag state (isolated per page, cleared when tool leaves 'clip')
    const clipStartRef = useRef<{ x: number; y: number } | null>(null);
    const clipPointerIdRef = useRef<number | null>(null);
    const [clipDraftRect, setClipDraftRect] = useState<PdfHighlightRect | null>(null);
    const [isDraggingClip, setIsDraggingClip] = useState(false);

    useEffect(() => {
      if (activeTool !== 'clip' || editMode) {
        clipStartRef.current = null;
        clipPointerIdRef.current = null;
        setClipDraftRect(null);
        setIsDraggingClip(false);
      }
    }, [activeTool, editMode]);

    const setCardRef = useCallback(
      (el: HTMLDivElement | null) => {
        wrapperRef.current = el;
        onRegisterElement(pageNumber, el);
      },
      [onRegisterElement, pageNumber]
    );

    const touchSelectionTimerRef = useRef<number | null>(null);
    const measuredBaseSizeRef = useRef<{ width: number; height: number } | null>(null);

    useEffect(() => {
      return () => {
        if (touchSelectionTimerRef.current !== null) {
          window.clearTimeout(touchSelectionTimerRef.current);
        }
      };
    }, []);

    // Keep placeholder size accurately scaled on zoom changes for both unmeasured and off-window measured pages
    useEffect(() => {
      if (renderStatus === 'idle') {
        const base = measuredBaseSizeRef.current;
        const nextWidth = base
          ? Math.max(1, Math.floor(base.width * scale))
          : Math.round(estimatedBaseWidth * scale);
        const nextHeight = base
          ? Math.max(1, Math.floor(base.height * scale))
          : Math.round(estimatedBaseWidth * scale * estimatedAspectRatio);
        setPageDimensions((prev) =>
          prev.width === nextWidth && prev.height === nextHeight
            ? prev
            : { width: nextWidth, height: nextHeight }
        );
      }
    }, [estimatedAspectRatio, estimatedBaseWidth, renderStatus, scale]);

    // Render PDF page canvas + selectable text layer via PDF.js, and release GPU canvas memory when off-window
    useEffect(() => {
      if (!shouldRender) {
        // Release GPU backing buffer for off-window pages on large PDFs while keeping measured pageDimensions intact
        const prevTextLayer = activeTextLayerRef.current;
        if (prevTextLayer) {
          activeTextLayerRef.current = null;
          try {
            prevTextLayer.cancel();
          } catch {
            // Ignore cancellation race
          }
        }
        const prevTask = activeRenderTaskRef.current;
        if (prevTask) {
          activeRenderTaskRef.current = null;
          try {
            prevTask.cancel();
          } catch {
            // Ignore cancellation race
          }
        }
        const canvas = canvasRef.current;
        if (canvas && (canvas.width > 0 || canvas.height > 0)) {
          canvas.width = 0;
          canvas.height = 0;
        }
        const textContainer = textLayerRef.current;
        if (textContainer && textContainer.childNodes.length > 0) {
          textContainer.replaceChildren();
        }
        setRenderStatus((prev) => (prev === 'idle' ? prev : 'idle'));
        return;
      }

      let cancelled = false;
      const seq = ++renderSeqRef.current;

      const cancelPreviousTasks = async () => {
        const prevTextLayer = activeTextLayerRef.current;
        if (prevTextLayer) {
          activeTextLayerRef.current = null;
          try {
            prevTextLayer.cancel();
          } catch {
            // Ignore cancellation race
          }
        }
        const prevTask = activeRenderTaskRef.current;
        if (prevTask) {
          activeRenderTaskRef.current = null;
          try {
            prevTask.cancel();
            await prevTask.promise.catch(() => {});
          } catch {
            // Ignore cancellation race
          }
        }
      };

      const renderPage = async () => {
        await cancelPreviousTasks();
        if (cancelled || renderSeqRef.current !== seq) return;

        setRenderStatus('rendering');
        setPageError(null);

        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled || renderSeqRef.current !== seq) return;

          const viewport = page.getViewport({ scale });
          const cssWidth = Math.max(1, Math.floor(viewport.width));
          const cssHeight = Math.max(1, Math.floor(viewport.height));
          const safeScale = Math.max(0.1, scale);
          measuredBaseSizeRef.current = {
            width: viewport.width / safeScale,
            height: viewport.height / safeScale,
          };
          setPageDimensions((prev) =>
            prev.width === cssWidth && prev.height === cssHeight
              ? prev
              : { width: cssWidth, height: cssHeight }
          );

          const canvas = canvasRef.current;
          if (!canvas || cancelled || renderSeqRef.current !== seq) return;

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

          const renderTask = page.render({
            canvas,
            canvasContext,
            viewport,
            transform,
          });
          activeRenderTaskRef.current = renderTask;

          await renderTask.promise;
          if (activeRenderTaskRef.current === renderTask) {
            activeRenderTaskRef.current = null;
          }
          if (cancelled || renderSeqRef.current !== seq) return;

          // Build PDF.js selectable text layer aligned pixel-for-pixel over canvas
          const textContainer = textLayerRef.current;
          if (textContainer && !cancelled && renderSeqRef.current === seq) {
            textContainer.replaceChildren();
            textContainer.style.setProperty('--total-scale-factor', String(viewport.scale));
            textContainer.style.setProperty('--scale-round-x', '1px');
            textContainer.style.setProperty('--scale-round-y', '1px');
            textContainer.style.width = `${cssWidth}px`;
            textContainer.style.height = `${cssHeight}px`;

            const textContent = await page.getTextContent();
            if (cancelled || renderSeqRef.current !== seq) return;

            const textLayerInstance = new TextLayer({
              textContentSource: textContent,
              container: textContainer,
              viewport,
            });
            activeTextLayerRef.current = textLayerInstance;

            await textLayerInstance.render();
            if (activeTextLayerRef.current === textLayerInstance) {
              activeTextLayerRef.current = null;
            }
          }

          if (!cancelled && renderSeqRef.current === seq) {
            setRenderStatus('rendered');
          }
        } catch (err) {
          if (cancelled || renderSeqRef.current !== seq || isRenderingCancelledError(err)) {
            return;
          }
          setRenderStatus('error');
          setPageError(formatPdfJsError(err));
        }
      };

      void renderPage();

      return () => {
        cancelled = true;
        if (activeRenderTaskRef.current) {
          try {
            activeRenderTaskRef.current.cancel();
          } catch {
            // Ignore cancellation race
          }
        }
        if (activeTextLayerRef.current) {
          try {
            activeTextLayerRef.current.cancel();
          } catch {
            // Ignore cancellation race
          }
        }
      };
    }, [pdfDoc, pageNumber, scale, shouldRender, retryNonce]);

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
      const rangeRect = range.getBoundingClientRect();
      const anchorPoint =
        rangeRect.width > 0 || rangeRect.height > 0
          ? {
              x: rangeRect.left + rangeRect.width / 2,
              y: rangeRect.top,
            }
          : undefined;

      onTextSelected({
        pageNumber,
        text: selectedText,
        rects,
        anchorPoint,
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

    const handleTextTouchEnd = () => {
      if (touchSelectionTimerRef.current !== null) {
        window.clearTimeout(touchSelectionTimerRef.current);
      }
      touchSelectionTimerRef.current = window.setTimeout(() => {
        touchSelectionTimerRef.current = null;
        handleTextMouseUp();
      }, 160);
    };

    const handleOcrBlockClick = useCallback(
      (block: OcrRecognizedBlock) => {
        const bgHex = sampleCanvasBackgroundHex(canvasRef.current, block);
        onClickOcrBlock(block, bgHex);
      },
      [onClickOcrBlock]
    );

    const handleClipPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (editMode || activeTool !== 'clip') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const surface = pageSurfaceRef.current;
      if (!surface) return;
      e.preventDefault();
      e.stopPropagation();
      clipPointerIdRef.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
      clipStartRef.current = { x: e.clientX, y: e.clientY };
      setIsDraggingClip(true);
      setClipDraftRect(
        mapClientSelectionToNormalizedRect(
          { x: e.clientX, y: e.clientY },
          { x: e.clientX, y: e.clientY },
          surface.getBoundingClientRect()
        )
      );
    };

    const handleClipPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingClip || clipPointerIdRef.current !== e.pointerId || !clipStartRef.current) {
        return;
      }
      const surface = pageSurfaceRef.current;
      if (!surface) return;
      e.preventDefault();
      setClipDraftRect(
        mapClientSelectionToNormalizedRect(
          clipStartRef.current,
          { x: e.clientX, y: e.clientY },
          surface.getBoundingClientRect()
        )
      );
    };

    const handleClipPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingClip || clipPointerIdRef.current !== e.pointerId) return;
      clipPointerIdRef.current = null;
      setIsDraggingClip(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const surface = pageSurfaceRef.current;
      if (surface && clipStartRef.current) {
        const finalRect = mapClientSelectionToNormalizedRect(
          clipStartRef.current,
          { x: e.clientX, y: e.clientY },
          surface.getBoundingClientRect()
        );
        if (finalRect.width < 0.015 || finalRect.height < 0.015) {
          setClipDraftRect(null);
        } else {
          setClipDraftRect(finalRect);
        }
      }
      clipStartRef.current = null;
    };

    const handleConfirmRegionClip = async () => {
      if (!clipDraftRect || !onCreateRegionClip) return;
      const targetRect = clipDraftRect;
      await onCreateRegionClip({ pageNumber, normalizedRect: targetRect });
      setClipDraftRect(null);
    };

    const handleEraseStrokesOnPage = useCallback(
      (pg: number, strokeIds: string[]) => {
        onDeleteStrokes?.(pg, strokeIds);
      },
      [onDeleteStrokes]
    );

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
            {pageLinkedCards && pageLinkedCards.length > 0 ? (
              <div className="inline-flex items-center gap-1 flex-wrap">
                {pageLinkedCards.slice(0, 3).map((linked) => (
                  <button
                    key={linked.id}
                    type="button"
                    onClick={() => onFocusCard(linked.id)}
                    className="font-label text-label-sm text-accent-blue bg-surface-container-lowest border border-outline-variant px-2 py-0.5 rounded-sm hover:border-accent-blue transition-colors cursor-pointer whitespace-nowrap"
                    title="Jump to linked Research Note"
                  >
                    {linked.label}
                  </button>
                ))}
                {pageLinkedCards.length > 3 && (
                  <button
                    type="button"
                    onClick={() => onFocusCard(pageLinkedCards[0].id)}
                    className="font-mono text-[11px] text-accent-blue hover:underline cursor-pointer"
                  >
                    +{pageLinkedCards.length - 3} notes
                  </button>
                )}
              </div>
            ) : (
              linkedParagraph?.linkedCardId && (
                <button
                  type="button"
                  onClick={() => {
                    if (linkedParagraph.linkedCardId) {
                      onFocusCard(linkedParagraph.linkedCardId);
                    }
                  }}
                  className="font-label text-label-sm text-accent-blue bg-surface-container-lowest border border-outline-variant px-2 py-0.5 rounded-sm hover:border-accent-blue transition-colors cursor-pointer"
                >
                  {linkedParagraph.linkedLabel ?? 'View Note →'}
                </button>
              )
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {pageAnnotations.length > 0 && (
              <button
                type="button"
                onClick={() => onClearPageAnnotations(pageNumber)}
                className="font-label text-label-sm text-on-surface-variant hover:text-error cursor-pointer"
                title="Clear highlights and marks on this page"
              >
                Clear marks ({pageAnnotations.length})
              </button>
            )}
            {pageStrokes.length > 0 && (
              <button
                type="button"
                onClick={() => onClearStrokes(pageNumber)}
                className="font-label text-label-sm text-on-surface-variant hover:text-error cursor-pointer"
                title="Clear freehand drawings on this page"
              >
                Clear ink
              </button>
            )}
            <button
              type="button"
              onClick={() => onTogglePageBookmark(pageNumber)}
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
            activeTool === 'draw' || activeTool === 'eraser' || activeTool === 'clip'
              ? 'select-none'
              : ''
          }`}
        >
          {/* 1. PDF.js Canvas Layer (unique dedicated canvas per page) */}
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

          {/* 2b. Temporary Source Navigation Emphasis Highlight */}
          {focusedHighlightRects && focusedHighlightRects.length > 0 && (
            <div className="pointer-events-none absolute inset-0 z-[5]">
              {focusedHighlightRects.map((rect, idx) => (
                <div
                  key={`focused-src-${idx}`}
                  style={{
                    left: `${Math.max(0, rect.x * 100 - 0.5)}%`,
                    top: `${Math.max(0, rect.y * 100 - 0.35)}%`,
                    width: `${Math.min(100, rect.width * 100 + 1)}%`,
                    height: `${Math.min(100, rect.height * 100 + 0.7)}%`,
                    backgroundColor: 'rgba(37, 99, 235, 0.22)',
                  }}
                  className="absolute rounded-[3px] ring-2 ring-accent-blue animate-pulse"
                />
              ))}
            </div>
          )}

          {/* 3. PDF.js Selectable Text Layer */}
          <div
            ref={textLayerRef}
            onMouseUp={handleTextMouseUp}
            onTouchEnd={handleTextTouchEnd}
            className={`pdfjs-text-layer z-[3] ${
              (!editMode &&
                (activeTool === 'draw' || activeTool === 'eraser' || activeTool === 'clip')) ||
              (editMode && editSubTool === 'add_text')
                ? 'pointer-events-none'
                : 'pointer-events-auto'
            }`}
          />

          {/* 4. Upgraded Imperative Stylus & Ink Canvas Layer (legacy svg_1000 + Phase 2 normalized_01) */}
          {((!editMode && (activeTool === 'draw' || activeTool === 'eraser')) ||
            pageStrokes.length > 0) && (
            <PdfPageInkLayer
              pageNumber={pageNumber}
              width={pageDimensions.width}
              height={pageDimensions.height}
              strokes={pageStrokes}
              interactiveMode={
                editMode
                  ? 'none'
                  : activeTool === 'eraser'
                  ? 'eraser'
                  : activeTool === 'draw'
                  ? inkSettings.tool === 'eraser'
                    ? 'eraser'
                    : 'draw'
                  : 'none'
              }
              inkSettings={inkSettings}
              onCommitStroke={onAddStroke}
              onEraseStrokes={handleEraseStrokesOnPage}
            />
          )}

          {/* 4b. PDF Region Clipping Overlay (only active when !editMode && activeTool === 'clip') */}
          {!editMode && activeTool === 'clip' && (
            <div
              onPointerDown={handleClipPointerDown}
              onPointerMove={handleClipPointerMove}
              onPointerUp={handleClipPointerUp}
              onPointerCancel={handleClipPointerUp}
              style={{ touchAction: 'none' }}
              className="absolute inset-0 z-[5] cursor-crosshair"
              aria-label={`Region clip selection overlay for page ${pageNumber}`}
            >
              {clipDraftRect && (
                <>
                  <div
                    style={{
                      left: `${clipDraftRect.x * 100}%`,
                      top: `${clipDraftRect.y * 100}%`,
                      width: `${clipDraftRect.width * 100}%`,
                      height: `${clipDraftRect.height * 100}%`,
                    }}
                    className="absolute border-2 border-dashed border-accent-blue bg-accent-blue/15 rounded-[2px] pointer-events-none shadow-xs"
                  />
                  {!isDraggingClip && (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      style={{
                        left: `${Math.min(72, Math.max(2, clipDraftRect.x * 100))}%`,
                        top: `${
                          clipDraftRect.y + clipDraftRect.height < 0.84
                            ? (clipDraftRect.y + clipDraftRect.height) * 100 + 1.5
                            : Math.max(2, clipDraftRect.y * 100 - 11)
                        }%`,
                      }}
                      className="absolute z-[6] flex items-center gap-1.5 bg-surface-container-lowest border border-outline-variant rounded-md px-2 py-1 shadow-md"
                    >
                      <button
                        type="button"
                        disabled={isClippingRegion}
                        onClick={() => void handleConfirmRegionClip()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-primary text-on-primary font-label text-[11px] font-semibold hover:bg-primary/90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          {isClippingRegion ? 'progress_activity' : 'crop'}
                        </span>
                        {isClippingRegion ? 'Clipping...' : 'Create Excerpt'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setClipDraftRect(null)}
                        title="Cancel clip selection"
                        aria-label="Cancel clip selection"
                        className="p-1 rounded text-on-surface-variant hover:text-error cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">close</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* 5. Interactive PDF Text Editing & OCR Layer (lazy-loaded only when editing or edits/OCR exist) */}
          {!previewOriginalOnly &&
            (editMode || pageEdits.length > 0 || ocrBlocks.length > 0) && (
              <Suspense fallback={null}>
                <LazyPdfPageEditLayer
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
                  onClickOcrBlock={handleOcrBlockClick}
                />
              </Suspense>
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
                <span>
                  {shouldRender ? `Rendering page ${pageNumber}...` : `Queued page ${pageNumber}`}
                </span>
              </div>
            </div>
          )}

          {/* Per-page error overlay with individual Retry */}
          {renderStatus === 'error' && (
            <div className="absolute inset-0 z-[9] bg-surface-container-lowest flex flex-col items-center justify-center p-6 text-center gap-2.5">
              <span className="material-symbols-outlined text-[24px] text-error" aria-hidden="true">
                broken_image
              </span>
              <span className="font-title text-title-sm text-error">
                Unable to render page {pageNumber}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant max-w-sm">
                {pageError}
              </span>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  refresh
                </span>
                <span>Retry Page {pageNumber}</span>
              </button>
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
  cloudSyncStatus,
  driveFileId,
  driveFolderName = 'Lawyer Text',
  editedVersionCount,
  isDriveUploading = false,
  zoomPercent,
  fitToWidth,
  activeTool,
  inkSettings = DEFAULT_PDF_INK_SETTINGS,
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
  focusedSourceHighlight,
  linkedCardsByPage,
  isClippingRegion = false,
  onDocumentLoaded,
  onPdfDocReady,
  onVisiblePageChange,
  onComputedFitZoom,
  onTextSelected,
  onCreateRegionClip,
  onRequestCollapse,
  onSelectEdit,
  onUpdateEdit,
  onClickAddTextAt,
  onClickOcrBlock,
  onTogglePageBookmark,
  onClearPageAnnotations,
  onAddStroke,
  onDeleteStrokes,
  onClearStrokes,
  onFocusCard,
  onSwitchToAnnotatedView,
  onReattachLocalPdf,
  reattachingPdf = false,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pinchStartDistanceYRef = useRef<number | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const lastReportedPageRef = useRef<number>(1);
  const programmaticScrollUntilRef = useRef<number>(0);

  // Store parent callbacks in refs so scrolling or metadata updates NEVER reload the PDF document
  const onDocumentLoadedRef = useRef(onDocumentLoaded);
  const onPdfDocReadyRef = useRef(onPdfDocReady);
  const onVisiblePageChangeRef = useRef(onVisiblePageChange);
  const onComputedFitZoomRef = useRef(onComputedFitZoom);
  onDocumentLoadedRef.current = onDocumentLoaded;
  onPdfDocReadyRef.current = onPdfDocReady;
  onVisiblePageChangeRef.current = onVisiblePageChange;
  onComputedFitZoomRef.current = onComputedFitZoom;

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [basePageSize, setBasePageSize] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });
  const [containerWidth, setContainerWidth] = useState<number>(720);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renderedPages, setRenderedPages] = useState<Set<number>>(() => new Set([1, 2, 3]));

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

  // Load PDF binary from Blob via PDF.js ONLY when docId or pdfBlob actually changes
  useEffect(() => {
    let active = true;
    let loadedDoc: PDFDocumentProxy | null = null;

    setLoadState('loading');
    setLoadError(null);
    setPdfDoc(null);
    setNumPages(0);
    setRenderedPages(new Set([1, 2, 3]));
    lastReportedPageRef.current = 1;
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
        } catch {
          // Keep standard US Letter fallback aspect ratio
        }

        if (!active) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoadState('ready');
        onDocumentLoadedRef.current(doc.numPages);
        onPdfDocReadyRef.current?.(doc);
      })
      .catch((err) => {
        if (!active) return;
        setLoadState('error');
        setLoadError(formatPdfJsError(err));
        onPdfDocReadyRef.current?.(null);
      });

    return () => {
      active = false;
      onPdfDocReadyRef.current?.(null);
      if (loadedDoc) {
        loadedDoc.loadingTask.destroy().catch(() => {});
      }
    };
  }, [docId, pdfBlob]);

  // Compute effective render scale
  const effectiveScale = useMemo(() => {
    if (fitToWidth) {
      const raw = containerWidth / Math.max(100, basePageSize.width);
      return Math.max(0.5, Math.min(2.5, Number(raw.toFixed(3))));
    }
    return Math.max(0.5, Math.min(2.5, zoomPercent / 100));
  }, [basePageSize.width, containerWidth, fitToWidth, zoomPercent]);

  useEffect(() => {
    if (fitToWidth && onComputedFitZoomRef.current) {
      onComputedFitZoomRef.current(Math.round(effectiveScale * 100));
    }
  }, [effectiveScale, fitToWidth]);

  const registerPageElement = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    const prev = pageElementsRef.current.get(pageNumber);
    if (prev && prev !== el) {
      observerRef.current?.unobserve(prev);
    }
    if (el) {
      pageElementsRef.current.set(pageNumber, el);
      observerRef.current?.observe(el);
    } else {
      pageElementsRef.current.delete(pageNumber);
    }
  }, []);

  // Lazy-render visible pages (+ buffer) and track active page reliably across fast scrolling (35+ pages)
  useEffect(() => {
    if (loadState !== 'ready' || numPages <= 0) return;
    const root = scrollContainerRef.current;
    if (!root) return;

    const visibleRatios = new Map<number, number>();
    let rafId: number | null = null;

    const LARGE_DOC_WINDOW_THRESHOLD = 24;
    const LARGE_DOC_WINDOW_RADIUS = 8;

    const addPagesToRenderQueue = (pagesToAdd: number[], anchorPage?: number | null) => {
      if (pagesToAdd.length === 0 && !anchorPage) return;
      setRenderedPages((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const p of pagesToAdd) {
          if (p >= 1 && p <= numPages && !next.has(p)) {
            next.add(p);
            changed = true;
          }
        }
        // For large PDFs (25–100+ pages), release far off-screen canvas buffers to prevent mobile/tablet GPU OOM
        if (numPages > LARGE_DOC_WINDOW_THRESHOLD) {
          const center = anchorPage ?? lastReportedPageRef.current ?? 1;
          const minKeep = Math.max(1, center - LARGE_DOC_WINDOW_RADIUS);
          const maxKeep = Math.min(numPages, center + LARGE_DOC_WINDOW_RADIUS);
          next.forEach((p) => {
            if (p < minKeep || p > maxKeep) {
              next.delete(p);
              changed = true;
            }
          });
        }
        return changed ? next : prev;
      });
    };

    const syncVisiblePagesFromRects = () => {
      const rootRect = root.getBoundingClientRect();
      if (rootRect.height <= 0) return;

      const preloadMarginPx = Math.max(700, rootRect.height * 1.1);
      const needed: number[] = [];
      let bestPage: number | null = null;
      let bestOverlapPx = -1;

      pageElementsRef.current.forEach((el, pageNum) => {
        const rect = el.getBoundingClientRect();
        const overlapTop = Math.max(rect.top, rootRect.top);
        const overlapBottom = Math.min(rect.bottom, rootRect.bottom);
        const overlapPx = Math.max(0, overlapBottom - overlapTop);

        if (overlapPx > bestOverlapPx && overlapPx > 0) {
          bestOverlapPx = overlapPx;
          bestPage = pageNum;
        }

        const withinPreloadBand =
          rect.bottom >= rootRect.top - preloadMarginPx &&
          rect.top <= rootRect.bottom + preloadMarginPx;
        if (withinPreloadBand) {
          needed.push(pageNum);
          if (pageNum > 1) needed.push(pageNum - 1);
          if (pageNum < numPages) needed.push(pageNum + 1);
        }
      });

      addPagesToRenderQueue(needed, bestPage);

      if (
        bestPage !== null &&
        Date.now() >= programmaticScrollUntilRef.current &&
        bestPage !== lastReportedPageRef.current
      ) {
        lastReportedPageRef.current = bestPage;
        onVisiblePageChangeRef.current(bestPage);
      }
    };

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

        addPagesToRenderQueue(newlyNeeded);

        if (Date.now() < programmaticScrollUntilRef.current) return;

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
          onVisiblePageChangeRef.current(bestPage);
        }
      },
      {
        root,
        rootMargin: '600px 0px 600px 0px',
        threshold: [0, 0.05, 0.25, 0.5, 0.75],
      }
    );

    observerRef.current = observer;
    pageElementsRef.current.forEach((el) => observer.observe(el));

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncVisiblePagesFromRects();
      });
    };

    root.addEventListener('scroll', handleScroll, { passive: true });
    // Trigger initial viewport check immediately after layout settles
    const initRaf = window.requestAnimationFrame(() => {
      syncVisiblePagesFromRects();
    });

    return () => {
      window.cancelAnimationFrame(initRaf);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      root.removeEventListener('scroll', handleScroll);
      observer.disconnect();
      if (observerRef.current === observer) {
        observerRef.current = null;
      }
    };
  }, [loadState, numPages, docId]);

  // Smoothly scroll to requested page when toolbar nav or canvas jump is triggered
  useEffect(() => {
    if (!scrollRequest || loadState !== 'ready') return;
    const targetPage = Math.max(1, Math.min(numPages || 1, scrollRequest.pageNumber));
    const el = pageElementsRef.current.get(targetPage);

    setRenderedPages((prev) => {
      const next = numPages > 24 ? new Set<number>() : new Set(prev);
      for (let p = Math.max(1, targetPage - 2); p <= Math.min(numPages, targetPage + 2); p++) {
        next.add(p);
      }
      return next;
    });

    if (el) {
      lastReportedPageRef.current = targetPage;
      programmaticScrollUntilRef.current = Date.now() + 700;
      const container = scrollContainerRef.current;
      const firstRect = scrollRequest.sourceRects?.[0];
      if (container && firstRect) {
        const containerRect = container.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const pageTopInContainer = elRect.top - containerRect.top + container.scrollTop;
        const rectOffsetPx = firstRect.y * el.offsetHeight;
        const desiredScrollTop = Math.max(
          0,
          pageTopInContainer + rectOffsetPx - container.clientHeight * 0.32
        );
        container.scrollTo({ top: desiredScrollTop, behavior: 'smooth' });
      } else {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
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

  const editsByPage = useMemo(() => {
    const map = new Map<number, PdfTextEditOperation[]>();
    for (const edit of edits) {
      const arr = map.get(edit.pageNumber);
      if (arr) {
        arr.push(edit);
      } else {
        map.set(edit.pageNumber, [edit]);
      }
    }
    return map;
  }, [edits]);

  const strokesByPage = useMemo(() => {
    const map = new Map<number, FreehandStroke[]>();
    for (const stroke of strokes) {
      const arr = map.get(stroke.pageNumber);
      if (arr) {
        arr.push(stroke);
      } else {
        map.set(stroke.pageNumber, [stroke]);
      }
    }
    return map;
  }, [strokes]);

  const scannedPageSet = useMemo(() => new Set(scannedPages), [scannedPages]);
  const estimatedAspectRatio = basePageSize.height / Math.max(1, basePageSize.width);

  // Accurate document sync status banner (never misrepresents Cloud Saved PDFs as Local Only)
  const statusBanner = useMemo(() => {
    if (isDriveUploading || cloudSyncStatus === 'uploading') {
      return {
        icon: 'cloud_upload',
        iconClass: 'text-accent-blue animate-pulse',
        text: `Uploading (${filename}) to Google Drive (${driveFolderName})...`,
      };
    }
    if (cloudSyncStatus === 'downloading') {
      return {
        icon: 'cloud_download',
        iconClass: 'text-accent-blue animate-pulse',
        text: `Downloading (${filename}) from Google Drive...`,
      };
    }
    if (driveFileId && cloudSyncStatus !== 'error') {
      return {
        icon: 'cloud_done',
        iconClass: 'text-success',
        text: `Cloud Saved (${filename}) in Google Drive (${driveFolderName})${
          editedVersionCount ? ` · Edited v${editedVersionCount}` : ''
        } · Cached locally for fast access`,
      };
    }
    if (cloudSyncStatus === 'error') {
      return {
        icon: 'cloud_off',
        iconClass: 'text-error',
        text: `Sync Failed (${filename}) — local copy retained in this browser; click Retry Upload to sync to Google Drive`,
      };
    }
    return {
      icon: 'hard_drive',
      iconClass: 'text-warning',
      text: `Local Only (${filename}) — stored only in this browser (does not sync across devices until uploaded to Google Drive)`,
    };
  }, [cloudSyncStatus, driveFileId, driveFolderName, editedVersionCount, filename, isDriveUploading]);

  return (
    <div className="w-full h-full flex flex-col min-h-0">
      {/* Accurate Document Storage / Cloud Sync Strip */}
      <div className="px-3 py-1.5 bg-surface-container-low border-b border-outline-variant flex flex-wrap items-center justify-between gap-2 shrink-0">
        <span className="font-mono text-mono-sm text-on-surface-variant inline-flex items-center gap-1.5 truncate">
          <span
            className={`material-symbols-outlined text-[14px] shrink-0 ${statusBanner.iconClass}`}
            aria-hidden="true"
          >
            {statusBanner.icon}
          </span>
          <span className="truncate">{statusBanner.text}</span>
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
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            pinchStartDistanceYRef.current = Math.abs(
              e.touches[0].clientY - e.touches[1].clientY
            );
          } else {
            pinchStartDistanceYRef.current = null;
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && pinchStartDistanceYRef.current !== null && onRequestCollapse) {
            const currentDistY = Math.abs(e.touches[0].clientY - e.touches[1].clientY);
            const gesture = evaluateVerticalPinchGesture({
              startDistanceY: pinchStartDistanceYRef.current,
              currentDistanceY: currentDistY,
              isCollapsed: false,
            });
            if (gesture === 'collapse') {
              pinchStartDistanceYRef.current = null;
              onRequestCollapse();
            }
          }
        }}
        onTouchEnd={() => {
          pinchStartDistanceYRef.current = null;
        }}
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
              Loading pages directly into PDF.js canvas layers.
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
                inkSettings={inkSettings}
                editMode={editMode}
                editSubTool={editSubTool}
                pageEdits={editsByPage.get(pageNumber) ?? EMPTY_EDITS}
                ocrBlocks={ocrBlocksByPage[pageNumber] ?? EMPTY_OCR_BLOCKS}
                isScannedPage={scannedPageSet.has(pageNumber)}
                previewOriginalOnly={previewOriginalOnly}
                selectedEditId={selectedEditId}
                searchQuery={searchQuery}
                pageMeta={pageMetaByNumber.get(pageNumber)}
                pageStrokes={strokesByPage.get(pageNumber) ?? EMPTY_STROKES}
                isFocused={focusedPageNumber === pageNumber}
                focusedHighlightRects={
                  focusedSourceHighlight?.pageNumber === pageNumber
                    ? focusedSourceHighlight.rects
                    : null
                }
                pageLinkedCards={linkedCardsByPage?.get(pageNumber)}
                shouldRender={renderedPages.has(pageNumber)}
                isClippingRegion={isClippingRegion}
                onRegisterElement={registerPageElement}
                onTextSelected={onTextSelected}
                onCreateRegionClip={onCreateRegionClip}
                onSelectEdit={onSelectEdit}
                onUpdateEdit={onUpdateEdit}
                onClickAddTextAt={onClickAddTextAt}
                onClickOcrBlock={onClickOcrBlock}
                onTogglePageBookmark={onTogglePageBookmark}
                onClearPageAnnotations={onClearPageAnnotations}
                onAddStroke={onAddStroke}
                onDeleteStrokes={onDeleteStrokes}
                onClearStrokes={onClearStrokes}
                onFocusCard={onFocusCard}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
