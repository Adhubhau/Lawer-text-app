import { createEmptyMatter, DEFAULT_SETTINGS } from '../../data/initialWorkspace';
import { PdfEditSessionState } from '../../types/pdfEditor';
import {
  DocumentCanvasState,
  LegalDocument,
  MatterWorkspace,
  WorkspaceSettings,
} from '../../types/workspace';
import { WorkspaceSnapshot } from '../repository/workspaceRepository';
import {
  createDocumentCanvasId,
  migrateLegacySharedCanvas,
  normalizeCanvasViewport,
} from '../workspace/documentCanvasUtils';
import {
  DbCanvasCardRecord,
  DbCanvasLinkRecord,
  DbCanvasRecord,
  DbDocumentRecord,
  DbEditedPdfBlobRecord,
  DbMigrationMetadataRecord,
  DbPdfAnnotationRecord,
  DbPdfBlobRecord,
  DbPdfEditSessionRecord,
  DbPdfStrokeRecord,
  DbProjectRecord,
  getLawyerTextDb,
  isIndexedDbAvailable,
  LawyerTextDatabase,
  MigrationVerifiedCounts,
  SyncStatus,
} from './lawyerTextDb';

export const MIGRATION_VERSION = 1;
const LEGACY_LOCALSTORAGE_PREFIX = 'lawyer_text_workspace_v3_';
const LEGACY_PDF_VAULT_DB = 'lawyer_text_pdf_vault_v1';
const LEGACY_PDF_VAULT_STORE = 'pdf_files';
const LEGACY_PDF_EDITS_DB = 'lawyer_text_pdf_edits_v1';
const LEGACY_EDIT_SESSIONS_STORE = 'edit_sessions';
const LEGACY_EDITED_BINARIES_STORE = 'edited_pdf_binaries';

interface LegacyVaultRecord {
  storagePath: string;
  ownerId: string;
  projectId: string;
  docId: string;
  filename: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
  blob: Blob;
  savedAt: string;
}

interface LegacyEditSessionRecord extends PdfEditSessionState {
  recordKey: string;
}

interface LegacyEditedBinaryRecord {
  recordKey: string;
  ownerId: string;
  docId: string;
  filename: string;
  sizeBytes: number;
  blob: Blob;
  savedAt: string;
}

export interface LegacyMigrationResult {
  userId: string;
  status: 'already_completed' | 'completed' | 'skipped_no_idb' | 'failed';
  migratedAnyLegacyData: boolean;
  detectedSources: {
    hasLocalStorage: boolean;
    hasLegacyPdfVault: boolean;
    hasLegacyPdfEdits: boolean;
  };
  verifiedCounts?: MigrationVerifiedCounts;
  error?: string;
}

export interface LegacyMigrationOptions {
  db?: LawyerTextDatabase;
  localStorageImpl?: Pick<Storage, 'getItem'> | null;
  legacyIndexedDB?: IDBFactory | null;
  legacyIDBKeyRange?: typeof IDBKeyRange | null;
  forceRetry?: boolean;
  /** Test-only hook to verify atomic transaction rollback & legacy preservation on failure */
  injectFailureAtStage?: 'during_transaction' | 'before_verification';
}

export function getLegacyWorkspaceStorageKey(userId: string): string {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return `${LEGACY_LOCALSTORAGE_PREFIX}${safeUid}`;
}

export function getMigrationRecordId(userId: string): string {
  return `phase1_v${MIGRATION_VERSION}::${userId}`;
}

export function getBackupRecordId(userId: string): string {
  return `phase1_backup_v${MIGRATION_VERSION}::${userId}`;
}

async function doesLegacyIdbExist(idb: IDBFactory, dbName: string): Promise<boolean> {
  if (typeof idb.databases === 'function') {
    try {
      const list = await idb.databases();
      if (Array.isArray(list)) {
        return list.some((entry) => entry.name === dbName);
      }
    } catch {
      // Fallback to safe read-only probe below
    }
  }
  return true;
}

