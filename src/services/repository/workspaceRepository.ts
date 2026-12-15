import type { LegacyMigrationResult } from '../db/legacyMigration';
import { LegalDocument, MatterWorkspace, WorkspaceSettings } from '../../types/workspace';

export interface WorkspaceSnapshot {
  matter: MatterWorkspace;
  settings: WorkspaceSettings;
}

export interface DeleteDocumentOptions {
  /** Only delete the PDF's Research Canvas cards, links, and viewport when explicitly requested by the user */
  deleteCanvas?: boolean;
}

/**
 * User-scoped persistence contract for LAWYER TEXT.
 * Every operation is strictly isolated by authenticated userId.
 */
export interface WorkspaceRepository {
  readonly providerName: 'local' | 'firebase';
  loadWorkspace(userId: string): Promise<WorkspaceSnapshot>;
  saveWorkspace(userId: string, snapshot: WorkspaceSnapshot): Promise<void>;
  deleteDocumentPermanently(
    userId: string,
    projectId: string,
    documentItem: LegalDocument,
    options?: DeleteDocumentOptions
  ): Promise<void>;
  resetWorkspace(userId: string): Promise<WorkspaceSnapshot>;
  getLastMigrationResult?(userId: string): LegacyMigrationResult | null;
  retryMigration?(userId: string): Promise<LegacyMigrationResult>;
}
