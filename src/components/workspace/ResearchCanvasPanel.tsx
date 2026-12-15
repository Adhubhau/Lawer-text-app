import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadRegionClipBlob } from '../../services/pdf/pdfRegionClipService';
import { DEFAULT_CANVAS_VIEWPORT } from '../../services/workspace/documentCanvasUtils';
import {
  CanvasCard,
  CanvasLink,
  CardTagTone,
  DocumentCanvasPreferences,
  DocumentCanvasState,
  DocumentCanvasViewport,
  PdfHighlightRect,
  RightPaneMode,
} from '../../types/workspace';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { WorkspaceCard } from '../ui/WorkspaceCard';

const EMPTY_CARDS: CanvasCard[] = [];
const EMPTY_LINKS: CanvasLink[] = [];

const ImageClipBlobPreview: React.FC<{
  ownerId: string | null;
  clipBlobId?: string;
  alt: string;
  width?: number;
  height?: number;
}> = ({ ownerId, clipBlobId, alt, width, height }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>('loading');

  useEffect(() => {
    let cancelled = false;
    let activeUrl: string | null = null;

    if (!ownerId || !clipBlobId) {
      setObjectUrl(null);
      setStatus('missing');
      return;
    }

    setStatus('loading');
    void loadRegionClipBlob(ownerId, clipBlobId)
      .then((record) => {
        if (cancelled) return;
        if (!record?.blob) {
          setObjectUrl(null);
          setStatus('missing');
          return;
        }
        activeUrl = URL.createObjectURL(record.blob);
        setObjectUrl(activeUrl);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) {
          setObjectUrl(null);
          setStatus('missing');
        }
      });

    return () => {
      cancelled = true;
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [ownerId, clipBlobId]);

  if (status === 'loading') {
    return (
      <div className="w-full h-28 rounded border border-outline-variant/50 bg-surface-container-low flex items-center justify-center gap-1.5 text-on-surface-variant font-label text-label-sm">
        <span className="material-symbols-outlined text-[15px] animate-spin">progress_activity</span>
        Loading clip...
      </div>
    );
  }

  if (status === 'missing' || !objectUrl) {
    return (
      <div className="w-full py-5 px-3 rounded border border-dashed border-outline-variant bg-surface-container-low text-center text-on-surface-variant font-body text-body-xs">
        Region clip binary not available on this device.
      </div>
    );
  }

  return (
    <div className="w-full rounded border border-outline-variant/60 bg-white overflow-hidden">
      <img
        src={objectUrl}
        alt={alt}
        draggable={false}
        className="w-full h-auto max-h-64 object-contain block select-none"
        style={
          width && height
            ? { aspectRatio: `${width} / ${height}` }
            : undefined
        }
      />
    </div>
  );
};

interface ResearchCanvasPanelProps {
  userId?: string | null;
  activeDocId: string;
  activeDocFilename?: string;
  canvasState: DocumentCanvasState | null;
  showGridDots: boolean;
  focusedCardId: string | null;
  rightPaneMode?: RightPaneMode;
  onChangeRightPaneMode?: (mode: RightPaneMode) => void;
  className?: string;
  onUpdateCards: (cards: CanvasCard[], recordHistory?: boolean, docId?: string) => void;
  onAddNoteCard: (
    type: 'sticky' | 'editable_note',
    x: number,
    y: number,
    docId?: string
  ) => string;
  onDeleteCard: (cardId: string, docId?: string) => void;
  onAddLink: (fromCardId: string, toCardId: string, docId?: string) => void;
  onRemoveLink: (linkId: string, docId?: string) => void;
  onToggleLinkStyle: (linkId: string, docId?: string) => void;
  onUpdateViewport: (docId: string, viewport: Partial<DocumentCanvasViewport>) => void;
  onUpdateSelection: (
    docId: string,
    selection: { selectedCardId?: string | null; selectedLinkId?: string | null }
  ) => void;
  onUpdatePreferences: (docId: string, prefs: Partial<DocumentCanvasPreferences>) => void;
  onJumpToPdf: (
    docId: string,
    pageNumber: number,
    paragraphId: string,
    options?: {
      sourceRects?: PdfHighlightRect[];
      sourceZoomPercent?: number;
      cardId?: string;
    }
  ) => void;
}

interface CardRect {
  width: number;
  height: number;
}

function getConnectorGeometry(
  fromCard: CanvasCard,
  toCard: CanvasCard,
  fromRect: CardRect,
  toRect: CardRect
) {
  const fw = fromRect.width || fromCard.width;
  const fh = fromRect.height || 140;
  const tw = toRect.width || toCard.width;
  const th = toRect.height || 140;

  const fromCx = fromCard.x + fw / 2;
  const fromCy = fromCard.y + fh / 2;
  const toCx = toCard.x + tw / 2;
  const toCy = toCard.y + th / 2;

  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;
  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;

  if (Math.abs(dx) > Math.abs(dy) * 0.85) {
    if (dx >= 0) {
      x1 = fromCard.x + fw;
      y1 = fromCy;
      x2 = toCard.x;
      y2 = toCy;
    } else {
      x1 = fromCard.x;
      y1 = fromCy;
      x2 = toCard.x + tw;
      y2 = toCy;
    }
    const offset = Math.max(40, Math.abs(x2 - x1) * 0.45);
    c1x = dx >= 0 ? x1 + offset : x1 - offset;
    c1y = y1;
    c2x = dx >= 0 ? x2 - offset : x2 + offset;
    c2y = y2;
  } else {
    if (dy >= 0) {
      x1 = fromCx;
      y1 = fromCard.y + fh;
      x2 = toCx;
      y2 = toCard.y;
    } else {
      x1 = fromCx;
      y1 = fromCard.y;
      x2 = toCx;
      y2 = toCard.y + th;
    }
    const offset = Math.max(36, Math.abs(y2 - y1) * 0.45);
    c1x = x1;
    c1y = dy >= 0 ? y1 + offset : y1 - offset;
    c2x = x2;
    c2y = dy >= 0 ? y2 - offset : y2 + offset;
  }

  const d = `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`;
  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;

  return { x1, y1, x2, y2, midX, midY, d };
}

const BADGE_CLASSES: Record<CardTagTone, string> = {
  blue: 'text-accent-blue bg-accent-blue-soft',
  emerald: 'text-on-surface bg-highlight-emerald',
  rose: 'text-error bg-highlight-rose',
  amber: 'text-warning bg-highlight-amber',
  neutral: 'text-on-surface-variant bg-surface-container-low',
};

export const ResearchCanvasPanel: React.FC<ResearchCanvasPanelProps> = ({
  userId = null,
  activeDocId,
  activeDocFilename,
  canvasState,
  showGridDots,
  focusedCardId,
  rightPaneMode,
  onChangeRightPaneMode,
  className = '',
  onUpdateCards,
  onAddNoteCard,
  onDeleteCard,
  onAddLink,
  onRemoveLink,
  onToggleLinkStyle,
  onUpdateViewport,
  onUpdateSelection,
  onUpdatePreferences,
  onJumpToPdf,
}) => {
  const cards = canvasState?.cards ?? EMPTY_CARDS;
  const links = canvasState?.links ?? EMPTY_LINKS;
  const hasActiveDocument = Boolean(activeDocId && canvasState);
  const effectiveShowGridDots = canvasState?.preferences?.showGridDots ?? showGridDots;
  const backgroundTone = canvasState?.preferences?.backgroundTone ?? 'default';

  const initialViewport = canvasState?.viewport ?? DEFAULT_CANVAS_VIEWPORT;
  const [zoomPercent, setZoomPercent] = useState(initialViewport.zoomPercent);
  const [pan, setPan] = useState({ x: initialViewport.x, y: initialViewport.y });
  const [canvasMode, setCanvasMode] = useState<'select' | 'connect' | 'pan'>('select');
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(
    canvasState?.selectedCardId ?? null
  );
  const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(
    canvasState?.selectedLinkId ?? null
  );
  const [showAddMenu, setShowAddMenu] = useState(false);

  const [cardRects, setCardRects] = useState<Record<string, CardRect>>({});
  const cardRectsRef = useRef<Record<string, CardRect>>({});
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const cardsRef = useRef<CanvasCard[]>(cards);
  cardsRef.current = cards;
  const activeDocIdRef = useRef<string>(activeDocId);
  activeDocIdRef.current = activeDocId;
  const prevDocIdRef = useRef<string>(activeDocId);
  const liveViewportRef = useRef<{
    docId: string;
    x: number;
    y: number;
    zoomPercent: number;
  }>({
    docId: activeDocId,
    x: initialViewport.x,
    y: initialViewport.y,
    zoomPercent: initialViewport.zoomPercent,
  });

  const dragStateRef = useRef<{
    docId: string;
    type: 'card' | 'pan';
    cardId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const scale = zoomPercent / 100;
  const scaleRef = useRef<number>(scale);
  scaleRef.current = scale;

  // On PDF tab switch: flush previous PDF's viewport, cancel in-flight drags,
  // and immediately restore the selected PDF's saved viewport, selection, and tools.
  useEffect(() => {
    const previousDocId = prevDocIdRef.current;
    if (previousDocId !== activeDocId) {
      dragStateRef.current = null;
      if (previousDocId && liveViewportRef.current.docId === previousDocId) {
        onUpdateViewport(previousDocId, {
          x: liveViewportRef.current.x,
          y: liveViewportRef.current.y,
          zoomPercent: liveViewportRef.current.zoomPercent,
        });
      }
      prevDocIdRef.current = activeDocId;
      const nextViewport = canvasState?.viewport ?? DEFAULT_CANVAS_VIEWPORT;
      setZoomPercent(nextViewport.zoomPercent);
      setPan({ x: nextViewport.x, y: nextViewport.y });
      liveViewportRef.current = {
        docId: activeDocId,
        x: nextViewport.x,
        y: nextViewport.y,
        zoomPercent: nextViewport.zoomPercent,
      };
      setSelectedCardId(canvasState?.selectedCardId ?? null);
      setSelectedLinkId(canvasState?.selectedLinkId ?? null);
      setEditingCardId(null);
      setConnectSourceId(null);
      setHoveredLinkId(null);
      setShowAddMenu(false);
      setCanvasMode('select');
      cardRefs.current = {};
      cardRectsRef.current = {};
      setCardRects({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocId]);

  // Sync external viewport updates (e.g., async hydration from Firestore/IndexedDB) when not dragging
  const savedViewportX = canvasState?.viewport.x;
  const savedViewportY = canvasState?.viewport.y;
  const savedViewportZoom = canvasState?.viewport.zoomPercent;
  useEffect(() => {
    if (!activeDocId || dragStateRef.current) return;
    if (
      typeof savedViewportX !== 'number' ||
      typeof savedViewportY !== 'number' ||
      typeof savedViewportZoom !== 'number'
    ) {
      return;
    }
    if (
      liveViewportRef.current.docId !== activeDocId ||
      (liveViewportRef.current.x !== savedViewportX &&
        liveViewportRef.current.y !== savedViewportY &&
        liveViewportRef.current.zoomPercent !== savedViewportZoom)
    ) {
      setPan({ x: savedViewportX, y: savedViewportY });
      setZoomPercent(savedViewportZoom);
      liveViewportRef.current = {
        docId: activeDocId,
        x: savedViewportX,
        y: savedViewportY,
        zoomPercent: savedViewportZoom,
      };
    }
  }, [activeDocId, savedViewportX, savedViewportY, savedViewportZoom]);

  const commitViewport = useCallback(
    (nextX: number, nextY: number, nextZoom: number) => {
      const targetDocId = activeDocIdRef.current;
      const roundedX = Math.round(nextX);
      const roundedY = Math.round(nextY);
      const clampedZoom = Math.max(40, Math.min(150, Math.round(nextZoom)));
      setPan({ x: roundedX, y: roundedY });
      setZoomPercent(clampedZoom);
      liveViewportRef.current = {
        docId: targetDocId,
        x: roundedX,
        y: roundedY,
        zoomPercent: clampedZoom,
      };
      if (targetDocId) {
        onUpdateViewport(targetDocId, {
          x: roundedX,
          y: roundedY,
          zoomPercent: clampedZoom,
        });
      }
    },
    [onUpdateViewport]
  );

  const commitSelection = useCallback(
    (nextCardId: string | null, nextLinkId: string | null) => {
      setSelectedCardId(nextCardId);
      setSelectedLinkId(nextLinkId);
      const targetDocId = activeDocIdRef.current;
      if (targetDocId) {
        onUpdateSelection(targetDocId, {
          selectedCardId: nextCardId,
          selectedLinkId: nextLinkId,
        });
      }
    },
    [onUpdateSelection]
  );

  const measureCards = useCallback(() => {
    const prev = cardRectsRef.current;
    const next: Record<string, CardRect> = {};
    let changed = false;
    for (const card of cards) {
      const el = cardRefs.current[card.id];
      if (el) {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        next[card.id] = { width: w, height: h };
        if (!prev[card.id] || prev[card.id].width !== w || prev[card.id].height !== h) {
          changed = true;
        }
      }
    }
    if (Object.keys(prev).length !== Object.keys(next).length) {
      changed = true;
    }
    if (changed) {
      cardRectsRef.current = next;
      setCardRects(next);
    }
  }, [cards]);

  useEffect(() => {
    measureCards();
  }, [cards, editingCardId, measureCards]);

  useEffect(() => {
    if (!focusedCardId || !viewportRef.current || !activeDocId) return;
    const target = cardsRef.current.find((c) => c.id === focusedCardId);
    if (!target) return;
    const rect = viewportRef.current.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const currentScale = scaleRef.current;
    const cardW = target.width || 288;
    const cardH = cardRectsRef.current[target.id]?.height || 160;
    const desiredX = rect.width / 2 - (target.x + cardW / 2) * currentScale;
    const desiredY = rect.height / 2 - (target.y + cardH / 2) * currentScale;
    commitViewport(desiredX, desiredY, Math.round(currentScale * 100));
  }, [activeDocId, commitViewport, focusedCardId]);

  const handleFitToScreen = () => {
    if (!hasActiveDocument) return;
    if (!viewportRef.current || cards.length === 0) {
      commitViewport(
        DEFAULT_CANVAS_VIEWPORT.x,
        DEFAULT_CANVAS_VIEWPORT.y,
        DEFAULT_CANVAS_VIEWPORT.zoomPercent
      );
      return;
    }
    const rect = viewportRef.current.getBoundingClientRect();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const card of cards) {
      const w = cardRects[card.id]?.width || card.width;
      const h = cardRects[card.id]?.height || 160;
      minX = Math.min(minX, card.x);
      minY = Math.min(minY, card.y);
      maxX = Math.max(maxX, card.x + w);
      maxY = Math.max(maxY, card.y + h);
    }
    const contentW = Math.max(200, maxX - minX + 64);
    const contentH = Math.max(200, maxY - minY + 64);
    const nextScale = Math.min(
      1.1,
      Math.max(0.45, Math.min(rect.width / contentW, rect.height / contentH))
    );
    const nextZoom = Math.round((nextScale * 100) / 5) * 5;
    const actualScale = nextZoom / 100;
    const offsetX = (rect.width - (maxX - minX) * actualScale) / 2 - minX * actualScale;
    const offsetY = (rect.height - (maxY - minY) * actualScale) / 2 - minY * actualScale;
    commitViewport(offsetX, offsetY, nextZoom);
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasActiveDocument) return;
    if (e.target !== e.currentTarget && canvasMode !== 'pan') return;
    if (e.button !== 0 && e.button !== 1) return;

    dragStateRef.current = {
      docId: activeDocId,
      type: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCardPointerDown = (e: React.PointerEvent<HTMLElement>, card: CanvasCard) => {
    if (!hasActiveDocument) return;
    if (canvasMode === 'pan') return;
    if (editingCardId === card.id) return;
    const tag = (e.target as HTMLElement).tagName.toLowerCase();
    if (['button', 'input', 'textarea', 'select'].includes(tag)) return;
    if ((e.target as HTMLElement).closest('button')) return;

    e.stopPropagation();

    if (canvasMode === 'connect') {
      if (!connectSourceId) {
        setConnectSourceId(card.id);
      } else if (connectSourceId === card.id) {
        setConnectSourceId(null);
      } else {
        onAddLink(connectSourceId, card.id, activeDocId);
        setConnectSourceId(null);
        setCanvasMode('select');
      }
      return;
    }

    commitSelection(card.id, null);

    dragStateRef.current = {
      docId: activeDocId,
      type: 'card',
      cardId: card.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: card.x,
      origY: card.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.docId !== activeDocIdRef.current) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      drag.moved = true;
    }

    if (drag.type === 'pan') {
      const nextX = Math.round(drag.origX + dx);
      const nextY = Math.round(drag.origY + dy);
      setPan({ x: nextX, y: nextY });
      liveViewportRef.current = {
        docId: drag.docId,
        x: nextX,
        y: nextY,
        zoomPercent: liveViewportRef.current.zoomPercent,
      };
    } else if (drag.type === 'card' && drag.cardId) {
      const nextX = Math.round(drag.origX + dx / scale);
      const nextY = Math.round(drag.origY + dy / scale);
      onUpdateCards(
        cards.map((c) => (c.id === drag.cardId ? { ...c, x: nextX, y: nextY } : c)),
        false,
        drag.docId
      );
    }
  };

  const handlePointerUp = () => {
    const drag = dragStateRef.current;
    if (!drag) return;
    dragStateRef.current = null;
    if (drag.docId !== activeDocIdRef.current) return;

    if (drag.type === 'pan' && drag.moved) {
      onUpdateViewport(drag.docId, {
        x: liveViewportRef.current.x,
        y: liveViewportRef.current.y,
        zoomPercent: liveViewportRef.current.zoomPercent,
      });
    } else if (drag.type === 'card' && drag.moved) {
      onUpdateCards(cardsRef.current, true, drag.docId);
    }
  };

  const handleAddCard = (type: 'sticky' | 'editable_note') => {
    if (!hasActiveDocument) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    const centerX = rect ? Math.round((rect.width / 2 - pan.x) / scale - 140) : 160;
    const centerY = rect ? Math.round((rect.height / 2 - pan.y) / scale - 70) : 160;
    const newId = onAddNoteCard(type, Math.max(20, centerX), Math.max(20, centerY), activeDocId);
    setShowAddMenu(false);
    if (newId) {
      setEditingCardId(newId);
      commitSelection(newId, null);
    }
  };

  const cardMap = useMemo(() => {
    const map = new Map<string, CanvasCard>();
    cards.forEach((c) => map.set(c.id, c));
    return map;
  }, [cards]);

  const updateCardField = (cardId: string, patch: Partial<CanvasCard>) => {
    if (!hasActiveDocument) return;
    onUpdateCards(
      cards.map((c) => (c.id === cardId ? { ...c, ...patch } : c)),
      true,
      activeDocId
    );
  };

  const canvasBackgroundClass = effectiveShowGridDots
    ? 'canvas-dot-grid'
    : backgroundTone === 'warm'
    ? 'bg-surface-container-lowest'
    : 'bg-surface-container-low';

  return (
    <section
      aria-label="Infinite Research Workspace"
      data-canvas-doc-id={activeDocId || undefined}
      className={`relative flex flex-col bg-surface-container-low min-h-0 overflow-hidden ${className}`}
    >
      {/* Workspace Sub-Header Controls */}
      <div className="bg-surface-container-lowest/95 border-b border-outline-variant px-gutter-sm sm:px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm z-10 shrink-0">
        <div className="flex items-center gap-gutter-sm min-w-0">
          <span className="font-title text-title-sm text-primary whitespace-nowrap">
            Research Canvas
          </span>
          {activeDocFilename && (
            <span
              title={`Dedicated canvas for ${activeDocFilename}`}
              className="hidden sm:inline-block font-mono text-mono-sm text-primary/80 bg-accent-blue-soft/60 px-gutter-sm py-0.5 rounded-sm truncate max-w-[180px]"
            >
              {activeDocFilename}
            </span>
          )}
          <span className="font-mono text-mono-sm text-on-surface-variant bg-surface-container-low px-gutter-sm py-0.5 rounded-sm tabular-nums whitespace-nowrap">
            {cards.length} {cards.length === 1 ? 'Card' : 'Cards'} • {links.length}{' '}
            {links.length === 1 ? 'Link' : 'Links'}
          </span>
        </div>

        <div className="flex items-center gap-gutter-xs relative shrink-0">
          {rightPaneMode && onChangeRightPaneMode && (
            <div
              role="tablist"
              aria-label="Research workspace mode"
              className="inline-flex items-center bg-surface-container-low border border-outline-variant rounded-sm p-0.5 mr-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={rightPaneMode === 'notes'}
                onClick={() => onChangeRightPaneMode('notes')}
                className={`px-2 h-7 rounded-sm font-label text-label-sm whitespace-nowrap cursor-pointer transition-colors ${
                  rightPaneMode === 'notes'
                    ? 'bg-surface-container-lowest text-primary shadow-xs border border-outline-variant/60'
                    : 'text-on-surface-variant hover:text-primary'
                }`}
              >
                Notes
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightPaneMode === 'canvas'}
                onClick={() => onChangeRightPaneMode('canvas')}
                className={`px-2 h-7 rounded-sm font-label text-label-sm whitespace-nowrap cursor-pointer transition-colors ${
                  rightPaneMode === 'canvas'
                    ? 'bg-surface-container-lowest text-primary shadow-xs border border-outline-variant/60'
                    : 'text-on-surface-variant hover:text-primary'
                }`}
              >
                Canvas
              </button>
            </div>
          )}
          <div className="relative">
            <Button
              variant="primary"
              icon="note_add"
              compactOnMobile
              disabled={!hasActiveDocument}
              onClick={() => setShowAddMenu((v) => !v)}
              aria-label="Add Note"
            >
              Add Note
            </Button>

            {showAddMenu && hasActiveDocument && (
              <div className="absolute right-0 top-full mt-1 w-56 bg-surface-container-lowest border border-outline-variant rounded shadow-lg py-1 z-30">
                <button
                  type="button"
                  onClick={() => handleAddCard('sticky')}
                  className="w-full text-left px-3 py-2 hover:bg-surface-container-low flex items-center gap-2 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px] text-warning">
                    sticky_note_2
                  </span>
                  <div className="flex flex-col">
                    <span className="font-label text-label-md text-on-surface">
                      Oral Submission Sticky
                    </span>
                    <span className="text-body-sm text-on-surface-variant">
                      Amber callout note
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleAddCard('editable_note')}
                  className="w-full text-left px-3 py-2 hover:bg-surface-container-low flex items-center gap-2 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px] text-primary">
                    edit_note
                  </span>
                  <div className="flex flex-col">
                    <span className="font-label text-label-md text-on-surface">
                      Written Submission Card
                    </span>
                    <span className="text-body-sm text-on-surface-variant">
                      Structured bullet grounds
                    </span>
                  </div>
                </button>
              </div>
            )}
          </div>

          <IconButton
            icon="conversion_path"
            size="sm"
            bordered
            disabled={!hasActiveDocument}
            active={canvasMode === 'connect'}
            aria-label="Connect cards"
            title="Draw connector between cards"
            onClick={() => {
              setConnectSourceId(null);
              setCanvasMode((m) => (m === 'connect' ? 'select' : 'connect'));
            }}
          />

          <IconButton
            icon="pan_tool"
            size="sm"
            bordered
            disabled={!hasActiveDocument}
            active={canvasMode === 'pan'}
            aria-label="Pan canvas"
            title="Pan tool (or drag empty canvas)"
            onClick={() => {
              setConnectSourceId(null);
              setCanvasMode((m) => (m === 'pan' ? 'select' : 'pan'));
            }}
          />

          <IconButton
            icon="grid_4x4"
            size="sm"
            bordered
            disabled={!hasActiveDocument}
            active={effectiveShowGridDots}
            aria-label="Toggle canvas dot grid for this PDF"
            title="Toggle dot grid for this PDF's canvas"
            onClick={() => {
              if (!activeDocId) return;
              onUpdatePreferences(activeDocId, { showGridDots: !effectiveShowGridDots });
            }}
          />
        </div>
      </div>

      {/* Mode Hint Banner when connecting */}
      {canvasMode === 'connect' && hasActiveDocument && (
        <div className="bg-accent-blue-soft border-b border-accent-blue/30 px-gutter-md py-1.5 flex items-center justify-between text-accent-blue z-10 shrink-0">
          <span className="font-label text-label-sm">
            {connectSourceId
              ? 'Tap a second card to complete the link.'
              : 'Connect Mode: Tap a source card, then tap a target card.'}
          </span>
          <button
            type="button"
            onClick={() => {
              setConnectSourceId(null);
              setCanvasMode('select');
            }}
            className="font-label text-label-sm underline cursor-pointer shrink-0 ml-2"
          >
            Done
          </button>
        </div>
      )}

      {/* Infinite Canvas Area */}
      <div
        ref={viewportRef}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={(e) => {
          if (showAddMenu) setShowAddMenu(false);
          if (e.target === e.currentTarget) {
            commitSelection(null, null);
          }
        }}
        style={{
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
        className={`flex-1 relative overflow-hidden select-none touch-none ${canvasBackgroundClass} ${
          canvasMode === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
        }`}
      >
        {/* Empty State: No PDF open vs Active PDF with Empty Canvas */}
        {!hasActiveDocument ? (
          <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none z-0">
            <div className="pointer-events-auto max-w-sm w-full bg-surface-container-lowest/95 border border-outline-variant rounded-lg p-6 text-center shadow-xs flex flex-col items-center gap-3">
              <div className="w-10 h-10 rounded bg-surface-container-low border border-outline-variant/60 text-primary flex items-center justify-center">
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  space_dashboard
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="font-headline text-headline-sm text-primary">
                  Select or upload a PDF document
                </h3>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Every PDF document maintains its own independent Research Canvas. Open or upload a PDF to view and edit its dedicated canvas.
                </p>
              </div>
            </div>
          </div>
        ) : (
          cards.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none z-0">
              <div className="pointer-events-auto max-w-sm w-full bg-surface-container-lowest/95 border border-outline-variant rounded-lg p-6 text-center shadow-xs flex flex-col items-center gap-3">
                <div className="w-10 h-10 rounded bg-surface-container-low border border-outline-variant/60 text-primary flex items-center justify-center">
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    space_dashboard
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <h3 className="font-headline text-headline-sm text-primary">
                    This PDF&apos;s research canvas is empty
                  </h3>
                  <p className="font-body text-body-sm text-on-surface-variant">
                    Link highlighted paragraphs from{' '}
                    <span className="font-mono text-primary">
                      {activeDocFilename || 'this PDF'}
                    </span>{' '}
                    or add submission notes to map arguments specifically for this document.
                  </p>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <Button
                    variant="secondary"
                    icon="sticky_note_2"
                    onClick={() => handleAddCard('sticky')}
                  >
                    Sticky Note
                  </Button>
                  <Button
                    variant="primary"
                    icon="edit_note"
                    onClick={() => handleAddCard('editable_note')}
                  >
                    Submission Card
                  </Button>
                </div>
              </div>
            </div>
          )
        )}

        {/* Transformed World Layer */}
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
            transformOrigin: '0 0',
          }}
          className="absolute inset-0 pointer-events-none"
        >
          {/* SVG Connectors Layer */}
          <svg
            className="overflow-visible absolute top-0 left-0 w-1 h-1 pointer-events-none"
            fill="none"
          >
            {links.map((link) => {
              const fromCard = cardMap.get(link.fromCardId);
              const toCard = cardMap.get(link.toCardId);
              if (!fromCard || !toCard) return null;

              const geom = getConnectorGeometry(
                fromCard,
                toCard,
                cardRects[fromCard.id] ?? { width: fromCard.width, height: 140 },
                cardRects[toCard.id] ?? { width: toCard.width, height: 140 }
              );
              const strokeColor = link.color === 'blue' ? '#2563EB' : '#74777F';
              const isHovered = hoveredLinkId === link.id || selectedLinkId === link.id;

              return (
                <g
                  key={link.id}
                  className="pointer-events-auto cursor-pointer"
                  onMouseEnter={() => setHoveredLinkId(link.id)}
                  onMouseLeave={() => setHoveredLinkId(null)}
                >
                  <path
                    d={geom.d}
                    stroke="transparent"
                    strokeWidth={18}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (selectedLinkId === link.id) {
                        onToggleLinkStyle(link.id, activeDocId);
                      } else {
                        commitSelection(null, link.id);
                      }
                    }}
                  />
                  <path
                    d={geom.d}
                    stroke={isHovered ? '#2563EB' : strokeColor}
                    strokeWidth={link.color === 'blue' || isHovered ? 2.2 : 1.6}
                    strokeDasharray={link.dashed ? '4 3' : undefined}
                  />
                  <circle
                    cx={geom.x1}
                    cy={geom.y1}
                    r={link.color === 'blue' ? 4 : 3.5}
                    fill={strokeColor}
                  />
                  <circle
                    cx={geom.x2}
                    cy={geom.y2}
                    r={link.color === 'blue' ? 4 : 3.5}
                    fill={strokeColor}
                  />
                  {isHovered && (
                    <g
                      transform={`translate(${geom.midX}, ${geom.midY})`}
                      onClick={(e) => {
                        e.stopPropagation();
                        commitSelection(null, null);
                        onRemoveLink(link.id, activeDocId);
                      }}
                    >
                      <circle r={11} fill="#FFFFFF" stroke="#BA1A1A" strokeWidth={1.5} />
                      <path
                        d="M -3.5 -3.5 L 3.5 3.5 M 3.5 -3.5 L -3.5 3.5"
                        stroke="#BA1A1A"
                        strokeWidth={1.6}
                        strokeLinecap="round"
                      />
                    </g>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Cards */}
          {cards.map((card) => {
            const isEditing = editingCardId === card.id;
            const isFocused = focusedCardId === card.id;
            const isConnectSource = connectSourceId === card.id;

            return (
              <WorkspaceCard
                key={card.id}
                variant={card.type === 'sticky' ? 'sticky' : 'elevated'}
                highlighted={Boolean(card.highlightedBorder || isFocused)}
                connectSource={isConnectSource}
                cardRef={(el) => {
                  cardRefs.current[card.id] = el;
                }}
                style={{
                  left: `${card.x}px`,
                  top: `${card.y}px`,
                  width: `${card.width}px`,
                }}
                onPointerDown={(e) => handleCardPointerDown(e, card)}
                onDoubleClick={() => {
                  if (canvasMode === 'select') setEditingCardId(card.id);
                }}
                className={`${
                  canvasMode === 'connect'
                    ? 'cursor-crosshair hover:border-accent-blue'
                    : canvasMode === 'pan'
                    ? 'cursor-grab'
                    : 'cursor-grab active:cursor-grabbing'
                } ${isFocused ? 'animate-pulse-focus' : ''} ${
                  card.type === 'sticky' ? 'gap-gutter-xs' : ''
                }`}
              >
                {/* Hover / Tap Quick Actions */}
                {!isEditing && canvasMode === 'select' && (
                  <div
                    className={`absolute -top-3 right-2 ${
                      selectedCardId === card.id ? 'flex' : 'hidden group-hover:flex'
                    } items-center gap-1 bg-surface-container-lowest border border-outline-variant rounded px-1 py-0.5 shadow-sm z-10`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingCardId(card.id);
                      }}
                      title="Edit card"
                      aria-label="Edit card"
                      className="p-0.5 text-on-surface-variant hover:text-primary cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[14px]">edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCanvasMode('connect');
                        setConnectSourceId(card.id);
                      }}
                      title="Link from this card"
                      aria-label="Link from this card"
                      className="p-0.5 text-on-surface-variant hover:text-accent-blue cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[14px]">
                        conversion_path
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCard(card.id, activeDocId);
                      }}
                      title="Delete card"
                      aria-label="Delete card"
                      className="p-0.5 text-on-surface-variant hover:text-error cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[14px]">delete</span>
                    </button>
                  </div>
                )}

                {/* CARD TYPE: EXCERPT */}
                {card.type === 'excerpt' && (
                  <>
                    <header className="flex items-center justify-between gap-gutter-sm">
                      {isEditing ? (
                        <input
                          type="text"
                          value={card.badgeText ?? ''}
                          onChange={(e) =>
                            updateCardField(card.id, { badgeText: e.target.value })
                          }
                          className="font-mono text-mono-sm bg-surface-container-low border border-outline-variant rounded px-1.5 py-0.5 w-32 focus:outline-none focus:border-accent-blue"
                        />
                      ) : (
                        <span
                          className={`font-mono text-mono-sm px-gutter-sm py-0.5 rounded-sm tabular-nums ${
                            BADGE_CLASSES[card.badgeTone]
                          }`}
                        >
                          {card.badgeText}
                        </span>
                      )}

                      {isEditing ? (
                        <input
                          type="text"
                          value={card.categoryLabel ?? ''}
                          onChange={(e) =>
                            updateCardField(card.id, { categoryLabel: e.target.value })
                          }
                          className="font-label text-label-sm bg-surface-container-low border border-outline-variant rounded px-1.5 py-0.5 w-24 text-right focus:outline-none focus:border-accent-blue"
                        />
                      ) : (
                        <span
                          className={`font-label text-label-sm ${
                            card.highlightedBorder ? 'text-primary' : 'text-on-surface-variant'
                          }`}
                        >
                          {card.categoryLabel}
                        </span>
                      )}
                    </header>

                    {isEditing ? (
                      <textarea
                        rows={4}
                        value={card.body ?? ''}
                        onChange={(e) => updateCardField(card.id, { body: e.target.value })}
                        className="font-body text-body-sm text-on-surface bg-surface-container-low border border-outline-variant rounded p-1.5 focus:outline-none focus:border-accent-blue select-text"
                      />
                    ) : (
                      <p className="font-body text-body-sm text-on-surface text-pretty select-text">
                        {card.body}
                      </p>
                    )}

                    {(card.footerMeta || card.jumpTarget) && (
                      <footer className="flex items-center justify-between pt-gutter-xs border-t border-surface-container">
                        <span className="font-mono text-mono-sm text-on-surface-variant">
                          {card.footerMeta}
                        </span>
                        {card.jumpTarget && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (card.jumpTarget) {
                                onJumpToPdf(
                                  card.jumpTarget.docId,
                                  card.jumpTarget.pageNumber,
                                  card.jumpTarget.paragraphId
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1 font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
                          >
                            <span>{card.jumpTarget.label}</span>
                            <span
                              className="material-symbols-outlined text-[13px]"
                              aria-hidden="true"
                            >
                              open_in_new
                            </span>
                          </button>
                        )}
                      </footer>
                    )}
                  </>
                )}

                {/* CARD TYPE: STICKY NOTE */}
                {card.type === 'sticky' && (
                  <>
                    <header className="flex items-center justify-between gap-2">
                      {isEditing ? (
                        <input
                          type="text"
                          value={card.title ?? ''}
                          onChange={(e) => updateCardField(card.id, { title: e.target.value })}
                          className="font-title text-title-sm text-on-surface bg-white/70 border border-outline-variant rounded px-1.5 py-0.5 flex-1 focus:outline-none"
                        />
                      ) : (
                        <span className="font-title text-title-sm text-on-surface">
                          {card.title}
                        </span>
                      )}
                      <span
                        className="material-symbols-outlined text-[16px] text-warning shrink-0"
                        aria-hidden="true"
                      >
                        sticky_note_2
                      </span>
                    </header>

                    {isEditing ? (
                      <textarea
                        rows={3}
                        value={card.body ?? ''}
                        onChange={(e) => updateCardField(card.id, { body: e.target.value })}
                        className="font-body text-body-sm text-on-surface bg-white/70 border border-outline-variant rounded p-1.5 focus:outline-none select-text"
                      />
                    ) : (
                      <p className="font-body text-body-sm text-on-surface text-pretty select-text">
                        {card.body}
                      </p>
                    )}
                  </>
                )}

                {/* CARD TYPE: EDITABLE RESEARCH NOTE */}
                {card.type === 'editable_note' && (
                  <>
                    <header className="flex items-center justify-between border-b border-surface-container pb-gutter-xs gap-2">
                      <div className="flex items-center gap-gutter-xs min-w-0 flex-1">
                        <span
                          className="material-symbols-outlined text-[16px] text-primary shrink-0"
                          aria-hidden="true"
                        >
                          edit_note
                        </span>
                        {isEditing ? (
                          <input
                            type="text"
                            value={card.title ?? ''}
                            onChange={(e) =>
                              updateCardField(card.id, { title: e.target.value })
                            }
                            className="font-title text-title-sm text-primary bg-surface-container-low border border-outline-variant rounded px-1.5 py-0.5 w-full focus:outline-none"
                          />
                        ) : (
                          <h3 className="font-title text-title-sm text-primary truncate">
                            {card.title}
                          </h3>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingCardId(isEditing ? null : card.id);
                        }}
                        className="font-label text-label-sm text-on-surface-variant hover:text-accent-blue shrink-0 cursor-pointer"
                      >
                        {isEditing ? 'Done' : 'Editable'}
                      </button>
                    </header>

                    {isEditing ? (
                      <div className="flex flex-col gap-1.5">
                        {(card.bullets ?? []).map((bullet, idx) => (
                          <div key={idx} className="flex items-start gap-1">
                            <input
                              type="text"
                              value={bullet}
                              onChange={(e) => {
                                const next = [...(card.bullets ?? [])];
                                next[idx] = e.target.value;
                                updateCardField(card.id, { bullets: next });
                              }}
                              className="flex-1 font-body text-body-sm text-on-surface bg-surface-container-low border border-outline-variant rounded px-1.5 py-1 focus:outline-none select-text"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = (card.bullets ?? []).filter((_, i) => i !== idx);
                                updateCardField(card.id, { bullets: next });
                              }}
                              aria-label="Remove bullet"
                              className="p-1 text-on-surface-variant hover:text-error cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[14px]">close</span>
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            updateCardField(card.id, {
                              bullets: [...(card.bullets ?? []), 'New submission point...'],
                            })
                          }
                          className="self-start font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
                        >
                          + Add point
                        </button>
                      </div>
                    ) : (
                      <ul className="flex flex-col gap-gutter-xs font-body text-body-sm text-on-surface list-disc pl-gutter-md select-text">
                        {(card.bullets ?? []).map((bullet, idx) => (
                          <li key={idx}>{bullet}</li>
                        ))}
                      </ul>
                    )}
                  </>
                )}

                {/* CARD TYPE: IMAGE CLIP EXCERPT */}
                {card.type === 'image_clip' && (
                  <>
                    <header className="flex items-center justify-between gap-gutter-sm">
                      <span
                        className={`px-2 py-0.5 font-mono text-mono-sm rounded uppercase tracking-wider font-medium ${BADGE_CLASSES[card.badgeTone]}`}
                      >
                        {card.badgeText ?? `Region Clip • p. ${card.jumpTarget?.pageNumber ?? 1}`}
                      </span>
                      <span className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                        {card.categoryLabel ?? 'PDF Clip'}
                      </span>
                    </header>

                    <ImageClipBlobPreview
                      ownerId={userId}
                      clipBlobId={card.clipBlobId}
                      alt={card.title || `PDF clip page ${card.jumpTarget?.pageNumber ?? 1}`}
                      width={card.imageWidth}
                      height={card.imageHeight}
                    />

                    {isEditing ? (
                      <input
                        type="text"
                        value={card.title ?? ''}
                        onChange={(e) => updateCardField(card.id, { title: e.target.value })}
                        placeholder="Add caption or legal note..."
                        onPointerDown={(e) => e.stopPropagation()}
                        className="w-full px-2 py-1 text-body-xs font-body bg-surface-container-low border border-outline-variant rounded outline-none focus:border-primary"
                      />
                    ) : (
                      card.title && (
                        <p className="font-body text-body-xs font-medium text-on-surface leading-snug">
                          {card.title}
                        </p>
                      )
                    )}

                    <footer className="flex items-center justify-between gap-2 pt-gutter-xs border-t border-outline-variant/40">
                      <span className="font-mono text-mono-sm text-on-surface-variant truncate">
                        {card.footerMeta ??
                          (card.imageWidth && card.imageHeight
                            ? `${card.imageWidth}×${card.imageHeight}px`
                            : 'Local Clip')}
                      </span>
                      {card.jumpTarget && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToPdf(
                              card.jumpTarget!.docId,
                              card.jumpTarget!.pageNumber,
                              card.jumpTarget!.paragraphId
                            );
                          }}
                          className="inline-flex items-center gap-1 font-label text-label-sm font-semibold text-accent-blue hover:underline cursor-pointer shrink-0"
                        >
                          <span className="material-symbols-outlined text-[14px]">
                            open_in_new
                          </span>
                          {card.jumpTarget.label}
                        </button>
                      )}
                    </footer>
                  </>
                )}

                {isEditing && card.type !== 'editable_note' && (
                  <div className="flex items-center justify-between pt-1.5 border-t border-outline-variant/40">
                    {card.type === 'excerpt' || card.type === 'image_clip' ? (
                      <div className="flex items-center gap-1">
                        {(['blue', 'emerald', 'rose', 'amber'] as CardTagTone[]).map((tone) => (
                          <button
                            key={tone}
                            type="button"
                            onClick={() => updateCardField(card.id, { badgeTone: tone })}
                            aria-label={`Set badge tone ${tone}`}
                            className={`w-4 h-4 rounded-full border border-outline-variant cursor-pointer ${
                              tone === 'blue'
                                ? 'bg-highlight-blue'
                                : tone === 'emerald'
                                ? 'bg-highlight-emerald'
                                : tone === 'rose'
                                ? 'bg-highlight-rose'
                                : 'bg-highlight-amber'
                            } ${card.badgeTone === tone ? 'ring-2 ring-primary' : ''}`}
                          />
                        ))}
                      </div>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingCardId(null);
                      }}
                      className="px-2.5 py-0.5 rounded bg-primary text-on-primary font-label text-label-sm cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                )}
              </WorkspaceCard>
            );
          })}
        </div>

        {/* Floating Canvas Zoom Controls (Bottom Right) */}
        <div className="absolute bottom-4 right-4 sm:right-6 flex items-center gap-gutter-xs bg-surface-container-lowest border border-outline-variant rounded px-gutter-sm py-gutter-xs shadow-[0_4px_16px_rgba(0,32,70,0.08)] z-10">
          <button
            type="button"
            disabled={!hasActiveDocument}
            onClick={() => commitViewport(pan.x, pan.y, Math.max(40, zoomPercent - 10))}
            aria-label="Zoom out canvas"
            className="text-on-surface-variant hover:text-primary cursor-pointer inline-flex items-center p-1 sm:p-0 disabled:opacity-40"
          >
            <span className="material-symbols-outlined text-[16px]">remove</span>
          </button>
          <span className="font-mono text-mono-sm text-on-surface tabular-nums px-gutter-xs whitespace-nowrap">
            {zoomPercent}%
          </span>
          <button
            type="button"
            disabled={!hasActiveDocument}
            onClick={() => commitViewport(pan.x, pan.y, Math.min(150, zoomPercent + 10))}
            aria-label="Zoom in canvas"
            className="text-on-surface-variant hover:text-primary cursor-pointer inline-flex items-center p-1 sm:p-0 disabled:opacity-40"
          >
            <span className="material-symbols-outlined text-[16px]">add</span>
          </button>
          <div className="h-4 w-px bg-outline-variant mx-gutter-xs" />
          <button
            type="button"
            disabled={!hasActiveDocument}
            onClick={handleFitToScreen}
            aria-label="Fit workspace to screen"
            className="font-label text-label-sm text-primary hover:underline cursor-pointer px-1 disabled:opacity-40"
          >
            Fit
          </button>
        </div>
      </div>
    </section>
  );
};