async function readLegacyIdbRecordsByOwner<T>(
  idb: IDBFactory | null | undefined,
  keyRangeCtor: typeof IDBKeyRange | null | undefined,
  dbName: string,
  storeName: string,
  userId: string
): Promise<T[]> {
  if (!idb || !userId) return [];
  const exists = await doesLegacyIdbExist(idb, dbName);
  if (!exists) return [];

  let openedDb: IDBDatabase | null = null;
  try {
    openedDb = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open(dbName);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error(`Unable to open legacy DB ${dbName}`));
    });

    if (!openedDb.objectStoreNames.contains(storeName)) {
      return [];
    }

    return await new Promise<T[]>((resolve, reject) => {
      const tx = openedDb!.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      if (store.indexNames.contains('ownerId') && keyRangeCtor) {
        const index = store.index('ownerId');
        const req = index.getAll(keyRangeCtor.only(userId));
        req.onsuccess = () => resolve((req.result as T[]) ?? []);
        req.onerror = () => reject(req.error);
      } else {
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = (req.result as Array<T & { ownerId?: string }>) ?? [];
          resolve(rows.filter((r) => r && r.ownerId === userId));
        };
        req.onerror = () => reject(req.error);
      }
    });
  } catch {
    return [];
  } finally {
    openedDb?.close();
  }
}

function readLegacyLocalStorageSnapshot(
  userId: string,
  storageImpl: Pick<Storage, 'getItem'> | null | undefined
): { rawJson: string | null; snapshot: WorkspaceSnapshot | null } {
  if (!storageImpl || !userId) return { rawJson: null, snapshot: null };
  try {
    const key = getLegacyWorkspaceStorageKey(userId);
    const raw = storageImpl.getItem(key);
    if (!raw) return { rawJson: null, snapshot: null };
    const parsed = JSON.parse(raw) as Partial<WorkspaceSnapshot>;
    if (
      !parsed.matter ||
      !Array.isArray(parsed.matter.documents) ||
      (parsed.matter.ownerId && parsed.matter.ownerId !== userId)
    ) {
      return { rawJson: raw, snapshot: null };
    }

    const settings: WorkspaceSettings = {
      ...DEFAULT_SETTINGS,
      ...(parsed.settings ?? {}),
    };
    const rawMatter: MatterWorkspace = {
      ...createEmptyMatter(userId),
      ...parsed.matter,
      ownerId: userId,
      closedDocuments: Array.isArray(parsed.matter.closedDocuments)
        ? parsed.matter.closedDocuments
        : [],
      canvasesByDocId:
        parsed.matter.canvasesByDocId && typeof parsed.matter.canvasesByDocId === 'object'
          ? parsed.matter.canvasesByDocId
          : {},
    };

    return {
      rawJson: raw,
      snapshot: {
        matter: migrateLegacySharedCanvas(rawMatter, settings.showGridDots),
        settings,
      },
    };
  } catch {
    return { rawJson: null, snapshot: null };
  }
}

