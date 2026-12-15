import { CanvasCard, SplitLayoutPreset } from '../../types/workspace';

export type NoteSortMode = 'newest' | 'oldest' | 'custom';

export const SPLIT_LAYOUT_PRESETS: readonly SplitLayoutPreset[] = [
  '70/30',
  '60/40',
  '50/50',
  '40/60',
  '30/70',
] as const;

export const SPLIT_PRESET_LEFT_PERCENT: Record<SplitLayoutPreset, number> = {
  '70/30': 70,
  '60/40': 60,
  '50/50': 50,
  '40/60': 40,
  '30/70': 30,
};

export const MIN_SPLIT_LEFT_PERCENT = 25;
export const MAX_SPLIT_LEFT_PERCENT = 75;
export const DEFAULT_SPLIT_LEFT_PERCENT = 58;

export function clampSplitLeftPercent(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SPLIT_LEFT_PERCENT;
  return Math.round(Math.max(MIN_SPLIT_LEFT_PERCENT, Math.min(MAX_SPLIT_LEFT_PERCENT, value)) * 10) / 10;
}

export function getMatchingSplitPreset(leftPercent: number): SplitLayoutPreset | null {
  for (const preset of SPLIT_LAYOUT_PRESETS) {
    if (Math.abs(SPLIT_PRESET_LEFT_PERCENT[preset] - leftPercent) <= 1.2) {
      return preset;
    }
  }
  return null;
}

export function normalizeTagLabel(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, 40);
}

export function addTagToList(tags: string[] | undefined, rawTag: string): string[] {
  const cleaned = normalizeTagLabel(rawTag);
  if (!cleaned) return tags ? [...tags] : [];
  const existing = tags ?? [];
  const lower = cleaned.toLowerCase();
  if (existing.some((t) => t.toLowerCase() === lower)) {
    return [...existing];
  }
  return [...existing, cleaned].slice(0, 20);
}

export function removeTagFromList(tags: string[] | undefined, targetTag: string): string[] {
  if (!tags || tags.length === 0) return [];
  const lower = targetTag.toLowerCase();
  return tags.filter((t) => t.toLowerCase() !== lower);
}

function parseTimestampMs(iso: string | undefined, fallbackIndex: number): number {
  if (iso) {
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackIndex;
}

/**
 * Sorts Research Notes strictly for the single vertical column workspace.
 * CRITICAL INVARIANT: Ordering is ALWAYS independent of original PDF page numbers
 * or PDF coordinate positions. Notes from pages 25, 250, 80, 12, 140 stack in
 * chronological creation order or user-defined drag order.
 */
export function sortResearchNotes(cards: CanvasCard[], mode: NoteSortMode): CanvasCard[] {
  const indexed = cards.map((card, idx) => ({ card, idx }));

  if (mode === 'custom') {
    indexed.sort((a, b) => {
      const aOrder = typeof a.card.noteOrder === 'number' ? a.card.noteOrder : Number.POSITIVE_INFINITY;
      const bOrder = typeof b.card.noteOrder === 'number' ? b.card.noteOrder : Number.POSITIVE_INFINITY;
      if (aOrder !== bOrder) return aOrder - bOrder;
      const aTs = parseTimestampMs(a.card.createdAt, a.idx);
      const bTs = parseTimestampMs(b.card.createdAt, b.idx);
      if (aTs !== bTs) return bTs - aTs;
      return a.idx - b.idx;
    });
    return indexed.map((entry) => entry.card);
  }

  if (mode === 'oldest') {
    indexed.sort((a, b) => {
      const aTs = parseTimestampMs(a.card.createdAt, a.idx);
      const bTs = parseTimestampMs(b.card.createdAt, b.idx);
      if (aTs !== bTs) return aTs - bTs;
      return a.idx - b.idx;
    });
    return indexed.map((entry) => entry.card);
  }

  // Default: 'newest' first
  indexed.sort((a, b) => {
    const aTs = parseTimestampMs(a.card.createdAt, a.idx);
    const bTs = parseTimestampMs(b.card.createdAt, b.idx);
    if (aTs !== bTs) return bTs - aTs;
    return b.idx - a.idx;
  });
  return indexed.map((entry) => entry.card);
}

/**
 * Moves a Research Note card to a new position in the vertical list and writes
 * deterministic sequential `noteOrder` values (0..n-1) while preserving 100% of
 * every card's source references (`jumpTarget`, `sourceRects`, `documentId`, etc.).
 */
export function reorderResearchNotes(
  cards: CanvasCard[],
  sourceCardId: string,
  targetCardId: string,
  currentSortMode: NoteSortMode = 'custom'
): CanvasCard[] {
  if (!sourceCardId || !targetCardId || sourceCardId === targetCardId) {
    return cards;
  }

  const ordered = sortResearchNotes(cards, currentSortMode);
  const fromIdx = ordered.findIndex((c) => c.id === sourceCardId);
  const toIdx = ordered.findIndex((c) => c.id === targetCardId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) {
    return cards;
  }

  const movedList = [...ordered];
  const [moved] = movedList.splice(fromIdx, 1);
  movedList.splice(toIdx, 0, moved);

  const orderById = new Map<string, number>();
  movedList.forEach((c, idx) => {
    orderById.set(c.id, idx);
  });

  return cards.map((card) => {
    const nextOrder = orderById.get(card.id);
    if (nextOrder === undefined) return card;
    return {
      ...card,
      noteOrder: nextOrder,
    };
  });
}

/**
 * Moves a card one step up or down in the current vertical order.
 */
export function moveResearchNoteByOffset(
  cards: CanvasCard[],
  cardId: string,
  delta: -1 | 1,
  currentSortMode: NoteSortMode = 'custom'
): CanvasCard[] {
  const ordered = sortResearchNotes(cards, currentSortMode);
  const idx = ordered.findIndex((c) => c.id === cardId);
  const targetIdx = idx + delta;
  if (idx === -1 || targetIdx < 0 || targetIdx >= ordered.length) {
    return cards;
  }
  return reorderResearchNotes(cards, cardId, ordered[targetIdx].id, currentSortMode);
}

export interface ResearchNoteFilterOptions {
  query?: string;
  tag?: string | null;
  category?: string | null;
}

export function filterResearchNotes(
  cards: CanvasCard[],
  options: ResearchNoteFilterOptions
): CanvasCard[] {
  const q = (options.query ?? '').trim().toLowerCase();
  const selectedTag = options.tag ? options.tag.trim().toLowerCase() : null;
  const selectedCategory = options.category ? options.category.trim().toLowerCase() : null;

  return cards.filter((card) => {
    if (selectedTag) {
      const hasTag = (card.tags ?? []).some((t) => t.toLowerCase() === selectedTag);
      if (!hasTag) return false;
    }

    if (selectedCategory) {
      const cardCat = (card.categoryLabel ?? 'Uncategorized').trim().toLowerCase();
      if (cardCat !== selectedCategory) return false;
    }

    if (q) {
      const searchable = [
        card.title ?? '',
        card.body ?? '',
        card.sourceText ?? '',
        card.comment ?? '',
        card.categoryLabel ?? '',
        card.badgeText ?? '',
        card.sourceDocTitle ?? '',
        card.footerMeta ?? '',
        card.jumpTarget ? `page ${card.jumpTarget.pageNumber} p. ${card.jumpTarget.pageNumber}` : '',
        ...(card.tags ?? []),
        ...(card.bullets ?? []),
      ]
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(q)) return false;
    }

    return true;
  });
}

