import {
  CanvasCard,
  CanvasLink,
  DocumentCanvasPreferences,
  DocumentCanvasState,
  DocumentCanvasViewport,
  LegalDocument,
  MatterWorkspace,
} from '../../types/workspace';

export const DEFAULT_CANVAS_VIEWPORT: DocumentCanvasViewport = {
  x: 12,
  y: 12,
  zoomPercent: 85,
};

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function sanitizeCanvasSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || 'doc';
}

/**
 * Generates a stable, deterministic canvas ID bound 1-to-1 to a PDF documentId.
 */
export function createDocumentCanvasId(documentId: string): string {
  const safeDoc = sanitizeCanvasSegment(documentId).slice(0, 120);
  return `canvas_${safeDoc}`.slice(0, 128);
}

export function normalizeCanvasViewport(
  viewport?: Partial<DocumentCanvasViewport> | null
): DocumentCanvasViewport {
  const rawX = viewport?.x;
  const rawY = viewport?.y;
  const rawZoom = viewport?.zoomPercent;

  return {
    x:
      typeof rawX === 'number' && Number.isFinite(rawX)
        ? Math.round(clamp(rawX, -50000, 50000))
        : DEFAULT_CANVAS_VIEWPORT.x,
    y:
      typeof rawY === 'number' && Number.isFinite(rawY)
        ? Math.round(clamp(rawY, -50000, 50000))
        : DEFAULT_CANVAS_VIEWPORT.y,
    zoomPercent:
      typeof rawZoom === 'number' && Number.isFinite(rawZoom)
        ? Math.round(clamp(rawZoom, 40, 150))
        : DEFAULT_CANVAS_VIEWPORT.zoomPercent,
  };
}

export function normalizeCanvasPreferences(
  prefs?: Partial<DocumentCanvasPreferences> | null,
  defaultShowGridDots?: boolean
): DocumentCanvasPreferences {
  const tone =
    prefs?.backgroundTone === 'warm' || prefs?.backgroundTone === 'plain'
      ? prefs.backgroundTone
      : 'default';
  return {
    showGridDots:
      typeof prefs?.showGridDots === 'boolean'
        ? prefs.showGridDots
        : typeof defaultShowGridDots === 'boolean'
        ? defaultShowGridDots
        : undefined,
    backgroundTone: tone,
  };
}

export function createEmptyDocumentCanvas(
  documentId: string,
  options?: {
    driveFileId?: string;
    showGridDots?: boolean;
    updatedAt?: string;
  }
): DocumentCanvasState {
  return {
    canvasId: createDocumentCanvasId(documentId),
    documentId,
    driveFileId: options?.driveFileId || undefined,
    cards: [],
    links: [],
    viewport: { ...DEFAULT_CANVAS_VIEWPORT },
    selectedCardId: null,
    selectedLinkId: null,
    preferences: normalizeCanvasPreferences(undefined, options?.showGridDots),
    updatedAt: options?.updatedAt ?? new Date().toISOString(),
  };
}

function tagCardWithDocId(card: CanvasCard, docId: string): CanvasCard {
  return card.documentId === docId ? card : { ...card, documentId: docId };
}

function tagLinkWithDocId(link: CanvasLink, docId: string): CanvasLink {
  return link.documentId === docId ? link : { ...link, documentId: docId };
}

function dedupeCards(cards: CanvasCard[]): CanvasCard[] {
  const seen = new Set<string>();
  const result: CanvasCard[] = [];
  for (const card of cards) {
    if (!card || !card.id || seen.has(card.id)) continue;
    seen.add(card.id);
    result.push(card);
  }
  return result;
}

function dedupeLinks(links: CanvasLink[], validCardIds: Set<string>): CanvasLink[] {
  const seen = new Set<string>();
  const result: CanvasLink[] = [];
  for (const link of links) {
    if (!link || !link.id || seen.has(link.id)) continue;
    if (!link.fromCardId || !link.toCardId || link.fromCardId === link.toCardId) continue;
    if (!validCardIds.has(link.fromCardId) || !validCardIds.has(link.toCardId)) continue;
    seen.add(link.id);
    result.push(link);
  }
  return result;
}

/**
 * Ensures matter.cards and matter.links strictly mirror the active PDF document's canvas
 * (never leaking cards or links from another PDF document).
 */
export function withActiveCanvasMirrored(matter: MatterWorkspace): MatterWorkspace {
  const activeDocId = matter.activeDocId;
  const activeCanvas = activeDocId ? matter.canvasesByDocId?.[activeDocId] : undefined;
  return {
    ...matter,
    cards: activeCanvas ? activeCanvas.cards : [],
    links: activeCanvas ? activeCanvas.links : [],
  };
}

