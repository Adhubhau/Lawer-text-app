import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { createEmptyMatter, createUserProjectId } from '../../data/initialWorkspace';
import {
  CanvasCard,
  CanvasLink,
  DocumentCanvasState,
  DocumentUploadStatus,
  LegalDocument,
  MatterWorkspace,
} from '../../types/workspace';
import {
  auth,
  db,
  getFirebaseConfigSummary,
  handleFirestoreError,
  OperationType,
} from '../firebase/firebaseApp';
import { isLocalIndexedDbPath, pdfEditStorage, pdfStorageProvider } from '../storage';
import {
  createDocumentCanvasId,
  createEmptyDocumentCanvas,
  getAllRetainedCanvasCardsAndLinks,
  migrateLegacySharedCanvas,
  normalizeCanvasViewport,
} from '../workspace/documentCanvasUtils';
import { mergeLocalResearchNoteMetadata } from '../workspace/researchNotesUtils';
import { DexieWorkspaceRepository } from '../db/dexieWorkspaceRepository';
import {
  DeleteDocumentOptions,
  WorkspaceRepository,
  WorkspaceSnapshot,
} from './workspaceRepository';

const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeId(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return SAFE_ID_PATTERN.test(cleaned) ? cleaned : fallback;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function arraysEqual(a: unknown, b: string[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sanitizeDriveId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().slice(0, 200);
  return /^[a-zA-Z0-9_-]+$/.test(cleaned) ? cleaned : '';
}

function sanitizeIsoString(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 40);
}

function sanitizeUploadStatus(raw: unknown): DocumentUploadStatus | undefined {
  if (raw === 'local_only' || raw === 'cloud_saved' || raw === 'sync_failed') {
    return raw;
  }
  return undefined;
}

function sanitizeDriveIdList(raw: unknown, excludeId?: string): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const cleaned = sanitizeDriveId(item);
    if (!cleaned || cleaned === excludeId || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= 25) break;
  }
  return result;
}

function sanitizeDocumentIcon(raw: unknown): 'picture_as_pdf' | 'description' | 'gavel' {
  if (raw === 'description' || raw === 'gavel') return raw;
  return 'picture_as_pdf';
}

function sanitizeHighlightColor(raw: unknown): 'amber' | 'blue' | 'emerald' | 'rose' {
  if (raw === 'blue' || raw === 'emerald' || raw === 'rose') return raw;
  return 'amber';
}

function sanitizeCardType(raw: unknown): 'excerpt' | 'sticky' | 'editable_note' {
  if (raw === 'excerpt' || raw === 'sticky') return raw;
  return 'editable_note';
}

/**
 * Filters canvas cards and connector links before syncing to Firestore so that:
 * 1. Local-only `image_clip` cards (backed by binary PNGs in Dexie `clipBlobs`)
 *    are NEVER written to Firestore (preventing unsupported `cardType`, extra keys,
 *    or binary/base64 payloads from violating `firestore.rules`).
 * 2. Connector links referencing an excluded local-only `image_clip` card are also
 *    excluded so Firestore referential-integrity rules (`exists(.../notes/...)`) never fail.
 */
export function filterCardsAndLinksForFirestore(
  cards: CanvasCard[],
  links: CanvasLink[]
): {
  cards: CanvasCard[];
  links: CanvasLink[];
  excludedCardIds: string[];
  excludedLinkIds: string[];
} {
  const excludedSet = new Set<string>();
  const allowedCards: CanvasCard[] = [];

  for (const card of cards) {
    if (card.type === 'image_clip') {
      excludedSet.add(card.id);
      continue;
    }
    allowedCards.push(card);
  }

  const allowedLinks: CanvasLink[] = [];
  const excludedLinkIds: string[] = [];

  for (const link of links) {
    if (excludedSet.has(link.fromCardId) || excludedSet.has(link.toCardId)) {
      excludedLinkIds.push(link.id);
      continue;
    }
    allowedLinks.push(link);
  }

  return {
    cards: allowedCards,
    links: allowedLinks,
    excludedCardIds: Array.from(excludedSet),
    excludedLinkIds,
  };
}

function sanitizeBadgeTone(raw: unknown): 'blue' | 'emerald' | 'rose' | 'amber' | 'neutral' {
  if (raw === 'blue' || raw === 'emerald' || raw === 'rose' || raw === 'amber') return raw;
  return 'neutral';
}

export interface FirestoreProjectCreatePayload {
  ownerId: string;
  title: string;
  court: string;
  activeDocId: string;
  autoSave: boolean;
  showGridDots: boolean;
  defaultHighlightColor: 'amber' | 'blue' | 'emerald' | 'rose';
  createdAt: unknown;
  updatedAt: unknown;
}

export interface FirestoreProjectUpdatePlan {
  titleCourtUpdate: { title: string; court: string; updatedAt: unknown } | null;
  activeDocUpdate: { activeDocId: string; updatedAt: unknown } | null;
  preferencesUpdate: {
    autoSave: boolean;
    showGridDots: boolean;
    defaultHighlightColor: 'amber' | 'blue' | 'emerald' | 'rose';
    updatedAt: unknown;
  } | null;
}

/**
 * Pure, deterministic mapper for creating a `/projects/{projectId}` document.
 * Guarantees every field, type, and length strictly satisfies `isValidProject()` in `firestore.rules`.
 */
export function buildFirestoreProjectCreatePayload(
  userId: string,
  snapshot: WorkspaceSnapshot,
  timestampValue: unknown
): FirestoreProjectCreatePayload {
  const safeTitle = (
    typeof snapshot.matter.title === 'string' && snapshot.matter.title.trim()
      ? snapshot.matter.title.trim()
      : 'Untitled Legal Matter'
  ).slice(0, 200);
  const safeCourt = (typeof snapshot.matter.court === 'string' ? snapshot.matter.court : '').slice(
    0,
    200
  );
  const safeActiveDoc =
    typeof snapshot.matter.activeDocId === 'string' && snapshot.matter.activeDocId
      ? sanitizeId(snapshot.matter.activeDocId, '')
      : '';
  const safeHighlightColor = sanitizeHighlightColor(snapshot.settings.defaultHighlightColor);

  return {
    ownerId: userId,
    title: safeTitle,
    court: safeCourt,
    activeDocId: safeActiveDoc,
    autoSave: Boolean(snapshot.settings.autoSave),
    showGridDots: Boolean(snapshot.settings.showGridDots),
    defaultHighlightColor: safeHighlightColor,
    createdAt: timestampValue,
    updatedAt: timestampValue,
  };
}

/**
 * Builds distinct action-scoped update payloads for `/projects/{projectId}` matching
 * the 3 allowed `affectedKeys().hasOnly(...)` branches in `firestore.rules`.
 */
export function buildFirestoreProjectUpdatePayloads(
  existingProjectData: Record<string, unknown>,
  snapshot: WorkspaceSnapshot,
  timestampValue: unknown
): FirestoreProjectUpdatePlan {
  const nextTitle = (
    typeof snapshot.matter.title === 'string' && snapshot.matter.title.trim()
      ? snapshot.matter.title.trim()
      : 'Untitled Legal Matter'
  ).slice(0, 200);
  const nextCourt = (typeof snapshot.matter.court === 'string' ? snapshot.matter.court : '').slice(
    0,
    200
  );
  const safeActiveDoc =
    typeof snapshot.matter.activeDocId === 'string' && snapshot.matter.activeDocId
      ? sanitizeId(snapshot.matter.activeDocId, '')
      : '';
  const safeAutoSave = Boolean(snapshot.settings.autoSave);
  const safeShowGridDots = Boolean(snapshot.settings.showGridDots);
  const safeHighlightColor = sanitizeHighlightColor(snapshot.settings.defaultHighlightColor);

  return {
    titleCourtUpdate:
      existingProjectData.title !== nextTitle || existingProjectData.court !== nextCourt
        ? {
            title: nextTitle,
            court: nextCourt,
            updatedAt: timestampValue,
          }
        : null,
    activeDocUpdate:
      existingProjectData.activeDocId !== safeActiveDoc
        ? {
            activeDocId: safeActiveDoc,
            updatedAt: timestampValue,
          }
        : null,
    preferencesUpdate:
      existingProjectData.autoSave !== safeAutoSave ||
      existingProjectData.showGridDots !== safeShowGridDots ||
      existingProjectData.defaultHighlightColor !== safeHighlightColor
        ? {
            autoSave: safeAutoSave,
            showGridDots: safeShowGridDots,
            defaultHighlightColor: safeHighlightColor,
            updatedAt: timestampValue,
          }
        : null,
  };
}

