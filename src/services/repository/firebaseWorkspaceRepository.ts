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
import { CanvasCard, CanvasLink, LegalDocument } from '../../types/workspace';
import {
  auth,
  db,
  getFirebaseConfigSummary,
  handleFirestoreError,
  OperationType,
} from '../firebase/firebaseApp';
import { deletePrivatePdf, getPrivatePdfDownloadUrl } from '../firebase/storageService';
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

function buildFallbackDocumentFromMetadata(
  docId: string,
  data: Record<string, unknown>,
  downloadUrl?: string
): LegalDocument {
  const filename = typeof data.filename === 'string' && data.filename ? data.filename : 'Document.pdf';
  const totalPages = clamp(Math.round(Number(data.totalPages ?? 1)), 1, 5000);
  const currentPage = clamp(Math.round(Number(data.currentPage ?? 1)), 1, totalPages);
  const icon =
    data.icon === 'description' || data.icon === 'gavel' ? data.icon : 'picture_as_pdf';
  const storagePath = typeof data.storagePath === 'string' ? data.storagePath : undefined;

  return {
    id: docId,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined,
    filename,
    icon,
    storagePath: storagePath || undefined,
    downloadUrl,
    totalPages,
    currentPage,
    strokes: [],
    pages: [
      {
        pageNumber: currentPage,
        courtHeader: 'CLOUD LEGAL AUTHORITY',
        caseTitle: filename.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
        citationLine: storagePath
          ? 'Stored securely in your private Firebase Storage library'
          : 'Synced document record',
        paragraphs: [
          {
            id: `${docId}-p-1`,
            number: '1',
            text: storagePath
              ? 'This PDF is stored in your private Firebase Storage library. Use the viewer or add notes on the research canvas.'
              : 'Synced document metadata loaded from your private workspace.',
            annotations: [],
          },
        ],
      },
    ],
  };
}