/**
 * Resolves the active PDF document's canvas, returning null when no PDF is active.
 */
export function getActiveDocumentCanvas(
  matter: MatterWorkspace,
  defaultShowGridDots?: boolean
): DocumentCanvasState | null {
  const activeDocId = matter.activeDocId;
  if (!activeDocId) return null;

  const existing = matter.canvasesByDocId?.[activeDocId];
  if (existing) return existing;

  const matchingDoc =
    matter.documents.find((d) => d.id === activeDocId) ??
    (matter.closedDocuments ?? []).find((d) => d.id === activeDocId);

  if (!matchingDoc) return null;

  return createEmptyDocumentCanvas(activeDocId, {
    driveFileId: matchingDoc.driveFileId,
    showGridDots: defaultShowGridDots,
  });
}

/**
 * Safely migrates any legacy shared canvas (`matter.cards` / `matter.links`) into the
 * strict 1-to-1 per-PDF `canvasesByDocId` architecture.
 *
 * Rules:
 * - Idempotent: running multiple times never duplicates cards or links.
 * - Every open and closed PDF gets its own stable `DocumentCanvasState`.
 * - Cards with an explicit `documentId` or matching `jumpTarget.docId` attach strictly
 *   to that PDF's canvas.
 * - Unowned legacy cards without `documentId`/`jumpTarget.docId` migrate ONLY when
 *   ownership is unambiguous (exactly 1 document in the workspace).
 * - If ownership is ambiguous across multiple PDFs (or 0 PDFs), unowned legacy cards
 *   are preserved safely in `matter.legacySharedCanvas` — NEVER copied to every PDF
 *   and NEVER discarded.
 */
