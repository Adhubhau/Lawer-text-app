import React, { useEffect, useMemo, useRef, useState } from 'react';
import { loadRegionClipBlob } from '../../services/pdf/pdfRegionClipService';
import {
  addTagToList,
  extractAllTags,
  filterResearchNotes,
  formatNoteTimestamp,
  groupResearchNotesByCategory,
  moveResearchNoteByOffset,
  NoteSortMode,
  removeTagFromList,
  reorderResearchNotes,
  sortResearchNotes,
} from '../../services/workspace/researchNotesUtils';
import {
  CanvasCard,
  CanvasLink,
  CardTagTone,
  DocumentCanvasState,
  PdfHighlightRect,
  RightPaneMode,
} from '../../types/workspace';

const EMPTY_CARDS: CanvasCard[] = [];
const EMPTY_LINKS: CanvasLink[] = [];

const TONE_META: Record<
  CardTagTone,
  { label: string; dot: string; cardTint: string; headerTint: string }
> = {
  amber: {
    label: 'Amber',
    dot: 'bg-amber-400',
    cardTint: 'bg-amber-50/35',
    headerTint: 'bg-amber-50/60',
  },
  blue: {
    label: 'Blue',
    dot: 'bg-sky-500',
    cardTint: 'bg-sky-50/30',
    headerTint: 'bg-sky-50/55',
  },
  emerald: {
    label: 'Green',
    dot: 'bg-emerald-500',
    cardTint: 'bg-emerald-50/30',
    headerTint: 'bg-emerald-50/55',
  },
  rose: {
    label: 'Rose',
    dot: 'bg-rose-500',
    cardTint: 'bg-rose-50/30',
    headerTint: 'bg-rose-50/55',
  },
  neutral: {
    label: 'Neutral',
    dot: 'bg-slate-400',
    cardTint: 'bg-surface-container-lowest',
    headerTint: 'bg-surface-container-low/70',
  },
};

const TONE_ORDER: CardTagTone[] = ['blue', 'amber', 'emerald', 'rose', 'neutral'];

const NoteImageClipPreview: React.FC<{
  ownerId: string | null;
  clipBlobId?: string;
  alt: string;
}> = ({ ownerId, clipBlobId, alt }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>('loading');

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;

    if (!ownerId || !clipBlobId) {
      setObjectUrl(null);
      setStatus('missing');
      return;
    }

    setStatus('loading');
    void loadRegionClipBlob(ownerId, clipBlobId)
      .then((rec) => {
        if (cancelled) return;
        if (!rec?.blob) {
          setObjectUrl(null);
          setStatus('missing');
          return;
        }
        url = URL.createObjectURL(rec.blob);
        setObjectUrl(url);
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
      if (url) URL.revokeObjectURL(url);
    };
  }, [ownerId, clipBlobId]);

  if (status === 'loading') {
    return (
      <div className="h-24 rounded-sm border border-outline-variant/60 bg-surface-container-low flex items-center justify-center text-xs text-on-surface-variant">
        Loading region clip...
      </div>
    );
  }
  if (status === 'missing' || !objectUrl) {
    return (
      <div className="py-3 px-2.5 rounded-sm border border-dashed border-outline-variant bg-surface-container-low text-xs text-on-surface-variant">
        Region clip stored locally on original capture device.
      </div>
    );
  }
  return (
    <div className="rounded-sm border border-outline-variant/80 bg-white overflow-hidden">
      <img
        src={objectUrl}
        alt={alt}
        className="w-full max-h-64 object-contain block select-none"
        draggable={false}
      />
    </div>
  );
};