export function extractAnnotationsAndStrokesFromDocument(
  userId: string,
  projectId: string,
  doc: LegalDocument,
  syncStatus: SyncStatus,
  now: string
): {
  annotations: DbPdfAnnotationRecord[];
  strokes: DbPdfStrokeRecord[];
} {
  const annotations: DbPdfAnnotationRecord[] = [];
  const strokes: DbPdfStrokeRecord[] = [];

  for (const page of doc.pages ?? []) {
    for (const para of page.paragraphs ?? []) {
      if (para.bookmarked || para.linkedCardId) {
        annotations.push({
          id: `bm::${doc.id}::${page.pageNumber}::${para.id}`,
          ownerId: userId,
          projectId,
          documentId: doc.id,
          pageNumber: page.pageNumber,
          paragraphId: para.id,
          paragraphNumber: para.number,
          recordKind: 'bookmark',
          bookmarked: Boolean(para.bookmarked),
          linkedCardId: para.linkedCardId,
          linkedLabel: para.linkedLabel,
          createdAt: now,
          updatedAt: now,
          syncStatus,
        });
      }

      for (const ann of para.annotations ?? []) {
        annotations.push({
          id: ann.id,
          ownerId: userId,
          projectId,
          documentId: doc.id,
          pageNumber: page.pageNumber,
          paragraphId: para.id,
          paragraphNumber: para.number,
          recordKind: 'span',
          style: ann.style,
          color: ann.color,
          start: ann.start,
          end: ann.end,
          rects: ann.rects,
          selectedText: ann.selectedText,
          bookmarked: Boolean(para.bookmarked),
          linkedCardId: para.linkedCardId,
          linkedLabel: para.linkedLabel,
          createdAt: now,
          updatedAt: now,
          syncStatus,
        });
      }
    }
  }

  for (const stroke of doc.strokes ?? []) {
    strokes.push({
      id: stroke.id,
      ownerId: userId,
      projectId,
      documentId: doc.id,
      pageNumber: stroke.pageNumber,
      color: stroke.color,
      width: stroke.width,
      opacity: stroke.opacity,
      tool: stroke.tool,
      coordSpace: stroke.coordSpace,
      points: stroke.points,
      createdAt: now,
      updatedAt: now,
      syncStatus,
    });
  }

  return { annotations, strokes };
}

export function normalizeSnapshotToDbRecords(
  userId: string,
  snapshot: WorkspaceSnapshot,
  syncStatus: SyncStatus,
  now = new Date().toISOString()
): {
  project: DbProjectRecord;
  documents: DbDocumentRecord[];
  canvases: DbCanvasRecord[];
  canvasCards: DbCanvasCardRecord[];
  canvasLinks: DbCanvasLinkRecord[];
  pdfAnnotations: DbPdfAnnotationRecord[];
  pdfStrokes: DbPdfStrokeRecord[];
} {
  const matter = migrateLegacySharedCanvas(
    { ...snapshot.matter, ownerId: userId },
    snapshot.settings.showGridDots
  );
  const projectId = matter.id;

  const project: DbProjectRecord = {
    id: projectId,
    ownerId: userId,
    title: matter.title,
    court: matter.court,
    activeDocId: matter.activeDocId,
    settings: { ...DEFAULT_SETTINGS, ...snapshot.settings },
    legacySharedCanvas: matter.legacySharedCanvas,
    createdAt: matter.updatedAt || now,
    updatedAt: matter.updatedAt || now,
    syncStatus,
  };

  const documents: DbDocumentRecord[] = [];
  const pdfAnnotations: DbPdfAnnotationRecord[] = [];
  const pdfStrokes: DbPdfStrokeRecord[] = [];

  const pushDoc = (doc: LegalDocument, isClosed: boolean) => {
    const docSyncStatus: SyncStatus = doc.driveFileId
      ? 'synced'
      : doc.uploadStatus === 'sync_failed'
      ? 'sync_failed'
      : syncStatus;

    documents.push({
      id: doc.id,
      projectId,
      ownerId: userId,
      filename: doc.filename,
      icon: doc.icon,
      storagePath: doc.storagePath,
      driveFileId: doc.driveFileId,
      driveFolderId: doc.driveFolderId,
      fileSize: doc.fileSize,
      mimeType: doc.mimeType,
      uploadStatus: doc.uploadStatus,
      uploadedAt: doc.uploadedAt,
      lastModifiedAt: doc.lastModifiedAt,
      editedDriveFileId: doc.editedDriveFileId,
      editedDriveFileIds: doc.editedDriveFileIds,
      editedFilename: doc.editedFilename,
      editedVersionCount: doc.editedVersionCount,
      editedUpdatedAt: doc.editedUpdatedAt,
      totalPages: doc.totalPages,
      currentPage: doc.currentPage,
      isClosed,
      pages: doc.pages ?? [],
      createdAt: doc.uploadedAt || now,
      updatedAt: doc.lastModifiedAt || now,
      syncStatus: docSyncStatus,
    });

    const extracted = extractAnnotationsAndStrokesFromDocument(
      userId,
      projectId,
      doc,
      syncStatus,
      now
    );
    pdfAnnotations.push(...extracted.annotations);
    pdfStrokes.push(...extracted.strokes);
  };

  const seenDocIds = new Set<string>();
  for (const openDoc of matter.documents) {
    if (!seenDocIds.has(openDoc.id)) {
      seenDocIds.add(openDoc.id);
      pushDoc(openDoc, false);
    }
  }
  for (const closedDoc of matter.closedDocuments ?? []) {
    if (!seenDocIds.has(closedDoc.id)) {
      seenDocIds.add(closedDoc.id);
      pushDoc(closedDoc, true);
    }
  }

  const canvases: DbCanvasRecord[] = [];
  const canvasCards: DbCanvasCardRecord[] = [];
  const canvasLinks: DbCanvasLinkRecord[] = [];

  for (const [docId, rawCanvas] of Object.entries(matter.canvasesByDocId ?? {})) {
    if (!rawCanvas) continue;
    const canvas: DocumentCanvasState = rawCanvas;
    const canvasId = canvas.canvasId || createDocumentCanvasId(docId);

    canvases.push({
      canvasId,
      documentId: docId,
      projectId,
      ownerId: userId,
      driveFileId: canvas.driveFileId,
      viewport: normalizeCanvasViewport(canvas.viewport),
      selectedCardId: canvas.selectedCardId ?? null,
      preferences: {
        showGridDots: canvas.preferences?.showGridDots ?? snapshot.settings.showGridDots,
        backgroundTone: canvas.preferences?.backgroundTone ?? 'default',
      },
      updatedAt: canvas.updatedAt || now,
      syncStatus,
    });

    for (const card of canvas.cards ?? []) {
      canvasCards.push({
        ...card,
        canvasId,
        documentId: docId,
        projectId,
        ownerId: userId,
        updatedAt: canvas.updatedAt || now,
        syncStatus,
      });
    }

    for (const link of canvas.links ?? []) {
      canvasLinks.push({
        ...link,
        canvasId,
        documentId: docId,
        projectId,
        ownerId: userId,
        updatedAt: canvas.updatedAt || now,
        syncStatus,
      });
    }
  }

  return {
    project,
    documents,
    canvases,
    canvasCards,
    canvasLinks,
    pdfAnnotations,
    pdfStrokes,
  };
}