export function migrateLegacySharedCanvas(
  rawMatter: MatterWorkspace,
  defaultShowGridDots?: boolean
): MatterWorkspace {
  const allDocs: LegalDocument[] = [
    ...(Array.isArray(rawMatter.documents) ? rawMatter.documents : []),
    ...(Array.isArray(rawMatter.closedDocuments) ? rawMatter.closedDocuments : []),
  ];
  const docsById = new Map<string, LegalDocument>();
  for (const doc of allDocs) {
    if (doc?.id) docsById.set(doc.id, doc);
  }

  const nextCanvases: Record<string, DocumentCanvasState> = {};

  // 1. Copy and normalize any already-migrated per-document canvases
  const existingMap = rawMatter.canvasesByDocId ?? {};
  for (const [docId, rawCanvas] of Object.entries(existingMap)) {
    if (!docId || !rawCanvas) continue;
    const matchedDoc = docsById.get(docId);
    const taggedCards = dedupeCards(
      (Array.isArray(rawCanvas.cards) ? rawCanvas.cards : []).map((c) => tagCardWithDocId(c, docId))
    );
    const cardIds = new Set(taggedCards.map((c) => c.id));
    const taggedLinks = dedupeLinks(
      (Array.isArray(rawCanvas.links) ? rawCanvas.links : []).map((l) => tagLinkWithDocId(l, docId)),
      cardIds
    );
    nextCanvases[docId] = {
      canvasId: rawCanvas.canvasId || createDocumentCanvasId(docId),
      documentId: docId,
      driveFileId: matchedDoc?.driveFileId || rawCanvas.driveFileId || undefined,
      cards: taggedCards,
      links: taggedLinks,
      viewport: normalizeCanvasViewport(rawCanvas.viewport),
      selectedCardId:
        rawCanvas.selectedCardId && cardIds.has(rawCanvas.selectedCardId)
          ? rawCanvas.selectedCardId
          : null,
      selectedLinkId:
        rawCanvas.selectedLinkId && taggedLinks.some((l) => l.id === rawCanvas.selectedLinkId)
          ? rawCanvas.selectedLinkId
          : null,
      preferences: normalizeCanvasPreferences(rawCanvas.preferences, defaultShowGridDots),
      updatedAt: rawCanvas.updatedAt || rawMatter.updatedAt || new Date().toISOString(),
    };
  }

  // 2. Ensure every open and closed PDF has a dedicated canvas entry
  for (const doc of allDocs) {
    if (!nextCanvases[doc.id]) {
      nextCanvases[doc.id] = createEmptyDocumentCanvas(doc.id, {
        driveFileId: doc.driveFileId,
        showGridDots: defaultShowGridDots,
        updatedAt: rawMatter.updatedAt || new Date().toISOString(),
      });
    } else if (doc.driveFileId && !nextCanvases[doc.id].driveFileId) {
      nextCanvases[doc.id] = {
        ...nextCanvases[doc.id],
        driveFileId: doc.driveFileId,
      };
    }
  }

  // 3. Determine whether legacy shared cards/links need migration
  const hasExistingCanvasContent = Object.values(nextCanvases).some(
    (c) => c.cards.length > 0 || c.links.length > 0
  );
  const existingLegacyCards = rawMatter.legacySharedCanvas?.cards ?? [];
  const existingLegacyLinks = rawMatter.legacySharedCanvas?.links ?? [];

  const legacySourceCards: CanvasCard[] = [];
  const legacySourceLinks: CanvasLink[] = [];

  if (!hasExistingCanvasContent) {
    if (Array.isArray(rawMatter.cards) && rawMatter.cards.length > 0) {
      legacySourceCards.push(...rawMatter.cards);
    }
    if (Array.isArray(rawMatter.links) && rawMatter.links.length > 0) {
      legacySourceLinks.push(...rawMatter.links);
    }
  }
  if (existingLegacyCards.length > 0) {
    legacySourceCards.push(...existingLegacyCards);
  }
  if (existingLegacyLinks.length > 0) {
    legacySourceLinks.push(...existingLegacyLinks);
  }

  let nextLegacySharedCanvas: MatterWorkspace['legacySharedCanvas'] = undefined;

  if (legacySourceCards.length > 0 || legacySourceLinks.length > 0) {
    const cardTargetDoc = new Map<string, string | 'legacy'>();
    const unassignedCards: CanvasCard[] = [];
    const seenCardIds = new Set<string>();
    const singleDocId = docsById.size === 1 ? Array.from(docsById.keys())[0] : null;

    for (const card of legacySourceCards) {
      if (!card?.id || seenCardIds.has(card.id)) continue;
      seenCardIds.add(card.id);

      const explicitDocId =
        card.documentId && (docsById.has(card.documentId) || Boolean(nextCanvases[card.documentId]))
          ? card.documentId
          : card.jumpTarget?.docId &&
            (docsById.has(card.jumpTarget.docId) || Boolean(nextCanvases[card.jumpTarget.docId]))
          ? card.jumpTarget.docId
          : null;

      const resolvedDocId = explicitDocId ?? singleDocId;

      if (resolvedDocId) {
        if (!nextCanvases[resolvedDocId]) {
          nextCanvases[resolvedDocId] = createEmptyDocumentCanvas(resolvedDocId, {
            driveFileId: docsById.get(resolvedDocId)?.driveFileId,
            showGridDots: defaultShowGridDots,
          });
        }
        const target = nextCanvases[resolvedDocId];
        if (!target.cards.some((c) => c.id === card.id)) {
          target.cards = [...target.cards, tagCardWithDocId(card, resolvedDocId)];
        }
        cardTargetDoc.set(card.id, resolvedDocId);
      } else {
        unassignedCards.push(card);
        cardTargetDoc.set(card.id, 'legacy');
      }
    }

    const unassignedLinks: CanvasLink[] = [];
    const seenLinkIds = new Set<string>();
    for (const link of legacySourceLinks) {
      if (!link?.id || seenLinkIds.has(link.id)) continue;
      seenLinkIds.add(link.id);

      const fromTarget = cardTargetDoc.get(link.fromCardId);
      const toTarget = cardTargetDoc.get(link.toCardId);
      if (!fromTarget || !toTarget || fromTarget !== toTarget) continue;

      if (fromTarget === 'legacy') {
        unassignedLinks.push(link);
      } else {
        const target = nextCanvases[fromTarget];
        if (target && !target.links.some((l) => l.id === link.id)) {
          target.links = [...target.links, tagLinkWithDocId(link, fromTarget)];
        }
      }
    }

    if (unassignedCards.length > 0 || unassignedLinks.length > 0) {
      nextLegacySharedCanvas = {
        cards: unassignedCards,
        links: unassignedLinks,
      };
    }
  }

  return withActiveCanvasMirrored({
    ...rawMatter,
    canvasesByDocId: nextCanvases,
    legacySharedCanvas: nextLegacySharedCanvas,
  });
}

/**
 * Pure immutable update scoped strictly to a specific `docId`'s canvas.
 * Switching tabs cannot cause this helper to write into another document's canvas.
 */