export interface DocumentCanvasPayloadPlan {
  createPayload: Record<string, unknown> | null;
  viewportPrefsUpdate: Record<string, unknown> | null;
  driveLinkUpdate: Record<string, unknown> | null;
}

/**
 * Pure, deterministic mapper from a per-PDF DocumentCanvasState to Firestore
 * `/projects/{projectId}/canvases/{documentId}` payloads matching `isValidDocumentCanvas()`.
 */
export function buildFirestoreDocumentCanvasPayload(
  userId: string,
  projectId: string,
  canvas: DocumentCanvasState,
  existingCanvas: Record<string, unknown> | undefined,
  defaultShowGridDots: boolean,
  timestampValue: unknown
): DocumentCanvasPayloadPlan {
  const safeDocId = sanitizeId(canvas.documentId, 'doc-item');
  const safeCanvasId = sanitizeId(canvas.canvasId || createDocumentCanvasId(safeDocId), `canvas_${safeDocId}`);
  const safeDriveFileId = sanitizeDriveId(canvas.driveFileId);
  const vp = normalizeCanvasViewport(canvas.viewport);
  const safeShowGridDots =
    typeof canvas.preferences?.showGridDots === 'boolean'
      ? canvas.preferences.showGridDots
      : Boolean(defaultShowGridDots);
  const safeBackgroundTone: 'default' | 'warm' | 'plain' =
    canvas.preferences?.backgroundTone === 'warm' || canvas.preferences?.backgroundTone === 'plain'
      ? canvas.preferences.backgroundTone
      : 'default';

  if (!existingCanvas) {
    const createPayload: Record<string, unknown> = {
      ownerId: userId,
      projectId,
      canvasId: safeCanvasId,
      documentId: safeDocId,
      panX: vp.x,
      panY: vp.y,
      zoomPercent: vp.zoomPercent,
      showGridDots: safeShowGridDots,
      backgroundTone: safeBackgroundTone,
      createdAt: timestampValue,
      updatedAt: timestampValue,
    };
    if (safeDriveFileId) {
      createPayload.driveFileId = safeDriveFileId;
    }
    return {
      createPayload,
      viewportPrefsUpdate: null,
      driveLinkUpdate: null,
    };
  }

  const existingDriveId = sanitizeDriveId(existingCanvas.driveFileId);
  const viewportPrefsChanged =
    Number(existingCanvas.panX ?? 12) !== vp.x ||
    Number(existingCanvas.panY ?? 12) !== vp.y ||
    Number(existingCanvas.zoomPercent ?? 85) !== vp.zoomPercent ||
    Boolean(existingCanvas.showGridDots) !== safeShowGridDots ||
    (existingCanvas.backgroundTone ?? 'default') !== safeBackgroundTone;

  const shouldAttachDriveId = !existingDriveId && Boolean(safeDriveFileId);

  return {
    createPayload: null,
    viewportPrefsUpdate: viewportPrefsChanged
      ? {
          panX: vp.x,
          panY: vp.y,
          zoomPercent: vp.zoomPercent,
          showGridDots: safeShowGridDots,
          backgroundTone: safeBackgroundTone,
          updatedAt: timestampValue,
        }
      : null,
    driveLinkUpdate: shouldAttachDriveId
      ? {
          driveFileId: safeDriveFileId,
          updatedAt: timestampValue,
        }
      : null,
  };
}

export interface DocumentMetadataPayloadPair {
  createPayload: Record<string, unknown>;
  updatePayload: Record<string, unknown>;
  metaChanged: boolean;
  pageChanged: boolean;
  safeCurrentPage: number;
  requiresPageClampFirst: boolean;
}

/**
 * Pure, deterministic mapper from a LegalDocument to Firestore document metadata payloads.
 * Never includes PDF binary data or OAuth tokens, never overwrites an existing original
 * driveFileId, and never marks uploadStatus as 'cloud_saved' without a valid driveFileId.
 */