export function extractAllTags(cards: CanvasCard[]): string[] {
  const map = new Map<string, string>();
  for (const card of cards) {
    for (const raw of card.tags ?? []) {
      const cleaned = normalizeTagLabel(raw);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!map.has(key)) {
        map.set(key, cleaned);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

export function extractAllCategories(cards: CanvasCard[]): string[] {
  const set = new Set<string>();
  for (const card of cards) {
    const label = (card.categoryLabel ?? '').trim();
    if (label) set.add(label);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export interface ResearchNoteGroup {
  category: string;
  cards: CanvasCard[];
}

export function groupResearchNotesByCategory(cards: CanvasCard[]): ResearchNoteGroup[] {
  const groups = new Map<string, CanvasCard[]>();
  for (const card of cards) {
    const label = (card.categoryLabel ?? '').trim() || 'Uncategorized';
    const bucket = groups.get(label) ?? [];
    bucket.push(card);
    groups.set(label, bucket);
  }
  return Array.from(groups.entries()).map(([category, bucket]) => ({
    category,
    cards: bucket,
  }));
}

/**
 * Formats a concise human-readable timestamp for vertical research note metadata.
 */
export function formatNoteTimestamp(iso: string | undefined): string {
  if (!iso) return 'Saved';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Saved';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Merges local-only additive Research Notes metadata from Dexie onto a remote
 * Firestore card so cloud hydration never wipes local noteOrder, tags, comment,
 * sourceRects, sourceText, or collapsed/height UI state.
 */
export function mergeLocalResearchNoteMetadata(
  remoteCard: CanvasCard,
  localCard: CanvasCard | undefined
): CanvasCard {
  if (!localCard) return remoteCard;
  return {
    ...remoteCard,
    createdAt: localCard.createdAt ?? remoteCard.createdAt,
    noteOrder: typeof localCard.noteOrder === 'number' ? localCard.noteOrder : remoteCard.noteOrder,
    comment: localCard.comment !== undefined ? localCard.comment : remoteCard.comment,
    tags: localCard.tags !== undefined ? localCard.tags : remoteCard.tags,
    collapsed: localCard.collapsed !== undefined ? localCard.collapsed : remoteCard.collapsed,
    cardHeight:
      typeof localCard.cardHeight === 'number' ? localCard.cardHeight : remoteCard.cardHeight,
    sourceText: localCard.sourceText ?? remoteCard.sourceText,
    sourceDocTitle: localCard.sourceDocTitle ?? remoteCard.sourceDocTitle,
    sourceRects: localCard.sourceRects ?? remoteCard.sourceRects,
    sourceZoomPercent:
      typeof localCard.sourceZoomPercent === 'number'
        ? localCard.sourceZoomPercent
        : remoteCard.sourceZoomPercent,
    highlightColor: localCard.highlightColor ?? remoteCard.highlightColor,
  };
}