/**
 * Non-destructive, idempotent, verifiable migration from legacy browser stores:
 *   1. `localStorage` (`lawyer_text_workspace_v3_<uid>`)
 *   2. IndexedDB `lawyer_text_pdf_vault_v1`
 *   3. IndexedDB `lawyer_text_pdf_edits_v1`
 *
 * CRITICAL GUARANTEES:
 * - Never mutates or deletes any legacy `localStorage` key or legacy IndexedDB database.
 * - Captures a pre-migration backup snapshot in `migrationMetadata` before importing.
 * - Uses deterministic original IDs with transactional `bulkPut` so retries never duplicate records.
 * - Verifies record counts and critical fields before setting `status = 'completed'`.
 * - On any error, aborts the Dexie transaction cleanly, marks `status = 'failed'`, and preserves legacy stores.
 */
export async function runLegacyMigrationForUser(
  userId: string,
  options?: LegacyMigrationOptions
): Promise<LegacyMigrationResult> {
  const emptyDetected = {
    hasLocalStorage: false,
    hasLegacyPdfVault: false,
    hasLegacyPdfEdits: false,
  };

  if (!userId) {
    return {
      userId: '',
      status: 'skipped_no_idb',
      migratedAnyLegacyData: false,
      detectedSources: emptyDetected,
    };
  }

  const db = options?.db ?? (isIndexedDbAvailable() ? getLawyerTextDb() : null);
  if (!db) {
    return {
      userId,
      status: 'skipped_no_idb',
      migratedAnyLegacyData: false,
      detectedSources: emptyDetected,
    };
  }

  const migrationId = getMigrationRecordId(userId);
  const backupId = getBackupRecordId(userId);
  const existingMeta = await db.migrationMetadata.get(migrationId);

  if (existingMeta?.status === 'completed' && !options?.forceRetry) {
    return {
      userId,
      status: 'already_completed',
      migratedAnyLegacyData: Boolean(
        existingMeta.detectedSources?.hasLocalStorage ||
          existingMeta.detectedSources?.hasLegacyPdfVault ||
          existingMeta.detectedSources?.hasLegacyPdfEdits
      ),
      detectedSources: existingMeta.detectedSources ?? emptyDetected,
      verifiedCounts: existingMeta.verifiedCounts,
    };
  }

  const storageImpl =
    options && 'localStorageImpl' in options
      ? options.localStorageImpl
      : typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : null;

  const legacyIdb =
    options && 'legacyIndexedDB' in options
      ? options.legacyIndexedDB
      : typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
      ? globalThis.indexedDB
      : null;

  const legacyKeyRange =
    options && 'legacyIDBKeyRange' in options
      ? options.legacyIDBKeyRange
      : typeof globalThis !== 'undefined' && 'IDBKeyRange' in globalThis
      ? globalThis.IDBKeyRange
      : null;

  const now = new Date().toISOString();
  const attemptCount = (existingMeta?.attemptCount ?? 0) + 1;

  // Step 1: Read-only detection of all 3 legacy sources
  const { rawJson: legacyLocalJson, snapshot: legacySnapshot } = readLegacyLocalStorageSnapshot(
    userId,
    storageImpl
  );
  const legacyPdfBlobs = await readLegacyIdbRecordsByOwner<LegacyVaultRecord>(
    legacyIdb,
    legacyKeyRange,
    LEGACY_PDF_VAULT_DB,
    LEGACY_PDF_VAULT_STORE,
    userId
  );
  const legacyEditSessions = await readLegacyIdbRecordsByOwner<LegacyEditSessionRecord>(
    legacyIdb,
    legacyKeyRange,
    LEGACY_PDF_EDITS_DB,
    LEGACY_EDIT_SESSIONS_STORE,
    userId
  );
  const legacyEditedBinaries = await readLegacyIdbRecordsByOwner<LegacyEditedBinaryRecord>(
    legacyIdb,
    legacyKeyRange,
    LEGACY_PDF_EDITS_DB,
    LEGACY_EDITED_BINARIES_STORE,
    userId
  );

  const detectedSources = {
    hasLocalStorage: Boolean(legacySnapshot),
    hasLegacyPdfVault: legacyPdfBlobs.length > 0,
    hasLegacyPdfEdits: legacyEditSessions.length > 0 || legacyEditedBinaries.length > 0,
  };

  const migratedAnyLegacyData =
    detectedSources.hasLocalStorage ||
    detectedSources.hasLegacyPdfVault ||
    detectedSources.hasLegacyPdfEdits;

  // Step 2: Store pre-migration backup snapshot (metadata + raw localStorage JSON) before mutating Dexie
  const backupInventory = {
    capturedAt: now,
    userId,
    localStorageKey: getLegacyWorkspaceStorageKey(userId),
    rawLocalStorageJson: legacyLocalJson,
    legacyPdfVaultSummary: legacyPdfBlobs.map((r) => ({
      storagePath: r.storagePath,
      docId: r.docId,
      projectId: r.projectId,
      filename: r.filename,
      sizeBytes: r.sizeBytes,
      savedAt: r.savedAt,
    })),
    legacyEditSessionKeys: legacyEditSessions.map((s) => s.recordKey),
    legacyEditedBinarySummary: legacyEditedBinaries.map((b) => ({
      recordKey: b.recordKey,
      docId: b.docId,
      filename: b.filename,
      sizeBytes: b.sizeBytes,
      savedAt: b.savedAt,
    })),
  };

  const backupRecord: DbMigrationMetadataRecord = {
    id: backupId,
    ownerId: userId,
    sourceKey: 'pre_migration_backup',
    migrationVersion: MIGRATION_VERSION,
    status: 'backup',
    attemptCount,
    startedAt: now,
    updatedAt: now,
    detectedSources,
    backupSnapshotJson: JSON.stringify(backupInventory),
  };

  const inProgressRecord: DbMigrationMetadataRecord = {
    id: migrationId,
    ownerId: userId,
    sourceKey: 'legacy_v1_to_dexie_v4',
    migrationVersion: MIGRATION_VERSION,
    status: 'in_progress',
    attemptCount,
    startedAt: existingMeta?.startedAt ?? now,
    updatedAt: now,
    detectedSources,
  };

  await db.migrationMetadata.bulkPut([backupRecord, inProgressRecord]);

  // Step 3: Normalize legacy records while preserving every original ID, ownerId, and Drive field
  const normalized = legacySnapshot
    ? normalizeSnapshotToDbRecords(userId, legacySnapshot, 'local_only', now)
    : null;

  const pdfBlobRecords: DbPdfBlobRecord[] = legacyPdfBlobs.map((r) => ({
    storagePath: r.storagePath,
    docId: r.docId,
    projectId: r.projectId,
    ownerId: userId,
    filename: r.filename,
    mimeType: 'application/pdf',
    sizeBytes: r.sizeBytes || r.blob?.size || 0,
    blob: r.blob,
    savedAt: r.savedAt || now,
  }));

  const editSessionRecords: DbPdfEditSessionRecord[] = legacyEditSessions.map((s) => ({
    recordKey: s.recordKey || `${userId}::${s.docId}`,
    docId: s.docId,
    ownerId: userId,
    edits: Array.isArray(s.edits) ? s.edits : [],
    ocrBlocksByPage: s.ocrBlocksByPage && typeof s.ocrBlocksByPage === 'object' ? s.ocrBlocksByPage : {},
    scannedPages: Array.isArray(s.scannedPages) ? s.scannedPages : [],
    lastSavedAt: s.lastSavedAt,
    hasSavedEditedBinary: Boolean(s.hasSavedEditedBinary),
    savedEditedSizeBytes: s.savedEditedSizeBytes,
    version: s.version || 1,
    updatedAt: s.lastSavedAt || now,
    syncStatus: 'local_only',
  }));

  const editedBlobRecords: DbEditedPdfBlobRecord[] = legacyEditedBinaries.map((b) => ({
    recordKey: b.recordKey || `${userId}::${b.docId}`,
    docId: b.docId,
    ownerId: userId,
    filename: b.filename,
    sizeBytes: b.sizeBytes || b.blob?.size || 0,
    blob: b.blob,
    savedAt: b.savedAt || now,
  }));

  try {
    // Step 4: Transactional idempotent import into Dexie (bulkPut by original primary keys)
    if (migratedAnyLegacyData) {
      await db.transaction(
        'rw',
        [
          db.projects,
          db.documents,
          db.pdfBlobs,
          db.canvases,
          db.canvasCards,
          db.canvasLinks,
          db.pdfAnnotations,
          db.pdfStrokes,
          db.pdfEditSessions,
          db.editedPdfBlobs,
        ],
        async () => {
          if (normalized) {
            await db.projects.put(normalized.project);
            if (normalized.documents.length > 0) {
              await db.documents.bulkPut(normalized.documents);
            }
            if (normalized.canvases.length > 0) {
              await db.canvases.bulkPut(normalized.canvases);
            }
            if (normalized.canvasCards.length > 0) {
              await db.canvasCards.bulkPut(normalized.canvasCards);
            }
            if (normalized.canvasLinks.length > 0) {
              await db.canvasLinks.bulkPut(normalized.canvasLinks);
            }
            if (normalized.pdfAnnotations.length > 0) {
              await db.pdfAnnotations.bulkPut(normalized.pdfAnnotations);
            }
            if (normalized.pdfStrokes.length > 0) {
              await db.pdfStrokes.bulkPut(normalized.pdfStrokes);
            }
          }

          if (options?.injectFailureAtStage === 'during_transaction') {
            throw new Error('Injected migration failure during Dexie transaction');
          }

          if (pdfBlobRecords.length > 0) {
            await db.pdfBlobs.bulkPut(pdfBlobRecords);
          }
          if (editSessionRecords.length > 0) {
            await db.pdfEditSessions.bulkPut(editSessionRecords);
          }
          if (editedBlobRecords.length > 0) {
            await db.editedPdfBlobs.bulkPut(editedBlobRecords);
          }
        }
      );
    }

    if (options?.injectFailureAtStage === 'before_verification') {
      throw new Error('Injected migration failure before verification');
    }

    // Step 5: Strict post-import verification before marking migration completed
    const verifiedProjects = await db.projects.where('ownerId').equals(userId).toArray();
    const verifiedDocs = await db.documents.where('ownerId').equals(userId).toArray();
    const verifiedBlobs = await db.pdfBlobs.where('ownerId').equals(userId).toArray();
    const verifiedCanvases = await db.canvases.where('ownerId').equals(userId).toArray();
    const verifiedCards = await db.canvasCards.where('ownerId').equals(userId).toArray();
    const verifiedLinks = await db.canvasLinks.where('ownerId').equals(userId).toArray();
    const verifiedAnns = await db.pdfAnnotations.where('ownerId').equals(userId).toArray();
    const verifiedStrokes = await db.pdfStrokes.where('ownerId').equals(userId).toArray();
    const verifiedEditSessions = await db.pdfEditSessions.where('ownerId').equals(userId).toArray();
    const verifiedEditedBlobs = await db.editedPdfBlobs.where('ownerId').equals(userId).toArray();

    if (normalized) {
      const foundProject = verifiedProjects.find((p) => p.id === normalized.project.id);
      if (!foundProject || foundProject.ownerId !== userId) {
        throw new Error('Migration verification failed: migrated project record missing or mismatched.');
      }

      const verifiedDocMap = new Map(verifiedDocs.map((d) => [d.id, d]));
      for (const expectedDoc of normalized.documents) {
        const actual = verifiedDocMap.get(expectedDoc.id);
        if (!actual) {
          throw new Error(`Migration verification failed: document ${expectedDoc.id} missing.`);
        }
        if ((expectedDoc.driveFileId ?? '') !== (actual.driveFileId ?? '')) {
          throw new Error(`Migration verification failed: Drive metadata mismatch for ${expectedDoc.id}.`);
        }
      }

      const verifiedCanvasIds = new Set(verifiedCanvases.map((c) => c.canvasId));
      for (const expectedCanvas of normalized.canvases) {
        if (!verifiedCanvasIds.has(expectedCanvas.canvasId)) {
          throw new Error(`Migration verification failed: canvas ${expectedCanvas.canvasId} missing.`);
        }
      }

      const verifiedCardIds = new Set(verifiedCards.map((c) => c.id));
      for (const expectedCard of normalized.canvasCards) {
        if (!verifiedCardIds.has(expectedCard.id)) {
          throw new Error(`Migration verification failed: canvas card ${expectedCard.id} missing.`);
        }
      }

      const verifiedLinkIds = new Set(verifiedLinks.map((l) => l.id));
      for (const expectedLink of normalized.canvasLinks) {
        if (!verifiedLinkIds.has(expectedLink.id)) {
          throw new Error(`Migration verification failed: canvas link ${expectedLink.id} missing.`);
        }
      }

      const verifiedAnnIds = new Set(verifiedAnns.map((a) => a.id));
      for (const expectedAnn of normalized.pdfAnnotations) {
        if (!verifiedAnnIds.has(expectedAnn.id)) {
          throw new Error(`Migration verification failed: annotation ${expectedAnn.id} missing.`);
        }
      }

      const verifiedStrokeIds = new Set(verifiedStrokes.map((s) => s.id));
      for (const expectedStroke of normalized.pdfStrokes) {
        if (!verifiedStrokeIds.has(expectedStroke.id)) {
          throw new Error(`Migration verification failed: stroke ${expectedStroke.id} missing.`);
        }
      }
    }

    const verifiedBlobMap = new Map(verifiedBlobs.map((b) => [b.storagePath, b]));
    for (const expectedBlob of pdfBlobRecords) {
      const actual = verifiedBlobMap.get(expectedBlob.storagePath);
      if (!actual || actual.sizeBytes !== expectedBlob.sizeBytes) {
        throw new Error(
          `Migration verification failed: PDF binary ${expectedBlob.storagePath} missing or size mismatch.`
        );
      }
    }

    const verifiedEditSessionMap = new Map(verifiedEditSessions.map((s) => [s.recordKey, s]));
    for (const expectedSession of editSessionRecords) {
      const actual = verifiedEditSessionMap.get(expectedSession.recordKey);
      if (!actual || actual.edits.length !== expectedSession.edits.length) {
        throw new Error(
          `Migration verification failed: edit session ${expectedSession.recordKey} missing or incomplete.`
        );
      }
    }

    const verifiedEditedBlobMap = new Map(verifiedEditedBlobs.map((b) => [b.recordKey, b]));
    for (const expectedEdited of editedBlobRecords) {
      const actual = verifiedEditedBlobMap.get(expectedEdited.recordKey);
      if (!actual || actual.sizeBytes !== expectedEdited.sizeBytes) {
        throw new Error(
          `Migration verification failed: edited PDF binary ${expectedEdited.recordKey} missing or size mismatch.`
        );
      }
    }

    const verifiedCounts: MigrationVerifiedCounts = {
      projects: verifiedProjects.length,
      documents: verifiedDocs.length,
      pdfBlobs: verifiedBlobs.length,
      pdfBlobTotalBytes: verifiedBlobs.reduce((sum, b) => sum + (b.sizeBytes || 0), 0),
      canvases: verifiedCanvases.length,
      canvasCards: verifiedCards.length,
      canvasLinks: verifiedLinks.length,
      pdfAnnotations: verifiedAnns.filter((a) => a.recordKind === 'span').length,
      pdfBookmarks: verifiedAnns.filter((a) => a.recordKind === 'bookmark').length,
      pdfStrokes: verifiedStrokes.length,
      pdfEditSessions: verifiedEditSessions.length,
      editedPdfBlobs: verifiedEditedBlobs.length,
      editedPdfBlobTotalBytes: verifiedEditedBlobs.reduce((sum, b) => sum + (b.sizeBytes || 0), 0),
    };

    const completedAt = new Date().toISOString();
    await db.migrationMetadata.put({
      ...inProgressRecord,
      status: 'completed',
      updatedAt: completedAt,
      completedAt,
      lastError: undefined,
      verifiedCounts,
    });

    return {
      userId,
      status: 'completed',
      migratedAnyLegacyData,
      detectedSources,
      verifiedCounts,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    await db.migrationMetadata.put({
      ...inProgressRecord,
      status: 'failed',
      updatedAt: new Date().toISOString(),
      lastError: errorMessage.slice(0, 600),
    });

    return {
      userId,
      status: 'failed',
      migratedAnyLegacyData: false,
      detectedSources,
      error: errorMessage,
    };
  }
}

export async function getMigrationMetadataForUser(
  userId: string,
  db?: LawyerTextDatabase
): Promise<DbMigrationMetadataRecord | null> {
  if (!userId) return null;
  const targetDb = db ?? (isIndexedDbAvailable() ? getLawyerTextDb() : null);
  if (!targetDb) return null;
  return (await targetDb.migrationMetadata.get(getMigrationRecordId(userId))) ?? null;
}
