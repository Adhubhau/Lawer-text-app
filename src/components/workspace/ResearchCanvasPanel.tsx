import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CanvasCard, CanvasLink, CardTagTone } from '../../types/workspace';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { WorkspaceCard } from '../ui/WorkspaceCard';

interface ResearchCanvasPanelProps {
  cards: CanvasCard[];
  links: CanvasLink[];
  showGridDots: boolean;
  focusedCardId: string | null;
  className?: string;
  onUpdateCards: (cards: CanvasCard[], recordHistory?: boolean) => void;
  onAddNoteCard: (type: 'sticky' | 'editable_note', x: number, y: number) => string;
  onDeleteCard: (cardId: string) => void;
  onAddLink: (fromCardId: string, toCardId: string) => void;
  onRemoveLink: (linkId: string) => void;
  onToggleLinkStyle: (linkId: string) => void;
  onJumpToPdf: (docId: string, pageNumber: number, paragraphId: string) => void;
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
  cards,
  links,
  showGridDots,
  focusedCardId,
  className = '',
  onUpdateCards,
  onAddNoteCard,
  onDeleteCard,
  onAddLink,
  onRemoveLink,
  onToggleLinkStyle,
  onJumpToPdf,
}) => {
  const [zoomPercent, setZoomPercent] = useState(85);
  const [pan, setPan] = useState({ x: 12, y: 12 });
  const [canvasMode, setCanvasMode] = useState<'select' | 'connect' | 'pan'>('select');
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [showAddMenu, setShowAddMenu] = useState(false);

  const [cardRects, setCardRects] = useState<Record<string, CardRect>>({});
  const cardRectsRef = useRef<Record<string, CardRect>>({});
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const cardsRef = useRef<CanvasCard[]>(cards);
  cardsRef.current = cards;

  const dragStateRef = useRef<{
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
    if (!focusedCardId || !viewportRef.current) return;
    const target = cardsRef.current.find((c) => c.id === focusedCardId);
    if (!target) return;
    const rect = viewportRef.current.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const currentScale = scaleRef.current;
    const cardW = target.width || 288;
    const cardH = cardRectsRef.current[target.id]?.height || 160;
    const desiredX = rect.width / 2 - (target.x + cardW / 2) * currentScale;
    const desiredY = rect.height / 2 - (target.y + cardH / 2) * currentScale;
    setPan({ x: desiredX, y: desiredY });
  }, [focusedCardId]);

  const handleFitToScreen = () => {
    if (!viewportRef.current || cards.length === 0) {
      setZoomPercent(85);
      setPan({ x: 12, y: 12 });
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
    setZoomPercent(nextZoom);
    setPan({ x: Math.round(offsetX), y: Math.round(offsetY) });
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget && canvasMode !== 'pan') return;
    if (e.button !== 0 && e.button !== 1) return;

    dragStateRef.current = {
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
        onAddLink(connectSourceId, card.id);
        setConnectSourceId(null);
        setCanvasMode('select');
      }
      return;
    }

    setSelectedCardId(card.id);
    setSelectedLinkId(null);

    dragStateRef.current = {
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
    if (!drag) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      drag.moved = true;
    }

    if (drag.type === 'pan') {
      setPan({
        x: drag.origX + dx,
        y: drag.origY + dy,
      });
    } else if (drag.type === 'card' && drag.cardId) {
      const nextX = Math.round(drag.origX + dx / scale);
      const nextY = Math.round(drag.origY + dy / scale);
      onUpdateCards(
        cards.map((c) => (c.id === drag.cardId ? { ...c, x: nextX, y: nextY } : c)),
        false
      );
    }
  };

  const handlePointerUp = () => {
    const drag = dragStateRef.current;
    if (!drag) return;
    if (drag.type === 'card' && drag.moved) {
      onUpdateCards(cards, true);
    }
    dragStateRef.current = null;
  };

  const handleAddCard = (type: 'sticky' | 'editable_note') => {
    const rect = viewportRef.current?.getBoundingClientRect();
    const centerX = rect ? Math.round((rect.width / 2 - pan.x) / scale - 140) : 160;
    const centerY = rect ? Math.round((rect.height / 2 - pan.y) / scale - 70) : 160;
    const newId = onAddNoteCard(type, Math.max(20, centerX), Math.max(20, centerY));
    setShowAddMenu(false);
    setEditingCardId(newId);
  };

  const cardMap = useMemo(() => {
    const map = new Map<string, CanvasCard>();
    cards.forEach((c) => map.set(c.id, c));
    return map;
  }, [cards]);

  const updateCardField = (cardId: string, patch: Partial<CanvasCard>) => {
    onUpdateCards(
      cards.map((c) => (c.id === cardId ? { ...c, ...patch } : c)),
      true
    );
  };

  return (
    <section
      aria-label="Infinite Research Workspace"
      className={`relative flex flex-col bg-surface-container-low min-h-0 overflow-hidden ${className}`}
    >
      {/* Workspace Sub-Header Controls */}
      <div className="bg-surface-container-lowest/95 border-b border-outline-variant px-gutter-sm sm:px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm z-10 shrink-0">
        <div className="flex items-center gap-gutter-sm min-w-0">
          <span className="font-title text-title-sm text-primary whitespace-nowrap">
            Research Canvas
          </span>
          <span className="font-mono text-mono-sm text-on-surface-variant bg-surface-container-low px-gutter-sm py-0.5 rounded-sm tabular-nums whitespace-nowrap">
            {cards.length} {cards.length === 1 ? 'Card' : 'Cards'} • {links.length}{' '}
            {links.length === 1 ? 'Link' : 'Links'}
          </span>
        </div>

        <div className="flex items-center gap-gutter-xs relative shrink-0">
          <div className="relative">
            <Button
              variant="primary"
              icon="note_add"
              compactOnMobile
              onClick={() => setShowAddMenu((v) => !v)}
              aria-label="Add Note"
            >
              Add Note
            </Button>

            {showAddMenu && (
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
            active={canvasMode === 'pan'}
            aria-label="Pan canvas"
            title="Pan tool (or drag empty canvas)"
            onClick={() => {
              setConnectSourceId(null);
              setCanvasMode((m) => (m === 'pan' ? 'select' : 'pan'));
            }}
          />
        </div>
      </div>

      {/* Mode Hint Banner when connecting */}
      {canvasMode === 'connect' && (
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
            setSelectedCardId(null);
            setSelectedLinkId(null);
          }
        }}
        style={{
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
        className={`flex-1 relative overflow-hidden select-none touch-none ${
          showGridDots ? 'canvas-dot-grid' : 'bg-surface-container-low'
        } ${canvasMode === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'}`}
      >
        {/* Clean Empty State for New Users */}
        {cards.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none z-0">
            <div className="pointer-events-auto max-w-sm w-full bg-surface-container-lowest/95 border border-outline-variant rounded-lg p-6 text-center shadow-xs flex flex-col items-center gap-3">
              <div className="w-10 h-10 rounded bg-surface-container-low border border-outline-variant/60 text-primary flex items-center justify-center">
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  space_dashboard
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="font-headline text-headline-sm text-primary">
                  Your research canvas is empty
                </h3>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Link highlighted paragraphs from your uploaded PDFs or add submission notes to map your legal arguments.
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
                      setSelectedCardId(null);
                      if (selectedLinkId === link.id) {
                        onToggleLinkStyle(link.id);
                      } else {
                        setSelectedLinkId(link.id);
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
                        setSelectedLinkId(null);
                        onRemoveLink(link.id);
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
                        onDeleteCard(card.id);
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

                {isEditing && card.type !== 'editable_note' && (
                  <div className="flex items-center justify-between pt-1.5 border-t border-outline-variant/40">
                    {card.type === 'excerpt' ? (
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
            onClick={() => setZoomPercent((z) => Math.max(40, z - 10))}
            aria-label="Zoom out canvas"
            className="text-on-surface-variant hover:text-primary cursor-pointer inline-flex items-center p-1 sm:p-0"
          >
            <span className="material-symbols-outlined text-[16px]">remove</span>
          </button>
          <span className="font-mono text-mono-sm text-on-surface tabular-nums px-gutter-xs whitespace-nowrap">
            {zoomPercent}%
          </span>
          <button
            type="button"
            onClick={() => setZoomPercent((z) => Math.min(150, z + 10))}
            aria-label="Zoom in canvas"
            className="text-on-surface-variant hover:text-primary cursor-pointer inline-flex items-center p-1 sm:p-0"
          >
            <span className="material-symbols-outlined text-[16px]">add</span>
          </button>
          <div className="h-4 w-px bg-outline-variant mx-gutter-xs" />
          <button
            type="button"
            onClick={handleFitToScreen}
            aria-label="Fit workspace to screen"
            className="font-label text-label-sm text-primary hover:underline cursor-pointer px-1"
          >
            Fit
          </button>
        </div>
      </div>
    </section>
  );
};
