import { createEmptyMatter, createUserProjectId, DEFAULT_SETTINGS } from '../../data/initialWorkspace';
import {
  CanvasCard,
  CanvasLink,
  DocumentCanvasState,
  DocumentPage,
  FreehandStroke,
  LegalDocument,
  MatterWorkspace,
  TextSpanAnnotation,
  WorkspaceSettings,
} from '../../types/workspace';
import { LocalWorkspaceRepository } from '../repository/localWorkspaceRepository';
import {
  DeleteDocumentOptions,
  WorkspaceRepository,
  WorkspaceSnapshot,
} from '../repository/workspaceRepository';
import {
  createDocumentCanvasId,
  migrateLegacySharedCanvas,
  normalizeCanvasViewport,
} from '../workspace/documentCanvasUtils';
import {
  DbCanvasCardRecord,
  DbCanvasLinkRecord,
  DbCanvasRecord,
  DbCanvasStrokeRecord,
  DbClipBlobRecord,
  DbDocumentRecord,
  DbEditedPdfBlobRecord,
  DbPdfAnnotationRecord,
  DbPdfBlobRecord,
  DbPdfStrokeRecord,
  DbProjectRecord,
  getLawyerTextDb,
  isIndexedDbAvailable,
  LawyerTextDatabase,
  SyncStatus,
} from './lawyerTextDb';
import {
  LegacyMigrationOptions,
  LegacyMigrationResult,
  normalizeSnapshotToDbRecords,
  runLegacyMigrationForUser,
} from './legacyMigration';
import {
  enqueueSyncOperation,
  getSyncOutboxSummary,
  markPendingOutboxFailed,
  markSyncOperationsSynced,
  queryPendingSyncOperations,
  SyncOutboxSummary,
} from './syncOutboxService';

export interface DexieRepositoryOptions {
  db?: LawyerTextDatabase;
  defaultSyncStatus?: SyncStatus;
  migrationOptions?: Omit<LegacyMigrationOptions, 'db'>;
}

function hydratePagesWithAnnotations(
  pages: DocumentPage[],
  annotations: DbPdfAnnotationRecord[]
): DocumentPage[] {
  if (annotations.length === 0) return pages;

  const spanMap = new Map<string, TextSpanAnnotation[]>();
  const bookmarkMap = new Map<
    string,
    { bookmarked: boolean; linkedCardId?: string; linkedLabel?: string }
  >();

  for (const rec of annotations) {
    const key = `${rec.pageNumber}::${rec.paragraphId}`;
    if (rec.recordKind === 'bookmark') {
      bookmarkMap.set(key, {
        bookmarked: rec.bookmarked,
        linkedCardId: rec.linkedCardId,
        linkedLabel: rec.linkedLabel,
      });
    } else if (rec.recordKind === 'span' && rec.style && rec.color) {
      const list = spanMap.get(key) ?? [];
      list.push({
        id: rec.id,
        start: rec.start ?? 0,
        end: rec.end ?? 0,
        style: rec.style,
        color: rec.color,
        rects: rec.rects,
        selectedText: rec.selectedText,
      });
      spanMap.set(key, list);
    }
  }

  return pages.map((page) => ({
    ...page,
    paragraphs: page.paragraphs.map((para) => {
      const key = `${page.pageNumber}::${para.id}`;
      const spans = spanMap.get(key);
      const bm = bookmarkMap.get(key);
      return {
        ...para,
        annotations: spans ?? para.annotations ?? [],
        bookmarked: bm ? bm.bookmarked : para.bookmarked,
        linkedCardId: bm ? bm.linkedCardId : para.linkedCardId,
        linkedLabel: bm ? bm.linkedLabel : para.linkedLabel,
      };
    }),
  }));
}

/**
 * Unified Dexie v4 repository implementing `WorkspaceRepository` plus granular
 * entity CRUD, indexed queries, and truthful `syncOutbox` tracking.
 *
 * Designed to work standalone offline (IndexedDB/Dexie), as the local layer beneath
 * FirebaseWorkspaceRepository during Phase 1, and as the offline-first local layer
 * beneath a future Supabase sync adapter in later phases.
 */
export class DexieWorkspaceRepository implements WorkspaceRepository {
  readonly providerName = 'local' as const;

  private readonly customDb?: LawyerTextDatabase;
  private readonly defaultSyncStatus: SyncStatus;
  private readonly migrationOptions?: Omit<LegacyMigrationOptions, 'db'>;
  private readonly fallbackLocal = new LocalWorkspaceRepository();
  private readonly lastMigrationByUser = new Map<string, LegacyMigrationResult>();