export function buildFirestoreDocumentMetadataPayload(
  userId: string,
  projectId: string,
  documentItem: LegalDocument,
  existingDoc: Record<string, unknown> | undefined,
  timestampValue: unknown
): DocumentMetadataPayloadPair {
  const safeFilename = (documentItem.filename?.trim() || 'Document.pdf').slice(0, 200);
  const safeIcon = sanitizeDocumentIcon(documentItem.icon);
  const safeTotalPages = clamp(Math.round(documentItem.totalPages || 1), 1, 5000);
  const safeCurrentPage = clamp(
    Math.round(documentItem.currentPage || 1),
    1,
    safeTotalPages
  );
  const safeStoragePath = (documentItem.storagePath ?? '').slice(0, 500);
  const safeDriveFileId = sanitizeDriveId(documentItem.driveFileId);
  const safeDriveFolderId = sanitizeDriveId(documentItem.driveFolderId);
  const safeFileSize =
    typeof documentItem.fileSize === 'number' && documentItem.fileSize > 0
      ? clamp(Math.round(documentItem.fileSize), 0, 104857600)
      : 0;
  const safeMimeType = documentItem.mimeType === 'application/pdf' ? 'application/pdf' : '';
  const safeUploadedAt = sanitizeIsoString(documentItem.uploadedAt);
  const safeLastModifiedAt =
    sanitizeIsoString(documentItem.lastModifiedAt) ||
    sanitizeIsoString(documentItem.editedUpdatedAt) ||
    safeUploadedAt;
  const rawSafeEditedDriveId = sanitizeDriveId(documentItem.editedDriveFileId);
  const safeEditedFilename = (documentItem.editedFilename ?? '').slice(0, 220);
  const safeEditedVersionCount =
    typeof documentItem.editedVersionCount === 'number' && documentItem.editedVersionCount > 0
      ? clamp(Math.round(documentItem.editedVersionCount), 0, 1000)
      : 0;
  const safeEditedUpdatedAt = sanitizeIsoString(documentItem.editedUpdatedAt);

  if (!existingDoc) {
    const cleanEditedDriveId =
      rawSafeEditedDriveId && rawSafeEditedDriveId !== safeDriveFileId ? rawSafeEditedDriveId : '';
    const mergedEditedIds = sanitizeDriveIdList(
      [...(documentItem.editedDriveFileIds ?? []), ...(cleanEditedDriveId ? [cleanEditedDriveId] : [])],
      safeDriveFileId || undefined
    );
    const requestedStatus = sanitizeUploadStatus(documentItem.uploadStatus);
    const resolvedUploadStatus: DocumentUploadStatus = safeDriveFileId
      ? 'cloud_saved'
      : requestedStatus === 'sync_failed'
      ? 'sync_failed'
      : 'local_only';

    const createPayload: Record<string, unknown> = {
      ownerId: userId,
      projectId,
      filename: safeFilename,
      icon: safeIcon,
      storagePath: safeStoragePath,
      totalPages: safeTotalPages,
      currentPage: safeCurrentPage,
      uploadStatus: resolvedUploadStatus,
      createdAt: timestampValue,
      updatedAt: timestampValue,
    };
    if (safeDriveFileId) createPayload.driveFileId = safeDriveFileId;
    if (safeDriveFolderId) createPayload.driveFolderId = safeDriveFolderId;
    if (safeFileSize > 0) createPayload.fileSize = safeFileSize;
    if (safeMimeType) createPayload.mimeType = safeMimeType;
    if (safeUploadedAt) createPayload.uploadedAt = safeUploadedAt;
    if (safeLastModifiedAt) createPayload.lastModifiedAt = safeLastModifiedAt;
    if (cleanEditedDriveId) createPayload.editedDriveFileId = cleanEditedDriveId;
    if (mergedEditedIds.length > 0) createPayload.editedDriveFileIds = mergedEditedIds;
    if (safeEditedFilename) createPayload.editedFilename = safeEditedFilename;
    if (safeEditedVersionCount > 0) createPayload.editedVersionCount = safeEditedVersionCount;
    if (safeEditedUpdatedAt) createPayload.editedUpdatedAt = safeEditedUpdatedAt;

    return {
      createPayload,
      updatePayload: {},
      metaChanged: true,
      pageChanged: false,
      safeCurrentPage,
      requiresPageClampFirst: false,
    };
  }

  // Never overwrite an already-persisted original Drive file ID
  const existingDriveId = sanitizeDriveId(existingDoc.driveFileId);
  const resolvedDriveFileId = existingDriveId || safeDriveFileId;
  const resolvedDriveFolderId =
    safeDriveFolderId || sanitizeDriveId(existingDoc.driveFolderId);
  const resolvedFileSize = clamp(
    Math.round(safeFileSize > 0 ? safeFileSize : Number(existingDoc.fileSize ?? 0)),
    0,
    104857600
  );
  const resolvedMimeType =
    safeMimeType || (existingDoc.mimeType === 'application/pdf' ? 'application/pdf' : '');
  const resolvedUploadedAt = safeUploadedAt || sanitizeIsoString(existingDoc.uploadedAt);
  const resolvedLastModifiedAt =
    safeLastModifiedAt || sanitizeIsoString(existingDoc.lastModifiedAt) || resolvedUploadedAt;

  const existingEditedId = sanitizeDriveId(existingDoc.editedDriveFileId);
  const candidateEditedId =
    rawSafeEditedDriveId && rawSafeEditedDriveId !== resolvedDriveFileId
      ? rawSafeEditedDriveId
      : existingEditedId && existingEditedId !== resolvedDriveFileId
      ? existingEditedId
      : '';
  const existingEditedIds = sanitizeDriveIdList(
    existingDoc.editedDriveFileIds,
    resolvedDriveFileId || undefined
  );
  const resolvedEditedIds = sanitizeDriveIdList(
    [
      ...existingEditedIds,
      ...(documentItem.editedDriveFileIds ?? []),
      ...(candidateEditedId ? [candidateEditedId] : []),
    ],
    resolvedDriveFileId || undefined
  );
  const resolvedEditedFilename =
    safeEditedFilename || String(existingDoc.editedFilename ?? '').slice(0, 220);
  const resolvedEditedVersionCount = clamp(
    Math.round(
      Math.max(
        safeEditedVersionCount,
        Number(existingDoc.editedVersionCount ?? 0),
        resolvedEditedIds.length
      )
    ),
    0,
    1000
  );
  const resolvedEditedUpdatedAt =
    safeEditedUpdatedAt || sanitizeIsoString(existingDoc.editedUpdatedAt);

  const existingUploadStatus = sanitizeUploadStatus(existingDoc.uploadStatus);
  const requestedStatus = sanitizeUploadStatus(documentItem.uploadStatus);
  const resolvedUploadStatus: DocumentUploadStatus = resolvedDriveFileId
    ? 'cloud_saved'
    : requestedStatus === 'sync_failed'
    ? 'sync_failed'
    : requestedStatus === 'local_only'
    ? 'local_only'
    : existingUploadStatus ?? 'local_only';

  const metaChanged =
    existingDoc.filename !== safeFilename ||
    existingDoc.icon !== safeIcon ||
    existingDoc.totalPages !== safeTotalPages ||
    (Boolean(safeStoragePath) && existingDoc.storagePath !== safeStoragePath) ||
    (Boolean(resolvedDriveFileId) && existingDriveId !== resolvedDriveFileId) ||
    (Boolean(resolvedDriveFolderId) &&
      sanitizeDriveId(existingDoc.driveFolderId) !== resolvedDriveFolderId) ||
    (resolvedFileSize > 0 && Number(existingDoc.fileSize ?? 0) !== resolvedFileSize) ||
    (Boolean(resolvedMimeType) && (existingDoc.mimeType ?? '') !== resolvedMimeType) ||
    (Boolean(resolvedUploadedAt) &&
      sanitizeIsoString(existingDoc.uploadedAt) !== resolvedUploadedAt) ||
    (Boolean(resolvedLastModifiedAt) &&
      sanitizeIsoString(existingDoc.lastModifiedAt) !== resolvedLastModifiedAt) ||
    existingUploadStatus !== resolvedUploadStatus ||
    (Boolean(candidateEditedId) && existingEditedId !== candidateEditedId) ||
    (resolvedEditedIds.length > 0 && !arraysEqual(existingEditedIds, resolvedEditedIds)) ||
    (Boolean(resolvedEditedFilename) &&
      String(existingDoc.editedFilename ?? '') !== resolvedEditedFilename) ||
    (resolvedEditedVersionCount > 0 &&
      Number(existingDoc.editedVersionCount ?? 0) !== resolvedEditedVersionCount) ||
    (Boolean(resolvedEditedUpdatedAt) &&
      sanitizeIsoString(existingDoc.editedUpdatedAt) !== resolvedEditedUpdatedAt);

  const existingCurrentPage = Number(existingDoc.currentPage ?? 1);
  const pageChanged = existingCurrentPage !== safeCurrentPage;
  const requiresPageClampFirst = metaChanged && existingCurrentPage > safeTotalPages;

  const updatePayload: Record<string, unknown> = {
    filename: safeFilename,
    icon: safeIcon,
    storagePath: safeStoragePath || String(existingDoc.storagePath ?? ''),
    totalPages: safeTotalPages,
    uploadStatus: resolvedUploadStatus,
    updatedAt: timestampValue,
  };
  if (resolvedDriveFileId) updatePayload.driveFileId = resolvedDriveFileId;
  if (resolvedDriveFolderId) updatePayload.driveFolderId = resolvedDriveFolderId;
  if (resolvedFileSize > 0) updatePayload.fileSize = resolvedFileSize;
  if (resolvedMimeType) updatePayload.mimeType = resolvedMimeType;
  if (resolvedUploadedAt) updatePayload.uploadedAt = resolvedUploadedAt;
  if (resolvedLastModifiedAt) updatePayload.lastModifiedAt = resolvedLastModifiedAt;
  if (candidateEditedId) updatePayload.editedDriveFileId = candidateEditedId;
  if (resolvedEditedIds.length > 0) updatePayload.editedDriveFileIds = resolvedEditedIds;
  if (resolvedEditedFilename) updatePayload.editedFilename = resolvedEditedFilename;
  if (resolvedEditedVersionCount > 0) {
    updatePayload.editedVersionCount = resolvedEditedVersionCount;
  }
  if (resolvedEditedUpdatedAt) updatePayload.editedUpdatedAt = resolvedEditedUpdatedAt;

  return {
    createPayload: {},
    updatePayload,
    metaChanged,
    pageChanged,
    safeCurrentPage,
    requiresPageClampFirst,
  };
}

