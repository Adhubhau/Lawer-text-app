import { LegalDocument, MatterWorkspace, WorkspaceSettings } from '../../types/workspace';

export interface WorkspaceSnapshot {
  matter: MatterWorkspace;
  settings: WorkspaceSettings;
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
    documentItem: LegalDocument
  ): Promise<void>;
  resetWorkspace(userId: string): Promise<WorkspaceSnapshot>;
}