  constructor(options?: DexieRepositoryOptions) {
    this.customDb = options?.db;
    this.defaultSyncStatus = options?.defaultSyncStatus ?? 'local_only';
    this.migrationOptions = options?.migrationOptions;
  }

  getDb(): LawyerTextDatabase | null {
    if (this.customDb) return this.customDb;
    if (!isIndexedDbAvailable()) return null;
    return getLawyerTextDb();
  }

  getLastMigrationResult(userId: string): LegacyMigrationResult | null {
    return this.lastMigrationByUser.get(userId) ?? null;
  }

  async retryMigration(userId: string): Promise<LegacyMigrationResult> {
    const db = this.getDb();
    const res = await runLegacyMigrationForUser(userId, {
      ...this.migrationOptions,
      db: db ?? undefined,
      forceRetry: true,
    });
    this.lastMigrationByUser.set(userId, res);
    return res;
  }

  async loadWorkspace(userId: string): Promise<WorkspaceSnapshot> {
    if (!userId) {
      return {
        matter: createEmptyMatter(null),
        settings: { ...DEFAULT_SETTINGS },
      };
    }

    const db = this.getDb();
    if (!db) {
      return this.fallbackLocal.loadWorkspace(userId);
    }

    try {
      // Automatically run idempotent non-destructive migration from legacy stores
      const migrationResult = await runLegacyMigrationForUser(userId, {
        ...this.migrationOptions,
        db,
      });
      this.lastMigrationByUser.set(userId, migrationResult);

      // If migration failed, safely read legacy localStorage fallback so user never loses access
      if (migrationResult.status === 'failed') {
        return this.fallbackLocal.loadWorkspace(userId);
      }

      const defaultProjectId = createUserProjectId(userId);
      let project = await db.projects.get(defaultProjectId);
      if (!project) {
        const ownedProjects = await db.projects
          .where('ownerId')
          .equals(userId)
          .filter((p) => !p.deletedAt)
          .toArray();
        project = ownedProjects[0];
      }

      if (!project || project.ownerId !== userId) {
        return {
          matter: createEmptyMatter(userId),
          settings: { ...DEFAULT_SETTINGS },
        };
      }

      const [docRecords, canvasRecords, cardRecords, linkRecords, annRecords, strokeRecords] =
        await Promise.all([
          db.documents.where('[ownerId+projectId]').equals([userId, project.id]).toArray(),
          db.canvases.where('[ownerId+projectId]').equals([userId, project.id]).toArray(),
          db.canvasCards.where('ownerId').equals(userId).toArray(),
          db.canvasLinks.where('ownerId').equals(userId).toArray(),
          db.pdfAnnotations.where('ownerId').equals(userId).toArray(),
          db.pdfStrokes.where('ownerId').equals(userId).toArray(),
        ]);

      const annsByDoc = new Map<string, DbPdfAnnotationRecord[]>();
      for (const ann of annRecords) {
        if (ann.projectId !== project.id) continue;
        const list = annsByDoc.get(ann.documentId) ?? [];
        list.push(ann);
        annsByDoc.set(ann.documentId, list);
      }

      const strokesByDoc = new Map<string, FreehandStroke[]>();
      for (const stroke of strokeRecords) {
        if (stroke.projectId !== project.id) continue;
        const list = strokesByDoc.get(stroke.documentId) ?? [];
        list.push({
          id: stroke.id,
          pageNumber: stroke.pageNumber,
          color: stroke.color,
          width: stroke.width,
          opacity: stroke.opacity,
          tool: stroke.tool,
          coordSpace: stroke.coordSpace,
          points: stroke.points,
        });
        strokesByDoc.set(stroke.documentId, list);
      }

      const toLegalDocument = (rec: DbDocumentRecord): LegalDocument => ({
        id: rec.id,
        ownerId: rec.ownerId,
        filename: rec.filename,
        icon: rec.icon,
        storagePath: rec.storagePath,
        driveFileId: rec.driveFileId,
        driveFolderId: rec.driveFolderId,
        fileSize: rec.fileSize,
        mimeType: rec.mimeType,
        uploadStatus: rec.uploadStatus,
        uploadedAt: rec.uploadedAt,
        lastModifiedAt: rec.lastModifiedAt,
        editedDriveFileId: rec.editedDriveFileId,
        editedDriveFileIds: rec.editedDriveFileIds,
        editedFilename: rec.editedFilename,
        editedVersionCount: rec.editedVersionCount,
        editedUpdatedAt: rec.editedUpdatedAt,
        totalPages: rec.totalPages,
        currentPage: rec.currentPage,
        pages: hydratePagesWithAnnotations(rec.pages ?? [], annsByDoc.get(rec.id) ?? []),
        strokes: strokesByDoc.get(rec.id) ?? [],
      });

      const openDocuments: LegalDocument[] = [];
      const closedDocuments: LegalDocument[] = [];
      for (const rec of docRecords) {
        const legalDoc = toLegalDocument(rec);
        if (rec.isClosed) closedDocuments.push(legalDoc);
        else openDocuments.push(legalDoc);
      }

      const cardsByDoc = new Map<string, CanvasCard[]>();
      for (const card of cardRecords) {
        if (card.projectId !== project.id) continue;
        const {
          canvasId: _cId,
          projectId: _pId,
          ownerId: _oId,
          updatedAt: _uAt,
          syncStatus: _sStat,
          ...plainCard
        } = card;
        void _cId;
        void _pId;
        void _oId;
        void _uAt;
        void _sStat;
        const list = cardsByDoc.get(card.documentId) ?? [];
        list.push(plainCard);
        cardsByDoc.set(card.documentId, list);
      }

      const linksByDoc = new Map<string, CanvasLink[]>();
      for (const link of linkRecords) {
        if (link.projectId !== project.id) continue;
        const {
          canvasId: _cId,
          projectId: _pId,
          ownerId: _oId,
          updatedAt: _uAt,
          syncStatus: _sStat,
          ...plainLink
        } = link;
        void _cId;
        void _pId;
        void _oId;
        void _uAt;
        void _sStat;
        const list = linksByDoc.get(link.documentId) ?? [];
        list.push(plainLink);
        linksByDoc.set(link.documentId, list);
      }

      const canvasesByDocId: Record<string, DocumentCanvasState> = {};
      for (const canvas of canvasRecords) {
        canvasesByDocId[canvas.documentId] = {
          canvasId: canvas.canvasId || createDocumentCanvasId(canvas.documentId),
          documentId: canvas.documentId,
          driveFileId: canvas.driveFileId,
          cards: cardsByDoc.get(canvas.documentId) ?? [],
          links: linksByDoc.get(canvas.documentId) ?? [],
          viewport: normalizeCanvasViewport(canvas.viewport),
          selectedCardId: canvas.selectedCardId ?? null,
          preferences: canvas.preferences ?? {
            showGridDots: project.settings?.showGridDots ?? DEFAULT_SETTINGS.showGridDots,
            backgroundTone: 'default',
          },
          updatedAt: canvas.updatedAt,
        };
      }

      const settings: WorkspaceSettings = {
        ...DEFAULT_SETTINGS,
        ...(project.settings ?? {}),
      };

      const reconstructedMatter: MatterWorkspace = {
        id: project.id,
        ownerId: userId,
        title: project.title,
        court: project.court,
        activeDocId:
          openDocuments.some((d) => d.id === project.activeDocId)
            ? project.activeDocId
            : openDocuments[0]?.id ?? '',
        documents: openDocuments,
        closedDocuments,
        cards: [],
        links: [],
        canvasesByDocId,
        legacySharedCanvas: project.legacySharedCanvas,
        updatedAt: project.updatedAt,
      };

      return {
        matter: migrateLegacySharedCanvas(reconstructedMatter, settings.showGridDots),
        settings,
      };
    } catch {
      return this.fallbackLocal.loadWorkspace(userId);
    }
  }

