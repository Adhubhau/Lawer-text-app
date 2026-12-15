import Dexie, { type Table } from 'dexie';
import {
  AnnotationColor,
  AnnotationStyle,
  CanvasCard,
  CanvasLink,
  DocumentCanvasPreferences,
  DocumentCanvasViewport,
  DocumentPage,
  DocumentUploadStatus,
  PdfHighlightRect,
  PdfStrokePoint,
  StrokeCoordSpace,
  WorkspaceSettings,
} from '../../types/workspace';
import {
  OcrRecognizedBlock,
  PdfTextEditOperation,
} from '../../types/pdfEditor';

export const LAWYER_TEXT_DB_NAME = 'lawyer_text_workspace_db';
export const LAWYER_TEXT_DB_VERSION = 2;

export type SyncStatus = 'local_only' | 'pending_sync' | 'sync_failed' | 'synced';

export type SyncEntityType =
  | 'project'
  | 'document'
  | 'pdf_blob'
  | 'clip_blob'
  | 'canvas'
  | 'canvas_card'
  | 'canvas_link'
  | 'canvas_stroke'
  | 'pdf_annotation'
  | 'pdf_stroke'
  | 'pdf_edit_session'
  | 'edited_pdf_blob';

export type SyncOperationType = 'upsert' | 'delete';

export interface DbProjectRecord {
  id: string;
  ownerId: string;
  title: string;
  court: string;
  activeDocId: string;
  settings: WorkspaceSettings;
  legacySharedCanvas?: {
    cards: CanvasCard[];
    links: CanvasLink[];
  };
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
  deletedAt?: string;
}

