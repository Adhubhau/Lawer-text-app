import { MatterWorkspace, WorkspaceSettings } from '../types/workspace';

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  autoSave: true,
  showGridDots: true,
  defaultHighlightColor: 'amber',
};

export function createUserProjectId(userId?: string | null): string {
  if (!userId) return 'ws_guest';
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return `ws_${safeUid || 'user'}`;
}

/**
 * Creates a clean, empty legal research workspace for an authenticated user.
 * Contains zero preloaded demo PDFs, sample judgments, or mock research cards.
 */
export function createEmptyMatter(userId?: string | null): MatterWorkspace {
  return {
    id: createUserProjectId(userId),
    ownerId: userId ?? undefined,
    title: 'Untitled Legal Matter',
    court: '',
    updatedAt: new Date().toISOString(),
    activeDocId: '',
    documents: [],
    closedDocuments: [],
    cards: [],
    links: [],
    canvasesByDocId: {},
  };
}