function buildFallbackDocumentFromMetadata(
  docId: string,
  data: Record<string, unknown>
): LegalDocument {
  const filename =
    typeof data.filename === 'string' && data.filename ? data.filename : 'Document.pdf';
  const totalPages = clamp(Math.round(Number(data.totalPages ?? 1)), 1, 5000);
  const currentPage = clamp(Math.round(Number(data.currentPage ?? 1)), 1, totalPages);
  const icon =
    data.icon === 'description' || data.icon === 'gavel' ? data.icon : 'picture_as_pdf';
  const storagePath = typeof data.storagePath === 'string' ? data.storagePath : undefined;
  const driveFileId = sanitizeDriveId(data.driveFileId) || undefined;
  const driveFolderId = sanitizeDriveId(data.driveFolderId) || undefined;
  const fileSize =
    typeof data.fileSize === 'number' && data.fileSize > 0
      ? clamp(Math.round(data.fileSize), 0, 104857600)
      : undefined;
  const mimeType = data.mimeType === 'application/pdf' ? 'application/pdf' : undefined;
  const uploadedAt = sanitizeIsoString(data.uploadedAt) || undefined;
  const lastModifiedAt = sanitizeIsoString(data.lastModifiedAt) || undefined;
  const rawUploadStatus = sanitizeUploadStatus(data.uploadStatus);
  const uploadStatus: DocumentUploadStatus = driveFileId
    ? 'cloud_saved'
    : rawUploadStatus === 'sync_failed'
    ? 'sync_failed'
    : 'local_only';
  const editedDriveFileId = sanitizeDriveId(data.editedDriveFileId) || undefined;
  const editedDriveFileIds = sanitizeDriveIdList(data.editedDriveFileIds, driveFileId);
  const editedFilename =
    typeof data.editedFilename === 'string' && data.editedFilename
      ? data.editedFilename.slice(0, 220)
      : undefined;
  const editedVersionCount =
    typeof data.editedVersionCount === 'number' && data.editedVersionCount > 0
      ? clamp(Math.round(data.editedVersionCount), 0, 1000)
      : editedDriveFileIds.length > 0
      ? editedDriveFileIds.length
      : undefined;
  const editedUpdatedAt = sanitizeIsoString(data.editedUpdatedAt) || undefined;
  const isLocalPdf = isLocalIndexedDbPath(storagePath);

  return {
    id: docId,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined,
    filename,
    icon,
    storagePath: storagePath || undefined,
    driveFileId,
    driveFolderId,
    fileSize,
    mimeType,
    uploadStatus,
    uploadedAt,
    lastModifiedAt,
    editedDriveFileId,
    editedDriveFileIds: editedDriveFileIds.length > 0 ? editedDriveFileIds : undefined,
    editedFilename,
    editedVersionCount,
    editedUpdatedAt,
    cloudSyncStatus: driveFileId
      ? 'cloud_saved'
      : uploadStatus === 'sync_failed'
      ? 'error'
      : 'local_only',
    totalPages,
    currentPage,
    strokes: [],
    pages: [
      {
        pageNumber: currentPage,
        courtHeader: driveFileId ? 'GOOGLE DRIVE CLOUD DOCUMENT' : 'SYNCED LEGAL AUTHORITY',
        caseTitle: filename.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
        citationLine: driveFileId
          ? 'Saved in your Google Drive · Metadata synced via Firestore'
          : isLocalPdf
          ? 'Local Only on upload device · Not synced across devices'
          : 'Synced document metadata',
        paragraphs: [
          {
            id: `${docId}-p-1`,
            number: '1',
            text: driveFileId
              ? 'This PDF is stored in your Google Drive ("Lawyer Text" folder). Connect Google Drive to download, open it in the PDF reader, and cache it locally on this device.'
              : isLocalPdf
              ? 'This document is Local Only on the browser where it was originally uploaded and is not available in Google Drive. Upload it to Google Drive from that device or re-upload here to access it across devices.'
              : 'Synced document metadata loaded from your private workspace.',
            annotations: [],
          },
        ],
      },
    ],
  };
}

/**
 * User-isolated Cloud Firestore metadata + modular PDF storage repository.
 * Every read, write, and delete is strictly scoped to auth.currentUser.uid.
 */
export class FirebaseWorkspaceRepository implements WorkspaceRepository {
  readonly providerName = 'firebase' as const;
  private readonly local = new DexieWorkspaceRepository({
    defaultSyncStatus: 'pending_sync',
  });
  private readonly inFlightSaveByUser = new Map<string, Promise<void>>();

  getLastMigrationResult(userId: string) {
    return this.local.getLastMigrationResult(userId);
  }

  retryMigration(userId: string) {
    return this.local.retryMigration(userId);
  }