  async saveWorkspace(userId: string, snapshot: WorkspaceSnapshot): Promise<void> {
    if (!userId) return;
    const db = this.getDb();
    if (!db) {
      await this.fallbackLocal.saveWorkspace(userId, snapshot);
      return;
    }

    const now = new Date().toISOString();
    const syncStatus: SyncStatus = this.defaultSyncStatus;
    const normalized = normalizeSnapshotToDbRecords(userId, snapshot, syncStatus, now);
    const projectId = normalized.project.id;

    await db.transaction(
      'rw',
      [
        db.projects,
        db.documents,
        db.canvases,
        db.canvasCards,
        db.canvasLinks,
        db.pdfAnnotations,
        db.pdfStrokes,
      ],
      async () => {
        await db.projects.put(normalized.project);

        // Replace project-scoped document records cleanly (keep untouched documents from other projects)
        const existingDocs = await db.documents
          .where('[ownerId+projectId]')
          .equals([userId, projectId])
          .toArray();
        const nextDocIds = new Set(normalized.documents.map((d) => d.id));
        const staleDocIds = existingDocs.filter((d) => !nextDocIds.has(d.id)).map((d) => d.id);
        if (staleDocIds.length > 0) {
          await db.documents.bulkDelete(staleDocIds);
        }
        if (normalized.documents.length > 0) {
          await db.documents.bulkPut(normalized.documents);
        }

        // Replace project-scoped canvases, cards, and links
        const existingCanvases = await db.canvases
          .where('[ownerId+projectId]')
          .equals([userId, projectId])
          .toArray();
        const nextCanvasIds = new Set(normalized.canvases.map((c) => c.canvasId));
        const staleCanvasIds = existingCanvases
          .filter((c) => !nextCanvasIds.has(c.canvasId))
          .map((c) => c.canvasId);
        if (staleCanvasIds.length > 0) {
          await db.canvases.bulkDelete(staleCanvasIds);
        }
        if (normalized.canvases.length > 0) {
          await db.canvases.bulkPut(normalized.canvases);
        }

        const existingCards = await db.canvasCards
          .where('ownerId')
          .equals(userId)
          .filter((c) => c.projectId === projectId)
          .toArray();
        const nextCardIds = new Set(normalized.canvasCards.map((c) => c.id));
        const staleCardIds = existingCards.filter((c) => !nextCardIds.has(c.id)).map((c) => c.id);
        if (staleCardIds.length > 0) {
          await db.canvasCards.bulkDelete(staleCardIds);
        }
        if (normalized.canvasCards.length > 0) {
          await db.canvasCards.bulkPut(normalized.canvasCards);
        }

        const existingLinks = await db.canvasLinks
          .where('ownerId')
          .equals(userId)
          .filter((l) => l.projectId === projectId)
          .toArray();
        const nextLinkIds = new Set(normalized.canvasLinks.map((l) => l.id));
        const staleLinkIds = existingLinks.filter((l) => !nextLinkIds.has(l.id)).map((l) => l.id);
        if (staleLinkIds.length > 0) {
          await db.canvasLinks.bulkDelete(staleLinkIds);
        }
        if (normalized.canvasLinks.length > 0) {
          await db.canvasLinks.bulkPut(normalized.canvasLinks);
        }

        // Replace project-scoped PDF annotations & strokes
        const existingAnns = await db.pdfAnnotations
          .where('ownerId')
          .equals(userId)
          .filter((a) => a.projectId === projectId)
          .toArray();
        const nextAnnIds = new Set(normalized.pdfAnnotations.map((a) => a.id));
        const staleAnnIds = existingAnns.filter((a) => !nextAnnIds.has(a.id)).map((a) => a.id);
        if (staleAnnIds.length > 0) {
          await db.pdfAnnotations.bulkDelete(staleAnnIds);
        }
        if (normalized.pdfAnnotations.length > 0) {
          await db.pdfAnnotations.bulkPut(normalized.pdfAnnotations);
        }

        const existingStrokes = await db.pdfStrokes
          .where('ownerId')
          .equals(userId)
          .filter((s) => s.projectId === projectId)
          .toArray();
        const nextStrokeIds = new Set(normalized.pdfStrokes.map((s) => s.id));
        const staleStrokeIds = existingStrokes
          .filter((s) => !nextStrokeIds.has(s.id))
          .map((s) => s.id);
        if (staleStrokeIds.length > 0) {
          await db.pdfStrokes.bulkDelete(staleStrokeIds);
        }
        if (normalized.pdfStrokes.length > 0) {
          await db.pdfStrokes.bulkPut(normalized.pdfStrokes);
        }
      }
    );

    // Enqueue deduplicated outbox entry for project state (truthful local_only or pending_sync)
    await enqueueSyncOperation(db, {
      ownerId: userId,
      projectId,
      entityType: 'project',
      entityId: projectId,
      operation: 'upsert',
      status: syncStatus,
      payloadSummary: `Project "${normalized.project.title}" (${normalized.documents.length} docs)`,
    });
  }