export interface ResearchNotesPanelProps {
  userId: string | null;
  activeDocId: string;
  activeDocFilename?: string;
  activeDocCurrentPage?: number;
  canvasState: DocumentCanvasState | null;
  focusedCardId: string | null;
  autoEditCardId?: string | null;
  rightPaneMode: RightPaneMode;
  onChangeRightPaneMode: (mode: RightPaneMode) => void;
  className?: string;
  canUndo: boolean;
  onUndo: () => void;
  onUpdateCards: (cards: CanvasCard[], recordHistory?: boolean, docId?: string) => void;
  onUpdateCard: (cardId: string, patch: Partial<CanvasCard>, recordHistory?: boolean, docId?: string) => void;
  onAddNoteCard: (
    type: 'sticky' | 'editable_note',
    x: number,
    y: number,
    docId?: string
  ) => string;
  onDeleteCard: (cardId: string, docId?: string) => void;
  onAddLink: (fromCardId: string, toCardId: string, docId?: string) => void;
  onRemoveLink: (linkId: string, docId?: string) => void;
  onFocusCard: (cardId: string) => void;
  onClearAutoEditCard?: () => void;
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

export const ResearchNotesPanel: React.FC<ResearchNotesPanelProps> = ({
  userId,
  activeDocId,
  activeDocFilename,
  activeDocCurrentPage,
  canvasState,
  focusedCardId,
  autoEditCardId,
  rightPaneMode,
  onChangeRightPaneMode,
  className = '',
  canUndo,
  onUndo,
  onUpdateCards,
  onUpdateCard,
  onAddNoteCard,
  onDeleteCard,
  onAddLink,
  onRemoveLink,
  onFocusCard,
  onClearAutoEditCard,
  onJumpToPdf,
}) => {
  const cards = canvasState?.cards ?? EMPTY_CARDS;
  const links = canvasState?.links ?? EMPTY_LINKS;
  const hasActiveDocument = Boolean(activeDocId);

  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<NoteSortMode>('newest');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [groupByCategory, setGroupByCategory] = useState(false);

  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [tagInputCardId, setTagInputCardId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState('');
  const [connectingCardId, setConnectingCardId] = useState<string | null>(null);
  const [viewingExcerptCard, setViewingExcerptCard] = useState<CanvasCard | null>(null);
  const [deletedBanner, setDeletedBanner] = useState<string | null>(null);

  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [dragOverCardId, setDragOverCardId] = useState<string | null>(null);

  const cardElementRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const deletedTimerRef = useRef<number | null>(null);

  // Reset transient UI state when switching active PDF tabs
  useEffect(() => {
    setSelectedTag(null);
    setEditingCardId(null);
    setTagInputCardId(null);
    setConnectingCardId(null);
    setViewingExcerptCard(null);
  }, [activeDocId]);

  // Auto-open inline editor when user clicked "Create Note" from selection toolbar
  useEffect(() => {
    if (!autoEditCardId) return;
    if (cards.some((c) => c.id === autoEditCardId)) {
      setEditingCardId(autoEditCardId);
      const el = cardElementRefs.current[autoEditCardId];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      onClearAutoEditCard?.();
    }
  }, [autoEditCardId, cards, onClearAutoEditCard]);

  // Smoothly scroll focused card into view when clicked from the PDF reader
  useEffect(() => {
    if (!focusedCardId) return;
    const el = cardElementRefs.current[focusedCardId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusedCardId]);

  useEffect(() => {
    return () => {
      if (deletedTimerRef.current !== null) {
        window.clearTimeout(deletedTimerRef.current);
      }
    };
  }, []);

  const allTags = useMemo(() => extractAllTags(cards), [cards]);

  const sortedAndFilteredCards = useMemo(() => {
    const filtered = filterResearchNotes(cards, {
      query: searchQuery,
      tag: selectedTag,
    });
    return sortResearchNotes(filtered, sortMode);
  }, [cards, searchQuery, selectedTag, sortMode]);

  const groupedSections = useMemo(() => {
    if (!groupByCategory) return null;
    return groupResearchNotesByCategory(sortedAndFilteredCards);
  }, [groupByCategory, sortedAndFilteredCards]);

  const cardById = useMemo(() => {
    const map = new Map<string, CanvasCard>();
    for (const c of cards) map.set(c.id, c);
    return map;
  }, [cards]);

  const linksByCardId = useMemo(() => {
    const map = new Map<string, Array<{ link: CanvasLink; peerCard: CanvasCard }>>();
    for (const link of links) {
      const fromCard = cardById.get(link.fromCardId);
      const toCard = cardById.get(link.toCardId);
      if (!fromCard || !toCard) continue;
      const fromList = map.get(link.fromCardId) ?? [];
      fromList.push({ link, peerCard: toCard });
      map.set(link.fromCardId, fromList);

      const toList = map.get(link.toCardId) ?? [];
      toList.push({ link, peerCard: fromCard });
      map.set(link.toCardId, toList);
    }
    return map;
  }, [links, cardById]);

  const handleCreateStandaloneNote = () => {
    if (!activeDocId) return;
    const nextY = 48 + (cards.length % 5) * 32;
    const newId = onAddNoteCard('editable_note', 48, nextY, activeDocId);
    if (newId) {
      setEditingCardId(newId);
    }
  };

  const handleDeleteNote = (card: CanvasCard) => {
    const label = card.title || card.categoryLabel || 'Research note';
    onDeleteCard(card.id, activeDocId);
    if (editingCardId === card.id) setEditingCardId(null);
    if (viewingExcerptCard?.id === card.id) setViewingExcerptCard(null);
    setDeletedBanner(`Deleted "${label}"`);
    if (deletedTimerRef.current !== null) {
      window.clearTimeout(deletedTimerRef.current);
    }
    deletedTimerRef.current = window.setTimeout(() => {
      setDeletedBanner(null);
      deletedTimerRef.current = null;
    }, 5500);
  };

  const handleDropReorder = (sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const reordered = reorderResearchNotes(cards, sourceId, targetId, sortMode);
    setSortMode('custom');
    onUpdateCards(reordered, true, activeDocId);
  };

  const handleMoveOffset = (cardId: string, delta: -1 | 1) => {
    const reordered = moveResearchNoteByOffset(cards, cardId, delta, sortMode);
    if (reordered === cards) return;
    setSortMode('custom');
    onUpdateCards(reordered, true, activeDocId);
  };

  const handleAddTagSubmit = (card: CanvasCard, e: React.FormEvent) => {
    e.preventDefault();
    const nextTags = addTagToList(card.tags, tagDraft);
    onUpdateCard(card.id, { tags: nextTags }, true, activeDocId);
    setTagDraft('');
  };

  const handleCycleCardHeight = (card: CanvasCard) => {
    const current = card.cardHeight ?? 0;
    const next = current === 0 ? 280 : current < 420 ? 440 : undefined;
    onUpdateCard(card.id, { cardHeight: next }, false, activeDocId);
  };

  const renderCard = (card: CanvasCard, indexInList: number, totalInList: number) => {
    const tone = TONE_META[card.badgeTone] ?? TONE_META.neutral;
    const isFocused = focusedCardId === card.id;
    const isEditing = editingCardId === card.id;
    const isCollapsed = Boolean(card.collapsed);
    const cardLinks = linksByCardId.get(card.id) ?? [];
    const quoteText = (card.sourceText ?? card.body ?? '').replace(/^"|"$/g, '');
    const docLabel = card.sourceDocTitle || card.footerMeta || activeDocFilename || 'Source PDF';
    const pageNumber = card.jumpTarget?.pageNumber;
    const timestampLabel = formatNoteTimestamp(card.createdAt);
    const isDragOver = dragOverCardId === card.id && draggingCardId !== card.id;

    return (
      <article
        key={card.id}
        ref={(el) => {
          cardElementRefs.current[card.id] = el as HTMLDivElement | null;
        }}
        data-note-card-id={card.id}
        data-source-page={pageNumber ?? ''}
        draggable={!isEditing}
        onDragStart={(e) => {
          setDraggingCardId(card.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', card.id);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (dragOverCardId !== card.id) {
            setDragOverCardId(card.id);
          }
        }}
        onDragLeave={() => {
          if (dragOverCardId === card.id) {
            setDragOverCardId(null);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          const sourceId = draggingCardId || e.dataTransfer.getData('text/plain');
          setDraggingCardId(null);
          setDragOverCardId(null);
          if (sourceId) {
            handleDropReorder(sourceId, card.id);
          }
        }}
        onDragEnd={() => {
          setDraggingCardId(null);
          setDragOverCardId(null);
        }}
        className={`rounded-md border transition-all ${tone.cardTint} ${
          isFocused
            ? 'border-accent-blue ring-2 ring-accent-blue/35 shadow-[0_6px_18px_rgba(37,99,235,0.14)]'
            : isDragOver
            ? 'border-primary ring-2 ring-primary/25'
            : 'border-outline-variant hover:border-outline'
        } ${draggingCardId === card.id ? 'opacity-60' : 'opacity-100'}`}
      >
        {/* Card Header: Drag Handle + Quiet Unboxed Metadata + Collapse / Reorder / Delete */}
        <div
          className={`px-3 py-2 border-b border-outline-variant/60 ${tone.headerTint} flex items-center justify-between gap-2 rounded-t-md`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="material-symbols-outlined text-[16px] text-on-surface-variant/75 cursor-grab active:cursor-grabbing shrink-0 select-none"
              title="Drag to reorder note"
              aria-hidden="true"
            >
              drag_indicator
            </span>
            <span className={`w-2 h-2 rounded-full shrink-0 ${tone.dot}`} aria-hidden="true" />
            <div className="min-w-0 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] text-on-surface-variant">
              {pageNumber ? (
                <button
                  type="button"
                  onClick={() =>
                    card.jumpTarget &&
                    onJumpToPdf(
                      card.jumpTarget.docId,
                      card.jumpTarget.pageNumber,
                      card.jumpTarget.paragraphId,
                      {
                        sourceRects: card.sourceRects ?? (card.clipRect ? [card.clipRect] : undefined),
                        sourceZoomPercent: card.sourceZoomPercent,
                        cardId: card.id,
                      }
                    )
                  }
                  className="font-mono font-semibold text-primary hover:text-accent-blue hover:underline tabular-nums cursor-pointer whitespace-nowrap"
                  title={`Go to page ${pageNumber} in source PDF`}
                >
                  Page {pageNumber}
                </button>
              ) : (
                <span className="font-mono font-medium text-primary whitespace-nowrap">Note</span>
              )}
              <span className="text-outline-variant">·</span>
              <span className="truncate max-w-[155px] font-body text-on-surface-variant" title={docLabel}>
                {docLabel}
              </span>
              {card.categoryLabel && (
                <>
                  <span className="text-outline-variant">·</span>
                  <span className="font-label text-primary/85 truncate max-w-[120px]">
                    {card.categoryLabel}
                  </span>
                </>
              )}
              <span className="text-outline-variant">·</span>
              <span className="font-mono text-[10px] text-on-surface-variant/80 tabular-nums whitespace-nowrap">
                {timestampLabel}
              </span>
            </div>
          </div>

          {/* Right compact controls: Reorder up/down, Collapse, Resize, Delete */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => handleMoveOffset(card.id, -1)}
              disabled={indexInList === 0}
              aria-label="Move note up"
              title="Move note up"
              className={`w-6 h-6 inline-flex items-center justify-center rounded-sm ${
                indexInList === 0
                  ? 'text-outline-variant cursor-not-allowed'
                  : 'text-on-surface-variant hover:text-primary hover:bg-surface-container cursor-pointer'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">arrow_upward</span>
            </button>
            <button
              type="button"
              onClick={() => handleMoveOffset(card.id, 1)}
              disabled={indexInList === totalInList - 1}
              aria-label="Move note down"
              title="Move note down"
              className={`w-6 h-6 inline-flex items-center justify-center rounded-sm ${
                indexInList === totalInList - 1
                  ? 'text-outline-variant cursor-not-allowed'
                  : 'text-on-surface-variant hover:text-primary hover:bg-surface-container cursor-pointer'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">arrow_downward</span>
            </button>
            <button
              type="button"
              onClick={() => handleCycleCardHeight(card)}
              aria-label="Resize card height"
              title="Toggle compact / tall card height"
              className="w-6 h-6 inline-flex items-center justify-center rounded-sm text-on-surface-variant hover:text-primary hover:bg-surface-container cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">unfold_more</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateCard(card.id, { collapsed: !isCollapsed }, false, activeDocId)
              }
              aria-label={isCollapsed ? 'Expand note' : 'Collapse note'}
              title={isCollapsed ? 'Expand note' : 'Collapse note'}
              className="w-6 h-6 inline-flex items-center justify-center rounded-sm text-on-surface-variant hover:text-primary hover:bg-surface-container cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">
                {isCollapsed ? 'expand_more' : 'expand_less'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleDeleteNote(card)}
              aria-label="Delete note"
              title="Delete note"
              className="w-6 h-6 inline-flex items-center justify-center rounded-sm text-on-surface-variant hover:text-error hover:bg-error-container/25 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">delete</span>
            </button>
          </div>
        </div>

        {/* Collapsed Preview */}
        {isCollapsed ? (
          <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs text-on-surface-variant">
            <span className="truncate font-body text-on-surface">
              {card.title || quoteText || card.comment || 'Empty note'}
            </span>
            {card.jumpTarget && (
              <button
                type="button"
                onClick={() =>
                  card.jumpTarget &&
                  onJumpToPdf(
                    card.jumpTarget.docId,
                    card.jumpTarget.pageNumber,
                    card.jumpTarget.paragraphId,
                    {
                      sourceRects: card.sourceRects ?? (card.clipRect ? [card.clipRect] : undefined),
                      sourceZoomPercent: card.sourceZoomPercent,
                      cardId: card.id,
                    }
                  )
                }
                className="font-label text-label-sm text-accent-blue hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Go to Source →
              </button>
            )}
          </div>
        ) : (
          <div
            className="px-3.5 py-3 flex flex-col gap-2.5 overflow-y-auto"
            style={card.cardHeight ? { maxHeight: `${card.cardHeight}px` } : undefined}
          >
            {/* Optional Heading */}
            {card.title && !isEditing && (
              <h3 className="font-title text-title-sm text-primary leading-snug">{card.title}</h3>
            )}

            {/* Image Clip Preview or Source Quote Block */}
            {card.type === 'image_clip' ? (
              <NoteImageClipPreview
                ownerId={userId}
                clipBlobId={card.clipBlobId}
                alt={card.title || `Clip from page ${pageNumber ?? ''}`}
              />
            ) : quoteText ? (
              <blockquote className="text-[13px] leading-relaxed text-on-surface font-body bg-surface-container-lowest/85 border border-outline-variant/65 rounded-sm px-3 py-2">
                “{quoteText}”
              </blockquote>
            ) : null}

            {/* Structured bullets if editable_note */}
            {!isEditing && card.bullets && card.bullets.length > 0 && (
              <ul className="list-disc pl-4 space-y-1 text-xs text-on-surface-variant">
                {card.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            )}

            {/* User Commentary (Read View or Inline Editor) */}
            {isEditing ? (
              <div className="flex flex-col gap-2 pt-1 border-t border-outline-variant/50">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="flex flex-col gap-0.5">
                    <span className="font-label text-[11px] text-on-surface-variant">Title</span>
                    <input
                      type="text"
                      value={card.title ?? ''}
                      onChange={(e) =>
                        onUpdateCard(card.id, { title: e.target.value }, false, activeDocId)
                      }
                      placeholder="Optional note title..."
                      className="h-8 px-2 text-xs rounded-sm border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:border-primary"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="font-label text-[11px] text-on-surface-variant">Category</span>
                    <input
                      type="text"
                      value={card.categoryLabel ?? ''}
                      onChange={(e) =>
                        onUpdateCard(card.id, { categoryLabel: e.target.value }, false, activeDocId)
                      }
                      placeholder="e.g., Ratio, Evidence, Precedent..."
                      className="h-8 px-2 text-xs rounded-sm border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:border-primary"
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-0.5">
                  <span className="font-label text-[11px] text-on-surface-variant">
                    Research Commentary / Legal Analysis
                  </span>
                  <textarea
                    rows={3}
                    autoFocus
                    value={card.comment ?? ''}
                    onChange={(e) =>
                      onUpdateCard(card.id, { comment: e.target.value }, false, activeDocId)
                    }
                    placeholder="Add legal reasoning, counter-arguments, statutory citations, or hearing notes..."
                    className="p-2 text-xs leading-relaxed rounded-sm border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:border-primary resize-y"
                  />
                </label>

                {/* Color label selector */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="font-label text-[11px] text-on-surface-variant">Color:</span>
                    {TONE_ORDER.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => onUpdateCard(card.id, { badgeTone: t }, true, activeDocId)}
                        title={TONE_META[t].label}
                        aria-label={`Set color ${TONE_META[t].label}`}
                        className={`w-4 h-4 rounded-full ${TONE_META[t].dot} border border-black/15 cursor-pointer ${
                          card.badgeTone === t ? 'ring-2 ring-primary ring-offset-1' : ''
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingCardId(null)}
                    className="px-2.5 h-7 rounded-sm bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer"
                  >
                    Done Editing
                  </button>
                </div>
              </div>
            ) : (
              <div
                onClick={() => setEditingCardId(card.id)}
                className="text-xs leading-relaxed text-on-surface cursor-text rounded-sm px-2 py-1.5 -mx-1 hover:bg-surface-container-low/80 transition-colors"
                title="Click to edit commentary"
              >
                {card.comment ? (
                  <p className="whitespace-pre-wrap">{card.comment}</p>
                ) : (
                  <p className="text-on-surface-variant/75 italic">
                    Click to add legal analysis or commentary...
                  </p>
                )}
              </div>
            )}

            {/* Tags Row */}
            {((card.tags && card.tags.length > 0) || tagInputCardId === card.id) && (
              <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
                {(card.tags ?? []).map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-surface-container text-primary font-mono text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedTag((prev) =>
                          prev?.toLowerCase() === tag.toLowerCase() ? null : tag
                        )
                      }
                      className="hover:underline cursor-pointer"
                      title={`Filter by #${tag}`}
                    >
                      #{tag}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateCard(
                          card.id,
                          { tags: removeTagFromList(card.tags, tag) },
                          true,
                          activeDocId
                        )
                      }
                      aria-label={`Remove tag ${tag}`}
                      className="text-on-surface-variant hover:text-error cursor-pointer leading-none"
                    >
                      ×
                    </button>
                  </span>
                ))}

                {tagInputCardId === card.id && (
                  <form
                    onSubmit={(e) => handleAddTagSubmit(card, e)}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      placeholder="New tag..."
                      autoFocus
                      className="h-6 w-28 px-1.5 text-[11px] rounded-sm border border-outline-variant bg-surface-container-lowest focus:outline-none focus:border-primary"
                    />
                    <button
                      type="submit"
                      className="h-6 px-2 rounded-sm bg-primary text-on-primary font-label text-[11px] cursor-pointer"
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTagInputCardId(null);
                        setTagDraft('');
                      }}
                      className="h-6 px-1.5 text-[11px] text-on-surface-variant hover:text-primary cursor-pointer"
                    >
                      Done
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Connected Notes Row */}
            {cardLinks.length > 0 && (
              <div className="flex items-center flex-wrap gap-1.5 pt-1 border-t border-outline-variant/45 text-[11px]">
                <span className="font-label text-on-surface-variant shrink-0">Connected:</span>
                {cardLinks.map(({ link, peerCard }) => (
                  <span
                    key={link.id}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm border border-outline-variant bg-surface-container-lowest text-primary"
                  >
                    <button
                      type="button"
                      onClick={() => onFocusCard(peerCard.id)}
                      className="hover:text-accent-blue hover:underline truncate max-w-[140px] cursor-pointer"
                    >
                      {peerCard.title ||
                        peerCard.categoryLabel ||
                        (peerCard.jumpTarget ? `Page ${peerCard.jumpTarget.pageNumber}` : 'Linked note')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveLink(link.id, activeDocId)}
                      aria-label="Remove connection"
                      className="text-on-surface-variant hover:text-error cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Inline Connection Picker */}
            {connectingCardId === card.id && (
              <div className="p-2 rounded-sm bg-surface-container-low border border-outline-variant flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-label text-primary">Connect to another note:</span>
                  <button
                    type="button"
                    onClick={() => setConnectingCardId(null)}
                    className="text-on-surface-variant hover:text-primary cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                {cards.filter((other) => other.id !== card.id).length === 0 ? (
                  <span className="text-[11px] text-on-surface-variant">
                    Create at least one more note to add connections.
                  </span>
                ) : (
                  <div className="flex flex-col gap-1 max-h-32 overflow-y-auto">
                    {cards
                      .filter((other) => other.id !== card.id)
                      .map((other) => (
                        <button
                          key={other.id}
                          type="button"
                          onClick={() => {
                            onAddLink(card.id, other.id, activeDocId);
                            setConnectingCardId(null);
                          }}
                          className="text-left px-2 py-1 rounded-sm hover:bg-surface-container text-xs text-on-surface flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">
                            {other.title ||
                              other.categoryLabel ||
                              (other.sourceText ?? other.body ?? 'Research Note').slice(0, 48)}
                          </span>
                          {other.jumpTarget && (
                            <span className="font-mono text-[10px] text-on-surface-variant shrink-0">
                              p. {other.jumpTarget.pageNumber}
                            </span>
                          )}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}

            {/* Action Footer */}
            <div className="pt-2 border-t border-outline-variant/50 flex items-center flex-wrap gap-1.5">
              {card.jumpTarget && (
                <button
                  type="button"
                  onClick={() =>
                    card.jumpTarget &&
                    onJumpToPdf(
                      card.jumpTarget.docId,
                      card.jumpTarget.pageNumber,
                      card.jumpTarget.paragraphId,
                      {
                        sourceRects: card.sourceRects ?? (card.clipRect ? [card.clipRect] : undefined),
                        sourceZoomPercent: card.sourceZoomPercent,
                        cardId: card.id,
                      }
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 h-7 rounded-sm bg-primary text-on-primary hover:bg-primary-container font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">my_location</span>
                  <span>Go to Source</span>
                </button>
              )}

              {quoteText && (
                <button
                  type="button"
                  onClick={() => setViewingExcerptCard(card)}
                  className="inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-outline-variant bg-surface-container-lowest hover:border-primary text-on-surface font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">article</span>
                  <span>Excerpt</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setEditingCardId(isEditing ? null : card.id)}
                className={`inline-flex items-center gap-1 px-2 h-7 rounded-sm border font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer ${
                  isEditing
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-outline-variant bg-surface-container-lowest hover:border-primary text-on-surface'
                }`}
              >
                <span className="material-symbols-outlined text-[14px]">edit</span>
                <span>Edit</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setTagInputCardId(tagInputCardId === card.id ? null : card.id);
                  setTagDraft('');
                }}
                className="inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-outline-variant bg-surface-container-lowest hover:border-primary text-on-surface font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[14px]">sell</span>
                <span>Tag</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setConnectingCardId(connectingCardId === card.id ? null : card.id)
                }
                className="inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-outline-variant bg-surface-container-lowest hover:border-primary text-on-surface font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[14px]">conversion_path</span>
                <span>Connect</span>
              </button>
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <section
      aria-label="Vertical Research Notes Workspace"
      data-notes-doc-id={activeDocId || undefined}
      className={`relative flex flex-col bg-surface-container-low min-h-0 overflow-hidden ${className}`}
    >
      {/* Header: Title + Notes/Canvas Switcher + New Note */}
      <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-sm sm:px-gutter-md py-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="font-title text-title-sm text-primary whitespace-nowrap">
            Research Notes
          </h2>
          <span className="font-mono text-xs text-on-surface-variant tabular-nums whitespace-nowrap">
            {cards.length} {cards.length === 1 ? 'note' : 'notes'}
          </span>
          {activeDocFilename && (
            <span
              className="hidden xl:inline text-xs text-on-surface-variant truncate max-w-[180px]"
              title={activeDocFilename}
            >
              · {activeDocFilename}
              {activeDocCurrentPage ? ` (p. ${activeDocCurrentPage})` : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Segmented switcher between Vertical Notes & 2D Freeform Canvas */}
          <div
            role="tablist"
            aria-label="Research workspace mode"
            className="inline-flex items-center bg-surface-container-low border border-outline-variant rounded-sm p-0.5"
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

          <button
            type="button"
            disabled={!hasActiveDocument}
            onClick={handleCreateStandaloneNote}
            className="inline-flex items-center gap-1 px-2.5 h-8 rounded-sm bg-primary text-on-primary hover:bg-primary-container disabled:opacity-50 font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[15px]">add</span>
            <span>New Note</span>
          </button>
        </div>
      </div>

      {/* Search, Sort, Group & Tag Filter Controls */}
      <div className="bg-surface-container-lowest/95 border-b border-outline-variant px-gutter-sm sm:px-gutter-md py-2 flex flex-col gap-2 shrink-0">
        <div className="flex items-center flex-wrap gap-1.5">
          <div className="relative flex-1 min-w-[160px]">
            <span
              className="material-symbols-outlined text-[16px] text-on-surface-variant absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            >
              search
            </span>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search notes, quotes, comments, tags..."
              aria-label="Search research notes"
              className="w-full h-8 pl-7 pr-2.5 text-xs rounded-sm border border-outline-variant bg-surface-container-low text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
            />
          </div>

          <select
            aria-label="Sort research notes"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as NoteSortMode)}
            className="h-8 px-2 text-xs font-label rounded-sm border border-outline-variant bg-surface-container-low text-on-surface focus:outline-none focus:border-primary cursor-pointer shrink-0"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="custom">Manual Order</option>
          </select>

          <button
            type="button"
            onClick={() => setGroupByCategory((g) => !g)}
            aria-pressed={groupByCategory}
            className={`inline-flex items-center gap-1 px-2 h-8 rounded-sm border font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer ${
              groupByCategory
                ? 'bg-primary/10 border-primary text-primary'
                : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:text-primary'
            }`}
            title="Group research notes by category"
          >
            <span className="material-symbols-outlined text-[15px]">category</span>
            <span className="hidden sm:inline">Group</span>
          </button>
        </div>

        {/* Interactive Tag Filter Strip */}
        {allTags.length > 0 && (
          <div className="flex items-center flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setSelectedTag(null)}
              className={`px-2 h-6 rounded-sm font-label text-[11px] whitespace-nowrap cursor-pointer ${
                selectedTag === null
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-container-low text-on-surface-variant hover:text-primary border border-outline-variant/70'
              }`}
            >
              All ({cards.length})
            </button>
            {allTags.map((tag) => {
              const active = selectedTag?.toLowerCase() === tag.toLowerCase();
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setSelectedTag(active ? null : tag)}
                  className={`px-2 h-6 rounded-sm font-mono text-[11px] whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-container-low text-primary hover:bg-surface-container border border-outline-variant/70'
                  }`}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Undo Delete Notice */}
      {deletedBanner && (
        <div className="bg-primary text-on-primary px-gutter-md py-1.5 flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="truncate">{deletedBanner}</span>
          <div className="flex items-center gap-2 shrink-0">
            {canUndo && (
              <button
                type="button"
                onClick={() => {
                  onUndo();
                  setDeletedBanner(null);
                }}
                className="font-label underline font-semibold cursor-pointer"
              >
                Undo Delete
              </button>
            )}
            <button
              type="button"
              onClick={() => setDeletedBanner(null)}
              aria-label="Dismiss notice"
              className="opacity-80 hover:opacity-100 cursor-pointer"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* Independently Scrollable Single Vertical List of Research Notes */}
      <div className="flex-1 min-h-0 overflow-y-auto p-gutter-sm sm:p-gutter-md">
        {!hasActiveDocument ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10 gap-3">
            <div className="w-11 h-11 rounded bg-surface-container-lowest border border-outline-variant flex items-center justify-center text-primary">
              <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                menu_book
              </span>
            </div>
            <h3 className="font-title text-title-sm text-primary">
              Open a PDF to start collecting research notes
            </h3>
            <p className="text-xs text-on-surface-variant max-w-xs leading-relaxed">
              Select text anywhere in your source PDF to highlight passages and send linked notes directly into this vertical workspace.
            </p>
          </div>
        ) : sortedAndFilteredCards.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10 gap-3">
            <div className="w-11 h-11 rounded bg-surface-container-lowest border border-outline-variant flex items-center justify-center text-primary">
              <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                sticky_note_2
              </span>
            </div>
            <h3 className="font-title text-title-sm text-primary">
              {cards.length === 0 ? 'No research notes yet' : 'No matching notes'}
            </h3>
            <p className="text-xs text-on-surface-variant max-w-xs leading-relaxed">
              {cards.length === 0
                ? 'Highlight any passage in the PDF on the left and click Create Note or Send to Notes — notes from any page stack cleanly here with 1-click source navigation.'
                : 'Try clearing your search query or selected tag filter.'}
            </p>
            {cards.length === 0 ? (
              <button
                type="button"
                onClick={handleCreateStandaloneNote}
                className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-sm bg-primary text-on-primary hover:bg-primary-container font-label text-label-sm cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">add</span>
                <span>Create First Note</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedTag(null);
                }}
                className="px-3 h-8 rounded-sm border border-outline-variant bg-surface-container-lowest text-primary font-label text-label-sm hover:border-primary cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : groupedSections ? (
          <div className="flex flex-col gap-4">
            {groupedSections.map((group) => (
              <div key={group.category} className="flex flex-col gap-2">
                <div className="flex items-center justify-between border-b border-outline-variant/70 pb-1">
                  <span className="font-title text-xs uppercase tracking-wide text-primary">
                    {group.category}
                  </span>
                  <span className="font-mono text-[11px] text-on-surface-variant tabular-nums">
                    {group.cards.length}
                  </span>
                </div>
                <div className="flex flex-col gap-2.5">
                  {group.cards.map((card, idx) => renderCard(card, idx, group.cards.length))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {sortedAndFilteredCards.map((card, idx) =>
              renderCard(card, idx, sortedAndFilteredCards.length)
            )}
          </div>
        )}
      </div>

      {/* Original Excerpt Inspection Overlay */}
      {viewingExcerptCard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Original source excerpt"
          className="absolute inset-0 z-30 bg-primary/25 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setViewingExcerptCard(null)}
        >
          <div
            className="w-full max-w-lg bg-surface-container-lowest border border-outline-variant rounded-md shadow-xl p-4 flex flex-col gap-3 max-h-[82%]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-outline-variant pb-2">
              <div className="min-w-0">
                <h3 className="font-title text-title-sm text-primary">Original PDF Excerpt</h3>
                <p className="font-mono text-[11px] text-on-surface-variant truncate tabular-nums">
                  {viewingExcerptCard.jumpTarget
                    ? `Page ${viewingExcerptCard.jumpTarget.pageNumber} · `
                    : ''}
                  {viewingExcerptCard.sourceDocTitle ||
                    viewingExcerptCard.footerMeta ||
                    activeDocFilename}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingExcerptCard(null)}
                aria-label="Close excerpt preview"
                className="w-7 h-7 inline-flex items-center justify-center rounded-sm text-on-surface-variant hover:text-primary hover:bg-surface-container cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>
            <div className="overflow-y-auto text-sm leading-relaxed text-on-surface font-body bg-surface-container-low border border-outline-variant/60 rounded-sm p-3 whitespace-pre-wrap">
              {(viewingExcerptCard.sourceText ?? viewingExcerptCard.body ?? '').replace(/^"|"$/g, '')}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              {viewingExcerptCard.jumpTarget && (
                <button
                  type="button"
                  onClick={() => {
                    const jt = viewingExcerptCard.jumpTarget;
                    if (jt) {
                      onJumpToPdf(jt.docId, jt.pageNumber, jt.paragraphId, {
                        sourceRects:
                          viewingExcerptCard.sourceRects ??
                          (viewingExcerptCard.clipRect ? [viewingExcerptCard.clipRect] : undefined),
                        sourceZoomPercent: viewingExcerptCard.sourceZoomPercent,
                        cardId: viewingExcerptCard.id,
                      });
                    }
                    setViewingExcerptCard(null);
                  }}
                  className="inline-flex items-center gap-1 px-3 h-8 rounded-sm bg-primary text-on-primary hover:bg-primary-container font-label text-label-sm cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">my_location</span>
                  <span>Go to Source</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewingExcerptCard(null)}
                className="px-3 h-8 rounded-sm border border-outline-variant text-on-surface font-label text-label-sm hover:border-primary cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