export interface DbDocumentRecord {
  id: string;
  projectId: string;
  ownerId: string;
  filename: string;
  icon: 'picture_as_pdf' | 'description' | 'gavel';
  storagePath?: string;
  driveFileId?: string;
  driveFolderId?: string;
  fileSize?: number;
  mimeType?: string;
  uploadStatus?: DocumentUploadStatus;
  uploadedAt?: string;
  lastModifiedAt?: string;
  editedDriveFileId?: string;
  editedDriveFileIds?: string[];
  editedFilename?: string;
  editedVersionCount?: number;
  editedUpdatedAt?: string;
  totalPages: number;
  currentPage: number;
  isClosed: boolean;
  /** Preserves page/paragraph text structure so Annotated View and Search remain intact */
  pages: DocumentPage[];
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface DbPdfBlobRecord {
  storagePath: string;
  docId: string;
  projectId: string;
  ownerId: string;
  filename: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
  blob: Blob;
  savedAt: string;
}

export interface DbCanvasRecord {
  canvasId: string;
  documentId: string;
  projectId: string;
  ownerId: string;
  driveFileId?: string;
  viewport: DocumentCanvasViewport;
  selectedCardId: string | null;
  preferences: DocumentCanvasPreferences;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface DbCanvasCardRecord extends CanvasCard {
  canvasId: string;
  documentId: string;
  projectId: string;
  ownerId: string;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface DbCanvasLinkRecord extends CanvasLink {
  canvasId: string;
  documentId: string;
  projectId: string;
  ownerId: string;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface DbCanvasStrokeRecord {
  id: string;
  canvasId: string;
  documentId: string;
  projectId: string;
  ownerId: string;
  color: string;
  width: number;
  opacity?: number;
  tool?: 'pen' | 'highlighter';
  points: Array<{ x: number; y: number; pressure?: number }>;
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface DbPdfAnnotationRecord {
  id: string;
  ownerId: string;
  projectId: string;
  documentId: string;
  pageNumber: number;
  paragraphId: string;
  paragraphNumber?: string;
  recordKind: 'span' | 'bookmark';
  style?: AnnotationStyle;
  color?: AnnotationColor;
  start?: number;
  end?: number;
  rects?: PdfHighlightRect[];
  selectedText?: string;
  bookmarked: boolean;
  linkedCardId?: string;
  linkedLabel?: string;
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface DbPdfStrokeRecord {
  id: string;
  ownerId: string;
  projectId: string;
  documentId: string;
  pageNumber: number;
  color: string;
  width?: number;
  opacity?: number;
  tool?: 'pen' | 'highlighter';
  coordSpace?: StrokeCoordSpace;
  points: PdfStrokePoint[];
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface DbClipBlobRecord {
  id: string;
  ownerId: string;
  projectId: string;
  docId: string;
  pageNumber: number;
  mimeType: 'image/png';
  width: number;
  height: number;
  sizeBytes: number;
  clipRect: PdfHighlightRect;
  blob: Blob;
  createdAt: string;
}

export interface DbPdfEditSessionRecord {
  recordKey: string;
  docId: string;
  ownerId: string;
  edits: PdfTextEditOperation[];
  ocrBlocksByPage: Record<number, OcrRecognizedBlock[]>;
  scannedPages: number[];
  lastSavedAt?: string;
  hasSavedEditedBinary?: boolean;
  savedEditedSizeBytes?: number;
  version: number;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface DbEditedPdfBlobRecord {
  recordKey: string;
  docId: string;
  ownerId: string;
  filename: string;
  sizeBytes: number;
  blob: Blob;
  savedAt: string;
}

export interface DbSyncOutboxRecord {
  id: string;
  ownerId: string;
  projectId?: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  status: SyncStatus;
  retryCount: number;
  lastError?: string;
  payloadSummary?: string;
  createdAt: string;
  updatedAt: string;
  nextRetryAt?: string;
}

export interface MigrationVerifiedCounts {
  projects: number;
  documents: number;
  pdfBlobs: number;
  pdfBlobTotalBytes: number;
  canvases: number;
  canvasCards: number;
  canvasLinks: number;
  pdfAnnotations: number;
  pdfBookmarks: number;
  pdfStrokes: number;
  pdfEditSessions: number;
  editedPdfBlobs: number;
  editedPdfBlobTotalBytes: number;
}

export interface DbMigrationMetadataRecord {
  id: string;
  ownerId: string;
  sourceKey: string;
  migrationVersion: number;
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'backup';
  attemptCount: number;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  lastError?: string;
  detectedSources?: {
    hasLocalStorage: boolean;
    hasLegacyPdfVault: boolean;
    hasLegacyPdfEdits: boolean;
  };
  verifiedCounts?: MigrationVerifiedCounts;
  /** Non-destructive backup snapshot of legacy localStorage + IDB inventory */
  backupSnapshotJson?: string;
}

export interface LawyerTextDbOptions {
  dbName?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
}

export function isIndexedDbAvailable(): boolean {
  try {
    const idb =
      typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
        ? globalThis.indexedDB
        : undefined;
    return Boolean(idb);
  } catch {
    return false;
  }
}

/**
 * Unified Dexie v4 local database for Lawyer Text (`lawyer_text_workspace_db`).
 * Consolidates workspace projects, documents, PDF binaries, per-PDF canvases,
 * annotations, strokes, PDF edit sessions, edited PDF binaries, sync outbox,
 * and non-destructive migration metadata.
 */
export class LawyerTextDatabase extends Dexie {
  projects!: Table<DbProjectRecord, string>;
  documents!: Table<DbDocumentRecord, string>;
  pdfBlobs!: Table<DbPdfBlobRecord, string>;
  clipBlobs!: Table<DbClipBlobRecord, string>;
  canvases!: Table<DbCanvasRecord, string>;
  canvasCards!: Table<DbCanvasCardRecord, string>;
  canvasLinks!: Table<DbCanvasLinkRecord, string>;
  canvasStrokes!: Table<DbCanvasStrokeRecord, string>;
  pdfAnnotations!: Table<DbPdfAnnotationRecord, string>;
  pdfStrokes!: Table<DbPdfStrokeRecord, string>;
  pdfEditSessions!: Table<DbPdfEditSessionRecord, string>;
  editedPdfBlobs!: Table<DbEditedPdfBlobRecord, string>;
  syncOutbox!: Table<DbSyncOutboxRecord, string>;
  migrationMetadata!: Table<DbMigrationMetadataRecord, string>;

  constructor(options?: LawyerTextDbOptions) {
    super(
      options?.dbName ?? LAWYER_TEXT_DB_NAME,
      options?.indexedDB
        ? {
            indexedDB: options.indexedDB,
            IDBKeyRange: options.IDBKeyRange,
          }
        : undefined
    );

    const v1Stores = {
      projects: 'id, ownerId, updatedAt, syncStatus',
      documents:
        'id, projectId, ownerId, [ownerId+projectId], driveFileId, storagePath, isClosed, updatedAt, syncStatus',
      pdfBlobs: 'storagePath, docId, projectId, ownerId, [ownerId+docId], savedAt',
      canvases:
        'canvasId, documentId, projectId, ownerId, [ownerId+projectId], [ownerId+documentId], driveFileId, updatedAt, syncStatus',
      canvasCards:
        'id, canvasId, documentId, projectId, ownerId, [ownerId+documentId], type, updatedAt, syncStatus',
      canvasLinks:
        'id, canvasId, documentId, projectId, ownerId, [ownerId+documentId], fromCardId, toCardId, updatedAt, syncStatus',
      canvasStrokes:
        'id, canvasId, documentId, projectId, ownerId, [ownerId+documentId], createdAt, syncStatus',
      pdfAnnotations:
        'id, documentId, projectId, ownerId, [ownerId+documentId], [documentId+pageNumber], [ownerId+documentId+pageNumber], paragraphId, style, bookmarked, updatedAt, syncStatus',
      pdfStrokes:
        'id, documentId, projectId, ownerId, [ownerId+documentId], [documentId+pageNumber], [ownerId+documentId+pageNumber], createdAt, syncStatus',
      pdfEditSessions: 'recordKey, docId, ownerId, [ownerId+docId], updatedAt, syncStatus',
      editedPdfBlobs: 'recordKey, docId, ownerId, [ownerId+docId], savedAt',
      syncOutbox:
        'id, ownerId, entityType, entityId, [ownerId+status], [ownerId+entityType+entityId], status, nextRetryAt, updatedAt',
      migrationMetadata: 'id, ownerId, sourceKey, status, updatedAt',
    };

    // Version 1 schema (preserved verbatim for seamless non-breaking upgrades)
    this.version(1).stores(v1Stores);

    // Version 2 additive schema: adds local-only binary clipBlobs table for PDF region clips
    this.version(LAWYER_TEXT_DB_VERSION).stores({
      ...v1Stores,
      clipBlobs: 'id, docId, projectId, ownerId, [ownerId+docId], createdAt',
    });
  }
}

let singletonDb: LawyerTextDatabase | null = null;

export function getLawyerTextDb(): LawyerTextDatabase {
  if (!singletonDb) {
    singletonDb = new LawyerTextDatabase();
  }
  return singletonDb;
}

export function createIsolatedLawyerTextDb(options: LawyerTextDbOptions): LawyerTextDatabase {
  return new LawyerTextDatabase(options);
}