  async deleteDocumentPermanently(
    userId: string,
    projectId: string,
    documentItem: LegalDocument,
    options?: DeleteDocumentOptions
  ): Promise<void> {
    const db = this.getDb();
    if (!db) {
      await this.fallbackLocal.deleteDocumentPermanently(userId, projectId, documentItem, options);
      return;
    }

    const recordKey = `${userId}::${documentItem.id}`;
    const canvasId = createDocumentCanvasId(documentItem.id);

    await db.transaction(
      'rw',
      [
        db.documents,
        db.pdfBlobs,
        db.clipBlobs,
        db.pdfAnnotations,
        db.pdfStrokes,
        db.pdfEditSessions,
        db.editedPdfBlobs,
        db.canvases,
        db.canvasCards,
        db.canvasLinks,
        db.canvasStrokes,
      ],
      async () => {
        await db.documents.delete(documentItem.id);

        if (documentItem.storagePath) {
          await db.pdfBlobs.delete(documentItem.storagePath);
        }
        const docBlobs = await db.pdfBlobs
          .where('[ownerId+docId]')
          .equals([userId, documentItem.id])
          .toArray();
        if (docBlobs.length > 0) {
          await db.pdfBlobs.bulkDelete(docBlobs.map((b) => b.storagePath));
        }

        const docAnns = await db.pdfAnnotations
          .where('[ownerId+documentId]')
          .equals([userId, documentItem.id])
          .toArray();
        if (docAnns.length > 0) {
          await db.pdfAnnotations.bulkDelete(docAnns.map((a) => a.id));
        }

        const docStrokes = await db.pdfStrokes
          .where('[ownerId+documentId]')
          .equals([userId, documentItem.id])
          .toArray();
        if (docStrokes.length > 0) {
          await db.pdfStrokes.bulkDelete(docStrokes.map((s) => s.id));
        }

        await db.pdfEditSessions.delete(recordKey);
        await db.editedPdfBlobs.delete(recordKey);

        if (options?.deleteCanvas) {
          await db.canvases.delete(canvasId);
          const cards = await db.canvasCards
            .where('[ownerId+documentId]')
            .equals([userId, documentItem.id])
            .toArray();
          if (cards.length > 0) {
            await db.canvasCards.bulkDelete(cards.map((c) => c.id));
          }
          const links = await db.canvasLinks
            .where('[ownerId+documentId]')
            .equals([userId, documentItem.id])
            .toArray();
          if (links.length > 0) {
            await db.canvasLinks.bulkDelete(links.map((l) => l.id));
          }
          const cStrokes = await db.canvasStrokes
            .where('[ownerId+documentId]')
            .equals([userId, documentItem.id])
            .toArray();
          if (cStrokes.length > 0) {
            await db.canvasStrokes.bulkDelete(cStrokes.map((s) => s.id));
          }
          const clipBlobs = await db.clipBlobs
            .where('[ownerId+docId]')
            .equals([userId, documentItem.id])
            .toArray();
          if (clipBlobs.length > 0) {
            await db.clipBlobs.bulkDelete(clipBlobs.map((b) => b.id));
          }
        }
      }
    );

    await enqueueSyncOperation(db, {
      ownerId: userId,
      projectId,
      entityType: 'document',
      entityId: documentItem.id,
      operation: 'delete',
      status: this.defaultSyncStatus,
      payloadSummary: `Deleted ${documentItem.filename}`,
    });
  }