  async loadWorkspace(userId: string): Promise<WorkspaceSnapshot> {
    const localSnapshot = await this.local.loadWorkspace(userId);
    const user = auth?.currentUser;
    if (!db || !user || user.uid !== userId) {
      return localSnapshot;
    }

    const projectId = createUserProjectId(user.uid);
    const projectPath = `projects/${projectId}`;

    try {
      const projectSnap = await getDoc(doc(db, 'projects', projectId));
      if (!projectSnap.exists()) {
        return {
          ...localSnapshot,
          matter: {
            ...localSnapshot.matter,
            id: projectId,
            ownerId: user.uid,
          },
        };
      }

      const projectData = projectSnap.data();
      if (projectData.ownerId !== user.uid) {
        return {
          matter: createEmptyMatter(user.uid),
          settings: localSnapshot.settings,
        };
      }

      const docsQuery = query(
        collection(db, 'projects', projectId, 'documents'),
        where('ownerId', '==', user.uid),
        limit(50)
      );
      const canvasesQuery = query(
        collection(db, 'projects', projectId, 'canvases'),
        where('ownerId', '==', user.uid),
        limit(60)
      );
      const notesQuery = query(
        collection(db, 'projects', projectId, 'notes'),
        where('ownerId', '==', user.uid),
        limit(250)
      );
      const linksQuery = query(
        collection(db, 'projects', projectId, 'links'),
        where('ownerId', '==', user.uid),
        limit(250)
      );

      const [docsSnap, canvasesSnap, notesSnap, linksSnap] = await Promise.all([
        getDocs(docsQuery),
        getDocs(canvasesQuery).catch(() => null),
        getDocs(notesQuery),
        getDocs(linksQuery),
      ]);

      // Reconcile remote Firestore documents with local rich pages/annotations
      const mergedOpenDocs: LegalDocument[] = localSnapshot.matter.documents.map((d) => ({ ...d }));
      const mergedClosedDocs: LegalDocument[] = (localSnapshot.matter.closedDocuments ?? []).map(
        (d) => ({ ...d })
      );

      const mergeRemoteDriveMetadata = (
        target: LegalDocument,
        data: Record<string, unknown>
      ) => {
        if (typeof data.filename === 'string' && data.filename) {
          target.filename = data.filename;
        }
        if (typeof data.storagePath === 'string' && data.storagePath && !target.storagePath) {
          target.storagePath = data.storagePath;
        }
        const remoteDriveId = sanitizeDriveId(data.driveFileId);
        if (remoteDriveId) {
          target.driveFileId = remoteDriveId;
          target.uploadStatus = 'cloud_saved';
          target.cloudSyncStatus = 'cloud_saved';
        } else {
          const remoteUploadStatus = sanitizeUploadStatus(data.uploadStatus);
          if (remoteUploadStatus && !target.driveFileId) {
            target.uploadStatus = remoteUploadStatus;
            if (remoteUploadStatus === 'sync_failed') {
              target.cloudSyncStatus = 'error';
            }
          }
        }
        const remoteFolderId = sanitizeDriveId(data.driveFolderId);
        if (remoteFolderId) {
          target.driveFolderId = remoteFolderId;
        }
        if (typeof data.fileSize === 'number' && data.fileSize > 0) {
          target.fileSize = Math.round(data.fileSize);
        }
        if (data.mimeType === 'application/pdf') {
          target.mimeType = 'application/pdf';
        }
        const remoteUploadedAt = sanitizeIsoString(data.uploadedAt);
        if (remoteUploadedAt) {
          target.uploadedAt = remoteUploadedAt;
        }
        const remoteLastModifiedAt = sanitizeIsoString(data.lastModifiedAt);
        if (remoteLastModifiedAt) {
          target.lastModifiedAt = remoteLastModifiedAt;
        }
        const remoteEditedId = sanitizeDriveId(data.editedDriveFileId);
        if (remoteEditedId && remoteEditedId !== target.driveFileId) {
          target.editedDriveFileId = remoteEditedId;
        }
        const remoteEditedIds = sanitizeDriveIdList(
          [...(target.editedDriveFileIds ?? []), ...(Array.isArray(data.editedDriveFileIds) ? data.editedDriveFileIds : []), ...(remoteEditedId ? [remoteEditedId] : [])],
          target.driveFileId
        );
        if (remoteEditedIds.length > 0) {
          target.editedDriveFileIds = remoteEditedIds;
        }
        if (typeof data.editedFilename === 'string' && data.editedFilename) {
          target.editedFilename = data.editedFilename.slice(0, 220);
        }
        if (typeof data.editedVersionCount === 'number' && data.editedVersionCount > 0) {
          target.editedVersionCount = Math.round(data.editedVersionCount);
        }
        const remoteEditedAt = sanitizeIsoString(data.editedUpdatedAt);
        if (remoteEditedAt) {
          target.editedUpdatedAt = remoteEditedAt;
        }
      };

      for (const remoteDoc of docsSnap.docs) {
        const data = remoteDoc.data();
        const remoteId = remoteDoc.id;
        const openIdx = mergedOpenDocs.findIndex((d) => d.id === remoteId);
        const closedIdx = mergedClosedDocs.findIndex((d) => d.id === remoteId);

        if (openIdx !== -1) {
          mergeRemoteDriveMetadata(mergedOpenDocs[openIdx], data);
          continue;
        }
        if (closedIdx !== -1) {
          mergeRemoteDriveMetadata(mergedClosedDocs[closedIdx], data);
          continue;
        }

        // Document exists in user's Firestore (e.g. uploaded earlier on this or another device)
        mergedOpenDocs.push(buildFallbackDocumentFromMetadata(remoteId, data));
      }

      const resolvedSettings = {
        autoSave: Boolean(projectData.autoSave ?? localSnapshot.settings.autoSave),
        showGridDots: Boolean(projectData.showGridDots ?? localSnapshot.settings.showGridDots),
        defaultHighlightColor:
          projectData.defaultHighlightColor ?? localSnapshot.settings.defaultHighlightColor,
      };

      // Map locally known cardId/linkId -> documentId to preserve per-PDF ownership if remote notes predate documentId
      const localCardById = new Map<string, CanvasCard>();
      const localCardDocMap = new Map<string, string>();
      const localLinkDocMap = new Map<string, string>();
      for (const [docId, canvas] of Object.entries(localSnapshot.matter.canvasesByDocId ?? {})) {
        for (const c of canvas?.cards ?? []) {
          localCardById.set(c.id, c);
          localCardDocMap.set(c.id, docId);
        }
        for (const l of canvas?.links ?? []) {
          localLinkDocMap.set(l.id, docId);
        }
      }

      const remoteCards: CanvasCard[] = notesSnap.docs.map((d) => {
        const data = d.data();
        const remoteDocId =
          typeof data.documentId === 'string' && data.documentId
            ? sanitizeId(data.documentId, '')
            : '';
        const sourceDocId =
          typeof data.sourceDocumentId === 'string' && data.sourceDocumentId
            ? sanitizeId(data.sourceDocumentId, '')
            : '';
        const resolvedOwnerDocId = remoteDocId || sourceDocId || localCardDocMap.get(d.id) || undefined;
        const baseRemoteCard: CanvasCard = {
          id: d.id,
          documentId: resolvedOwnerDocId,
          type: sanitizeCardType(data.cardType),
          x: Number(data.posX ?? 24),
          y: Number(data.posY ?? 24),
          width: Number(data.width ?? 288),
          badgeText: data.badgeText || undefined,
          badgeTone: sanitizeBadgeTone(data.badgeTone),
          categoryLabel: data.categoryLabel || undefined,
          title: data.title || undefined,
          body: data.body || undefined,
          bullets:
            Array.isArray(data.bullets) && data.bullets.length > 0 ? data.bullets : undefined,
          footerMeta: data.footerMeta || undefined,
          highlightedBorder: Boolean(data.highlightedBorder),
          jumpTarget:
            data.sourceDocumentId && data.sourcePageNumber
              ? {
                  docId: data.sourceDocumentId,
                  pageNumber: Number(data.sourcePageNumber),
                  paragraphId: data.sourceParagraphId || '',
                  label: `Jump to p. ${data.sourcePageNumber}`,
                }
              : undefined,
        };
        return mergeLocalResearchNoteMetadata(baseRemoteCard, localCardById.get(d.id));
      });

      const remoteLinks: CanvasLink[] = linksSnap.docs.map((d) => {
        const data = d.data();
        const remoteDocId =
          typeof data.documentId === 'string' && data.documentId
            ? sanitizeId(data.documentId, '')
            : '';
        return {
          id: d.id,
          documentId: remoteDocId || localLinkDocMap.get(d.id) || undefined,
          fromCardId: data.fromCardId,
          toCardId: data.toCardId,
          color: data.color === 'blue' ? 'blue' : 'neutral',
          dashed: Boolean(data.dashed),
        };
      });

      // Build per-PDF canvases from local + remote canvas metadata + remote cards/links
      const mergedCanvasesByDocId: Record<string, DocumentCanvasState> = {};

      // Start with local viewport/preferences metadata.
      // Always preserve local-only `image_clip` cards (and links referencing them) because
      // image clips are persisted strictly in local Dexie (`canvasCards` + `clipBlobs`) and
      // intentionally never synced to Firestore.
      for (const [docId, localCanvas] of Object.entries(localSnapshot.matter.canvasesByDocId ?? {})) {
        if (!localCanvas) continue;
        const localOnlyImageClips = localCanvas.cards.filter((c) => c.type === 'image_clip');
        const localOnlyImageClipIds = new Set(localOnlyImageClips.map((c) => c.id));
        const localOnlyClipLinks = localCanvas.links.filter(
          (l) => localOnlyImageClipIds.has(l.fromCardId) || localOnlyImageClipIds.has(l.toCardId)
        );
        mergedCanvasesByDocId[docId] = {
          ...localCanvas,
          cards: remoteCards.length > 0 ? [...localOnlyImageClips] : localCanvas.cards,
          links:
            remoteLinks.length > 0 || remoteCards.length > 0
              ? [...localOnlyClipLinks]
              : localCanvas.links,
        };
      }

      // Apply remote canvas viewport/preferences/driveFileId metadata
      if (canvasesSnap) {
        for (const cDoc of canvasesSnap.docs) {
          const data = cDoc.data();
          const docId = sanitizeId(String(data.documentId || cDoc.id), cDoc.id);
          const base =
            mergedCanvasesByDocId[docId] ??
            createEmptyDocumentCanvas(docId, {
              showGridDots: resolvedSettings.showGridDots,
            });
          mergedCanvasesByDocId[docId] = {
            ...base,
            canvasId:
              typeof data.canvasId === 'string' && data.canvasId
                ? data.canvasId
                : createDocumentCanvasId(docId),
            documentId: docId,
            driveFileId: sanitizeDriveId(data.driveFileId) || base.driveFileId,
            viewport: normalizeCanvasViewport({
              x: typeof data.panX === 'number' ? data.panX : base.viewport.x,
              y: typeof data.panY === 'number' ? data.panY : base.viewport.y,
              zoomPercent:
                typeof data.zoomPercent === 'number' ? data.zoomPercent : base.viewport.zoomPercent,
            }),
            preferences: {
              showGridDots:
                typeof data.showGridDots === 'boolean'
                  ? data.showGridDots
                  : base.preferences?.showGridDots ?? resolvedSettings.showGridDots,
              backgroundTone:
                data.backgroundTone === 'warm' || data.backgroundTone === 'plain'
                  ? data.backgroundTone
                  : base.preferences?.backgroundTone ?? 'default',
            },
          };
        }
      }

      // Assign document-scoped remote cards and collect any legacy unowned remote cards
      const legacyRemoteCards: CanvasCard[] = [];
      const cardOwnerMap = new Map<string, string>();
      for (const card of remoteCards) {
        if (card.documentId) {
          if (!mergedCanvasesByDocId[card.documentId]) {
            mergedCanvasesByDocId[card.documentId] = createEmptyDocumentCanvas(card.documentId, {
              showGridDots: resolvedSettings.showGridDots,
            });
          }
          mergedCanvasesByDocId[card.documentId].cards.push(card);
          cardOwnerMap.set(card.id, card.documentId);
        } else {
          legacyRemoteCards.push(card);
        }
      }

      const legacyRemoteLinks: CanvasLink[] = [];
      for (const link of remoteLinks) {
        const inferredDocId =
          link.documentId ||
          (cardOwnerMap.get(link.fromCardId) &&
          cardOwnerMap.get(link.fromCardId) === cardOwnerMap.get(link.toCardId)
            ? cardOwnerMap.get(link.fromCardId)
            : undefined);
        if (inferredDocId) {
          if (!mergedCanvasesByDocId[inferredDocId]) {
            mergedCanvasesByDocId[inferredDocId] = createEmptyDocumentCanvas(inferredDocId, {
              showGridDots: resolvedSettings.showGridDots,
            });
          }
          mergedCanvasesByDocId[inferredDocId].links.push({
            ...link,
            documentId: inferredDocId,
          });
        } else {
          legacyRemoteLinks.push(link);
        }
      }

      const resolvedActiveDocId =
        typeof projectData.activeDocId === 'string' &&
        mergedOpenDocs.some((d) => d.id === projectData.activeDocId)
          ? projectData.activeDocId
          : mergedOpenDocs[0]?.id ?? '';

      const reconstructedMatter: MatterWorkspace = {
        ...localSnapshot.matter,
        id: projectId,
        ownerId: user.uid,
        title:
          typeof projectData.title === 'string'
            ? projectData.title
            : localSnapshot.matter.title,
        court:
          typeof projectData.court === 'string'
            ? projectData.court
            : localSnapshot.matter.court,
        activeDocId: resolvedActiveDocId,
        documents: mergedOpenDocs,
        closedDocuments: mergedClosedDocs,
        cards: legacyRemoteCards.length > 0 ? legacyRemoteCards : [],
        links: legacyRemoteLinks.length > 0 ? legacyRemoteLinks : [],
        canvasesByDocId: mergedCanvasesByDocId,
        legacySharedCanvas:
          legacyRemoteCards.length > 0 || legacyRemoteLinks.length > 0
            ? { cards: legacyRemoteCards, links: legacyRemoteLinks }
            : localSnapshot.matter.legacySharedCanvas,
      };

      return {
        matter: migrateLegacySharedCanvas(reconstructedMatter, resolvedSettings.showGridDots),
        settings: resolvedSettings,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, projectPath);
    }
  }

