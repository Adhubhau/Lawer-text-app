import { createEmptyMatter, DEFAULT_SETTINGS } from '../../data/initialWorkspace';
import { LegalDocument, MatterWorkspace } from '../../types/workspace';
import { migrateLegacySharedCanvas } from '../workspace/documentCanvasUtils';
import { DeleteDocumentOptions, WorkspaceRepository, WorkspaceSnapshot } from './workspaceRepository';

const STORAGE_KEY_PREFIX = 'lawyer_text_workspace_v3_';

function getUserStorageKey(userId: string): string {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return `${STORAGE_KEY_PREFIX}${safeUid}`;
}

export class LocalWorkspaceRepository implements WorkspaceRepository {
  readonly providerName = 'local' as const;

  async loadWorkspace(userId: string): Promise<WorkspaceSnapshot> {
    if (!userId) {
      return {
        matter: createEmptyMatter(null),
        settings: { ...DEFAULT_SETTINGS },
      };
    }

    try {
      const raw = localStorage.getItem(getUserStorageKey(userId));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WorkspaceSnapshot>;
        if (
          parsed.matter &&
          Array.isArray(parsed.matter.documents) &&
          (!parsed.matter.ownerId || parsed.matter.ownerId === userId)
        ) {
          const settings = { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) };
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
            matter: migrateLegacySharedCanvas(rawMatter, settings.showGridDots),
            settings,
          };
        }
      }
    } catch {
      // Fallback cleanly to empty user workspace
    }

    return {
      matter: createEmptyMatter(userId),
      settings: { ...DEFAULT_SETTINGS },
    };
  }

  async saveWorkspace(userId: string, snapshot: WorkspaceSnapshot): Promise<void> {
    if (!userId) return;
    try {
      const scopedSnapshot: WorkspaceSnapshot = {
        ...snapshot,
        matter: migrateLegacySharedCanvas(
          {
            ...snapshot.matter,
            ownerId: userId,
          },
          snapshot.settings.showGridDots
        ),
      };
      localStorage.setItem(getUserStorageKey(userId), JSON.stringify(scopedSnapshot));
    } catch {
      // Ignore storage quota exceptions
    }
  }

  async deleteDocumentPermanently(
    userId: string,
    _projectId: string,
    documentItem: LegalDocument,
    _options?: DeleteDocumentOptions
  ): Promise<void> {
    if (userId) {
      const { pdfEditStorage, pdfStorageProvider } = await import('../storage');
      if (documentItem.storagePath) {
        await pdfStorageProvider.deletePdf(userId, documentItem.storagePath);
      }
      await pdfEditStorage.deleteDocumentEdits(userId, documentItem.id).catch(() => {});
    }
  }

  async resetWorkspace(userId: string): Promise<WorkspaceSnapshot> {
    if (userId) {
      try {
        localStorage.removeItem(getUserStorageKey(userId));
      } catch {
        // Ignore storage errors
      }
    }

    return {
      matter: createEmptyMatter(userId),
      settings: { ...DEFAULT_SETTINGS },
    };
  }
}