  async resetWorkspace(userId: string): Promise<WorkspaceSnapshot> {
    const db = this.getDb();
    if (!db) {
      return this.fallbackLocal.resetWorkspace(userId);
    }

    if (userId) {
      const projectId = createUserProjectId(userId);
      await db.transaction(
        'rw',
        [
          db.projects,
          db.documents,
          db.canvases,
          db.canvasCards,
          db.canvasLinks,
          db.canvasStrokes,
          db.pdfAnnotations,
          db.pdfStrokes,
        ],
        async () => {
          await db.projects.delete(projectId);
          const docs = await db.documents
            .where('[ownerId+projectId]')
            .equals([userId, projectId])
            .toArray();
          await db.documents.bulkDelete(docs.map((d) => d.id));
          const canvases = await db.canvases
            .where('[ownerId+projectId]')
            .equals([userId, projectId])
            .toArray();
          await db.canvases.bulkDelete(canvases.map((c) => c.canvasId));
          const cards = await db.canvasCards
            .where('ownerId')
            .equals(userId)
            .filter((c) => c.projectId === projectId)
            .toArray();
          await db.canvasCards.bulkDelete(cards.map((c) => c.id));
          const links = await db.canvasLinks
            .where('ownerId')
            .equals(userId)
            .filter((l) => l.projectId === projectId)
            .toArray();
          await db.canvasLinks.bulkDelete(links.map((l) => l.id));
          const cStrokes = await db.canvasStrokes
            .where('ownerId')
            .equals(userId)
            .filter((s) => s.projectId === projectId)
            .toArray();
          await db.canvasStrokes.bulkDelete(cStrokes.map((s) => s.id));
          const anns = await db.pdfAnnotations
            .where('ownerId')
            .equals(userId)
            .filter((a) => a.projectId === projectId)
            .toArray();
          await db.pdfAnnotations.bulkDelete(anns.map((a) => a.id));
          const pStrokes = await db.pdfStrokes
            .where('ownerId')
            .equals(userId)
            .filter((s) => s.projectId === projectId)
            .toArray();
          await db.pdfStrokes.bulkDelete(pStrokes.map((s) => s.id));
        }
      );
    }

    return {
      matter: createEmptyMatter(userId),
      settings: { ...DEFAULT_SETTINGS },
    };
  }