  async saveWorkspace(userId: string, snapshot: WorkspaceSnapshot): Promise<void> {
    await this.local.saveWorkspace(userId, snapshot);

    const user = auth?.currentUser;
    if (!db || !user || user.uid !== userId) {
      return;
    }

    // If browser is offline, keep local Dexie save + pending_sync outbox without throwing network errors
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    // Serialize saves per authenticated user so concurrent saves never race on
    // !existingProject.exists() -> duplicate setDoc() (which hits allow update with new createdAt).
    const previousSave = this.inFlightSaveByUser.get(user.uid) ?? Promise.resolve();
    const runSerialized = previousSave
      .catch(() => {})
      .then(() => this.saveWorkspaceSerialized(user.uid, snapshot));

    this.inFlightSaveByUser.set(user.uid, runSerialized);
    try {
      await runSerialized;
    } finally {
      if (this.inFlightSaveByUser.get(user.uid) === runSerialized) {
        this.inFlightSaveByUser.delete(user.uid);
      }
    }
  }

  private async saveWorkspaceSerialized(
    uid: string,
    snapshot: WorkspaceSnapshot
  ): Promise<void> {
    const user = auth?.currentUser;
    if (!db || !user || user.uid !== uid) {
      return;
    }

    const projectId = createUserProjectId(user.uid);
    const projectRef = doc(db, 'projects', projectId);
    const projectPath = `projects/${projectId}`;
    const configSummary = getFirebaseConfigSummary();

    let currentOp: OperationType = OperationType.GET;
    let currentPath: string = projectPath;

    try {
      currentOp = OperationType.GET;
      currentPath = projectPath;
      const existingProject = await getDoc(projectRef);

      if (!existingProject.exists()) {
        const projectPayload = buildFirestoreProjectCreatePayload(
          user.uid,
          snapshot,
          serverTimestamp()
        );
        // Log sanitized project payload immediately before setDoc (no tokens, credentials, or emails)
        console.info(
          '[LawyerText][Firestore] Creating project document:',
          JSON.stringify({
            firebaseProjectId: configSummary.projectId,
            databaseId: configSummary.databaseId,
            path: projectPath,
            payload: {
              ...projectPayload,
              createdAt: '[serverTimestamp]',
              updatedAt: '[serverTimestamp]',
            },
          })
        );
        currentOp = OperationType.CREATE;
        currentPath = projectPath;
        await setDoc(projectRef, projectPayload);
      } else {
        const prev = existingProject.data();
        const updates = buildFirestoreProjectUpdatePayloads(
          prev,
          snapshot,
          serverTimestamp()
        );
        currentOp = OperationType.UPDATE;
        currentPath = projectPath;
        if (updates.titleCourtUpdate) {
          await updateDoc(projectRef, updates.titleCourtUpdate);
        }
        if (updates.activeDocUpdate) {
          await updateDoc(projectRef, updates.activeDocUpdate);
        }
        if (updates.preferencesUpdate) {
          await updateDoc(projectRef, updates.preferencesUpdate);
        }
      }

      // Sync user's documents, per-PDF canvases, notes, and connector links using owner-filtered queries
      currentOp = OperationType.LIST;
      currentPath = `${projectPath}/documents`;
      const existingDocsSnap = await getDocs(
        query(
          collection(db, 'projects', projectId, 'documents'),
          where('ownerId', '==', user.uid),
          limit(50)
        )
      );

      currentPath = `${projectPath}/notes`;
      const existingNotesSnap = await getDocs(
        query(
          collection(db, 'projects', projectId, 'notes'),
          where('ownerId', '==', user.uid),
          limit(250)
        )
      );

      currentPath = `${projectPath}/links`;
      const existingLinksSnap = await getDocs(
        query(
          collection(db, 'projects', projectId, 'links'),
          where('ownerId', '==', user.uid),
          limit(250)
        )
      );

      const existingCanvasesSnap = await getDocs(
        query(
          collection(db, 'projects', projectId, 'canvases'),
          where('ownerId', '==', user.uid),
          limit(60)
        )
      ).catch(() => null);

      const existingDocsMap = new Map(existingDocsSnap.docs.map((d) => [d.id, d.data()]));
      const existingNotesMap = new Map(existingNotesSnap.docs.map((d) => [d.id, d.data()]));
      const existingLinksMap = new Map(existingLinksSnap.docs.map((d) => [d.id, d.data()]));
      const existingCanvasesMap = new Map(
        (existingCanvasesSnap?.docs ?? []).map((d) => [d.id, d.data()])
      );

      // Collect ALL retained cards and links across EVERY PDF's independent canvas
      // so switching or closing tabs never deletes another PDF's notes or links.
      const normalizedMatter = migrateLegacySharedCanvas(
        snapshot.matter,
        snapshot.settings.showGridDots
      );
      const { cards: allRetainedCards, links: allRetainedLinks } =
        getAllRetainedCanvasCardsAndLinks(normalizedMatter);
      const { cards: firestoreSafeCards, links: firestoreSafeLinks } =
        filterCardsAndLinksForFirestore(allRetainedCards, allRetainedLinks);
      const boundedCards = firestoreSafeCards.slice(0, 250);
      const boundedLinks = firestoreSafeLinks.slice(0, 250);

      // Phase A: Delete removed links first (before removing any notes they reference)
      const activeCardIds = new Set(boundedCards.map((c) => sanitizeId(c.id, 'note-item')));
      const activeLinkIds = new Set(boundedLinks.map((l) => sanitizeId(l.id, 'link-item')));

      const cleanupBatch = writeBatch(db);
      let cleanupWrites = 0;

      for (const [existingLinkId] of existingLinksMap) {
        if (!activeLinkIds.has(existingLinkId)) {
          cleanupBatch.delete(doc(db, 'projects', projectId, 'links', existingLinkId));
          cleanupWrites++;
        }
      }
      if (cleanupWrites > 0) {
        currentOp = OperationType.DELETE;
        currentPath = `${projectPath}/links`;
        await cleanupBatch.commit();
      }

      // Phase B: Sync documents and notes in dedicated batches for clear per-collection error paths
      const docsBatch = writeBatch(db);
      let docWrites = 0;
      const notesBatch = writeBatch(db);
      let noteWrites = 0;
      const secondaryUpdates: Array<{ path: string; run: () => Promise<void> }> = [];

      const allTrackedDocs = [
        ...normalizedMatter.documents,
        ...(normalizedMatter.closedDocuments ?? []),
      ].slice(0, 40);

      for (const documentItem of allTrackedDocs) {
        const docId = sanitizeId(documentItem.id, 'doc-item');
        const docRef = doc(db, 'projects', projectId, 'documents', docId);
        const docPath = `${projectPath}/documents/${docId}`;
        const existingDoc = existingDocsMap.get(docId);
        const mapped = buildFirestoreDocumentMetadataPayload(
          user.uid,
          projectId,
          documentItem,
          existingDoc,
          serverTimestamp()
        );

        if (!existingDoc) {
          docsBatch.set(docRef, mapped.createPayload);
          docWrites++;
        } else if (mapped.requiresPageClampFirst) {
          // Clamp currentPage BEFORE shrinking totalPages so firestore.rules (currentPage <= totalPages) passes
          docsBatch.update(docRef, {
            currentPage: mapped.safeCurrentPage,
            updatedAt: serverTimestamp(),
          });
          docWrites++;
          secondaryUpdates.push({
            path: docPath,
            run: () =>
              updateDoc(docRef, {
                ...mapped.updatePayload,
                updatedAt: serverTimestamp(),
              }),
          });
        } else if (mapped.metaChanged) {
          docsBatch.update(docRef, mapped.updatePayload);
          docWrites++;
          if (mapped.pageChanged) {
            secondaryUpdates.push({
              path: docPath,
              run: () =>
                updateDoc(docRef, {
                  currentPage: mapped.safeCurrentPage,
                  updatedAt: serverTimestamp(),
                }),
            });
          }
        } else if (mapped.pageChanged) {
          docsBatch.update(docRef, {
            currentPage: mapped.safeCurrentPage,
            updatedAt: serverTimestamp(),
          });
          docWrites++;
        }
      }

      for (const card of boundedCards) {
        const noteId = sanitizeId(card.id, 'note-item');
        const noteRef = doc(db, 'projects', projectId, 'notes', noteId);
        const notePath = `${projectPath}/notes/${noteId}`;
        const existingNote = existingNotesMap.get(noteId);
        const safeBullets = (card.bullets ?? [])
          .slice(0, 25)
          .map((b) => String(b).slice(0, 500));
        const nextPosX = clamp(Number.isFinite(card.x) ? card.x : 24, -10000, 10000);
        const nextPosY = clamp(Number.isFinite(card.y) ? card.y : 24, -10000, 10000);
        const nextWidth = clamp(Number.isFinite(card.width) ? card.width : 288, 160, 800);
        const nextBadgeText = (card.badgeText ?? '').slice(0, 120);
        const nextCategoryLabel = (card.categoryLabel ?? '').slice(0, 80);
        const nextTitle = (card.title ?? '').slice(0, 200);
        const nextBody = (card.body ?? '').slice(0, 4000);
        const nextFooterMeta = (card.footerMeta ?? '').slice(0, 160);
        const nextHighlightedBorder = Boolean(card.highlightedBorder);
        const nextDocumentId = card.documentId ? sanitizeId(card.documentId, '') : '';

        const safeCardType = sanitizeCardType(card.type);
        const safeBadgeTone = sanitizeBadgeTone(card.badgeTone);

        if (!existingNote) {
          const createNotePayload: Record<string, unknown> = {
            ownerId: user.uid,
            projectId,
            cardType: safeCardType,
            posX: nextPosX,
            posY: nextPosY,
            width: nextWidth,
            badgeText: nextBadgeText,
            badgeTone: safeBadgeTone,
            categoryLabel: nextCategoryLabel,
            title: nextTitle,
            body: nextBody,
            bullets: safeBullets,
            footerMeta: nextFooterMeta,
            sourceDocumentId: card.jumpTarget?.docId
              ? sanitizeId(card.jumpTarget.docId, '')
              : '',
            sourcePageNumber: clamp(Math.round(card.jumpTarget?.pageNumber ?? 0), 0, 5000),
            sourceParagraphId: card.jumpTarget?.paragraphId
              ? sanitizeId(card.jumpTarget.paragraphId, '')
              : '',
            highlightedBorder: nextHighlightedBorder,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (nextDocumentId) {
            createNotePayload.documentId = nextDocumentId;
          }
          notesBatch.set(noteRef, createNotePayload);
          noteWrites++;
        } else {
          const geometryChanged =
            existingNote.posX !== nextPosX ||
            existingNote.posY !== nextPosY ||
            existingNote.width !== nextWidth;

          const contentChanged =
            (existingNote.badgeText ?? '') !== nextBadgeText ||
            existingNote.badgeTone !== safeBadgeTone ||
            (existingNote.categoryLabel ?? '') !== nextCategoryLabel ||
            (existingNote.title ?? '') !== nextTitle ||
            (existingNote.body ?? '') !== nextBody ||
            !arraysEqual(existingNote.bullets ?? [], safeBullets) ||
            (existingNote.footerMeta ?? '') !== nextFooterMeta ||
            Boolean(existingNote.highlightedBorder) !== nextHighlightedBorder;

          const existingNoteDocId =
            typeof existingNote.documentId === 'string' ? existingNote.documentId : '';
          const shouldMigrateNoteDocId = !existingNoteDocId && Boolean(nextDocumentId);

          if (geometryChanged) {
            notesBatch.update(noteRef, {
              posX: nextPosX,
              posY: nextPosY,
              width: nextWidth,
              updatedAt: serverTimestamp(),
            });
            noteWrites++;
          }

          if (contentChanged) {
            const contentPayload = {
              badgeText: nextBadgeText,
              badgeTone: safeBadgeTone,
              categoryLabel: nextCategoryLabel,
              title: nextTitle,
              body: nextBody,
              bullets: safeBullets,
              footerMeta: nextFooterMeta,
              highlightedBorder: nextHighlightedBorder,
              updatedAt: serverTimestamp(),
            };
            if (geometryChanged) {
              // Matches firestore.rules distinct action branches cleanly
              secondaryUpdates.push({
                path: notePath,
                run: () => updateDoc(noteRef, contentPayload),
              });
            } else {
              notesBatch.update(noteRef, contentPayload);
              noteWrites++;
            }
          }

          if (shouldMigrateNoteDocId) {
            const migrationPayload = {
              documentId: nextDocumentId,
              updatedAt: serverTimestamp(),
            };
            if (geometryChanged || contentChanged) {
              secondaryUpdates.push({
                path: notePath,
                run: () => updateDoc(noteRef, migrationPayload),
              });
            } else {
              notesBatch.update(noteRef, migrationPayload);
              noteWrites++;
            }
          }
        }
      }

      // Delete note cards that were explicitly removed by the user (across all retained canvases)
      for (const [existingNoteId] of existingNotesMap) {
        if (!activeCardIds.has(existingNoteId)) {
          notesBatch.delete(doc(db, 'projects', projectId, 'notes', existingNoteId));
          noteWrites++;
        }
      }

      if (docWrites > 0) {
        currentOp = OperationType.WRITE;
        currentPath = `${projectPath}/documents`;
        await docsBatch.commit();
      }

      if (noteWrites > 0) {
        currentOp = OperationType.WRITE;
        currentPath = `${projectPath}/notes`;
        await notesBatch.commit();
      }

      for (const item of secondaryUpdates) {
        currentOp = OperationType.UPDATE;
        currentPath = item.path;
        await item.run();
      }

      // Phase C: Sync connector links AFTER notes exist (satisfies firestore.rules referential integrity)
      const linkBatch = writeBatch(db);
      let linkWrites = 0;
      const linkSecondaryUpdates: Array<{ path: string; run: () => Promise<void> }> = [];

      for (const link of boundedLinks) {
        const linkId = sanitizeId(link.id, 'link-item');
        const fromId = sanitizeId(link.fromCardId, '');
        const toId = sanitizeId(link.toCardId, '');
        if (!fromId || !toId || fromId === toId) continue;
        if (!activeCardIds.has(fromId) || !activeCardIds.has(toId)) continue;

        const linkRef = doc(db, 'projects', projectId, 'links', linkId);
        const linkPath = `${projectPath}/links/${linkId}`;
        const existingLink = existingLinksMap.get(linkId);
        const nextColor = link.color === 'blue' ? 'blue' : 'neutral';
        const nextDashed = Boolean(link.dashed);
        const nextDocumentId = link.documentId ? sanitizeId(link.documentId, '') : '';

        if (!existingLink) {
          const createLinkPayload: Record<string, unknown> = {
            ownerId: user.uid,
            projectId,
            fromCardId: fromId,
            toCardId: toId,
            color: nextColor,
            dashed: nextDashed,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (nextDocumentId) {
            createLinkPayload.documentId = nextDocumentId;
          }
          linkBatch.set(linkRef, createLinkPayload);
          linkWrites++;
        } else {
          const styleChanged =
            existingLink.color !== nextColor || Boolean(existingLink.dashed) !== nextDashed;
          const existingLinkDocId =
            typeof existingLink.documentId === 'string' ? existingLink.documentId : '';
          const shouldMigrateLinkDocId = !existingLinkDocId && Boolean(nextDocumentId);

          if (styleChanged) {
            linkBatch.update(linkRef, {
              color: nextColor,
              dashed: nextDashed,
              updatedAt: serverTimestamp(),
            });
            linkWrites++;
          }
          if (shouldMigrateLinkDocId) {
            const migrationPayload = {
              documentId: nextDocumentId,
              updatedAt: serverTimestamp(),
            };
            if (styleChanged) {
              linkSecondaryUpdates.push({
                path: linkPath,
                run: () => updateDoc(linkRef, migrationPayload),
              });
            } else {
              linkBatch.update(linkRef, migrationPayload);
              linkWrites++;
            }
          }
        }
      }

      if (linkWrites > 0) {
        currentOp = OperationType.WRITE;
        currentPath = `${projectPath}/links`;
        await linkBatch.commit();
      }

      for (const item of linkSecondaryUpdates) {
        currentOp = OperationType.UPDATE;
        currentPath = item.path;
        await item.run();
      }

      // Phase D: Sync per-PDF independent canvas metadata (/projects/{projectId}/canvases/{docId})
      if (existingCanvasesSnap) {
        const canvasEntries = Object.entries(normalizedMatter.canvasesByDocId ?? {}).slice(0, 60);
        const activeCanvasDocIds = new Set<string>();
        const canvasBatch = writeBatch(db);
        let canvasWrites = 0;
        const canvasSecondaryUpdates: Array<{ path: string; run: () => Promise<void> }> = [];

        for (const [rawDocId, canvas] of canvasEntries) {
          if (!canvas) continue;
          const safeDocId = sanitizeId(rawDocId, '');
          if (!safeDocId) continue;
          activeCanvasDocIds.add(safeDocId);

          const canvasRef = doc(db, 'projects', projectId, 'canvases', safeDocId);
          const canvasPath = `${projectPath}/canvases/${safeDocId}`;
          const existingCanvas = existingCanvasesMap.get(safeDocId);
          const plan = buildFirestoreDocumentCanvasPayload(
            user.uid,
            projectId,
            canvas,
            existingCanvas,
            snapshot.settings.showGridDots,
            serverTimestamp()
          );

          if (plan.createPayload) {
            canvasBatch.set(canvasRef, plan.createPayload);
            canvasWrites++;
          } else {
            if (plan.viewportPrefsUpdate) {
              canvasBatch.update(canvasRef, plan.viewportPrefsUpdate);
              canvasWrites++;
            }
            if (plan.driveLinkUpdate) {
              if (plan.viewportPrefsUpdate) {
                canvasSecondaryUpdates.push({
                  path: canvasPath,
                  run: () => updateDoc(canvasRef, plan.driveLinkUpdate!),
                });
              } else {
                canvasBatch.update(canvasRef, plan.driveLinkUpdate);
                canvasWrites++;
              }
            }
          }
        }

        for (const [existingCanvasDocId] of existingCanvasesMap) {
          if (!activeCanvasDocIds.has(existingCanvasDocId)) {
            canvasBatch.delete(doc(db, 'projects', projectId, 'canvases', existingCanvasDocId));
            canvasWrites++;
          }
        }

        if (canvasWrites > 0) {
          currentOp = OperationType.WRITE;
          currentPath = `${projectPath}/canvases`;
          await canvasBatch.commit();
        }

        for (const item of canvasSecondaryUpdates) {
          currentOp = OperationType.UPDATE;
          currentPath = item.path;
          await item.run();
        }
      }

      await this.local.markAllOutboxSynced(uid).catch(() => {});
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      await this.local.markAllOutboxFailed(uid, errMsg).catch(() => {});
      handleFirestoreError(error, currentOp, currentPath);
    }
  }

  /**
   * Permanently deletes a document owned by the authenticated user:
   * 1. Verifies ownership against auth.currentUser.uid.
   * 2. Deletes the PDF binary from the active storage provider (IndexedDB on Spark plan).
   * 3. Deletes Firestore document metadata and any owned annotations for that document.
   * 4. ONLY deletes the PDF's Research Canvas (canvases/{docId}, notes, links) when
   *    `options.deleteCanvas === true` — never silently deletes canvas data.
   */
  async deleteDocumentPermanently(
    userId: string,
    projectId: string,
    documentItem: LegalDocument,
    options?: DeleteDocumentOptions
  ): Promise<void> {
    const user = auth?.currentUser;
    if (!user || user.uid !== userId) {
      throw new Error('Authentication required to permanently delete documents.');
    }
    if (documentItem.ownerId && documentItem.ownerId !== user.uid) {
      throw new Error('Access denied: you can only delete your own documents.');
    }

    // 1. Delete PDF binary & any saved edit sessions/edited versions from local IndexedDB
    if (documentItem.storagePath) {
      await pdfStorageProvider.deletePdf(user.uid, documentItem.storagePath);
    }
    await pdfEditStorage.deleteDocumentEdits(user.uid, documentItem.id).catch(() => {});

    // 2. Delete Firestore metadata & associated owned annotations
    if (!db) return;

    const resolvedProjectId = sanitizeId(projectId, createUserProjectId(user.uid));
    const safeDocId = sanitizeId(documentItem.id, '');
    if (!safeDocId) return;

    const docPath = `projects/${resolvedProjectId}/documents/${safeDocId}`;
    try {
      const docRef = doc(db, 'projects', resolvedProjectId, 'documents', safeDocId);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const data = snap.data();
        if (data.ownerId !== user.uid) {
          throw new Error('Access denied: document belongs to another user.');
        }

        // Remove any Firestore annotations tied to this document
        const annQuery = query(
          collection(db, 'projects', resolvedProjectId, 'annotations'),
          where('ownerId', '==', user.uid),
          where('documentId', '==', safeDocId),
          limit(100)
        );
        const annSnap = await getDocs(annQuery);
        for (const annDoc of annSnap.docs) {
          await deleteDoc(annDoc.ref);
        }

        await deleteDoc(docRef);
      }

      // 3. Only delete per-PDF canvas data when explicitly confirmed by the user
      if (options?.deleteCanvas) {
        const docLinksQuery = query(
          collection(db, 'projects', resolvedProjectId, 'links'),
          where('ownerId', '==', user.uid),
          where('documentId', '==', safeDocId),
          limit(250)
        );
        const docLinksSnap = await getDocs(docLinksQuery).catch(() => null);
        if (docLinksSnap) {
          for (const linkDoc of docLinksSnap.docs) {
            await deleteDoc(linkDoc.ref);
          }
        }

        const docNotesQuery = query(
          collection(db, 'projects', resolvedProjectId, 'notes'),
          where('ownerId', '==', user.uid),
          where('documentId', '==', safeDocId),
          limit(250)
        );
        const docNotesSnap = await getDocs(docNotesQuery).catch(() => null);
        if (docNotesSnap) {
          for (const noteDoc of docNotesSnap.docs) {
            await deleteDoc(noteDoc.ref);
          }
        }

        const canvasRef = doc(db, 'projects', resolvedProjectId, 'canvases', safeDocId);
        const canvasSnap = await getDoc(canvasRef).catch(() => null);
        if (canvasSnap?.exists() && canvasSnap.data().ownerId === user.uid) {
          await deleteDoc(canvasRef);
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  }

  async resetWorkspace(userId: string): Promise<WorkspaceSnapshot> {
    return this.local.resetWorkspace(userId);
  }
}

export function createWorkspaceRepository(): WorkspaceRepository {
  const config = getFirebaseConfigSummary();
  return config.isConfigured
    ? new FirebaseWorkspaceRepository()
    : new DexieWorkspaceRepository({ defaultSyncStatus: 'local_only' });
}
