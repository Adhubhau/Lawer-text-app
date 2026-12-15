export {
  createIsolatedLawyerTextDb,
  getLawyerTextDb,
  isIndexedDbAvailable,
  LAWYER_TEXT_DB_NAME,
  LAWYER_TEXT_DB_VERSION,
  LawyerTextDatabase,
} from './lawyerTextDb';
export type {
  DbCanvasCardRecord,
  DbCanvasLinkRecord,
  DbCanvasRecord,
  DbCanvasStrokeRecord,
  DbDocumentRecord,
  DbEditedPdfBlobRecord,
  DbMigrationMetadataRecord,
  DbPdfAnnotationRecord,
  DbPdfBlobRecord,
  DbPdfEditSessionRecord,
  DbPdfStrokeRecord,
  DbProjectRecord,
  DbSyncOutboxRecord,
  LawyerTextDbOptions,
  MigrationVerifiedCounts,
  SyncEntityType,
  SyncOperationType,
  SyncStatus,
} from './lawyerTextDb';
export { DexieWorkspaceRepository } from './dexieWorkspaceRepository';
export type { DexieRepositoryOptions } from './dexieWorkspaceRepository';
export {
  getBackupRecordId,
  getLegacyWorkspaceStorageKey,
  getMigrationMetadataForUser,
  getMigrationRecordId,
  MIGRATION_VERSION,
  runLegacyMigrationForUser,
} from './legacyMigration';
export type { LegacyMigrationOptions, LegacyMigrationResult } from './legacyMigration';
export {
  enqueueSyncOperation,
  getSyncOutboxSummary,
  markPendingOutboxFailed,
  markSyncOperationFailed,
  markSyncOperationsSynced,
  queryPendingSyncOperations,
  subscribeSyncOutboxChanges,
} from './syncOutboxService';
export type { EnqueueSyncParams, SyncOutboxSummary } from './syncOutboxService';