  // ---------------------------------------------------------------------------
  // Phase 1 Granular Local Entity Operations (Projects, Documents, Blobs,
  // Annotations, Canvases, Strokes, Edited PDFs, Sync Outbox)
  // ---------------------------------------------------------------------------

  async createProject(
    ownerId: string,
    input: { id?: string; title: string; court?: string; settings?: Partial<WorkspaceSettings> }
  ): Promise<DbProjectRecord> {
    const db = this.requireDb();
    const now = new Date().toISOString();
    const record: DbProjectRecord = {
      id: input.id ?? `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      title: input.title.trim() || 'Untitled Legal Matter',
      court: input.court?.trim() ?? '',
      activeDocId: '',
      settings: { ...DEFAULT_SETTINGS, ...(input.settings ?? {}) },
      createdAt: now,
      updatedAt: now,
      syncStatus: this.defaultSyncStatus,
    };
    await db.projects.put(record);
    await enqueueSyncOperation(db, {
      ownerId,
      projectId: record.id,
      entityType: 'project',
      entityId: record.id,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
    return record;
  }

  async updateProject(
    ownerId: string,
    projectId: string,
    patch: Partial<Pick<DbProjectRecord, 'title' | 'court' | 'activeDocId' | 'settings'>>
  ): Promise<DbProjectRecord | null> {
    const db = this.requireDb();
    const existing = await db.projects.get(projectId);
    if (!existing || existing.ownerId !== ownerId || existing.deletedAt) return null;
    const updated: DbProjectRecord = {
      ...existing,
      ...patch,
      settings: patch.settings ? { ...existing.settings, ...patch.settings } : existing.settings,
      updatedAt: new Date().toISOString(),
      syncStatus: this.defaultSyncStatus,
    };
    await db.projects.put(updated);
    await enqueueSyncOperation(db, {
      ownerId,
      projectId,
      entityType: 'project',
      entityId: projectId,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
    return updated;
  }

  async deleteProjectSafely(ownerId: string, projectId: string): Promise<boolean> {
    const db = this.requireDb();
    const existing = await db.projects.get(projectId);
    if (!existing || existing.ownerId !== ownerId) return false;
    const now = new Date().toISOString();
    await db.projects.put({
      ...existing,
      deletedAt: now,
      updatedAt: now,
      syncStatus: this.defaultSyncStatus,
    });
    await enqueueSyncOperation(db, {
      ownerId,
      projectId,
      entityType: 'project',
      entityId: projectId,
      operation: 'delete',
      status: this.defaultSyncStatus,
    });
    return true;
  }

  async listProjects(ownerId: string): Promise<DbProjectRecord[]> {
    const db = this.requireDb();
    return db.projects
      .where('ownerId')
      .equals(ownerId)
      .filter((p) => !p.deletedAt)
      .sortBy('updatedAt');
  }

  async addDocument(record: DbDocumentRecord): Promise<DbDocumentRecord> {
    const db = this.requireDb();
    await db.documents.put(record);
    await enqueueSyncOperation(db, {
      ownerId: record.ownerId,
      projectId: record.projectId,
      entityType: 'document',
      entityId: record.id,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
    return record;
  }

  async updateDocument(
    ownerId: string,
    docId: string,
    patch: Partial<DbDocumentRecord>
  ): Promise<DbDocumentRecord | null> {
    const db = this.requireDb();
    const existing = await db.documents.get(docId);
    if (!existing || existing.ownerId !== ownerId) return null;
    const updated: DbDocumentRecord = {
      ...existing,
      ...patch,
      id: existing.id,
      ownerId: existing.ownerId,
      updatedAt: new Date().toISOString(),
    };
    await db.documents.put(updated);
    await enqueueSyncOperation(db, {
      ownerId,
      projectId: existing.projectId,
      entityType: 'document',
      entityId: docId,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
    return updated;
  }

  async listDocuments(ownerId: string, projectId: string): Promise<DbDocumentRecord[]> {
    const db = this.requireDb();
    return db.documents.where('[ownerId+projectId]').equals([ownerId, projectId]).toArray();
  }

  async savePdfBlobRecord(record: DbPdfBlobRecord): Promise<void> {
    const db = this.requireDb();
    await db.pdfBlobs.put(record);
  }

  async loadPdfBlobRecord(ownerId: string, storagePath: string): Promise<DbPdfBlobRecord | null> {
    const db = this.requireDb();
    const record = await db.pdfBlobs.get(storagePath);
    if (!record || record.ownerId !== ownerId) return null;
    return record;
  }

  async saveClipBlobRecord(record: DbClipBlobRecord): Promise<void> {
    const db = this.requireDb();
    await db.clipBlobs.put(record);
  }

  async loadClipBlobRecord(ownerId: string, clipBlobId: string): Promise<DbClipBlobRecord | null> {
    const db = this.requireDb();
    const record = await db.clipBlobs.get(clipBlobId);
    if (!record || record.ownerId !== ownerId) return null;
    return record;
  }

  async deleteClipBlobRecord(ownerId: string, clipBlobId: string): Promise<void> {
    const db = this.requireDb();
    const existing = await db.clipBlobs.get(clipBlobId);
    if (existing && existing.ownerId === ownerId) {
      await db.clipBlobs.delete(clipBlobId);
    }
  }

  async saveAnnotations(
    ownerId: string,
    documentId: string,
    records: DbPdfAnnotationRecord[]
  ): Promise<void> {
    const db = this.requireDb();
    await db.transaction('rw', db.pdfAnnotations, async () => {
      if (records.length > 0) {
        await db.pdfAnnotations.bulkPut(records.map((r) => ({ ...r, ownerId, documentId })));
      }
    });
    await enqueueSyncOperation(db, {
      ownerId,
      projectId: records[0]?.projectId,
      entityType: 'pdf_annotation',
      entityId: documentId,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
  }

  async loadAnnotations(ownerId: string, documentId: string): Promise<DbPdfAnnotationRecord[]> {
    const db = this.requireDb();
    return db.pdfAnnotations.where('[ownerId+documentId]').equals([ownerId, documentId]).toArray();
  }

  async queryAnnotationsByPage(
    ownerId: string,
    documentId: string,
    pageNumber: number
  ): Promise<DbPdfAnnotationRecord[]> {
    const db = this.requireDb();
    return db.pdfAnnotations
      .where('[ownerId+documentId+pageNumber]')
      .equals([ownerId, documentId, pageNumber])
      .toArray();
  }

  async saveCanvas(record: DbCanvasRecord): Promise<void> {
    const db = this.requireDb();
    await db.canvases.put(record);
    await enqueueSyncOperation(db, {
      ownerId: record.ownerId,
      projectId: record.projectId,
      entityType: 'canvas',
      entityId: record.canvasId,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
  }

  async saveCanvasCards(
    ownerId: string,
    documentId: string,
    cards: DbCanvasCardRecord[]
  ): Promise<void> {
    const db = this.requireDb();
    await db.transaction('rw', db.canvasCards, async () => {
      const existing = await db.canvasCards
        .where('[ownerId+documentId]')
        .equals([ownerId, documentId])
        .toArray();
      const nextIds = new Set(cards.map((c) => c.id));
      const stale = existing.filter((c) => !nextIds.has(c.id)).map((c) => c.id);
      if (stale.length > 0) await db.canvasCards.bulkDelete(stale);
      if (cards.length > 0) await db.canvasCards.bulkPut(cards);
    });
    await enqueueSyncOperation(db, {
      ownerId,
      projectId: cards[0]?.projectId,
      entityType: 'canvas_card',
      entityId: documentId,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
  }

  async saveCanvasLinks(
    ownerId: string,
    documentId: string,
    links: DbCanvasLinkRecord[]
  ): Promise<void> {
    const db = this.requireDb();
    await db.transaction('rw', db.canvasLinks, async () => {
      const existing = await db.canvasLinks
        .where('[ownerId+documentId]')
        .equals([ownerId, documentId])
        .toArray();
      const nextIds = new Set(links.map((l) => l.id));
      const stale = existing.filter((l) => !nextIds.has(l.id)).map((l) => l.id);
      if (stale.length > 0) await db.canvasLinks.bulkDelete(stale);
      if (links.length > 0) await db.canvasLinks.bulkPut(links);
    });
    await enqueueSyncOperation(db, {
      ownerId,
      projectId: links[0]?.projectId,
      entityType: 'canvas_link',
      entityId: documentId,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
  }

  async savePdfStrokes(
    ownerId: string,
    documentId: string,
    strokes: DbPdfStrokeRecord[]
  ): Promise<void> {
    const db = this.requireDb();
    await db.transaction('rw', db.pdfStrokes, async () => {
      const existing = await db.pdfStrokes
        .where('[ownerId+documentId]')
        .equals([ownerId, documentId])
        .toArray();
      const nextIds = new Set(strokes.map((s) => s.id));
      const stale = existing.filter((s) => !nextIds.has(s.id)).map((s) => s.id);
      if (stale.length > 0) await db.pdfStrokes.bulkDelete(stale);
      if (strokes.length > 0) await db.pdfStrokes.bulkPut(strokes);
    });
    await enqueueSyncOperation(db, {
      ownerId,
      projectId: strokes[0]?.projectId,
      entityType: 'pdf_stroke',
      entityId: documentId,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
  }

  async loadPdfStrokesByPage(
    ownerId: string,
    documentId: string,
    pageNumber: number
  ): Promise<DbPdfStrokeRecord[]> {
    const db = this.requireDb();
    return db.pdfStrokes
      .where('[ownerId+documentId+pageNumber]')
      .equals([ownerId, documentId, pageNumber])
      .toArray();
  }

  async saveCanvasStrokes(
    ownerId: string,
    documentId: string,
    strokes: DbCanvasStrokeRecord[]
  ): Promise<void> {
    const db = this.requireDb();
    await db.transaction('rw', db.canvasStrokes, async () => {
      const existing = await db.canvasStrokes
        .where('[ownerId+documentId]')
        .equals([ownerId, documentId])
        .toArray();
      const nextIds = new Set(strokes.map((s) => s.id));
      const stale = existing.filter((s) => !nextIds.has(s.id)).map((s) => s.id);
      if (stale.length > 0) await db.canvasStrokes.bulkDelete(stale);
      if (strokes.length > 0) await db.canvasStrokes.bulkPut(strokes);
    });
    await enqueueSyncOperation(db, {
      ownerId,
      projectId: strokes[0]?.projectId,
      entityType: 'canvas_stroke',
      entityId: documentId,
      operation: 'upsert',
      status: this.defaultSyncStatus,
    });
  }

  async loadCanvasStrokes(ownerId: string, documentId: string): Promise<DbCanvasStrokeRecord[]> {
    const db = this.requireDb();
    return db.canvasStrokes.where('[ownerId+documentId]').equals([ownerId, documentId]).toArray();
  }

  async saveEditedPdfRecord(record: DbEditedPdfBlobRecord): Promise<void> {
    const db = this.requireDb();
    await db.editedPdfBlobs.put(record);
    await enqueueSyncOperation(db, {
      ownerId: record.ownerId,
      entityType: 'edited_pdf_blob',
      entityId: record.recordKey,
      operation: 'upsert',
      status: 'local_only',
      payloadSummary: `${record.filename} (${record.sizeBytes} bytes)`,
    });
  }

  async loadEditedPdfRecord(
    ownerId: string,
    docId: string
  ): Promise<DbEditedPdfBlobRecord | null> {
    const db = this.requireDb();
    const record = await db.editedPdfBlobs.get(`${ownerId}::${docId}`);
    if (!record || record.ownerId !== ownerId) return null;
    return record;
  }

  async queryPendingSyncOperations(ownerId: string) {
    const db = this.getDb();
    if (!db) return [];
    return queryPendingSyncOperations(db, ownerId);
  }

  async getSyncSummary(ownerId: string): Promise<SyncOutboxSummary> {
    const db = this.getDb();
    if (!db) {
      return {
        localOnlyCount: 0,
        pendingSyncCount: 0,
        failedCount: 0,
        syncedCount: 0,
        totalUnsyncedCount: 0,
      };
    }
    return getSyncOutboxSummary(db, ownerId);
  }

  async markAllOutboxSynced(ownerId: string): Promise<number> {
    const db = this.getDb();
    if (!db) return 0;
    return markSyncOperationsSynced(db, ownerId);
  }

  async markAllOutboxFailed(ownerId: string, errorMessage: string): Promise<number> {
    const db = this.getDb();
    if (!db) return 0;
    return markPendingOutboxFailed(db, ownerId, errorMessage);
  }

  private requireDb(): LawyerTextDatabase {
    const db = this.getDb();
    if (!db) {
      throw new Error('Local IndexedDB storage is unavailable in this browser environment.');
    }
    return db;
  }
}
