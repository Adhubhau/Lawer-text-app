import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AnnotationColor,
  AnnotationStyle,
  DocumentCanvasState,
  DocumentPage,
  DocumentParagraph,
  LegalDocument,
  PdfHighlightRect,
  PdfInkSettings,
  PdfStrokePoint,
  PdfTool,
  SourceJumpRequest,
  StrokeCoordSpace,
  TextSpanAnnotation,
} from '../../types/workspace';
import {
  containsDevanagari,
  OcrRecognizedBlock,
} from '../../types/pdfEditor';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { usePdfEditSession } from '../../hooks/usePdfEditSession';
import { DriveTransferProgress } from '../../services/drive';
import { evaluateVerticalPinchGesture } from '../../services/pdf/pdfCollapseService';
import {
  DEFAULT_PDF_INK_SETTINGS,
  INK_COLOR_SWATCHES,
  INK_WIDTH_OPTIONS,
} from '../../services/pdf/pdfInkEngine';
import { extractPdfDocumentSummary } from '../../services/pdf/pdfjsRuntime';
import {
  capturePdfRegionClip,
  saveRegionClipBlob,
} from '../../services/pdf/pdfRegionClipService';
import { formatBytes, isLocalIndexedDbPath, pdfStorageProvider } from '../../services/storage';
import { DocumentTabs } from '../ui/DocumentTabs';
import { IconButton } from '../ui/IconButton';
import { PdfCollapseView } from './PdfCollapseView';
import type { PdfEditSubTool } from './PdfEditToolbar';
import {
  PdfFocusedSourceHighlight,
  PdfJsDocumentViewer,
  PdfScrollRequest,
  PdfSelectionPayload,
} from './PdfJsDocumentViewer';
import { PdfSelectionToolbar } from './PdfSelectionToolbar';
import { PdfThumbnailsDrawer } from './PdfThumbnailsDrawer';

const LazyPdfEditToolbar = lazy(() =>
  import('./PdfEditToolbar').then((m) => ({ default: m.PdfEditToolbar }))
);

interface PdfReaderPanelProps {
  userId: string | null;
  projectId: string;
  isWorkspaceLoading?: boolean;
  documents: LegalDocument[];
  closedDocuments?: LegalDocument[];
  activeDocId: string;
  activeCanvas?: DocumentCanvasState | null;
  activeTool: PdfTool;
  activeColor: AnnotationColor;
  focusedParagraphId: string | null;
  sourceJumpRequest?: SourceJumpRequest | null;
  className?: string;
  onSelectDoc: (docId: string) => void;
  onOpenAddDoc: () => void;
  onOpenDriveFiles?: () => void;
  onRequestRemoveDoc: (doc: LegalDocument) => void;
  onRenameDoc?: (docId: string, nextFilename: string) => void;
  onAttachLocalPdf?: (
    docId: string,
    storagePath: string,
    totalPages?: number,
    pages?: DocumentPage[]
  ) => void;
  onUpdateDocumentCloudMetadata?: (
    docId: string,
    patch: Partial<
      Pick<
        LegalDocument,
        | 'driveFileId'
        | 'driveFolderId'
        | 'fileSize'
        | 'mimeType'
        | 'uploadStatus'
        | 'uploadedAt'
        | 'lastModifiedAt'
        | 'editedDriveFileId'
        | 'editedDriveFileIds'
        | 'editedFilename'
        | 'editedVersionCount'
        | 'editedUpdatedAt'
        | 'cloudSyncStatus'
        | 'storagePath'
        | 'totalPages'
        | 'pages'
      >
    >
  ) => void;
  onSyncDocumentPages?: (docId: string, totalPages: number) => void;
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
    sourceDocTitle?: string;
    sourceRects?: PdfHighlightRect[];
    sourceZoomPercent?: number;
    highlightColor?: AnnotationColor;
    tags?: string[];
    autoFocusComment?: boolean;
  }) => void;
  onAddImageClipCard?: (params: {
    docId: string;
    pageNumber: number;
    clipBlobId: string;
    clipRect: PdfHighlightRect;
    imageWidth: number;
    imageHeight: number;
    citation?: string;
    caption?: string;
  }) => void;
  onFocusCard: (cardId: string) => void;
  onAddStroke: (
    docId: string,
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
  onDeleteStrokes?: (docId: string, pageNumber: number, strokeIds: string[]) => void;
  onClearStrokes: (docId: string, pageNumber: number) => void;
}

interface PendingSelection {
  pageNumber: number;
  paragraphId: string;
  paragraphNumber: string;
  start: number;
  end: number;
  text: string;
  rects?: PdfHighlightRect[];
  anchorPoint?: { x: number; y: number };
  estimatedFontSizePt?: number;
  sampledBackgroundHex?: string;
}