/**
 * User-isolated Cloud Firestore & Storage workspace repository.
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

      const mergedOpenDocs: LegalDocument[] = [...localSnapshot.matter.documents];
      const mergedClosedDocs: LegalDocument[] = [...(localSnapshot.matter.closedDocuments ?? [])];

      for (const remoteDoc of docsSnap.docs) {
        const data = remoteDoc.data();
        const remoteId = remoteDoc.id;
        const inOpen = localDocMap.get(remoteId);
        const inClosed = localClosedMap.get(remoteId);

        if (inOpen) {
          if (typeof data.storagePath === 'string' && data.storagePath && !inOpen.storagePath) {
            inOpen.storagePath = data.storagePath;
          }
          continue;
        }
        if (inClosed) {
          continue;
        }

        // Document exists in user's Firestore (e.g. uploaded from another device)
        let downloadUrl: string | undefined;
        if (typeof data.storagePath === 'string' && data.storagePath) {
          try {
            downloadUrl = await getPrivatePdfDownloadUrl(data.storagePath);
          } catch {
            downloadUrl = undefined;
          }
        }
        mergedOpenDocs.push(buildFallbackDocumentFromMetadata(remoteId, data, downloadUrl));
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

      // Sync user's documents & notes using owner-filtered queries
      const [existingDocsSnap, existingNotesSnap] = await Promise.all([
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
      ]);

      const existingDocsMap = new Map(existingDocsSnap.docs.map((d) => [d.id, d.data()]));
      const existingNotesMap = new Map(existingNotesSnap.docs.map((d) => [d.id, d.data()]));

      const batch = writeBatch(db);
      let pendingWrites = 0;

      // Sync both open documents and closed (retained-in-cloud) documents
      const allTrackedDocs = [
        ...snapshot.matter.documents,
        ...(snapshot.matter.closedDocuments ?? []),
      ].slice(0, 40);

      for (const documentItem of allTrackedDocs) {
        const docId = sanitizeId(documentItem.id, 'doc-item');
        const docRef = doc(db, 'projects', projectId, 'documents', docId);
        const existingDoc = existingDocsMap.get(docId);
        const safeTotalPages = clamp(Math.round(documentItem.totalPages || 1), 1, 5000);
        const safeCurrentPage = clamp(
          Math.round(documentItem.currentPage || 1),
          1,
          safeTotalPages
        );
        const safeStoragePath = (documentItem.storagePath ?? '').slice(0, 500);

        if (!existingDoc) {
          batch.set(docRef, {
            ownerId: user.uid,
            projectId,
            filename: (documentItem.filename || 'Document.pdf').slice(0, 200),
            icon: documentItem.icon,
            storagePath: safeStoragePath,
            totalPages: safeTotalPages,
            currentPage: safeCurrentPage,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          pendingWrites++;
        } else if (existingDoc.currentPage !== safeCurrentPage) {
          batch.update(docRef, {
            currentPage: safeCurrentPage,
            updatedAt: serverTimestamp(),
          });
          pendingWrites++;
        } else if (existingDoc.storagePath !== safeStoragePath && safeStoragePath) {
          batch.update(docRef, {
            filename: (documentItem.filename || 'Document.pdf').slice(0, 200),
            icon: documentItem.icon,
            storagePath: safeStoragePath,
            totalPages: safeTotalPages,
            updatedAt: serverTimestamp(),
          });
          pendingWrites++;
        }
      }

      for (const card of snapshot.matter.cards.slice(0, 60)) {
        const noteId = sanitizeId(card.id, 'note-item');
        const noteRef = doc(db, 'projects', projectId, 'notes', noteId);
        const existingNote = existingNotesMap.get(noteId);
        const safeBullets = (card.bullets ?? [])
          .slice(0, 25)
          .map((b) => String(b).slice(0, 500));

        if (!existingNote) {
          batch.set(noteRef, {
            ownerId: user.uid,
            projectId,
            cardType: card.type,
            posX: clamp(card.x, -10000, 10000),
            posY: clamp(card.y, -10000, 10000),
            width: clamp(card.width, 160, 800),
            badgeText: (card.badgeText ?? '').slice(0, 120),
            badgeTone: card.badgeTone,
            categoryLabel: (card.categoryLabel ?? '').slice(0, 80),
            title: (card.title ?? '').slice(0, 200),
            body: (card.body ?? '').slice(0, 4000),
            bullets: safeBullets,
            footerMeta: (card.footerMeta ?? '').slice(0, 160),
            sourceDocumentId: card.jumpTarget?.docId
              ? sanitizeId(card.jumpTarget.docId, '')
              : '',
            sourcePageNumber: clamp(
              Math.round(card.jumpTarget?.pageNumber ?? 0),
              0,
              5000
            ),
            sourceParagraphId: card.jumpTarget?.paragraphId
              ? sanitizeId(card.jumpTarget.paragraphId, '')
              : '',
            highlightedBorder: Boolean(card.highlightedBorder),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          pendingWrites++;
        } else {
          const nextPosX = clamp(card.x, -10000, 10000);
          const nextPosY = clamp(card.y, -10000, 10000);
          const nextWidth = clamp(card.width, 160, 800);
          if (
            existingNote.posX !== nextPosX ||
            existingNote.posY !== nextPosY ||
            existingNote.width !== nextWidth
          ) {
            batch.update(noteRef, {
              posX: nextPosX,
              posY: nextPosY,
              width: nextWidth,
              updatedAt: serverTimestamp(),
            });
            pendingWrites++;
          }
        }
      }

      if (pendingWrites > 0) {
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, projectPath);
    }
  }

  /**
   * Permanently deletes a document owned by the authenticated user:
   * 1. Verifies ownership against auth.currentUser.uid.
   * 2. Deletes the PDF object from Firebase Storage (if storagePath is present).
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

    // 1. Delete PDF file from Firebase Storage if it exists
    if (documentItem.storagePath) {
      await deletePrivatePdf(documentItem.storagePath);
    }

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
