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
  DocumentUploadStatus,
  LegalDocument,
} from '../../types/workspace';
import {
  auth,
  db,
  getFirebaseConfigSummary,
  handleFirestoreError,
  OperationType,
} from '../firebase/firebaseApp';
import { isLocalIndexedDbPath, pdfEditStorage, pdfStorageProvider } from '../storage';
import { LocalWorkspaceRepository } from './localWorkspaceRepository';
import { WorkspaceRepository, WorkspaceSnapshot } from './workspaceRepository';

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

export interface DocumentMetadataPayloadPair {
  createPayload: Record<string, unknown>;
  updatePayload: Record<string, unknown>;
  metaChanged: boolean;
  pageChanged: boolean;
  safeCurrentPage: number;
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
  const safeFilename = (documentItem.filename || 'Document.pdf').slice(0, 200);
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
      icon: documentItem.icon,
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
    };
  }

  // Never overwrite an already-persisted original Drive file ID
  const existingDriveId = sanitizeDriveId(existingDoc.driveFileId);
  const resolvedDriveFileId = existingDriveId || safeDriveFileId;
  const resolvedDriveFolderId =
    safeDriveFolderId || sanitizeDriveId(existingDoc.driveFolderId);
  const resolvedFileSize =
    safeFileSize > 0 ? safeFileSize : Number(existingDoc.fileSize ?? 0);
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
  const resolvedEditedVersionCount = Math.max(
    safeEditedVersionCount,
    Number(existingDoc.editedVersionCount ?? 0),
    resolvedEditedIds.length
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
    existingDoc.icon !== documentItem.icon ||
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

  const pageChanged = existingDoc.currentPage !== safeCurrentPage;

  const updatePayload: Record<string, unknown> = {
    filename: safeFilename,
    icon: documentItem.icon,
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
  private readonly local = new LocalWorkspaceRepository();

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
      const notesQuery = query(
        collection(db, 'projects', projectId, 'notes'),
        where('ownerId', '==', user.uid),
        limit(100)
      );
      const linksQuery = query(
        collection(db, 'projects', projectId, 'links'),
        where('ownerId', '==', user.uid),
        limit(100)
      );

      const [docsSnap, notesSnap, linksSnap] = await Promise.all([
        getDocs(docsQuery),
        getDocs(notesQuery),
        getDocs(linksQuery),
      ]);

      // Reconcile remote Firestore documents with local rich pages/annotations
      const localDocMap = new Map<string, LegalDocument>();
      for (const d of localSnapshot.matter.documents) {
        localDocMap.set(d.id, d);
      }
      const localClosedMap = new Map<string, LegalDocument>();
      for (const d of localSnapshot.matter.closedDocuments ?? []) {
        localClosedMap.set(d.id, d);
      }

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

      const remoteCards: CanvasCard[] = notesSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          type: data.cardType,
          x: Number(data.posX ?? 24),
          y: Number(data.posY ?? 24),
          width: Number(data.width ?? 288),
          badgeText: data.badgeText || undefined,
          badgeTone: data.badgeTone ?? 'neutral',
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
      });

      const remoteLinks: CanvasLink[] = linksSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          fromCardId: data.fromCardId,
          toCardId: data.toCardId,
          color: data.color === 'blue' ? 'blue' : 'neutral',
          dashed: Boolean(data.dashed),
        };
      });

      const resolvedActiveDocId =
        typeof projectData.activeDocId === 'string' &&
        mergedOpenDocs.some((d) => d.id === projectData.activeDocId)
          ? projectData.activeDocId
          : mergedOpenDocs[0]?.id ?? '';

      return {
        matter: {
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
          cards: remoteCards.length > 0 ? remoteCards : localSnapshot.matter.cards,
          links: remoteLinks.length > 0 ? remoteLinks : localSnapshot.matter.links,
        },
        settings: {
          autoSave: Boolean(projectData.autoSave ?? localSnapshot.settings.autoSave),
          showGridDots: Boolean(projectData.showGridDots ?? localSnapshot.settings.showGridDots),
          defaultHighlightColor:
            projectData.defaultHighlightColor ?? localSnapshot.settings.defaultHighlightColor,
        },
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

    const projectId = createUserProjectId(user.uid);
    const projectRef = doc(db, 'projects', projectId);
    const projectPath = `projects/${projectId}`;

    try {
      const existingProject = await getDoc(projectRef);
      const safeActiveDoc = snapshot.matter.activeDocId
        ? sanitizeId(snapshot.matter.activeDocId, '')
        : '';

      if (!existingProject.exists()) {
        await setDoc(projectRef, {
          ownerId: user.uid,
          title: (snapshot.matter.title || 'Untitled Legal Matter').slice(0, 200),
          court: (snapshot.matter.court || '').slice(0, 200),
          activeDocId: safeActiveDoc,
          autoSave: Boolean(snapshot.settings.autoSave),
          showGridDots: Boolean(snapshot.settings.showGridDots),
          defaultHighlightColor: snapshot.settings.defaultHighlightColor,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const prev = existingProject.data();
        const nextTitle = (snapshot.matter.title || 'Untitled Legal Matter').slice(0, 200);
        const nextCourt = (snapshot.matter.court || '').slice(0, 200);
        if (prev.title !== nextTitle || prev.court !== nextCourt) {
          await updateDoc(projectRef, {
            title: nextTitle,
            court: nextCourt,
            updatedAt: serverTimestamp(),
          });
        }
        if (prev.activeDocId !== safeActiveDoc) {
          await updateDoc(projectRef, {
            activeDocId: safeActiveDoc,
            updatedAt: serverTimestamp(),
          });
        }
        if (
          prev.autoSave !== snapshot.settings.autoSave ||
          prev.showGridDots !== snapshot.settings.showGridDots ||
          prev.defaultHighlightColor !== snapshot.settings.defaultHighlightColor
        ) {
          await updateDoc(projectRef, {
            autoSave: Boolean(snapshot.settings.autoSave),
            showGridDots: Boolean(snapshot.settings.showGridDots),
            defaultHighlightColor: snapshot.settings.defaultHighlightColor,
            updatedAt: serverTimestamp(),
          });
        }
      }

      // Sync user's documents, notes, and connector links using owner-filtered queries
      const [existingDocsSnap, existingNotesSnap, existingLinksSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'projects', projectId, 'documents'),
            where('ownerId', '==', user.uid),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, 'projects', projectId, 'notes'),
            where('ownerId', '==', user.uid),
            limit(100)
          )
        ),
        getDocs(
          query(
            collection(db, 'projects', projectId, 'links'),
            where('ownerId', '==', user.uid),
            limit(100)
          )
        ),
      ]);

      const existingDocsMap = new Map(existingDocsSnap.docs.map((d) => [d.id, d.data()]));
      const existingNotesMap = new Map(existingNotesSnap.docs.map((d) => [d.id, d.data()]));
      const existingLinksMap = new Map(existingLinksSnap.docs.map((d) => [d.id, d.data()]));

      // Phase A: Delete removed links first (before removing any notes they reference)
      const activeCardIds = new Set(
        snapshot.matter.cards.slice(0, 60).map((c) => sanitizeId(c.id, 'note-item'))
      );
      const activeLinkIds = new Set(
        snapshot.matter.links.slice(0, 100).map((l) => sanitizeId(l.id, 'link-item'))
      );

      const cleanupBatch = writeBatch(db);
      let cleanupWrites = 0;

      for (const [existingLinkId] of existingLinksMap) {
        if (!activeLinkIds.has(existingLinkId)) {
          cleanupBatch.delete(doc(db, 'projects', projectId, 'links', existingLinkId));
          cleanupWrites++;
        }
      }
      if (cleanupWrites > 0) {
        await cleanupBatch.commit();
      }

      // Phase B: Sync documents (creates + updates) and notes (creates + position/content updates + deletes)
      const primaryBatch = writeBatch(db);
      let primaryWrites = 0;
      const secondaryUpdates: Array<() => Promise<void>> = [];

      const allTrackedDocs = [
        ...snapshot.matter.documents,
        ...(snapshot.matter.closedDocuments ?? []),
      ].slice(0, 40);

      for (const documentItem of allTrackedDocs) {
        const docId = sanitizeId(documentItem.id, 'doc-item');
        const docRef = doc(db, 'projects', projectId, 'documents', docId);
        const existingDoc = existingDocsMap.get(docId);
        const mapped = buildFirestoreDocumentMetadataPayload(
          user.uid,
          projectId,
          documentItem,
          existingDoc,
          serverTimestamp()
        );

        if (!existingDoc) {
          primaryBatch.set(docRef, mapped.createPayload);
          primaryWrites++;
        } else if (mapped.metaChanged) {
          primaryBatch.update(docRef, mapped.updatePayload);
          primaryWrites++;
          if (mapped.pageChanged) {
            secondaryUpdates.push(() =>
              updateDoc(docRef, {
                currentPage: mapped.safeCurrentPage,
                updatedAt: serverTimestamp(),
              })
            );
          }
        } else if (mapped.pageChanged) {
          primaryBatch.update(docRef, {
            currentPage: mapped.safeCurrentPage,
            updatedAt: serverTimestamp(),
          });
          primaryWrites++;
        }
      }

      for (const card of snapshot.matter.cards.slice(0, 60)) {
        const noteId = sanitizeId(card.id, 'note-item');
        const noteRef = doc(db, 'projects', projectId, 'notes', noteId);
        const existingNote = existingNotesMap.get(noteId);
        const safeBullets = (card.bullets ?? [])
          .slice(0, 25)
          .map((b) => String(b).slice(0, 500));
        const nextPosX = clamp(card.x, -10000, 10000);
        const nextPosY = clamp(card.y, -10000, 10000);
        const nextWidth = clamp(card.width, 160, 800);
        const nextBadgeText = (card.badgeText ?? '').slice(0, 120);
        const nextCategoryLabel = (card.categoryLabel ?? '').slice(0, 80);
        const nextTitle = (card.title ?? '').slice(0, 200);
        const nextBody = (card.body ?? '').slice(0, 4000);
        const nextFooterMeta = (card.footerMeta ?? '').slice(0, 160);
        const nextHighlightedBorder = Boolean(card.highlightedBorder);

        if (!existingNote) {
          primaryBatch.set(noteRef, {
            ownerId: user.uid,
            projectId,
            cardType: card.type,
            posX: nextPosX,
            posY: nextPosY,
            width: nextWidth,
            badgeText: nextBadgeText,
            badgeTone: card.badgeTone,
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
          });
          primaryWrites++;
        } else {
          const geometryChanged =
            existingNote.posX !== nextPosX ||
            existingNote.posY !== nextPosY ||
            existingNote.width !== nextWidth;

          const contentChanged =
            (existingNote.badgeText ?? '') !== nextBadgeText ||
            existingNote.badgeTone !== card.badgeTone ||
            (existingNote.categoryLabel ?? '') !== nextCategoryLabel ||
            (existingNote.title ?? '') !== nextTitle ||
            (existingNote.body ?? '') !== nextBody ||
            !arraysEqual(existingNote.bullets ?? [], safeBullets) ||
            (existingNote.footerMeta ?? '') !== nextFooterMeta ||
            Boolean(existingNote.highlightedBorder) !== nextHighlightedBorder;

          if (geometryChanged) {
            primaryBatch.update(noteRef, {
              posX: nextPosX,
              posY: nextPosY,
              width: nextWidth,
              updatedAt: serverTimestamp(),
            });
            primaryWrites++;
          }

          if (contentChanged) {
            const contentPayload = {
              badgeText: nextBadgeText,
              badgeTone: card.badgeTone,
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
              secondaryUpdates.push(() => updateDoc(noteRef, contentPayload));
            } else {
              primaryBatch.update(noteRef, contentPayload);
              primaryWrites++;
            }
          }
        }
      }

      // Delete note cards that were explicitly removed by the user
      for (const [existingNoteId] of existingNotesMap) {
        if (!activeCardIds.has(existingNoteId)) {
          primaryBatch.delete(doc(db, 'projects', projectId, 'notes', existingNoteId));
          primaryWrites++;
        }
      }

      if (primaryWrites > 0) {
        await primaryBatch.commit();
      }

      for (const runUpdate of secondaryUpdates) {
        await runUpdate();
      }

      // Phase C: Sync connector links AFTER notes exist (satisfies firestore.rules referential integrity)
      const linkBatch = writeBatch(db);
      let linkWrites = 0;

      for (const link of snapshot.matter.links.slice(0, 100)) {
        const linkId = sanitizeId(link.id, 'link-item');
        const fromId = sanitizeId(link.fromCardId, '');
        const toId = sanitizeId(link.toCardId, '');
        if (!fromId || !toId || fromId === toId) continue;
        if (!activeCardIds.has(fromId) || !activeCardIds.has(toId)) continue;

        const linkRef = doc(db, 'projects', projectId, 'links', linkId);
        const existingLink = existingLinksMap.get(linkId);
        const nextColor = link.color === 'blue' ? 'blue' : 'neutral';
        const nextDashed = Boolean(link.dashed);

        if (!existingLink) {
          linkBatch.set(linkRef, {
            ownerId: user.uid,
            projectId,
            fromCardId: fromId,
            toCardId: toId,
            color: nextColor,
            dashed: nextDashed,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          linkWrites++;
        } else if (
          existingLink.color !== nextColor ||
          Boolean(existingLink.dashed) !== nextDashed
        ) {
          linkBatch.update(linkRef, {
            color: nextColor,
            dashed: nextDashed,
            updatedAt: serverTimestamp(),
          });
          linkWrites++;
        }
      }

      if (linkWrites > 0) {
        await linkBatch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, projectPath);
    }
  }

  /**
   * Permanently deletes a document owned by the authenticated user:
   * 1. Verifies ownership against auth.currentUser.uid.
   * 2. Deletes the PDF binary from the active storage provider (IndexedDB on Spark plan).
   * 3. Deletes Firestore document metadata and any owned annotations for that document.
   */
  async deleteDocumentPermanently(
    userId: string,
    projectId: string,
    documentItem: LegalDocument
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
    : new LocalWorkspaceRepository();
}