export function updateDocumentCanvas(
  matter: MatterWorkspace,
  docId: string,
  updater: (prev: DocumentCanvasState) => DocumentCanvasState,
  defaultShowGridDots?: boolean
): MatterWorkspace {
  if (!docId) return matter;

  const matchedDoc =
    matter.documents.find((d) => d.id === docId) ??
    (matter.closedDocuments ?? []).find((d) => d.id === docId);

  const currentCanvas =
    matter.canvasesByDocId?.[docId] ??
    createEmptyDocumentCanvas(docId, {
      driveFileId: matchedDoc?.driveFileId,
      showGridDots: defaultShowGridDots,
    });

  const updatedRaw = updater(currentCanvas);
  const taggedCards = dedupeCards(updatedRaw.cards.map((c) => tagCardWithDocId(c, docId)));
  const validCardIds = new Set(taggedCards.map((c) => c.id));
  const taggedLinks = dedupeLinks(
    updatedRaw.links.map((l) => tagLinkWithDocId(l, docId)),
    validCardIds
  );

  const nextCanvas: DocumentCanvasState = {
    ...updatedRaw,
    canvasId: updatedRaw.canvasId || createDocumentCanvasId(docId),
    documentId: docId,
    driveFileId: matchedDoc?.driveFileId || updatedRaw.driveFileId || undefined,
    cards: taggedCards,
    links: taggedLinks,
    viewport: normalizeCanvasViewport(updatedRaw.viewport),
    selectedCardId:
      updatedRaw.selectedCardId && validCardIds.has(updatedRaw.selectedCardId)
        ? updatedRaw.selectedCardId
        : null,
    selectedLinkId:
      updatedRaw.selectedLinkId && taggedLinks.some((l) => l.id === updatedRaw.selectedLinkId)
        ? updatedRaw.selectedLinkId
        : null,
    preferences: normalizeCanvasPreferences(updatedRaw.preferences, defaultShowGridDots),
    updatedAt: new Date().toISOString(),
  };

  return withActiveCanvasMirrored({
    ...matter,
    canvasesByDocId: {
      ...(matter.canvasesByDocId ?? {}),
      [docId]: nextCanvas,
    },
  });
}

/**
 * Finds an existing document (open or closed) that already tracks the given Google Drive file ID
 * so reopening a Drive PDF restores its existing documentId and canvas instead of duplicating it.
 */
export function findExistingDocumentByDriveId(
  matter: MatterWorkspace,
  driveFileId: string
): { doc: LegalDocument; isClosed: boolean } | null {
  const cleaned = driveFileId?.trim();
  if (!cleaned) return null;

  for (const doc of matter.documents) {
    if (
      doc.driveFileId === cleaned ||
      doc.editedDriveFileId === cleaned ||
      (doc.editedDriveFileIds ?? []).includes(cleaned)
    ) {
      return { doc, isClosed: false };
    }
  }
  for (const doc of matter.closedDocuments ?? []) {
    if (
      doc.driveFileId === cleaned ||
      doc.editedDriveFileId === cleaned ||
      (doc.editedDriveFileIds ?? []).includes(cleaned)
    ) {
      return { doc, isClosed: true };
    }
  }
  return null;
}

/**
 * Returns the union of all retained canvas cards and links across every PDF canvas
 * (plus any preserved legacy unassigned canvas), tagged with their owning `documentId`.
 * Ensures switching or closing a PDF tab never deletes another PDF's cards or links.
 */
export function getAllRetainedCanvasCardsAndLinks(matter: MatterWorkspace): {
  cards: CanvasCard[];
  links: CanvasLink[];
} {
  const cards: CanvasCard[] = [];
  const links: CanvasLink[] = [];
  const seenCardIds = new Set<string>();
  const seenLinkIds = new Set<string>();

  for (const [docId, canvas] of Object.entries(matter.canvasesByDocId ?? {})) {
    if (!canvas) continue;
    for (const card of canvas.cards) {
      if (!card?.id || seenCardIds.has(card.id)) continue;
      seenCardIds.add(card.id);
      cards.push(tagCardWithDocId(card, docId));
    }
    for (const link of canvas.links) {
      if (!link?.id || seenLinkIds.has(link.id)) continue;
      seenLinkIds.add(link.id);
      links.push(tagLinkWithDocId(link, docId));
    }
  }

  for (const card of matter.legacySharedCanvas?.cards ?? []) {
    if (!card?.id || seenCardIds.has(card.id)) continue;
    seenCardIds.add(card.id);
    cards.push(card);
  }
  for (const link of matter.legacySharedCanvas?.links ?? []) {
    if (!link?.id || seenLinkIds.has(link.id)) continue;
    seenLinkIds.add(link.id);
    links.push(link);
  }

  return { cards, links };
}

export function getCanvasSummaryForDoc(
  matter: MatterWorkspace,
  docId: string
): { cardCount: number; linkCount: number } {
  const canvas = matter.canvasesByDocId?.[docId];
  return {
    cardCount: canvas?.cards.length ?? 0,
    linkCount: canvas?.links.length ?? 0,
  };
}