function computeBoundingBoxFromRects(
  rects: PdfHighlightRect[] | undefined
): { x: number; y: number; width: number; height: number } {
  if (!rects || rects.length === 0) {
    return { x: 0.1, y: 0.12, width: 0.4, height: 0.04 };
  }
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return {
    x: Math.max(0.01, minX),
    y: Math.max(0.01, minY),
    width: Math.max(0.14, Math.min(0.96 - minX, maxX - minX + 0.02)),
    height: Math.max(0.024, Math.min(0.96 - minY, maxY - minY + 0.008)),
  };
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
  userId,
  projectId,
  isWorkspaceLoading = false,
  documents,
  closedDocuments = [],
  activeDocId,
  activeCanvas = null,
  activeTool,
  activeColor,
  focusedParagraphId,
  sourceJumpRequest,
  className = '',
  onSelectDoc,
  onOpenAddDoc,
  onOpenDriveFiles,
  onRequestRemoveDoc,
  onRenameDoc,
  onAttachLocalPdf,
  onUpdateDocumentCloudMetadata,
  onSyncDocumentPages,
  onReopenDocument,
  onChangePage,
  onChangeTool,
  onChangeColor,
  onAddAnnotation,
  onClearParagraphAnnotations,
  onToggleBookmark,
  onLinkExcerptToCanvas,
  onAddImageClipCard,
  onFocusCard,
  onAddStroke,
  onDeleteStrokes,
  onClearStrokes,
}) => {
  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) ?? documents[0],
    [documents, activeDocId]
  );
  const activeDocRef = useRef<LegalDocument | undefined>(activeDoc);
  activeDocRef.current = activeDoc;
  const activeUserIdRef = useRef<string | null>(userId);
  activeUserIdRef.current = userId;

  const [zoomPercent, setZoomPercent] = useState(110);
  const [fitToWidth, setFitToWidth] = useState(true);
  const [selectedParagraphId, setSelectedParagraphId] = useState<string>('');
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [showPageMenu, setShowPageMenu] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentStroke, setCurrentStroke] = useState<Array<{ x: number; y: number }>>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [viewOriginalPdf, setViewOriginalPdf] = useState(true);
  const [pdfScrollRequest, setPdfScrollRequest] = useState<PdfScrollRequest | null>(null);
  const [focusedPdfPage, setFocusedPdfPage] = useState<number | null>(null);
  const [focusedSourceHighlight, setFocusedSourceHighlight] =
    useState<PdfFocusedSourceHighlight | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editSubTool, setEditSubTool] = useState<PdfEditSubTool>('select_edit');
  const [previewOriginalOnly, setPreviewOriginalOnly] = useState(false);
  const [confirmDeleteSelection, setConfirmDeleteSelection] = useState(false);
  const [confirmDeleteEditId, setConfirmDeleteEditId] = useState<string | null>(null);

  // Phase 2 states: Region Clipping, Collapse/Focus Compare View, Thumbnails/Outline Drawer, Stylus/Ink Settings
  const [pdfDocProxy, setPdfDocProxy] = useState<PDFDocumentProxy | null>(null);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
  const [isCollapsedView, setIsCollapsedView] = useState(false);
  const [isClippingRegion, setIsClippingRegion] = useState(false);
  const [clipStatusNotice, setClipStatusNotice] = useState<string | null>(null);
  const [inkSettings, setInkSettings] = useState<PdfInkSettings>(() => ({
    ...DEFAULT_PDF_INK_SETTINGS,
  }));
  const collapsePinchStartYRef = useRef<number | null>(null);

  useEffect(() => {
    setIsCollapsedView(false);
    setClipStatusNotice(null);
  }, [activeDocId]);

  const googleDrive = useGoogleDrive();

  // Local IndexedDB PDF Blob state (passed directly to PDF.js as Uint8Array, never iframe/blob URL)
  const [localPdfBlob, setLocalPdfBlob] = useState<Blob | null>(null);
  const [localPdfState, setLocalPdfState] = useState<
    'idle' | 'loading' | 'downloading_drive' | 'needs_drive_auth' | 'ready' | 'missing_on_device' | 'error'
  >('idle');
  const [localPdfError, setLocalPdfError] = useState<string | null>(null);
  const [reattachingPdf, setReattachingPdf] = useState(false);
  const [driveTransferProgress, setDriveTransferProgress] = useState<DriveTransferProgress | null>(null);
  const [driveSyncing, setDriveSyncing] = useState(false);
  const [driveStatusNotice, setDriveStatusNotice] = useState<string | null>(null);
  const [driveStatusError, setDriveStatusError] = useState<string | null>(null);
  const [downloadingEditedFromDrive, setDownloadingEditedFromDrive] = useState(false);

  const pageArticleRef = useRef<HTMLElement | null>(null);
  const paragraphRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollNonceRef = useRef<number>(1);
  const pdfDocProxyRef = useRef<PDFDocumentProxy | null>(null);
  const loadedPdfDocKeyRef = useRef<string | null>(null);

  const pdfEdit = usePdfEditSession(userId, activeDoc?.id ?? null);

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

  const requestPdfPageScroll = useCallback(
    (pageNumber: number, sourceRects?: PdfHighlightRect[]) => {
      scrollNonceRef.current += 1;
      setPdfScrollRequest({ pageNumber, sourceRects, nonce: scrollNonceRef.current });
    },
    []
  );

  // Bidirectional source navigation: jump to page, restore zoom, scroll directly to sourceRects,
  // and temporarily visually emphasize the exact source passage.
  useEffect(() => {
    if (!sourceJumpRequest || !activeDoc || sourceJumpRequest.docId !== activeDoc.id) return;
    setIsCollapsedView(false);
    if (
      typeof sourceJumpRequest.sourceZoomPercent === 'number' &&
      sourceJumpRequest.sourceZoomPercent >= 50 &&
      sourceJumpRequest.sourceZoomPercent <= 250
    ) {
      setFitToWidth(false);
      setZoomPercent(sourceJumpRequest.sourceZoomPercent);
    }

    if (viewOriginalPdf && localPdfState === 'ready' && localPdfBlob) {
      requestPdfPageScroll(sourceJumpRequest.pageNumber, sourceJumpRequest.sourceRects);
      setFocusedPdfPage(sourceJumpRequest.pageNumber);
      if (sourceJumpRequest.sourceRects && sourceJumpRequest.sourceRects.length > 0) {
        setFocusedSourceHighlight({
          pageNumber: sourceJumpRequest.pageNumber,
          rects: sourceJumpRequest.sourceRects,
          cardId: sourceJumpRequest.cardId,
          nonce: sourceJumpRequest.nonce,
        });
      }
      const timer = window.setTimeout(() => {
        setFocusedPdfPage(null);
        setFocusedSourceHighlight(null);
      }, 2400);
      return () => window.clearTimeout(timer);
    }

    if (sourceJumpRequest.paragraphId && paragraphRefs.current[sourceJumpRequest.paragraphId]) {
      paragraphRefs.current[sourceJumpRequest.paragraphId]?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      setSelectedParagraphId(sourceJumpRequest.paragraphId);
    }
  }, [
    sourceJumpRequest,
    activeDoc,
    viewOriginalPdf,
    localPdfState,
    localPdfBlob,
    requestPdfPageScroll,
  ]);

  useEffect(() => {
    if (!focusedParagraphId) return;
    if (viewOriginalPdf && activeDoc) {
      requestPdfPageScroll(activeDoc.currentPage);
      setFocusedPdfPage(activeDoc.currentPage);
      const timer = window.setTimeout(() => setFocusedPdfPage(null), 1800);
      return () => window.clearTimeout(timer);
    }
    if (paragraphRefs.current[focusedParagraphId]) {
      paragraphRefs.current[focusedParagraphId]?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      setSelectedParagraphId(focusedParagraphId);
    }
  }, [focusedParagraphId, activeDocId, activeDoc?.currentPage, viewOriginalPdf, requestPdfPageScroll]);

  const linkedCardsByPage = useMemo(() => {
    const map = new Map<number, Array<{ id: string; label: string }>>();
    const cards = activeCanvas?.cards ?? [];
    cards.forEach((card, index) => {
      const pageNum = card.jumpTarget?.pageNumber;
      if (!pageNum || card.jumpTarget?.docId !== activeDoc?.id) return;
      const list = map.get(pageNum) ?? [];
      const shortLabel = card.categoryLabel?.trim() || `Note #${index + 1}`;
      list.push({ id: card.id, label: `${shortLabel} →` });
      map.set(pageNum, list);
    });
    return map;
  }, [activeCanvas?.cards, activeDoc?.id]);

  useEffect(() => {
    setPendingSelection(null);
    setConfirmDeleteSelection(false);
    setConfirmDeleteEditId(null);
    setPreviewOriginalOnly(false);
    setDriveStatusNotice(null);
    setDriveStatusError(null);
  }, [activeDocId]);

  const fetchAndCacheFromDrive = useCallback(
    async (doc: LegalDocument, interactive: boolean) => {
      if (!userId || !doc.driveFileId) return;
      const targetUid = userId;
      const isStillActive = () =>
        activeUserIdRef.current === targetUid && activeDocRef.current?.id === doc.id;

      onUpdateDocumentCloudMetadata?.(doc.id, {
        cloudSyncStatus: 'downloading',
      });
      setLocalPdfState('downloading_drive');
      setLocalPdfError(null);
      setDriveStatusError(null);
      setDriveTransferProgress({
        percent: 5,
        loadedBytes: 0,
        totalBytes: doc.fileSize ?? 0,
        stage: 'Fetching PDF from Google Drive...',
      });

      try {
        const downloadedBlob = await googleDrive.downloadPdfFromDriveWithAuth(doc.driveFileId, {
          interactive,
          expectedSizeBytes: doc.fileSize,
          onProgress: (p) => {
            if (isStillActive()) {
              setDriveTransferProgress(p);
            }
          },
        });

        if (activeUserIdRef.current !== targetUid) return;

        const cached = await pdfStorageProvider.savePdfBlob(
          targetUid,
          projectId,
          doc.id,
          doc.filename,
          downloadedBlob
        );

        let extractedTotalPages = doc.totalPages;
        let extractedPages: DocumentPage[] | undefined;
        try {
          const summary = await extractPdfDocumentSummary(downloadedBlob, doc.id, {
            filename: doc.filename,
          });
          extractedTotalPages = summary.totalPages;
          extractedPages = summary.pages;
        } catch {
          // PDF.js viewer will still open the validated blob directly
        }

        if (activeUserIdRef.current !== targetUid) return;

        onUpdateDocumentCloudMetadata?.(doc.id, {
          storagePath: cached.storagePath,
          totalPages: extractedTotalPages,
          pages: extractedPages,
          uploadStatus: 'cloud_saved',
          cloudSyncStatus: 'cloud_saved',
        });

        if (!isStillActive()) return;

        loadedPdfDocKeyRef.current = `${targetUid}:${doc.id}:${cached.storagePath}`;
        setLocalPdfBlob(downloadedBlob);
        setLocalPdfState('ready');
        setViewOriginalPdf(true);
        setDriveStatusNotice('Loaded from Google Drive and cached locally on this device.');
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to download PDF from Google Drive.';
        if (activeUserIdRef.current === targetUid) {
          onUpdateDocumentCloudMetadata?.(doc.id, {
            cloudSyncStatus: 'cloud_saved',
          });
        }
        if (!isStillActive()) return;
        loadedPdfDocKeyRef.current = null;
        setLocalPdfBlob(null);
        setViewOriginalPdf(false);
        setLocalPdfState('needs_drive_auth');
        setLocalPdfError(message);
      } finally {
        if (isStillActive()) {
          setDriveTransferProgress(null);
        }
      }
    },
    [userId, projectId, googleDrive.downloadPdfFromDriveWithAuth, onUpdateDocumentCloudMetadata]
  );

  const fetchAndCacheFromDriveRef = useRef(fetchAndCacheFromDrive);
  fetchAndCacheFromDriveRef.current = fetchAndCacheFromDrive;

  const activeDocIdVal = activeDoc?.id ?? '';
  const activeDocStoragePath = activeDoc?.storagePath ?? '';
  const activeDocDriveFileId = activeDoc?.driveFileId ?? '';

  // Load user's PDF from local IndexedDB cache first; if absent on this device and Drive file ID exists,
  // fetch from Google Drive automatically when connected or prompt to connect Drive.
  // Never wipe an already-loaded localPdfBlob for the same docId/storagePath when unrelated Drive state updates.
  useEffect(() => {
    let active = true;

    setLocalPdfError(null);

    const doc = activeDocRef.current;
    if (!userId || !doc || doc.id !== activeDocIdVal) {
      loadedPdfDocKeyRef.current = null;
      setLocalPdfBlob(null);
      setLocalPdfState('idle');
      setViewOriginalPdf(false);
      return;
    }

    const sourceKey = `${userId}:${doc.id}:${activeDocStoragePath}`;
    if (loadedPdfDocKeyRef.current === sourceKey && localPdfState === 'ready' && localPdfBlob) {
      return;
    }

    const hasLocalPath = isLocalIndexedDbPath(activeDocStoragePath);
    const hasDriveFile = Boolean(activeDocDriveFileId);

    if (!hasLocalPath && !hasDriveFile) {
      loadedPdfDocKeyRef.current = null;
      setLocalPdfBlob(null);
      setLocalPdfState(activeDocStoragePath ? 'missing_on_device' : 'idle');
      setViewOriginalPdf(false);
      return;
    }

    setLocalPdfState('loading');
    setLocalPdfBlob(null);

    const loadLocalPromise =
      hasLocalPath && activeDocStoragePath
        ? pdfStorageProvider.loadPdfBlob(userId, activeDocStoragePath)
        : Promise.resolve(null);

    loadLocalPromise
      .then((blob) => {
        if (!active) return;
        if (blob) {
          loadedPdfDocKeyRef.current = sourceKey;
          setLocalPdfBlob(blob);
          setLocalPdfState('ready');
          setViewOriginalPdf(true);
          return;
        }

        // Not present in IndexedDB on this device
        loadedPdfDocKeyRef.current = null;
        if (hasDriveFile) {
          if (googleDrive.isConnected) {
            void fetchAndCacheFromDriveRef.current(doc, false);
          } else {
            setLocalPdfState('needs_drive_auth');
            setViewOriginalPdf(false);
          }
          return;
        }

        setLocalPdfState('missing_on_device');
        setViewOriginalPdf(false);
      })
      .catch((err) => {
        if (!active) return;
        loadedPdfDocKeyRef.current = null;
        if (hasDriveFile) {
          setLocalPdfState('needs_drive_auth');
          setViewOriginalPdf(false);
          return;
        }
        setLocalPdfState('error');
        setViewOriginalPdf(false);
        setLocalPdfError(
          err instanceof Error ? err.message : 'Unable to load local PDF from browser storage.'
        );
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, activeDocIdVal, activeDocStoragePath, activeDocDriveFileId, googleDrive.isConnected]);

  const handleSyncActivePdfToDrive = async () => {
    if (!activeDoc || !localPdfBlob || !userId) return;
    const targetDocId = activeDoc.id;
    const targetFilename = activeDoc.filename;
    const targetUid = userId;
    const isSameDocActive = () =>
      activeUserIdRef.current === targetUid && activeDocRef.current?.id === targetDocId;

    setDriveSyncing(true);
    setDriveStatusError(null);
    setDriveStatusNotice(null);
    onUpdateDocumentCloudMetadata?.(targetDocId, {
      cloudSyncStatus: 'uploading',
    });
    setDriveTransferProgress({
      percent: 4,
      loadedBytes: 0,
      totalBytes: localPdfBlob.size,
      stage: 'Uploading PDF to Google Drive...',
    });

    try {
      const uploaded = await googleDrive.uploadPdfToDrive(localPdfBlob, targetFilename, {
        interactive: true,
        description: `Lawyer Text Original PDF (${targetFilename})`,
        appProperties: {
          lawyerTextDocId: targetDocId,
          lawyerTextProjectId: projectId,
          lawyerTextKind: 'original',
        },
        onProgress: (p) => {
          if (isSameDocActive()) {
            setDriveTransferProgress(p);
          }
        },
      });

      if (activeUserIdRef.current !== targetUid) return;

      onUpdateDocumentCloudMetadata?.(targetDocId, {
        driveFileId: uploaded.id,
        driveFolderId: uploaded.folderId,
        fileSize: uploaded.size || localPdfBlob.size,
        mimeType: 'application/pdf',
        uploadStatus: 'cloud_saved',
        uploadedAt: uploaded.modifiedTime || new Date().toISOString(),
        cloudSyncStatus: 'cloud_saved',
      });
      if (isSameDocActive()) {
        setDriveStatusNotice(
          `Cloud Saved & verified in Google Drive (${googleDrive.folderName} · ${targetFilename}).`
        );
      }
    } catch (err) {
      if (activeUserIdRef.current === targetUid) {
        onUpdateDocumentCloudMetadata?.(targetDocId, {
          uploadStatus: 'sync_failed',
          cloudSyncStatus: 'error',
        });
      }
      if (isSameDocActive()) {
        setDriveStatusError(
          err instanceof Error ? err.message : 'Unable to upload PDF to Google Drive.'
        );
      }
    } finally {
      setDriveSyncing(false);
      if (isSameDocActive()) {
        setDriveTransferProgress(null);
      }
    }
  };

  const uploadEditedPdfVersionToDrive = async (
    editedBlob: Blob,
    baseEditedFilename: string,
    interactive: boolean
  ) => {
    if (!activeDoc || !userId) return;
    const targetDocId = activeDoc.id;
    const targetFilename = activeDoc.filename;
    const targetUid = userId;
    const existingEditedIds = activeDoc.editedDriveFileIds ?? [];
    const existingFolderId = activeDoc.driveFolderId;
    const existingDriveFileId = activeDoc.driveFileId;
    const nextVersion = (activeDoc.editedVersionCount ?? 0) + 1;
    const cleanStem = targetFilename.replace(/\.pdf$/i, '');
    const versionFilename = `${cleanStem}_edited_v${nextVersion}.pdf`;
    const isSameDocActive = () =>
      activeUserIdRef.current === targetUid && activeDocRef.current?.id === targetDocId;

    setDriveSyncing(true);
    setDriveStatusError(null);
    setDriveTransferProgress({
      percent: 5,
      loadedBytes: 0,
      totalBytes: editedBlob.size,
      stage: `Uploading edited version v${nextVersion} to Google Drive...`,
    });

    try {
      const uploaded = await googleDrive.uploadPdfToDrive(editedBlob, versionFilename, {
        interactive,
        description: `Edited version v${nextVersion} of ${targetFilename} (original preserved)`,
        appProperties: {
          lawyerTextDocId: targetDocId,
          lawyerTextProjectId: projectId,
          lawyerTextKind: 'edited_version',
          lawyerTextVersion: String(nextVersion),
          lawyerTextOriginalDriveFileId: existingDriveFileId ?? '',
        },
        onProgress: (p) => {
          if (isSameDocActive()) {
            setDriveTransferProgress(p);
          }
        },
      });

      if (activeUserIdRef.current !== targetUid) return;

      onUpdateDocumentCloudMetadata?.(targetDocId, {
        editedDriveFileId: uploaded.id,
        editedDriveFileIds: [...existingEditedIds, uploaded.id],
        editedFilename: uploaded.name || baseEditedFilename || versionFilename,
        editedVersionCount: nextVersion,
        editedUpdatedAt: uploaded.modifiedTime || new Date().toISOString(),
        driveFolderId: existingFolderId || uploaded.folderId,
      });

      if (isSameDocActive()) {
        setDriveStatusNotice(
          `Uploaded & verified edited version v${nextVersion} (${versionFilename}) in Google Drive. Original PDF preserved unchanged.`
        );
      }
    } catch (err) {
      if (isSameDocActive()) {
        setDriveStatusError(
          err instanceof Error
            ? `Saved locally, but Google Drive version upload failed: ${err.message}`
            : 'Saved locally, but unable to upload edited version to Google Drive.'
        );
      }
    } finally {
      setDriveSyncing(false);
      if (isSameDocActive()) {
        setDriveTransferProgress(null);
      }
    }
  };

  const handleSavePdfEdits = async () => {
    if (!localPdfBlob || !activeDoc) return;
    const saved = await pdfEdit.saveChanges(localPdfBlob, activeDoc.filename);
    if (!saved) return;

    // If Google Drive is connected, automatically upload edited PDF as a separate version
    if (googleDrive.isConnected) {
      await uploadEditedPdfVersionToDrive(saved.blob, saved.filename, false);
    }
  };

  const handleDownloadLatestEditedFromDrive = async () => {
    if (!activeDoc?.editedDriveFileId) return;
    const targetDocId = activeDoc.id;
    const targetUid = userId;
    const downloadName =
      activeDoc.editedFilename ||
      `${activeDoc.filename.replace(/\.pdf$/i, '')}_edited_v${activeDoc.editedVersionCount ?? 1}.pdf`;
    const isSameDocActive = () =>
      activeUserIdRef.current === targetUid && activeDocRef.current?.id === targetDocId;

    setDownloadingEditedFromDrive(true);
    setDriveStatusError(null);
    try {
      const blob = await googleDrive.downloadPdfFromDriveWithAuth(activeDoc.editedDriveFileId, {
        interactive: true,
        onProgress: (p) => {
          if (isSameDocActive()) {
            setDriveTransferProgress(p);
          }
        },
      });
      if (activeUserIdRef.current !== targetUid) return;
      const { triggerPdfBlobDownload } = await import('../../services/pdf/pdfExportService');
      triggerPdfBlobDownload(blob, downloadName);
      if (isSameDocActive()) {
        setDriveStatusNotice(`Downloaded ${downloadName} from Google Drive.`);
      }
    } catch (err) {
      if (isSameDocActive()) {
        setDriveStatusError(
          err instanceof Error
            ? err.message
            : 'Unable to download edited version from Google Drive.'
        );
      }
    } finally {
      setDownloadingEditedFromDrive(false);
      if (isSameDocActive()) {
        setDriveTransferProgress(null);
      }
    }
  };

  const handleReattachLocalPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !userId || !activeDoc) return;
    const targetUid = userId;
    const targetDocId = activeDoc.id;
    const isSameDocActive = () =>
      activeUserIdRef.current === targetUid && activeDocRef.current?.id === targetDocId;

    setReattachingPdf(true);
    setLocalPdfError(null);
    try {
      const summary = await extractPdfDocumentSummary(file, targetDocId, {
        filename: file.name,
      });
      if (activeUserIdRef.current !== targetUid) return;
      const stored = await pdfStorageProvider.savePdf(targetUid, projectId, targetDocId, file);
      if (activeUserIdRef.current !== targetUid) return;

      if (isSameDocActive()) {
        loadedPdfDocKeyRef.current = `${targetUid}:${targetDocId}:${stored.storagePath}`;
      }
      onAttachLocalPdf?.(targetDocId, stored.storagePath, summary.totalPages, summary.pages);
      if (isSameDocActive()) {
        setLocalPdfBlob(file);
        setLocalPdfState('ready');
        setViewOriginalPdf(true);
      }
    } catch (err) {
      if (isSameDocActive()) {
        setLocalPdfError(
          err instanceof Error ? err.message : 'Unable to save PDF locally on this device.'
        );
      }
    } finally {
      setReattachingPdf(false);
    }
  };

  const handlePdfDocumentLoaded = useCallback(
    (numPages: number) => {
      const doc = activeDocRef.current;
      if (!doc) return;
      onSyncDocumentPages?.(doc.id, numPages);
    },
    [onSyncDocumentPages]
  );

  const handlePdfVisiblePageChange = useCallback(
    (pageNumber: number) => {
      const doc = activeDocRef.current;
      if (!doc || doc.currentPage === pageNumber) return;
      onChangePage(doc.id, pageNumber);
    },
    [onChangePage]
  );

  const handleComputedFitZoom = useCallback((percent: number) => {
    setZoomPercent((prev) => (Math.abs(prev - percent) > 1 ? percent : prev));
  }, []);

  const handlePdfDocReady = useCallback(
    (doc: PDFDocumentProxy | null) => {
      pdfDocProxyRef.current = doc;
      setPdfDocProxy(doc);
      if (doc) {
        void pdfEdit.analyzeDocumentForScans(doc);
      }
    },
    [pdfEdit.analyzeDocumentForScans]
  );

  const handleTogglePdfPageBookmark = useCallback(
    (pageNumber: number) => {
      const doc = activeDocRef.current;
      if (!doc) return;
      const pageMeta = doc.pages.find((p) => p.pageNumber === pageNumber);
      const targetParaId = pageMeta?.paragraphs[0]?.id ?? `${doc.id}-p${pageNumber}-para-1`;
      onToggleBookmark(doc.id, pageNumber, targetParaId);
    },
    [onToggleBookmark]
  );

  const handleClearPdfPageAnnotations = useCallback(
    (pageNumber: number) => {
      const doc = activeDocRef.current;
      if (!doc) return;
      onClearParagraphAnnotations(doc.id, pageNumber, '*');
    },
    [onClearParagraphAnnotations]
  );

  const handleAddPdfStroke = useCallback(
    (
      pageNumber: number,
      points: PdfStrokePoint[],
      options?: {
        color?: string;
        width?: number;
        opacity?: number;
        tool?: 'pen' | 'highlighter';
        coordSpace?: StrokeCoordSpace;
      }
    ) => {
      const doc = activeDocRef.current;
      if (!doc) return;
      onAddStroke(doc.id, pageNumber, points, options);
    },
    [onAddStroke]
  );

  const handleDeletePdfStrokes = useCallback(
    (pageNumber: number, strokeIds: string[]) => {
      const doc = activeDocRef.current;
      if (!doc || strokeIds.length === 0) return;
      onDeleteStrokes?.(doc.id, pageNumber, strokeIds);
    },
    [onDeleteStrokes]
  );

  const handleClearPdfStrokes = useCallback(
    (pageNumber: number) => {
      const doc = activeDocRef.current;
      if (!doc) return;
      onClearStrokes(doc.id, pageNumber);
    },
    [onClearStrokes]
  );

  const handleCreateRegionClip = useCallback(
    async ({
      pageNumber,
      normalizedRect,
    }: {
      pageNumber: number;
      normalizedRect: PdfHighlightRect;
    }) => {
      const doc = activeDocRef.current;
      const pdfDoc = pdfDocProxyRef.current;
      const owner = activeUserIdRef.current || 'guest';
      if (!doc || !pdfDoc || !onAddImageClipCard) return;

      setIsClippingRegion(true);
      setClipStatusNotice(null);
      try {
        const captured = await capturePdfRegionClip({
          pdfDoc,
          pageNumber,
          normalizedRect,
        });
        const clipBlobId = `clip-${doc.id}-p${pageNumber}-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 6)}`;
        await saveRegionClipBlob({
          id: clipBlobId,
          ownerId: owner,
          projectId,
          docId: doc.id,
          pageNumber,
          mimeType: 'image/png',
          width: captured.width,
          height: captured.height,
          sizeBytes: captured.sizeBytes,
          clipRect: captured.normalizedRect,
          blob: captured.blob,
          createdAt: new Date().toISOString(),
        });

        onAddImageClipCard({
          docId: doc.id,
          pageNumber,
          clipBlobId,
          clipRect: captured.normalizedRect,
          imageWidth: captured.width,
          imageHeight: captured.height,
          citation: `${doc.filename.replace(/\.pdf$/i, '').replace(/_/g, ' ')} • p. ${pageNumber}`,
        });
        setClipStatusNotice(`Region clip from page ${pageNumber} added to this PDF's canvas.`);
      } catch (err) {
        setClipStatusNotice(
          err instanceof Error ? err.message : 'Unable to capture selected PDF region.'
        );
      } finally {
        setIsClippingRegion(false);
      }
    },
    [onAddImageClipCard, projectId]
  );

  const handleSwitchToAnnotatedView = useCallback(() => {
    setEditMode(false);
    setViewOriginalPdf(false);
  }, []);

  const editModeRef = useRef(editMode);
  const activeToolRef = useRef(activeTool);
  const activeColorRef = useRef(activeColor);
  const formattingDefaultsRef = useRef(pdfEdit.formattingDefaults);
  editModeRef.current = editMode;
  activeToolRef.current = activeTool;
  activeColorRef.current = activeColor;
  formattingDefaultsRef.current = pdfEdit.formattingDefaults;

  const handlePdfCanvasTextSelected = useCallback(
    (selection: PdfSelectionPayload) => {
      const doc = activeDocRef.current;
      if (!doc) return;
      const pageMeta = doc.pages.find((p) => p.pageNumber === selection.pageNumber);
      const matchingParagraph =
        pageMeta?.paragraphs.find((p) =>
          p.text.toLowerCase().includes(selection.text.slice(0, 48).toLowerCase())
        ) ?? pageMeta?.paragraphs[0];

      const paragraphId = matchingParagraph?.id ?? `${doc.id}-p${selection.pageNumber}-para-1`;
      const paragraphNumber = matchingParagraph?.number ?? `${selection.pageNumber}.1`;

      let start = 0;
      let end = selection.text.length;
      if (matchingParagraph) {
        const idx = matchingParagraph.text
          .toLowerCase()
          .indexOf(selection.text.slice(0, 48).toLowerCase());
        if (idx >= 0) {
          start = idx;
          end = Math.min(matchingParagraph.text.length, idx + selection.text.length);
        } else {
          end = Math.min(matchingParagraph.text.length, selection.text.length);
        }
      }

      const currentTool = activeToolRef.current;
      if (
        !editModeRef.current &&
        (currentTool === 'highlight' || currentTool === 'underline' || currentTool === 'strikeout')
      ) {
        const style: AnnotationStyle = currentTool;
        onAddAnnotation(doc.id, selection.pageNumber, paragraphId, {
          start,
          end,
          style,
          color:
            currentTool === 'strikeout'
              ? 'rose'
              : currentTool === 'underline'
              ? 'blue'
              : activeColorRef.current,
          rects: selection.rects,
          selectedText: selection.text,
        });
      }

      setConfirmDeleteSelection(false);
      setPendingSelection({
        pageNumber: selection.pageNumber,
        paragraphId,
        paragraphNumber,
        start,
        end,
        text: selection.text,
        rects: selection.rects,
        anchorPoint: selection.anchorPoint,
        estimatedFontSizePt: selection.estimatedFontSizePt,
        sampledBackgroundHex: selection.sampledBackgroundHex,
      });
    },
    [onAddAnnotation]
  );

  const handleClickAddTextAt = useCallback(
    (pageNumber: number, x: number, y: number) => {
      const defaults = formattingDefaultsRef.current;
      setPreviewOriginalOnly(false);
      pdfEdit.addEditOperation({
        kind: 'add',
        pageNumber,
        x,
        y,
        width: Math.min(0.45, Math.max(0.22, 0.96 - x)),
        height: 0.04,
        backgroundColor: '#FFFFFF',
        text: '',
        fontFamily: defaults.fontFamily,
        fontSize: defaults.fontSize,
        bold: defaults.bold,
        italic: defaults.italic,
        underline: defaults.underline,
        color: defaults.color,
        align: defaults.align,
        lineHeight: 1.25,
      });
      setEditSubTool('select_edit');
    },
    [pdfEdit.addEditOperation]
  );

  const handleClickOcrBlock = useCallback(
    (block: OcrRecognizedBlock, sampledBackgroundHex?: string) => {
      const defaults = formattingDefaultsRef.current;
      setPreviewOriginalOnly(false);
      const hasDevanagari = containsDevanagari(block.text);
      const estimatedPt = Math.max(9, Math.min(28, Math.round(block.height * 792 * 0.78)));

      pdfEdit.addEditOperation({
        kind: 'ocr_replace',
        pageNumber: block.pageNumber,
        x: block.x,
        y: block.y,
        width: Math.max(0.22, block.width + 0.03),
        height: Math.max(0.024, block.height),
        maskRects: [{ x: block.x, y: block.y, width: block.width, height: block.height }],
        backgroundColor: sampledBackgroundHex || '#FFFFFF',
        originalText: block.text,
        text: block.text,
        fontFamily: hasDevanagari ? 'noto_sans_devanagari' : defaults.fontFamily,
        fontSize: estimatedPt,
        bold: defaults.bold,
        italic: defaults.italic,
        underline: defaults.underline,
        color: defaults.color,
        align: defaults.align,
        lineHeight: 1.25,
        sourceOcrBlockId: block.id,
      });
    },
    [pdfEdit.addEditOperation]
  );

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
          onRenameDoc={onRenameDoc}
        />

        <div className="flex-1 p-gutter-md sm:p-gutter-lg overflow-y-auto flex items-center justify-center">
          {isWorkspaceLoading ? (
            <div className="w-full max-w-md bg-surface-container-lowest border border-outline-variant rounded-lg p-6 sm:p-8 shadow-[0_2px_10px_rgba(0,32,70,0.05)] flex flex-col items-center text-center gap-3">
              <span
                className="material-symbols-outlined text-[24px] text-primary animate-spin"
                aria-hidden="true"
              >
                progress_activity
              </span>
              <span className="font-title text-title-sm text-primary">
                Loading your document library...
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                Restoring synced workspace metadata and local PDFs on this device.
              </span>
            </div>
          ) : (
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

            <div className="flex flex-wrap items-center justify-center gap-2.5">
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

              {onOpenDriveFiles && (
                <button
                  type="button"
                  onClick={onOpenDriveFiles}
                  className="inline-flex items-center justify-center gap-2 px-4 h-10 rounded border border-outline-variant bg-surface-container-low text-primary hover:border-primary font-label text-label-md transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    add_to_drive
                  </span>
                  <span>Browse Google Drive</span>
                </button>
              )}
            </div>

            <p className="font-mono text-mono-sm text-on-surface-variant/90 leading-relaxed">
              Connect Google Drive to store, browse, and sync your PDFs across devices, with automatic local browser caching (IndexedDB) for fast reopening.
            </p>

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
          )}
        </div>
      </section>
    );
  }

  const isPdfCanvasMode = Boolean(
    viewOriginalPdf && localPdfState === 'ready' && localPdfBlob
  );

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

    let anchorPoint: { x: number; y: number } | undefined;
    try {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        anchorPoint = { x: rect.left + rect.width / 2, y: rect.top };
      }
    } catch {
      anchorPoint = undefined;
    }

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
        selectedText,
      });
      setPendingSelection({
        pageNumber: currentPageObj.pageNumber,
        paragraphId: paragraph.id,
        paragraphNumber: paragraph.number,
        start,
        end,
        text: selectedText,
        anchorPoint,
      });
      sel.removeAllRanges();
    } else {
      setPendingSelection({
        pageNumber: currentPageObj.pageNumber,
        paragraphId: paragraph.id,
        paragraphNumber: paragraph.number,
        start,
        end,
        text: selectedText,
        anchorPoint,
      });
    }
  };

  const handleStartEditSelectedText = () => {
    if (!pendingSelection) return;
    const box = computeBoundingBoxFromRects(pendingSelection.rects);
    const hasDevanagari = containsDevanagari(pendingSelection.text);
    const fontFamily = hasDevanagari
      ? pdfEdit.formattingDefaults.fontFamily === 'serif' ||
        pdfEdit.formattingDefaults.fontFamily === 'noto_serif_devanagari'
        ? 'noto_serif_devanagari'
        : 'noto_sans_devanagari'
      : pdfEdit.formattingDefaults.fontFamily;

    setEditMode(true);
    setEditSubTool('select_edit');
    setPreviewOriginalOnly(false);

    pdfEdit.addEditOperation({
      kind: 'replace',
      pageNumber: pendingSelection.pageNumber,
      x: box.x,
      y: box.y,
      width: Math.max(0.24, box.width),
      height: box.height,
      maskRects: pendingSelection.rects,
      backgroundColor: pendingSelection.sampledBackgroundHex || '#FFFFFF',
      originalText: pendingSelection.text,
      text: pendingSelection.text,
      fontFamily,
      fontSize: pendingSelection.estimatedFontSizePt ?? pdfEdit.formattingDefaults.fontSize,
      bold: pdfEdit.formattingDefaults.bold,
      italic: pdfEdit.formattingDefaults.italic,
      underline: pdfEdit.formattingDefaults.underline,
      color: pdfEdit.formattingDefaults.color,
      align: pdfEdit.formattingDefaults.align,
      lineHeight: 1.25,
    });

    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setConfirmDeleteSelection(false);
  };

  const handleConfirmDeleteSelectedText = () => {
    if (!pendingSelection) return;
    const box = computeBoundingBoxFromRects(pendingSelection.rects);

    setEditMode(true);
    setEditSubTool('select_edit');
    setPreviewOriginalOnly(false);

    pdfEdit.addEditOperation({
      kind: 'delete',
      pageNumber: pendingSelection.pageNumber,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      maskRects: pendingSelection.rects,
      backgroundColor: pendingSelection.sampledBackgroundHex || '#FFFFFF',
      originalText: pendingSelection.text,
      text: '',
      fontFamily: pdfEdit.formattingDefaults.fontFamily,
      fontSize: pendingSelection.estimatedFontSizePt ?? pdfEdit.formattingDefaults.fontSize,
      bold: false,
      italic: false,
      underline: false,
      color: pdfEdit.formattingDefaults.color,
      align: 'left',
      lineHeight: 1.25,
    });

    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setConfirmDeleteSelection(false);
  };

  const handleNudgeSelectedEdit = (dx: number, dy: number) => {
    const sel = pdfEdit.selectedEdit;
    if (!sel) return;
    pdfEdit.updateEditOperation(
      sel.id,
      {
        x: Math.max(0, Math.min(0.95, sel.x + dx)),
        y: Math.max(0, Math.min(0.95, sel.y + dy)),
      },
      true
    );
  };

  const activePageNumber = isPdfCanvasMode
    ? Math.max(1, Math.min(activeDoc.totalPages, activeDoc.currentPage))
    : currentPageObj.pageNumber;

  const canGoPrevPage = isPdfCanvasMode ? activePageNumber > 1 : currentPageIdx > 0;
  const canGoNextPage = isPdfCanvasMode
    ? activePageNumber < activeDoc.totalPages
    : currentPageIdx < activeDoc.pages.length - 1;

  const handlePrevPage = () => {
    if (isPdfCanvasMode) {
      if (activePageNumber > 1) {
        const nextPage = activePageNumber - 1;
        onChangePage(activeDoc.id, nextPage);
        requestPdfPageScroll(nextPage);
      }
      return;
    }
    if (currentPageIdx > 0) {
      onChangePage(activeDoc.id, activeDoc.pages[currentPageIdx - 1].pageNumber);
    }
  };

  const handleNextPage = () => {
    if (isPdfCanvasMode) {
      if (activePageNumber < activeDoc.totalPages) {
        const nextPage = activePageNumber + 1;
        onChangePage(activeDoc.id, nextPage);
        requestPdfPageScroll(nextPage);
      }
      return;
    }
    if (currentPageIdx < activeDoc.pages.length - 1) {
      onChangePage(activeDoc.id, activeDoc.pages[currentPageIdx + 1].pageNumber);
    }
  };

  const handleJumpToPageNumber = (pageNumber: number) => {
    onChangePage(activeDoc.id, pageNumber);
    if (isPdfCanvasMode) {
      requestPdfPageScroll(pageNumber);
    }
    setShowPageMenu(false);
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
    (s) => s.pageNumber === activePageNumber
  );
  const currentScale = zoomPercent / 115;

  const activeParagraph =
    currentPageObj.paragraphs.find((p) => p.id === selectedParagraphId) ??
    currentPageObj.paragraphs[0];

  const isCurrentPdfPageBookmarked = Boolean(
    activeDoc.pages
      .find((p) => p.pageNumber === activePageNumber)
      ?.paragraphs.some((p) => p.bookmarked)
  );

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
        onRenameDoc={onRenameDoc}
      />

      {/* PDF Controls & Annotation Toolbar */}
      <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-sm sm:px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm shrink-0 relative">
        {/* Page Nav & Zoom */}
        <div className="flex items-center gap-gutter-sm">
          <div className="relative flex items-center gap-gutter-xs bg-surface-container-low px-gutter-sm py-gutter-xs rounded border border-outline-variant">
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={!canGoPrevPage}
              aria-label="Previous page"
              className={`inline-flex items-center ${
                canGoPrevPage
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
              title="Jump to page"
            >
              p. {activePageNumber} / {activeDoc.totalPages}
            </button>
            <button
              type="button"
              onClick={handleNextPage}
              disabled={!canGoNextPage}
              aria-label="Next page"
              className={`inline-flex items-center ${
                canGoNextPage
                  ? 'text-on-surface-variant hover:text-primary cursor-pointer'
                  : 'text-outline-variant cursor-not-allowed'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">chevron_right</span>
            </button>

            {showPageMenu && (
              <div className="absolute top-full left-0 mt-1 w-48 max-h-64 overflow-y-auto bg-surface-container-lowest border border-outline-variant rounded shadow-lg py-1 z-30">
                <div className="px-3 py-1 font-label text-label-sm text-on-surface-variant border-b border-surface-container">
                  {isPdfCanvasMode ? `All Pages (${activeDoc.totalPages})` : 'Indexed Pages'}
                </div>
                {isPdfCanvasMode
                  ? Array.from({ length: activeDoc.totalPages }, (_, idx) => idx + 1).map(
                      (pageNum) => {
                        const meta = activeDoc.pages.find((p) => p.pageNumber === pageNum);
                        const hasBookmark = Boolean(meta?.paragraphs.some((p) => p.bookmarked));
                        return (
                          <button
                            key={pageNum}
                            type="button"
                            onClick={() => handleJumpToPageNumber(pageNum)}
                            className={`w-full text-left px-3 py-1.5 font-mono text-mono-sm flex items-center justify-between hover:bg-surface-container-low cursor-pointer ${
                              pageNum === activePageNumber
                                ? 'text-accent-blue font-semibold bg-accent-blue-soft/60'
                                : 'text-on-surface'
                            }`}
                          >
                            <span>Page {pageNum}</span>
                            {hasBookmark && (
                              <span
                                className="material-symbols-outlined text-[14px] text-accent-blue"
                                style={{ fontVariationSettings: "'FILL' 1" }}
                                aria-hidden="true"
                              >
                                bookmark
                              </span>
                            )}
                          </button>
                        );
                      }
                    )
                  : activeDoc.pages.map((p) => (
                      <button
                        key={p.pageNumber}
                        type="button"
                        onClick={() => handleJumpToPageNumber(p.pageNumber)}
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
              onClick={() => {
                setFitToWidth(false);
                setZoomPercent((z) => Math.max(50, z - 15));
              }}
              aria-label="Zoom out"
              title="Zoom out"
              className="text-on-surface-variant hover:text-primary cursor-pointer inline-flex items-center"
            >
              <span className="material-symbols-outlined text-[16px]">zoom_out</span>
            </button>
            <span className="font-mono text-mono-sm text-on-surface tabular-nums px-0.5 whitespace-nowrap">
              {zoomPercent}%
            </span>
            <button
              type="button"
              onClick={() => {
                setFitToWidth(false);
                setZoomPercent((z) => Math.min(250, z + 15));
              }}
              aria-label="Zoom in"
              title="Zoom in"
              className="text-on-surface-variant hover:text-primary cursor-pointer inline-flex items-center"
            >
              <span className="material-symbols-outlined text-[16px]">zoom_in</span>
            </button>
            {isPdfCanvasMode && (
              <>
                <div className="h-3.5 w-px bg-outline-variant mx-0.5" />
                <button
                  type="button"
                  onClick={() => setFitToWidth((prev) => !prev)}
                  aria-label="Fit to width"
                  title={fitToWidth ? 'Fit to width active' : 'Fit page to reader width'}
                  className={`inline-flex items-center gap-0.5 px-1 rounded font-label text-label-sm cursor-pointer transition-colors ${
                    fitToWidth
                      ? 'bg-accent-blue-soft text-accent-blue'
                      : 'text-on-surface-variant hover:text-primary'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]">fit_width</span>
                  <span className="hidden sm:inline">Fit</span>
                </button>
              </>
            )}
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
              { id: 'clip', icon: 'crop', label: 'Clip PDF region to Research Canvas' },
              { id: 'draw', icon: 'draw', label: 'Stylus & Ink draw' },
              { id: 'eraser', icon: 'ink_eraser', label: 'Erase ink strokes' },
            ] as Array<{ id: PdfTool; icon: string; label: string }>
          ).map((tool) => (
            <IconButton
              key={tool.id}
              icon={tool.icon}
              size="sm"
              active={activeTool === tool.id}
              aria-label={tool.label}
              title={tool.label}
              onClick={() => {
                if (tool.id === 'draw' && inkSettings.tool === 'eraser') {
                  setInkSettings((prev) => ({ ...prev, tool: 'pen' }));
                } else if (tool.id === 'eraser') {
                  setInkSettings((prev) => ({ ...prev, tool: 'eraser' }));
                }
                if (isCollapsedView && (tool.id === 'clip' || tool.id === 'draw' || tool.id === 'eraser')) {
                  setIsCollapsedView(false);
                }
                onChangeTool(tool.id);
              }}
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
              onClick={() => onClearStrokes(activeDoc.id, activePageNumber)}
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
            filledIcon={
              isPdfCanvasMode ? isCurrentPdfPageBookmarked : Boolean(activeParagraph?.bookmarked)
            }
            aria-label={isPdfCanvasMode ? `Bookmark page ${activePageNumber}` : 'Bookmark paragraph'}
            title={
              isPdfCanvasMode
                ? `Toggle bookmark on Page ${activePageNumber}`
                : activeParagraph
                ? `Toggle bookmark on Para ${activeParagraph.number}`
                : 'Bookmark paragraph'
            }
            className={
              (isPdfCanvasMode ? isCurrentPdfPageBookmarked : activeParagraph?.bookmarked)
                ? 'text-primary'
                : ''
            }
            onClick={() => {
              if (isPdfCanvasMode) {
                const pageMeta = activeDoc.pages.find((p) => p.pageNumber === activePageNumber);
                const targetParaId =
                  pageMeta?.paragraphs[0]?.id ?? `${activeDoc.id}-p${activePageNumber}-para-1`;
                onToggleBookmark(activeDoc.id, activePageNumber, targetParaId);
              } else if (activeParagraph) {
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

          {isPdfCanvasMode && (
            <IconButton
              icon="dock_to_left"
              size="sm"
              active={thumbnailsOpen}
              aria-label="Toggle pages and outline drawer"
              title={thumbnailsOpen ? 'Hide Pages & Outline drawer' : 'Show Pages & Outline drawer'}
              onClick={() => setThumbnailsOpen((prev) => !prev)}
            />
          )}

          <button
            type="button"
            onClick={() => setIsCollapsedView((prev) => !prev)}
            aria-pressed={isCollapsedView}
            title={
              isCollapsedView
                ? 'Expand back to full PDF view'
                : 'Collapse PDF into Focus Compare View (highlights, excerpts, bookmarks, search)'
            }
            className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-label text-label-sm cursor-pointer whitespace-nowrap transition-colors ${
              isCollapsedView
                ? 'bg-primary border-primary text-on-primary'
                : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:text-primary'
            }`}
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              {isCollapsedView ? 'unfold_more' : 'unfold_less'}
            </span>
            <span className="hidden sm:inline">{isCollapsedView ? 'Expand' : 'Collapse'}</span>
          </button>

          {(localPdfState === 'loading' || localPdfState === 'downloading_drive') && (
            <span className="ml-1 inline-flex items-center gap-1 px-2 py-1 rounded bg-accent-blue-soft/80 border border-accent-blue/30 font-label text-label-sm text-accent-blue whitespace-nowrap">
              <span
                className="material-symbols-outlined text-[14px] animate-spin"
                aria-hidden="true"
              >
                progress_activity
              </span>
              <span>
                {localPdfState === 'downloading_drive'
                  ? `Downloading${
                      driveTransferProgress ? ` ${driveTransferProgress.percent}%` : '...'
                    }`
                  : 'Loading PDF...'}
              </span>
            </span>
          )}

          {localPdfState === 'ready' && localPdfBlob && (
            <>
              <div className="h-5 w-px bg-outline-variant mx-gutter-xs" />

              {/* Distinct Document Sync Status Indicators: Uploading / Cloud Saved / Sync Failed / Local Only */}
              {driveSyncing ? (
                <span
                  title="Uploading PDF binary to Google Drive"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-accent-blue-soft text-accent-blue font-label text-label-sm whitespace-nowrap"
                >
                  <span
                    className="material-symbols-outlined text-[14px] animate-spin"
                    aria-hidden="true"
                  >
                    progress_activity
                  </span>
                  <span>
                    Uploading
                    {driveTransferProgress ? ` ${driveTransferProgress.percent}%` : '...'}
                  </span>
                </span>
              ) : activeDoc.driveFileId ? (
                <span
                  title={
                    activeDoc.editedDriveFileId
                      ? `Original & Edited v${activeDoc.editedVersionCount ?? 1} verified in Google Drive (${googleDrive.folderName})`
                      : `Original PDF verified and saved in Google Drive (${googleDrive.folderName})`
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-success-container/70 text-success font-label text-label-sm whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                    cloud_done
                  </span>
                  <span className="hidden sm:inline">
                    Cloud Saved{activeDoc.editedVersionCount ? ` · v${activeDoc.editedVersionCount}` : ''}
                  </span>
                </span>
              ) : activeDoc.uploadStatus === 'sync_failed' ||
                activeDoc.cloudSyncStatus === 'error' ||
                Boolean(driveStatusError) ? (
                <div className="inline-flex items-center gap-1">
                  <span
                    title="Google Drive upload failed; local PDF copy is safely retained in this browser"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-error-container/70 text-error font-label text-label-sm whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                      cloud_off
                    </span>
                    <span className="hidden sm:inline">Sync Failed</span>
                  </span>
                  {googleDrive.isConfigured && (
                    <button
                      type="button"
                      disabled={driveSyncing}
                      onClick={() => void handleSyncActivePdfToDrive()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-primary text-on-primary hover:bg-primary-container font-label text-label-sm cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                        refresh
                      </span>
                      <span>Retry Upload</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="inline-flex items-center gap-1">
                  <span
                    title="Stored only in this browser (IndexedDB); does not sync across devices until uploaded to Google Drive"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-warning-container/70 text-warning font-label text-label-sm whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                      hard_drive
                    </span>
                    <span className="hidden sm:inline">Local Only</span>
                  </span>
                  {googleDrive.isConfigured && (
                    <button
                      type="button"
                      disabled={driveSyncing}
                      onClick={() => void handleSyncActivePdfToDrive()}
                      title="Upload this local PDF to your Google Drive for cross-device access"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-outline-variant bg-surface-container-low text-primary hover:border-primary font-label text-label-sm cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                        cloud_upload
                      </span>
                      <span>Upload to Drive</span>
                    </button>
                  )}
                </div>
              )}

              {/* Edit Mode Toggle */}
              <button
                type="button"
                onClick={() => {
                  if (!viewOriginalPdf) setViewOriginalPdf(true);
                  setEditMode((prev) => !prev);
                  setPreviewOriginalOnly(false);
                }}
                title={
                  editMode
                    ? 'Exit Edit Mode and return to Reading Mode'
                    : 'Enter Edit Mode to modify text, add text, run OCR, or export edited PDF'
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-label text-label-sm cursor-pointer whitespace-nowrap transition-colors ${
                  editMode
                    ? 'bg-primary border-primary text-on-primary'
                    : 'bg-surface-container-low border-outline-variant text-primary hover:border-primary'
                }`}
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  {editMode ? 'check_circle' : 'edit_document'}
                </span>
                <span>{editMode ? 'Editing PDF' : 'Edit Mode'}</span>
              </button>

              {/* Always-Accessible Download Edited PDF Button */}
              {!editMode && (
                <button
                  type="button"
                  onClick={() => {
                    if (pdfEdit.edits.length > 0 && localPdfBlob) {
                      void pdfEdit.downloadEditedPdf(localPdfBlob, activeDoc.filename);
                    } else if (activeDoc.editedDriveFileId) {
                      void handleDownloadLatestEditedFromDrive();
                    } else if (localPdfBlob) {
                      void pdfEdit.downloadEditedPdf(localPdfBlob, activeDoc.filename);
                    }
                  }}
                  disabled={pdfEdit.exportingPdf || pdfEdit.savingChanges || downloadingEditedFromDrive}
                  title="Download complete PDF with all saved text edits (original PDF preserved)"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-primary text-on-primary hover:bg-primary-container font-label text-label-sm cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    {pdfEdit.exportingPdf || downloadingEditedFromDrive
                      ? 'progress_activity'
                      : 'download'}
                  </span>
                  <span>
                    {pdfEdit.exportingPdf
                      ? 'Exporting...'
                      : downloadingEditedFromDrive
                      ? 'Downloading...'
                      : activeDoc.editedDriveFileId && pdfEdit.edits.length === 0
                      ? `Download Edited v${activeDoc.editedVersionCount ?? 1}`
                      : 'Download Edited PDF'}
                  </span>
                </button>
              )}

              {/* Preview Original Toggle when edits exist in Reading Mode */}
              {!editMode && pdfEdit.edits.length > 0 && viewOriginalPdf && (
                <button
                  type="button"
                  onClick={() => setPreviewOriginalOnly((prev) => !prev)}
                  title="Compare original unmodified PDF with your edited version"
                  className={`px-2 py-1 rounded border font-label text-label-sm cursor-pointer whitespace-nowrap transition-colors ${
                    previewOriginalOnly
                      ? 'bg-warning-container/70 border-warning/40 text-warning'
                      : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:text-primary'
                  }`}
                >
                  {previewOriginalOnly ? 'Viewing Original' : 'Show Original'}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setEditMode(false);
                  setViewOriginalPdf((prev) => !prev);
                }}
                title="Switch between rendered PDF pages and structured Annotated View"
                className={`ml-0.5 px-2 py-1 rounded border font-label text-label-sm cursor-pointer whitespace-nowrap transition-colors ${
                  viewOriginalPdf
                    ? 'bg-accent-blue-soft border-accent-blue text-accent-blue'
                    : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:text-primary'
                }`}
              >
                {viewOriginalPdf ? 'Annotated View' : 'PDF View'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Phase 2D: Compact Stylus & Ink Controls Strip (only when Draw or Eraser is active and not in Edit Mode) */}
      {!editMode && (activeTool === 'draw' || activeTool === 'eraser') && (
        <div
          aria-label="Stylus and ink controls"
          className="bg-surface-container-low/80 border-b border-outline-variant/60 px-gutter-md py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded border border-outline-variant/70 bg-surface-container-lowest p-0.5">
              {(
                [
                  { id: 'pen', label: 'Pen', icon: 'edit' },
                  { id: 'highlighter', label: 'Highlighter', icon: 'border_color' },
                  { id: 'eraser', label: 'Eraser', icon: 'ink_eraser' },
                ] as const
              ).map((item) => {
                const isSelected =
                  (activeTool === 'eraser' && item.id === 'eraser') ||
                  (activeTool === 'draw' && inkSettings.tool === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setInkSettings((prev) => ({ ...prev, tool: item.id }));
                      onChangeTool(item.id === 'eraser' ? 'eraser' : 'draw');
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-label text-[11px] font-medium cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-primary'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                      {item.icon}
                    </span>
                    {item.label}
                  </button>
                );
              })}
            </div>

            {activeTool === 'draw' && inkSettings.tool !== 'eraser' && (
              <>
                <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-container-lowest border border-outline-variant/60">
                  {INK_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.value}
                      type="button"
                      title={swatch.label}
                      aria-label={`Ink color ${swatch.label}`}
                      onClick={() => setInkSettings((prev) => ({ ...prev, color: swatch.value }))}
                      style={{ backgroundColor: swatch.value }}
                      className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                        inkSettings.color === swatch.value
                          ? 'ring-2 ring-primary ring-offset-1 scale-110'
                          : ''
                      }`}
                    />
                  ))}
                </div>

                <div className="inline-flex items-center gap-0.5 rounded bg-surface-container-lowest border border-outline-variant/60 p-0.5">
                  {INK_WIDTH_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setInkSettings((prev) => ({ ...prev, width: opt.value }))}
                      className={`px-1.5 py-0.5 rounded font-label text-[11px] cursor-pointer ${
                        inkSettings.width === opt.value
                          ? 'bg-primary/15 text-primary font-semibold'
                          : 'text-on-surface-variant hover:text-primary'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={inkSettings.stylusOnly}
              onClick={() =>
                setInkSettings((prev) => ({
                  ...prev,
                  stylusOnly: !prev.stylusOnly,
                }))
              }
              title="Accept only hardware stylus / pen input and ignore finger & palm touches"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-label text-[11px] cursor-pointer ${
                inkSettings.stylusOnly
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant/60 hover:text-primary'
              }`}
            >
              <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                stylus
              </span>
              Stylus Only
            </button>

            <button
              type="button"
              disabled={inkSettings.stylusOnly}
              aria-pressed={inkSettings.fingerDraw && !inkSettings.stylusOnly}
              onClick={() =>
                setInkSettings((prev) => ({
                  ...prev,
                  fingerDraw: !prev.fingerDraw,
                }))
              }
              title="Allow finger touch drawing (palm contact is still rejected automatically)"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-label text-[11px] cursor-pointer disabled:opacity-40 ${
                inkSettings.fingerDraw && !inkSettings.stylusOnly
                  ? 'bg-accent-blue-soft text-accent-blue border-accent-blue/50'
                  : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant/60 hover:text-primary'
              }`}
            >
              <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                touch_app
              </span>
              Finger Draw
            </button>
          </div>
        </div>
      )}

      {/* Phase 2A: Compact Region Clipping Hint / Status Banner */}
      {!editMode && activeTool === 'clip' && (
        <div className="bg-accent-blue-soft/60 border-b border-accent-blue/30 px-gutter-md py-1.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 font-body text-body-xs text-primary">
            <span className="material-symbols-outlined text-[15px] text-accent-blue" aria-hidden="true">
              crop
            </span>
            <span>
              {clipStatusNotice ||
                'Drag across any PDF page to select a region, then click Create Excerpt to clip it onto this PDF’s canvas.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setClipStatusNotice(null);
              onChangeTool('select');
            }}
            className="font-label text-[11px] text-primary hover:underline cursor-pointer shrink-0"
          >
            Done
          </button>
        </div>
      )}

      {/* PDF Text Editing & Formatting Toolbar (lazy-loaded only in Edit Mode) */}
      {isPdfCanvasMode && localPdfBlob && editMode && (
        <Suspense
          fallback={
            <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-md py-2 text-body-sm text-on-surface-variant flex items-center gap-2 shrink-0">
              <span className="material-symbols-outlined text-[15px] animate-spin" aria-hidden="true">
                progress_activity
              </span>
              <span>Loading PDF edit toolbar...</span>
            </div>
          }
        >
          <LazyPdfEditToolbar
            activeSubTool={editSubTool}
            onChangeSubTool={setEditSubTool}
            activePageNumber={activePageNumber}
            isCurrentPageScanned={pdfEdit.scannedPages.includes(activePageNumber)}
            ocrBlockCountOnPage={(pdfEdit.ocrBlocksByPage[activePageNumber] ?? []).length}
            selectedEdit={pdfEdit.selectedEdit}
            formattingDefaults={pdfEdit.formattingDefaults}
            onUpdateFormatting={pdfEdit.updateFormatting}
            onNudgeSelectedEdit={handleNudgeSelectedEdit}
            onRequestDeleteSelectedEdit={() => {
              if (pdfEdit.selectedEditId) {
                setConfirmDeleteEditId(pdfEdit.selectedEditId);
              }
            }}
            canUndoEdit={pdfEdit.canUndoEdit}
            canRedoEdit={pdfEdit.canRedoEdit}
            onUndoEdit={pdfEdit.undoEdit}
            onRedoEdit={pdfEdit.redoEdit}
            editCount={pdfEdit.edits.length}
            hasUnsavedChanges={pdfEdit.hasUnsavedChanges}
            lastSavedAt={pdfEdit.lastSavedAt}
            savingChanges={pdfEdit.savingChanges || driveSyncing}
            exportingPdf={pdfEdit.exportingPdf}
            exportProgress={pdfEdit.exportProgress}
            onSaveChanges={() => {
              void handleSavePdfEdits();
            }}
            onDownloadEditedPdf={() => {
              void pdfEdit.downloadEditedPdf(localPdfBlob, activeDoc.filename);
            }}
            onRevertAllEdits={() => {
              void pdfEdit.clearAllEdits();
            }}
            ocrLanguage={pdfEdit.ocrLanguage}
            onChangeOcrLanguage={pdfEdit.setOcrLanguage}
            ocrBusy={pdfEdit.ocrBusy}
            ocrProgress={pdfEdit.ocrProgress}
            onRunPageOcr={() => {
              if (pdfDocProxyRef.current) {
                void pdfEdit.runPageOcr(pdfDocProxyRef.current, activePageNumber);
              }
            }}
            onExitEditMode={() => {
              setEditMode(false);
              pdfEdit.setSelectedEditId(null);
            }}
          />
        </Suspense>
      )}

      {/* Confirmation Bar before Removing an Existing Text Edit */}
      {confirmDeleteEditId && (
        <div
          role="alertdialog"
          aria-label="Confirm remove text edit"
          className="bg-error-container/70 border-b border-error/35 px-gutter-md py-2 flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <span className="text-body-sm text-error font-medium">
            Remove this text edit from page {pdfEdit.selectedEdit?.pageNumber ?? activePageNumber}?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                pdfEdit.removeEditOperation(confirmDeleteEditId);
                setConfirmDeleteEditId(null);
              }}
              className="px-3 py-1 rounded bg-error text-white font-label text-label-sm cursor-pointer"
            >
              Confirm Remove
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteEditId(null)}
              className="px-3 py-1 rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-sm cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Scanned Page Alert Banner in Reading Mode */}
      {isPdfCanvasMode &&
        !editMode &&
        pdfEdit.scannedPages.includes(activePageNumber) && (
          <div className="bg-warning-container/60 border-b border-warning/30 px-gutter-md py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 text-body-sm text-on-surface">
              <span className="material-symbols-outlined text-[16px] text-warning" aria-hidden="true">
                document_scanner
              </span>
              <span>
                Page {activePageNumber} is a scanned/image page. Run OCR in Edit Mode to recognize and edit Marathi, Hindi, or English text.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setEditMode(true)}
              className="px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer shrink-0"
            >
              Open Edit Mode & OCR
            </button>
          </div>
        )}

      {/* PDF Export / Save / OCR Feedback Banners */}
      {(pdfEdit.editError || pdfEdit.ocrError) && (
        <div
          role="alert"
          className="bg-error-container/55 border-b border-error/30 px-gutter-md py-2 text-body-sm text-error flex items-center justify-between gap-2 shrink-0"
        >
          <span>{pdfEdit.editError || pdfEdit.ocrError}</span>
          <button
            type="button"
            onClick={() => {
              pdfEdit.clearEditFeedback();
              pdfEdit.clearOcrError();
            }}
            aria-label="Dismiss error"
            className="text-error hover:opacity-75 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {pdfEdit.editNotice && !pdfEdit.editError && (
        <div
          role="status"
          className="bg-success-container/65 border-b border-success/30 px-gutter-md py-1.5 text-body-sm text-success flex items-center justify-between gap-2 shrink-0"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              check_circle
            </span>
            {pdfEdit.editNotice}
          </span>
          <button
            type="button"
            onClick={pdfEdit.clearEditFeedback}
            aria-label="Dismiss notice"
            className="text-success hover:opacity-75 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {/* Live Google Drive Upload / Download Progress Bar */}
      {driveTransferProgress && (
        <div className="bg-surface-container-lowest border-b border-accent-blue/30 px-gutter-md py-2 flex flex-col gap-1 shrink-0">
          <div className="flex items-center justify-between gap-2 font-mono text-mono-sm text-primary">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span className="material-symbols-outlined text-[15px] animate-spin" aria-hidden="true">
                progress_activity
              </span>
              {driveTransferProgress.stage}
            </span>
            <span className="tabular-nums shrink-0">
              {driveTransferProgress.percent}%
              {driveTransferProgress.totalBytes > 0
                ? ` (${formatBytes(driveTransferProgress.loadedBytes)} / ${formatBytes(
                    driveTransferProgress.totalBytes
                  )})`
                : ''}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
            <div
              className="h-full bg-accent-blue transition-all duration-150"
              style={{ width: `${Math.max(4, driveTransferProgress.percent)}%` }}
            />
          </div>
        </div>
      )}

      {/* Google Drive Sync Success Notice (+ Save Edited Version to Drive action when offline) */}
      {(driveStatusNotice || (pdfEdit.hasSavedEditedBinary && !googleDrive.isConnected && googleDrive.isConfigured && editMode)) && (
        <div
          role="status"
          className="bg-success-container/55 border-b border-success/30 px-gutter-md py-1.5 text-body-sm text-success flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              cloud_done
            </span>
            {driveStatusNotice ||
              'Edited PDF saved locally. Connect Google Drive to upload this edited version to the cloud.'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {!googleDrive.isConnected && pdfEdit.hasSavedEditedBinary && localPdfBlob && (
              <button
                type="button"
                disabled={driveSyncing}
                onClick={async () => {
                  const saved = await pdfEdit.saveChanges(localPdfBlob, activeDoc.filename);
                  if (saved) {
                    await uploadEditedPdfVersionToDrive(saved.blob, saved.filename, true);
                  }
                }}
                className="px-2.5 py-0.5 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer disabled:opacity-50"
              >
                Upload Edited Version to Drive
              </button>
            )}
            {driveStatusNotice && (
              <button
                type="button"
                onClick={() => setDriveStatusNotice(null)}
                aria-label="Dismiss Drive notice"
                className="text-success hover:opacity-75 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Google Drive Sync Error + Retry */}
      {driveStatusError && (
        <div
          role="alert"
          className="bg-error-container/50 border-b border-error/30 px-gutter-md py-2 text-body-sm text-error flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <span className="flex-1 min-w-[200px]">{driveStatusError}</span>
          <div className="flex items-center gap-2 shrink-0">
            {!activeDoc.driveFileId && localPdfBlob && (
              <button
                type="button"
                disabled={driveSyncing}
                onClick={() => void handleSyncActivePdfToDrive()}
                className="px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer"
              >
                Retry Drive Sync
              </button>
            )}
            <button
              type="button"
              onClick={() => setDriveStatusError(null)}
              aria-label="Dismiss Drive error"
              className="text-error hover:opacity-75 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>
      )}

      {/* Cross-Device Google Drive Fetch Banner when PDF is in Drive but not yet cached on this device */}
      {localPdfState === 'needs_drive_auth' && activeDoc.driveFileId && (
        <div className="bg-accent-blue-soft/75 border-b border-accent-blue/35 px-gutter-md py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1 text-on-surface text-body-sm">
            <span
              className="material-symbols-outlined text-[18px] text-accent-blue shrink-0"
              aria-hidden="true"
            >
              add_to_drive
            </span>
            <span>
              <strong>Stored in your Google Drive.</strong> Connect Google Drive to download{' '}
              <span className="font-mono">{activeDoc.filename}</span>, open it in PDF.js, and cache
              it locally on this device.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!googleDrive.isConfigured || googleDrive.status === 'connecting'}
              onClick={() => void fetchAndCacheFromDrive(activeDoc, true)}
              className="px-3 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer disabled:opacity-50"
            >
              {googleDrive.status === 'expired' || googleDrive.status === 'revoked'
                ? 'Reconnect & Open PDF'
                : 'Connect Drive & Open PDF'}
            </button>
          </div>
        </div>
      )}

      {/* Local-Only Device Sync Notice when PDF binary is missing on this device and not in Drive */}
      {localPdfState === 'missing_on_device' && activeDoc.storagePath && !activeDoc.driveFileId && (
        <div className="bg-warning-container/60 border-b border-warning/30 px-gutter-md py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1 text-on-surface text-body-sm">
            <span
              className="material-symbols-outlined text-[16px] text-warning shrink-0"
              aria-hidden="true"
            >
              devices
            </span>
            <span>
              <strong>Local PDF not on this device.</strong> This file was saved locally without
              Google Drive sync; attach it here or upload with Google Drive connected to sync across
              devices.
            </span>
          </div>
          <label className="px-2.5 py-1 rounded bg-surface-container-lowest border border-outline-variant font-label text-label-sm text-primary hover:bg-surface-container cursor-pointer shrink-0">
            {reattachingPdf ? 'Saving locally...' : 'Attach PDF on This Device'}
            <input
              type="file"
              accept=".pdf,application/pdf"
              disabled={reattachingPdf}
              onChange={handleReattachLocalPdf}
              className="hidden"
            />
          </label>
        </div>
      )}

      {localPdfError && (
        <div
          role="alert"
          className="bg-error-container/50 border-b border-error/30 px-gutter-md py-2 text-body-sm text-error flex items-center justify-between gap-2 shrink-0"
        >
          <span>{localPdfError}</span>
          <div className="flex items-center gap-2 shrink-0">
            {activeDoc.driveFileId && (
              <button
                type="button"
                onClick={() => void fetchAndCacheFromDrive(activeDoc, true)}
                className="px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => setLocalPdfError(null)}
              aria-label="Dismiss PDF storage error"
              className="text-error hover:opacity-75 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>
      )}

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
                  if (isPdfCanvasMode) {
                    requestPdfPageScroll(m.pageNumber);
                  } else {
                    setSelectedParagraphId(m.paragraphId);
                    setTimeout(() => {
                      paragraphRefs.current[m.paragraphId]?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'center',
                      });
                    }, 50);
                  }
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

      {/* Floating Contextual PDF Text Selection Toolbar */}
      {pendingSelection && (
        <PdfSelectionToolbar
          selectedText={pendingSelection.text}
          pageNumber={pendingSelection.pageNumber}
          paragraphNumber={pendingSelection.paragraphNumber}
          activeColor={activeColor}
          anchorPoint={pendingSelection.anchorPoint}
          hasCanvasRects={Boolean(
            isPdfCanvasMode && pendingSelection.rects && pendingSelection.rects.length > 0
          )}
          confirmDeleteSelection={confirmDeleteSelection}
          onHighlight={(color) => {
            onChangeColor(color);
            onAddAnnotation(activeDoc.id, pendingSelection.pageNumber, pendingSelection.paragraphId, {
              start: pendingSelection.start,
              end: pendingSelection.end,
              style: 'highlight',
              color,
              rects: pendingSelection.rects,
              selectedText: pendingSelection.text,
            });
          }}
          onUnderline={() => {
            onAddAnnotation(activeDoc.id, pendingSelection.pageNumber, pendingSelection.paragraphId, {
              start: pendingSelection.start,
              end: pendingSelection.end,
              style: 'underline',
              color: 'blue',
              rects: pendingSelection.rects,
              selectedText: pendingSelection.text,
            });
          }}
          onStrikeout={() => {
            onAddAnnotation(activeDoc.id, pendingSelection.pageNumber, pendingSelection.paragraphId, {
              start: pendingSelection.start,
              end: pendingSelection.end,
              style: 'strikeout',
              color: 'rose',
              rects: pendingSelection.rects,
              selectedText: pendingSelection.text,
            });
          }}
          onCreateNote={({ tags, color, autoFocusComment }) => {
            onAddAnnotation(activeDoc.id, pendingSelection.pageNumber, pendingSelection.paragraphId, {
              start: pendingSelection.start,
              end: pendingSelection.end,
              style: 'highlight',
              color,
              rects: pendingSelection.rects,
              selectedText: pendingSelection.text,
            });
            onLinkExcerptToCanvas({
              docId: activeDoc.id,
              pageNumber: pendingSelection.pageNumber,
              paragraphId: pendingSelection.paragraphId,
              paragraphNumber: pendingSelection.paragraphNumber,
              quote: pendingSelection.text,
              citation: activeDoc.filename.replace(/\.pdf$/i, '').replace(/_/g, ' '),
              sourceDocTitle: activeDoc.filename,
              sourceRects: pendingSelection.rects,
              sourceZoomPercent: zoomPercent,
              highlightColor: color,
              tags,
              autoFocusComment,
            });
            setPendingSelection(null);
            setConfirmDeleteSelection(false);
          }}
          onSendToResearchWorkspace={({ tags, color }) => {
            onAddAnnotation(activeDoc.id, pendingSelection.pageNumber, pendingSelection.paragraphId, {
              start: pendingSelection.start,
              end: pendingSelection.end,
              style: 'highlight',
              color,
              rects: pendingSelection.rects,
              selectedText: pendingSelection.text,
            });
            onLinkExcerptToCanvas({
              docId: activeDoc.id,
              pageNumber: pendingSelection.pageNumber,
              paragraphId: pendingSelection.paragraphId,
              paragraphNumber: pendingSelection.paragraphNumber,
              quote: pendingSelection.text,
              citation: activeDoc.filename.replace(/\.pdf$/i, '').replace(/_/g, ' '),
              sourceDocTitle: activeDoc.filename,
              sourceRects: pendingSelection.rects,
              sourceZoomPercent: zoomPercent,
              highlightColor: color,
              tags,
              autoFocusComment: false,
            });
            setPendingSelection(null);
            setConfirmDeleteSelection(false);
          }}
          onCopy={() => {
            if (navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(pendingSelection.text).catch(() => {});
            }
          }}
          onEditText={handleStartEditSelectedText}
          onRequestDeleteText={() => setConfirmDeleteSelection(true)}
          onConfirmDeleteText={handleConfirmDeleteSelectedText}
          onCancelDeleteText={() => setConfirmDeleteSelection(false)}
          onDismiss={() => {
            setPendingSelection(null);
            setConfirmDeleteSelection(false);
          }}
        />
      )}

      {/* PDF Document Viewport */}
      {isCollapsedView ? (
        <div
          className="flex-1 min-h-0 flex flex-col"
          onTouchStart={(e) => {
            if (e.touches.length === 2) {
              collapsePinchStartYRef.current = Math.abs(
                e.touches[0].clientY - e.touches[1].clientY
              );
            } else {
              collapsePinchStartYRef.current = null;
            }
          }}
          onTouchMove={(e) => {
            if (e.touches.length === 2 && collapsePinchStartYRef.current !== null) {
              const currentDistY = Math.abs(e.touches[0].clientY - e.touches[1].clientY);
              const gesture = evaluateVerticalPinchGesture({
                startDistanceY: collapsePinchStartYRef.current,
                currentDistanceY: currentDistY,
                isCollapsed: true,
              });
              if (gesture === 'expand') {
                collapsePinchStartYRef.current = null;
                setIsCollapsedView(false);
              }
            }
          }}
          onTouchEnd={() => {
            collapsePinchStartYRef.current = null;
          }}
        >
          <PdfCollapseView
            userId={userId}
            document={activeDoc}
            canvas={activeCanvas}
            searchQuery={searchQuery}
            onFocusCard={onFocusCard}
            onExpandPdf={() => setIsCollapsedView(false)}
            onJumpToPage={(pageNum, paragraphId) => {
              setIsCollapsedView(false);
              onChangePage(activeDoc.id, pageNum);
              if (isPdfCanvasMode) {
                requestPdfPageScroll(pageNum);
                setFocusedPdfPage(pageNum);
                window.setTimeout(() => setFocusedPdfPage(null), 1600);
              } else if (paragraphId && paragraphRefs.current[paragraphId]) {
                paragraphRefs.current[paragraphId]?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'center',
                });
                setSelectedParagraphId(paragraphId);
              }
            }}
          />
        </div>
      ) : isPdfCanvasMode && localPdfBlob ? (
        <div className="flex-1 min-h-0 flex relative overflow-hidden">
          <PdfThumbnailsDrawer
            pdfDoc={pdfDocProxy}
            totalPages={activeDoc.totalPages}
            activePageNumber={activePageNumber}
            bookmarkedPages={
              new Set(
                activeDoc.pages
                  .filter((p) => p.paragraphs.some((para) => para.bookmarked))
                  .map((p) => p.pageNumber)
              )
            }
            isOpen={thumbnailsOpen}
            onSelectPage={(pageNum) => {
              onChangePage(activeDoc.id, pageNum);
              requestPdfPageScroll(pageNum);
              if (window.innerWidth < 768) {
                setThumbnailsOpen(false);
              }
            }}
            onClose={() => setThumbnailsOpen(false)}
          />
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            <PdfJsDocumentViewer
              docId={activeDoc.id}
              filename={activeDoc.filename}
              pdfBlob={localPdfBlob}
              cloudSyncStatus={
                driveSyncing
                  ? 'uploading'
                  : activeDoc.driveFileId
                  ? 'cloud_saved'
                  : activeDoc.uploadStatus === 'sync_failed' ||
                    activeDoc.cloudSyncStatus === 'error' ||
                    Boolean(driveStatusError)
                  ? 'error'
                  : 'local_only'
              }
              driveFileId={activeDoc.driveFileId}
              driveFolderName={googleDrive.folderName}
              editedVersionCount={activeDoc.editedVersionCount}
              isDriveUploading={driveSyncing}
              zoomPercent={zoomPercent}
              fitToWidth={fitToWidth}
              activeTool={activeTool}
              inkSettings={inkSettings}
              editMode={editMode}
              editSubTool={editSubTool}
              edits={pdfEdit.edits}
              selectedEditId={pdfEdit.selectedEditId}
              ocrBlocksByPage={pdfEdit.ocrBlocksByPage}
              scannedPages={pdfEdit.scannedPages}
              previewOriginalOnly={previewOriginalOnly}
              searchQuery={searchQuery}
              pagesMetadata={activeDoc.pages}
              strokes={activeDoc.strokes}
              scrollRequest={pdfScrollRequest}
              focusedPageNumber={focusedPdfPage}
              focusedSourceHighlight={focusedSourceHighlight}
              linkedCardsByPage={linkedCardsByPage}
              isClippingRegion={isClippingRegion}
              onDocumentLoaded={handlePdfDocumentLoaded}
              onPdfDocReady={handlePdfDocReady}
              onVisiblePageChange={handlePdfVisiblePageChange}
              onComputedFitZoom={handleComputedFitZoom}
              onTextSelected={handlePdfCanvasTextSelected}
              onCreateRegionClip={handleCreateRegionClip}
              onRequestCollapse={() => setIsCollapsedView(true)}
              onSelectEdit={pdfEdit.setSelectedEditId}
              onUpdateEdit={pdfEdit.updateEditOperation}
              onClickAddTextAt={handleClickAddTextAt}
              onClickOcrBlock={handleClickOcrBlock}
              onTogglePageBookmark={handleTogglePdfPageBookmark}
              onClearPageAnnotations={handleClearPdfPageAnnotations}
              onAddStroke={handleAddPdfStroke}
              onDeleteStrokes={handleDeletePdfStrokes}
              onClearStrokes={handleClearPdfStrokes}
              onFocusCard={onFocusCard}
              onSwitchToAnnotatedView={handleSwitchToAnnotatedView}
              onReattachLocalPdf={handleReattachLocalPdf}
              reattachingPdf={reattachingPdf}
            />
          </div>
        </div>
      ) : (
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
              onPointerCancel={handleDrawPointerUp}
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
            {currentPageObj.paragraphs.map((paragraph) => {
              const isBookmarkedOrLinked = Boolean(
                paragraph.bookmarked || paragraph.linkedCardId
              );
              const isFocused = focusedParagraphId === paragraph.id;
              const isSelectedPara = selectedParagraphId === paragraph.id;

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
                  <p className="text-pretty">
                    <span className="font-mono text-mono-sm text-on-surface-variant mr-gutter-sm tabular-nums">
                      {paragraph.number}.
                    </span>
                    {renderAnnotatedText(paragraph, searchQuery)}
                  </p>
                  <div
                    className={`mt-1 ${
                      isSelectedPara ? 'flex' : 'hidden group-hover:flex'
                    } items-center justify-end gap-2`}
                  >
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
      )}
    </section>
  );
};
