import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createEmptyMatter, DEFAULT_SETTINGS } from '../data/initialWorkspace';
import { DexieWorkspaceRepository } from '../services/db/dexieWorkspaceRepository';
import { createWorkspaceRepository } from '../services/repository/firebaseWorkspaceRepository';
import { DeleteDocumentOptions } from '../services/repository/workspaceRepository';
import { pdfStorageProvider } from '../services/storage';
import {
  createEmptyDocumentCanvas,
  findExistingDocumentByDriveId,
  getActiveDocumentCanvas,
  migrateLegacySharedCanvas,
  normalizeCanvasViewport,
  updateDocumentCanvas,
  withActiveCanvasMirrored,
} from '../services/workspace/documentCanvasUtils';
import {
  AnnotationColor,
  CanvasCard,
  DocumentCanvasPreferences,
  DocumentCanvasViewport,
  DocumentPage,
  LegalDocument,
  MatterWorkspace,
  PdfHighlightRect,
  PdfStrokePoint,
  PdfTool,
  StrokeCoordSpace,
  TextSpanAnnotation,
  WorkspaceSettings,
} from '../types/workspace';

function createDefaultPageEntry(docId: string, pageNumber: number): DocumentPage {
  return {
    pageNumber,
    paragraphs: [
      {
        id: `${docId}-p${pageNumber}-para-1`,
        number: `${pageNumber}.1`,
        text: `Page ${pageNumber} annotations and notes.`,
        annotations: [],
      },
    ],
  };
}

function ensurePageInDocument(doc: LegalDocument, pageNumber: number): LegalDocument {
  if (doc.pages.some((p) => p.pageNumber === pageNumber)) {
    return doc;
  }
  const nextPages = [...doc.pages, createDefaultPageEntry(doc.id, pageNumber)].sort(
    (a, b) => a.pageNumber - b.pageNumber
  );
  return {
    ...doc,
    totalPages: Math.max(doc.totalPages, pageNumber),
    pages: nextPages,
  };
}

interface WorkspaceHistoryState {
  matter: MatterWorkspace;
  past: MatterWorkspace[];
  future: MatterWorkspace[];
}

function stripTransientDocFields(docs: LegalDocument[]): Array<Omit<LegalDocument, 'cloudSyncStatus'>> {
  return docs.map(({ cloudSyncStatus: _transient, ...persisted }) => persisted);
}

function stripTransientCanvasFields(
  canvasesByDocId: MatterWorkspace['canvasesByDocId']
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [docId, canvas] of Object.entries(canvasesByDocId ?? {})) {
    if (!canvas) continue;
    const { updatedAt: _ts, ...stableCanvas } = canvas;
    result[docId] = stableCanvas;
  }
  return result;
}

function buildPersistSignature(
  matter: MatterWorkspace,
  settings: WorkspaceSettings
): string {
  return JSON.stringify({
    id: matter.id,
    title: matter.title,
    court: matter.court,
    activeDocId: matter.activeDocId,
    documents: stripTransientDocFields(matter.documents),
    closedDocuments: stripTransientDocFields(matter.closedDocuments ?? []),
    canvasesByDocId: stripTransientCanvasFields(matter.canvasesByDocId),
    legacySharedCanvas: matter.legacySharedCanvas ?? null,
    settings,
  });
}

export function useWorkspaceStore(userId: string | null) {
  const repository = useMemo(() => createWorkspaceRepository(), []);

  const [history, setHistory] = useState<WorkspaceHistoryState>(() => ({
    matter: createEmptyMatter(userId),
    past: [],
    future: [],
  }));
  const [settings, setSettings] = useState<WorkspaceSettings>(() => ({ ...DEFAULT_SETTINGS }));
  const [hydratedForUserId, setHydratedForUserId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [retryingMigration, setRetryingMigration] = useState(false);

  const [activeTool, setActiveTool] = useState<PdfTool>('highlight');
  const [activeColor, setActiveColor] = useState<AnnotationColor>(
    DEFAULT_SETTINGS.defaultHighlightColor
  );
  const [focusedCardId, setFocusedCardId] = useState<string | null>(null);
  const [focusedParagraphId, setFocusedParagraphId] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const focusCardTimerRef = useRef<number | null>(null);
  const focusParaTimerRef = useRef<number | null>(null);
  const activeUserIdRef = useRef<string | null>(userId);
  const lastSavedSignatureRef = useRef<string>('');
  const matterRef = useRef<MatterWorkspace>(history.matter);
  const settingsRef = useRef<WorkspaceSettings>(settings);
  activeUserIdRef.current = userId;
  matterRef.current = history.matter;
  settingsRef.current = settings;

  useEffect(() => {
    return () => {
      if (focusCardTimerRef.current !== null) {
        window.clearTimeout(focusCardTimerRef.current);
      }
      if (focusParaTimerRef.current !== null) {
        window.clearTimeout(focusParaTimerRef.current);
      }
    };
  }, []);

  const { matter, past, future } = history;

  const activeCanvas = useMemo(
    () => getActiveDocumentCanvas(matter, settings.showGridDots),
    [matter, settings.showGridDots]
  );

  // Hydrate strictly isolated workspace whenever authenticated userId changes
  useEffect(() => {
    let active = true;
    setFocusedCardId(null);
    setFocusedParagraphId(null);

    if (!userId) {
      const guestMatter = createEmptyMatter(null);
      const guestSettings = { ...DEFAULT_SETTINGS };
      lastSavedSignatureRef.current = buildPersistSignature(guestMatter, guestSettings);
      setHistory({ matter: guestMatter, past: [], future: [] });
      setSettings(guestSettings);
      setHydratedForUserId(null);
      return;
    }

    // Immediately clear any previous user's state before async load resolves
    setHistory({ matter: createEmptyMatter(userId), past: [], future: [] });
    setHydratedForUserId(null);

    repository
      .loadWorkspace(userId)
      .then((snapshot) => {
        if (!active) return;
        const migrationRes = repository.getLastMigrationResult?.(userId);
        if (migrationRes?.status === 'failed') {
          setMigrationError(
            migrationRes.error ||
              'Local database upgrade paused. Your previous browser data is preserved.'
          );
        } else {
          setMigrationError(null);
        }
        const migratedMatter = migrateLegacySharedCanvas(
          snapshot.matter,
          snapshot.settings.showGridDots
        );
        lastSavedSignatureRef.current = buildPersistSignature(migratedMatter, snapshot.settings);
        setHistory({ matter: migratedMatter, past: [], future: [] });
        setSettings(snapshot.settings);
        setActiveColor(snapshot.settings.defaultHighlightColor);
        setHydratedForUserId(userId);
      })
      .catch(() => {
        if (!active) return;
        const fallbackMatter = createEmptyMatter(userId);
        const fallbackSettings = { ...DEFAULT_SETTINGS };
        lastSavedSignatureRef.current = buildPersistSignature(
          fallbackMatter,
          fallbackSettings
        );
        setHistory({ matter: fallbackMatter, past: [], future: [] });
        setHydratedForUserId(userId);
      });

    return () => {
      active = false;
    };
  }, [repository, userId]);

  // Persist changes through user-scoped repository with >= 1s debounce, skipping no-op saves
  useEffect(() => {
    if (!userId || hydratedForUserId !== userId || !settings.autoSave) return;

    const signature = buildPersistSignature(matter, settings);
    if (signature === lastSavedSignatureRef.current) {
      return;
    }

    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    const targetUserId = userId;
    saveTimerRef.current = window.setTimeout(() => {
      if (activeUserIdRef.current !== targetUserId) return;
      repository
        .saveWorkspace(targetUserId, { matter, settings })
        .then(() => {
          if (activeUserIdRef.current === targetUserId) {
            lastSavedSignatureRef.current = signature;
          }
        })
        .catch(() => {
          // Local user cache already saved; errors sanitized by handleFirestoreError
        })
        .finally(() => {
          if (activeUserIdRef.current === targetUserId) {
            setSaveStatus('saved');
          }
        });
    }, 1000);

    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [matter, settings, hydratedForUserId, repository, userId]);

  // Pure atomic state transitions (zero nested setState calls inside updaters)
  const commitChange = useCallback(
    (updater: (prev: MatterWorkspace) => MatterWorkspace, recordHistory = true) => {
      setHistory((prevState) => {
        const nextRaw = updater(prevState.matter);
        if (nextRaw === prevState.matter) {
          return prevState;
        }
        const nextMatter = withActiveCanvasMirrored({
          ...nextRaw,
          updatedAt: new Date().toISOString(),
        });
        if (recordHistory) {
          return {
            matter: nextMatter,
            past: [...prevState.past.slice(-29), prevState.matter],
            future: [],
          };
        }
        return {
          ...prevState,
          matter: nextMatter,
        };
      });
    },
    []
  );

  const undo = useCallback(() => {
    setHistory((prevState) => {
      if (prevState.past.length === 0) return prevState;
      const previous = prevState.past[prevState.past.length - 1];
      return {
        matter: withActiveCanvasMirrored(previous),
        past: prevState.past.slice(0, -1),
        future: [prevState.matter, ...prevState.future.slice(0, 29)],
      };
    });
  }, []);

  const redo = useCallback(() => {
    setHistory((prevState) => {
      if (prevState.future.length === 0) return prevState;
      const next = prevState.future[0];
      return {
        matter: withActiveCanvasMirrored(next),
        past: [...prevState.past.slice(-29), prevState.matter],
        future: prevState.future.slice(1),
      };
    });
  }, []);

  const updateTitle = useCallback(
    (title: string) => commitChange((m) => ({ ...m, title }), true),
    [commitChange]
  );

  const selectDocument = useCallback(
    (docId: string) =>
      commitChange((m) => {
        if (!docId) {
          return { ...m, activeDocId: '' };
        }
        const matchedDoc =
          m.documents.find((d) => d.id === docId) ??
          (m.closedDocuments ?? []).find((d) => d.id === docId);
        const existingCanvas = m.canvasesByDocId?.[docId];
        const nextCanvases = existingCanvas
          ? m.canvasesByDocId
          : {
              ...(m.canvasesByDocId ?? {}),
              [docId]: createEmptyDocumentCanvas(docId, {
                driveFileId: matchedDoc?.driveFileId,
                showGridDots: settingsRef.current.showGridDots,
              }),
            };
        return {
          ...m,
          activeDocId: docId,
          canvasesByDocId: nextCanvases,
        };
      }, false),
    [commitChange]
  );

  const changePage = useCallback(
    (docId: string, pageNumber: number) =>
      commitChange(
        (m) => ({
          ...m,
          documents: m.documents.map((d) =>
            d.id === docId ? { ...d, currentPage: pageNumber } : d
          ),
        }),
        false
      ),
    [commitChange]
  );

  const addDocument = useCallback(
    (doc: LegalDocument) => {
      const ownedDoc: LegalDocument = {
        ...doc,
        ownerId: doc.ownerId ?? userId ?? undefined,
      };
      commitChange((m) => {
        // Deduplicate by Google Drive file ID so reopening the same Drive PDF restores its existing canvas
        const existingByDrive = ownedDoc.driveFileId
          ? findExistingDocumentByDriveId(m, ownedDoc.driveFileId)
          : null;

        if (existingByDrive) {
          const existingDoc = existingByDrive.doc;
          const mergedDoc: LegalDocument = {
            ...existingDoc,
            storagePath: ownedDoc.storagePath || existingDoc.storagePath,
            driveFileId: existingDoc.driveFileId || ownedDoc.driveFileId,
            driveFolderId: ownedDoc.driveFolderId || existingDoc.driveFolderId,
            fileSize: ownedDoc.fileSize || existingDoc.fileSize,
            uploadStatus:
              existingDoc.driveFileId || ownedDoc.driveFileId
                ? 'cloud_saved'
                : existingDoc.uploadStatus,
            cloudSyncStatus:
              existingDoc.driveFileId || ownedDoc.driveFileId
                ? 'cloud_saved'
                : existingDoc.cloudSyncStatus,
            totalPages:
              ownedDoc.totalPages > 1 ? ownedDoc.totalPages : existingDoc.totalPages,
            pages:
              ownedDoc.pages.length > existingDoc.pages.length
                ? ownedDoc.pages
                : existingDoc.pages,
            lastModifiedAt: new Date().toISOString(),
          };
          const existingCanvas =
            m.canvasesByDocId?.[existingDoc.id] ??
            createEmptyDocumentCanvas(existingDoc.id, {
              driveFileId: mergedDoc.driveFileId,
              showGridDots: settingsRef.current.showGridDots,
            });
          const nextCanvases = {
            ...(m.canvasesByDocId ?? {}),
            [existingDoc.id]: {
              ...existingCanvas,
              driveFileId: mergedDoc.driveFileId || existingCanvas.driveFileId,
            },
          };

          if (existingByDrive.isClosed) {
            return {
              ...m,
              activeDocId: existingDoc.id,
              documents: [...m.documents, mergedDoc],
              closedDocuments: (m.closedDocuments ?? []).filter((d) => d.id !== existingDoc.id),
              canvasesByDocId: nextCanvases,
            };
          }

          return {
            ...m,
            activeDocId: existingDoc.id,
            documents: m.documents.map((d) => (d.id === existingDoc.id ? mergedDoc : d)),
            canvasesByDocId: nextCanvases,
          };
        }

        // Also avoid duplicating by exact document ID
        const alreadyOpen = m.documents.some((d) => d.id === ownedDoc.id);
        const existingCanvas =
          m.canvasesByDocId?.[ownedDoc.id] ??
          createEmptyDocumentCanvas(ownedDoc.id, {
            driveFileId: ownedDoc.driveFileId,
            showGridDots: settingsRef.current.showGridDots,
          });

        return {
          ...m,
          activeDocId: ownedDoc.id,
          documents: alreadyOpen
            ? m.documents.map((d) => (d.id === ownedDoc.id ? ownedDoc : d))
            : [...m.documents, ownedDoc],
          closedDocuments: (m.closedDocuments ?? []).filter((d) => d.id !== ownedDoc.id),
          canvasesByDocId: {
            ...(m.canvasesByDocId ?? {}),
            [ownedDoc.id]: {
              ...existingCanvas,
              driveFileId: ownedDoc.driveFileId || existingCanvas.driveFileId,
            },
          },
        };
      }, true);
    },
    [commitChange, userId]
  );

  const renameDocument = useCallback(
    (docId: string, rawFilename: string) => {
      const trimmed = rawFilename.trim();
      if (!trimmed) return;
      const ensured = trimmed.toLowerCase().endsWith('.pdf') ? trimmed : `${trimmed}.pdf`;
      const safeName = ensured.slice(0, 200);

      const currentMatter = matterRef.current;
      const targetDoc =
        currentMatter.documents.find((d) => d.id === docId) ??
        (currentMatter.closedDocuments ?? []).find((d) => d.id === docId);

      if (userId && targetDoc?.storagePath && pdfStorageProvider.renamePdf) {
        pdfStorageProvider.renamePdf(userId, targetDoc.storagePath, safeName).catch(() => {});
      }

      commitChange(
        (m) => ({
          ...m,
          documents: m.documents.map((d) =>
            d.id === docId ? { ...d, filename: safeName, lastModifiedAt: new Date().toISOString() } : d
          ),
          closedDocuments: (m.closedDocuments ?? []).map((d) =>
            d.id === docId ? { ...d, filename: safeName, lastModifiedAt: new Date().toISOString() } : d
          ),
        }),
        true
      );
    },
    [commitChange, userId]
  );

  const attachLocalPdfToDocument = useCallback(
    (docId: string, storagePath: string, totalPages?: number, pages?: DocumentPage[]) => {
      commitChange(
        (m) => {
          const patchDoc = (d: LegalDocument): LegalDocument => {
            if (d.id !== docId) return d;
            const nextTotal = totalPages ? Math.max(1, totalPages) : d.totalPages;
            return {
              ...d,
              storagePath,
              downloadUrl: undefined,
              totalPages: nextTotal,
              currentPage: Math.min(Math.max(1, d.currentPage), nextTotal),
              pages: pages && pages.length > 0 ? pages : d.pages,
            };
          };
          return {
            ...m,
            documents: m.documents.map(patchDoc),
            closedDocuments: (m.closedDocuments ?? []).map(patchDoc),
          };
        },
        false
      );
    },
    [commitChange]
  );

  const updateDocumentCloudMetadata = useCallback(
    (
      docId: string,
      patch: Partial<
        Pick<
          LegalDocument,
          | 'driveFileId'
          | 'driveFolderId'
          | 'fileSize'
          | 'mimeType'
          | 'uploadStatus'
          | 'uploadedAt'
          | 'lastModifiedAt'
          | 'editedDriveFileId'
          | 'editedDriveFileIds'
          | 'editedFilename'
          | 'editedVersionCount'
          | 'editedUpdatedAt'
          | 'cloudSyncStatus'
          | 'storagePath'
          | 'totalPages'
          | 'pages'
        >
      >
    ) => {
      commitChange(
        (m) => {
          let resolvedDriveIdForCanvas: string | undefined;
          const patchDoc = (d: LegalDocument): LegalDocument => {
            if (d.id !== docId) return d;
            // Never overwrite an already-stored original driveFileId
            const preservedDriveFileId = d.driveFileId || patch.driveFileId;
            resolvedDriveIdForCanvas = preservedDriveFileId;
            const nextTotal = patch.totalPages ? Math.max(1, patch.totalPages) : d.totalPages;
            const existingEditedIds = d.editedDriveFileIds ?? [];
            let nextEditedIds = existingEditedIds;
            if (patch.editedDriveFileIds && patch.editedDriveFileIds.length > 0) {
              nextEditedIds = Array.from(
                new Set([...existingEditedIds, ...patch.editedDriveFileIds])
              ).slice(-25);
            } else if (patch.editedDriveFileId && !existingEditedIds.includes(patch.editedDriveFileId)) {
              nextEditedIds = [...existingEditedIds, patch.editedDriveFileId].slice(-25);
            }
            const resolvedUploadStatus =
              patch.uploadStatus ??
              (preservedDriveFileId ? 'cloud_saved' : d.uploadStatus ?? 'local_only');
            return {
              ...d,
              ...patch,
              driveFileId: preservedDriveFileId,
              uploadStatus: resolvedUploadStatus,
              editedDriveFileIds: nextEditedIds.length > 0 ? nextEditedIds : undefined,
              totalPages: nextTotal,
              currentPage: Math.min(Math.max(1, d.currentPage), nextTotal),
              pages: patch.pages && patch.pages.length > 0 ? patch.pages : d.pages,
              lastModifiedAt: patch.lastModifiedAt ?? new Date().toISOString(),
            };
          };

          const existingCanvas = m.canvasesByDocId?.[docId];
          const nextCanvases =
            resolvedDriveIdForCanvas && existingCanvas && !existingCanvas.driveFileId
              ? {
                  ...m.canvasesByDocId,
                  [docId]: {
                    ...existingCanvas,
                    driveFileId: resolvedDriveIdForCanvas,
                  },
                }
              : m.canvasesByDocId;

          return {
            ...m,
            documents: m.documents.map(patchDoc),
            closedDocuments: (m.closedDocuments ?? []).map(patchDoc),
            canvasesByDocId: nextCanvases,
          };
        },
        false
      );
    },
    [commitChange]
  );

  const syncDocumentPages = useCallback(
    (docId: string, totalPages: number) => {
      const safeTotal = Math.max(1, Math.min(5000, Math.round(totalPages)));
      commitChange((m) => {
        let changed = false;
        const nextDocs = m.documents.map((d) => {
          if (d.id !== docId) return d;
          const clampedCurrent = Math.min(Math.max(1, d.currentPage), safeTotal);
          if (d.totalPages === safeTotal && d.currentPage === clampedCurrent) {
            return d;
          }
          changed = true;
          return {
            ...d,
            totalPages: safeTotal,
            currentPage: clampedCurrent,
          };
        });
        return changed ? { ...m, documents: nextDocs } : m;
      }, false);
    },
    [commitChange]
  );

  /**
   * Closes a PDF tab from the active reader without deleting its cloud file,
   * Firestore metadata, or its independent Research Canvas.
   */
  const closeDocumentTab = useCallback(
    (docId: string) => {
      commitChange((m) => {
        const closingIndex = m.documents.findIndex((d) => d.id === docId);
        if (closingIndex === -1) return m;
        const closingDoc = m.documents[closingIndex];
        const remainingDocs = m.documents.filter((d) => d.id !== docId);

        let nextActiveDocId = m.activeDocId;
        if (m.activeDocId === docId) {
          const fallbackDoc =
            remainingDocs[closingIndex] ??
            remainingDocs[closingIndex - 1] ??
            remainingDocs[0];
          nextActiveDocId = fallbackDoc?.id ?? '';
        }

        const existingClosed = (m.closedDocuments ?? []).filter((d) => d.id !== docId);
        const nextClosed = [closingDoc, ...existingClosed];

        return {
          ...m,
          activeDocId: nextActiveDocId,
          documents: remainingDocs,
          closedDocuments: nextClosed,
        };
      }, true);
    },
    [commitChange]
  );

  const reopenDocument = useCallback(
    (docId: string) => {
      commitChange((m) => {
        const target = (m.closedDocuments ?? []).find((d) => d.id === docId);
        if (!target) return m;
        const existingCanvas =
          m.canvasesByDocId?.[docId] ??
          createEmptyDocumentCanvas(docId, {
            driveFileId: target.driveFileId,
            showGridDots: settingsRef.current.showGridDots,
          });
        return {
          ...m,
          activeDocId: target.id,
          documents: [...m.documents, target],
          closedDocuments: (m.closedDocuments ?? []).filter((d) => d.id !== docId),
          canvasesByDocId: {
            ...(m.canvasesByDocId ?? {}),
            [docId]: existingCanvas,
          },
        };
      }, true);
    },
    [commitChange]
  );

  /**
   * Permanently deletes a user's own PDF document from local IndexedDB storage
   * and its Firestore metadata. Only deletes the PDF's Research Canvas when
   * `options?.deleteCanvas === true` — never silently deletes canvas data.
   */
  const deleteDocumentPermanently = useCallback(
    async (docId: string, options?: DeleteDocumentOptions): Promise<void> => {
      if (!userId) {
        throw new Error('Authentication required to permanently delete documents.');
      }

      const currentMatter = matterRef.current;
      const targetDoc =
        currentMatter.documents.find((d) => d.id === docId) ??
        (currentMatter.closedDocuments ?? []).find((d) => d.id === docId);

      if (!targetDoc) return;

      await repository.deleteDocumentPermanently(userId, currentMatter.id, targetDoc, options);

      if (activeUserIdRef.current !== userId) return;
      const latestMatter = matterRef.current;
      const closingIndex = latestMatter.documents.findIndex((d) => d.id === docId);
      const remainingDocs = latestMatter.documents.filter((d) => d.id !== docId);
      let nextActiveDocId = latestMatter.activeDocId;
      if (latestMatter.activeDocId === docId) {
        const fallbackDoc =
          remainingDocs[closingIndex] ??
          remainingDocs[closingIndex - 1] ??
          remainingDocs[0];
        nextActiveDocId = fallbackDoc?.id ?? '';
      }

      const nextCanvasesByDocId = { ...(latestMatter.canvasesByDocId ?? {}) };
      if (options?.deleteCanvas) {
        delete nextCanvasesByDocId[docId];
      } else if (nextCanvasesByDocId[docId]) {
        // Preserve the user's canvas cards & links safely, clearing only broken jump targets to the deleted PDF
        nextCanvasesByDocId[docId] = {
          ...nextCanvasesByDocId[docId],
          cards: nextCanvasesByDocId[docId].cards.map((card) =>
            card.jumpTarget?.docId === docId ? { ...card, jumpTarget: undefined } : card
          ),
        };
      }

      const nextMatter = withActiveCanvasMirrored({
        ...latestMatter,
        activeDocId: nextActiveDocId,
        documents: remainingDocs,
        closedDocuments: (latestMatter.closedDocuments ?? []).filter((d) => d.id !== docId),
        canvasesByDocId: nextCanvasesByDocId,
        updatedAt: new Date().toISOString(),
      });

      const nextSig = buildPersistSignature(nextMatter, settingsRef.current);
      setHistory({ matter: nextMatter, past: [], future: [] });

      await repository
        .saveWorkspace(userId, { matter: nextMatter, settings: settingsRef.current })
        .then(() => {
          if (activeUserIdRef.current === userId) {
            lastSavedSignatureRef.current = nextSig;
          }
        })
        .catch(() => {});
    },
    [repository, userId]
  );

  const addAnnotation = useCallback(
    (
      docId: string,
      pageNumber: number,
      paragraphId: string,
      annotation: Omit<TextSpanAnnotation, 'id'>
    ) => {
      const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      commitChange(
        (m) => ({
          ...m,
          documents: m.documents.map((rawDoc) => {
            if (rawDoc.id !== docId) return rawDoc;
            const d = ensurePageInDocument(rawDoc, pageNumber);
            return {
              ...d,
              pages: d.pages.map((p) => {
                if (p.pageNumber !== pageNumber) return p;
                const targetId =
                  p.paragraphs.some((para) => para.id === paragraphId)
                    ? paragraphId
                    : p.paragraphs[0]?.id;
                return {
                  ...p,
                  paragraphs: p.paragraphs.map((para) =>
                    para.id !== targetId
                      ? para
                      : {
                          ...para,
                          annotations: [...para.annotations, { ...annotation, id }],
                        }
                  ),
                };
              }),
            };
          }),
        }),
        true
      );
    },
    [commitChange]
  );

  const clearParagraphAnnotations = useCallback(
    (docId: string, pageNumber: number, paragraphId: string) => {
      commitChange(
        (m) => ({
          ...m,
          documents: m.documents.map((d) =>
            d.id !== docId
              ? d
              : {
                  ...d,
                  pages: d.pages.map((p) =>
                    p.pageNumber !== pageNumber
                      ? p
                      : {
                          ...p,
                          paragraphs: p.paragraphs.map((para) =>
                            paragraphId === '*' || para.id === paragraphId
                              ? { ...para, annotations: [] }
                              : para
                          ),
                        }
                  ),
                }
          ),
        }),
        true
      );
    },
    [commitChange]
  );

  const toggleBookmark = useCallback(
    (docId: string, pageNumber: number, paragraphId: string) => {
      commitChange(
        (m) => ({
          ...m,
          documents: m.documents.map((rawDoc) => {
            if (rawDoc.id !== docId) return rawDoc;
            const d = ensurePageInDocument(rawDoc, pageNumber);
            return {
              ...d,
              pages: d.pages.map((p) => {
                if (p.pageNumber !== pageNumber) return p;
                const targetId =
                  p.paragraphs.some((para) => para.id === paragraphId)
                    ? paragraphId
                    : p.paragraphs[0]?.id;
                return {
                  ...p,
                  paragraphs: p.paragraphs.map((para) =>
                    para.id !== targetId
                      ? para
                      : { ...para, bookmarked: !para.bookmarked }
                  ),
                };
              }),
            };
          }),
        }),
        true
      );
    },
    [commitChange]
  );

  const addStroke = useCallback(
    (
      docId: string,
      pageNumber: number,
      points: PdfStrokePoint[],
      options?: {
        color?: string;
        width?: number;
        opacity?: number;
        tool?: 'pen' | 'highlighter';
        coordSpace?: StrokeCoordSpace;
      }
    ) => {
      if (points.length === 0) return;
      commitChange(
        (m) => ({
          ...m,
          documents: m.documents.map((d) =>
            d.id !== docId
              ? d
              : {
                  ...d,
                  strokes: [
                    ...d.strokes,
                    {
                      id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      pageNumber,
                      points,
                      color: options?.color ?? '#2563EB',
                      width: options?.width,
                      opacity: options?.opacity,
                      tool: options?.tool,
                      coordSpace: options?.coordSpace,
                    },
                  ],
                }
          ),
        }),
        true
      );
    },
    [commitChange]
  );

  const deleteStrokes = useCallback(
    (docId: string, pageNumber: number, strokeIds: string[]) => {
      if (strokeIds.length === 0) return;
      const removeSet = new Set(strokeIds);
      commitChange(
        (m) => ({
          ...m,
          documents: m.documents.map((d) =>
            d.id !== docId
              ? d
              : {
                  ...d,
                  strokes: d.strokes.filter(
                    (s) => !(s.pageNumber === pageNumber && removeSet.has(s.id))
                  ),
                }
          ),
        }),
        true
      );
    },
    [commitChange]
  );

  const clearStrokes = useCallback(
    (docId: string, pageNumber: number) => {
      commitChange(
        (m) => ({
          ...m,
          documents: m.documents.map((d) =>
            d.id !== docId
              ? d
              : { ...d, strokes: d.strokes.filter((s) => s.pageNumber !== pageNumber) }
          ),
        }),
        true
      );
    },
    [commitChange]
  );

  const addImageClipCard = useCallback(
    ({
      docId,
      pageNumber,
      clipBlobId,
      clipRect,
      imageWidth,
      imageHeight,
      citation,
      caption,
    }: {
      docId: string;
      pageNumber: number;
      clipBlobId: string;
      clipRect: PdfHighlightRect;
      imageWidth: number;
      imageHeight: number;
      citation?: string;
      caption?: string;
    }) => {
      const cardId = `clip-card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      commitChange((m) => {
        const existingDocCards = m.canvasesByDocId?.[docId]?.cards ?? [];
        const clipCount = existingDocCards.filter((c) => c.type === 'image_clip').length + 1;
        const offset = (existingDocCards.length % 5) * 26;
        const newCard: CanvasCard = {
          id: cardId,
          documentId: docId,
          type: 'image_clip',
          x: 64 + offset,
          y: 52 + offset,
          width: 312,
          badgeText: `Region Clip • p. ${pageNumber}`,
          badgeTone: 'blue',
          categoryLabel: `Clip #${clipCount}`,
          title: caption?.trim() || `Page ${pageNumber} Region Excerpt`,
          body: '',
          footerMeta: citation || `Page ${pageNumber}`,
          highlightedBorder: true,
          clipBlobId,
          clipRect,
          imageWidth,
          imageHeight,
          jumpTarget: {
            docId,
            pageNumber,
            paragraphId: '',
            label: `Jump to p. ${pageNumber}`,
          },
        };

        return updateDocumentCanvas(
          m,
          docId,
          (canvas) => ({
            ...canvas,
            cards: [...canvas.cards, newCard],
          }),
          settingsRef.current.showGridDots
        );
      }, true);

      setFocusedCardId(cardId);
      if (focusCardTimerRef.current !== null) {
        window.clearTimeout(focusCardTimerRef.current);
      }
      focusCardTimerRef.current = window.setTimeout(() => {
        setFocusedCardId(null);
        focusCardTimerRef.current = null;
      }, 1800);
      return cardId;
    },
    [commitChange]
  );

  const linkExcerptToCanvas = useCallback(
    ({
      docId,
      pageNumber,
      paragraphId,
      paragraphNumber,
      quote,
      citation,
    }: {
      docId: string;
      pageNumber: number;
      paragraphId: string;
      paragraphNumber: string;
      quote: string;
      citation: string;
    }) => {
      const cardId = `card-${Date.now()}`;
      const truncated = quote.length > 165 ? `${quote.slice(0, 162).trim()}...` : quote;

      commitChange((m) => {
        const existingDocCards = m.canvasesByDocId?.[docId]?.cards ?? [];
        const excerptCount = existingDocCards.filter((c) => c.type === 'excerpt').length + 1;
        const offset = (existingDocCards.length % 4) * 28;
        const newCard: CanvasCard = {
          id: cardId,
          documentId: docId,
          type: 'excerpt',
          x: 60 + offset,
          y: 48 + offset,
          width: 288,
          badgeText: `Para ${paragraphNumber} • p. ${pageNumber}`,
          badgeTone: 'blue',
          categoryLabel: `Excerpt #${excerptCount}`,
          body: `"${truncated}"`,
          footerMeta: citation,
          highlightedBorder: true,
          jumpTarget: {
            docId,
            pageNumber,
            paragraphId,
            label: `Jump to p. ${pageNumber}`,
          },
        };

        const withCard = updateDocumentCanvas(
          m,
          docId,
          (canvas) => ({
            ...canvas,
            cards: [...canvas.cards, newCard],
          }),
          settingsRef.current.showGridDots
        );

        return {
          ...withCard,
          documents: withCard.documents.map((rawDoc) => {
            if (rawDoc.id !== docId) return rawDoc;
            const d = ensurePageInDocument(rawDoc, pageNumber);
            return {
              ...d,
              pages: d.pages.map((p) => {
                if (p.pageNumber !== pageNumber) return p;
                const targetId =
                  p.paragraphs.some((para) => para.id === paragraphId)
                    ? paragraphId
                    : p.paragraphs[0]?.id;
                return {
                  ...p,
                  paragraphs: p.paragraphs.map((para) =>
                    para.id !== targetId
                      ? para
                      : {
                          ...para,
                          bookmarked: true,
                          linkedCardId: cardId,
                          linkedLabel: `Excerpt #${excerptCount} →`,
                        }
                  ),
                };
              }),
            };
          }),
        };
      }, true);

      setFocusedCardId(cardId);
      if (focusCardTimerRef.current !== null) {
        window.clearTimeout(focusCardTimerRef.current);
      }
      focusCardTimerRef.current = window.setTimeout(() => {
        setFocusedCardId(null);
        focusCardTimerRef.current = null;
      }, 1800);
      return cardId;
    },
    [commitChange]
  );

  const updateCards = useCallback(
    (cards: CanvasCard[], recordHistory = true, targetDocId?: string) => {
      const resolvedDocId = targetDocId ?? matterRef.current.activeDocId;
      if (!resolvedDocId) return;
      commitChange(
        (m) =>
          updateDocumentCanvas(
            m,
            resolvedDocId,
            (canvas) => ({ ...canvas, cards }),
            settingsRef.current.showGridDots
          ),
        recordHistory
      );
    },
    [commitChange]
  );

  const addNoteCard = useCallback(
    (type: 'sticky' | 'editable_note', x: number, y: number, targetDocId?: string): string => {
      const resolvedDocId = targetDocId ?? matterRef.current.activeDocId;
      if (!resolvedDocId) return '';

      const id = `card-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const newCard: CanvasCard =
        type === 'sticky'
          ? {
              id,
              documentId: resolvedDocId,
              type: 'sticky',
              x,
              y,
              width: 256,
              badgeTone: 'amber',
              title: 'Oral Submission Note',
              body: 'Double-click or edit to note statutory arguments or bench queries.',
            }
          : {
              id,
              documentId: resolvedDocId,
              type: 'editable_note',
              x,
              y,
              width: 288,
              badgeTone: 'neutral',
              title: 'Written Submissions — New Ground',
              bullets: ['Cite authority and statutory standard.'],
            };

      commitChange(
        (m) =>
          updateDocumentCanvas(
            m,
            resolvedDocId,
            (canvas) => ({
              ...canvas,
              cards: [...canvas.cards, newCard],
            }),
            settingsRef.current.showGridDots
          ),
        true
      );
      return id;
    },
    [commitChange]
  );

  const deleteCard = useCallback(
    (cardId: string, targetDocId?: string) => {
      const resolvedDocId = targetDocId ?? matterRef.current.activeDocId;
      if (!resolvedDocId) return;
      commitChange((m) => {
        const updated = updateDocumentCanvas(
          m,
          resolvedDocId,
          (canvas) => ({
            ...canvas,
            cards: canvas.cards.filter((c) => c.id !== cardId),
            links: canvas.links.filter((l) => l.fromCardId !== cardId && l.toCardId !== cardId),
            selectedCardId: canvas.selectedCardId === cardId ? null : canvas.selectedCardId,
          }),
          settingsRef.current.showGridDots
        );
        return {
          ...updated,
          documents: updated.documents.map((d) =>
            d.id !== resolvedDocId
              ? d
              : {
                  ...d,
                  pages: d.pages.map((p) => ({
                    ...p,
                    paragraphs: p.paragraphs.map((para) =>
                      para.linkedCardId === cardId
                        ? { ...para, linkedCardId: undefined, linkedLabel: undefined }
                        : para
                    ),
                  })),
                }
          ),
        };
      }, true);
    },
    [commitChange]
  );

  const addLink = useCallback(
    (fromCardId: string, toCardId: string, targetDocId?: string) => {
      const resolvedDocId = targetDocId ?? matterRef.current.activeDocId;
      if (!resolvedDocId || fromCardId === toCardId) return;
      commitChange(
        (m) =>
          updateDocumentCanvas(
            m,
            resolvedDocId,
            (canvas) => {
              const hasFrom = canvas.cards.some((c) => c.id === fromCardId);
              const hasTo = canvas.cards.some((c) => c.id === toCardId);
              if (!hasFrom || !hasTo) return canvas;
              const exists = canvas.links.some(
                (l) =>
                  (l.fromCardId === fromCardId && l.toCardId === toCardId) ||
                  (l.fromCardId === toCardId && l.toCardId === fromCardId)
              );
              if (exists) return canvas;
              return {
                ...canvas,
                links: [
                  ...canvas.links,
                  {
                    id: `link-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                    documentId: resolvedDocId,
                    fromCardId,
                    toCardId,
                    color: 'blue',
                    dashed: false,
                  },
                ],
              };
            },
            settingsRef.current.showGridDots
          ),
        true
      );
    },
    [commitChange]
  );

  const removeLink = useCallback(
    (linkId: string, targetDocId?: string) => {
      const resolvedDocId = targetDocId ?? matterRef.current.activeDocId;
      if (!resolvedDocId) return;
      commitChange(
        (m) =>
          updateDocumentCanvas(
            m,
            resolvedDocId,
            (canvas) => ({
              ...canvas,
              links: canvas.links.filter((l) => l.id !== linkId),
              selectedLinkId: canvas.selectedLinkId === linkId ? null : canvas.selectedLinkId,
            }),
            settingsRef.current.showGridDots
          ),
        true
      );
    },
    [commitChange]
  );

  const toggleLinkStyle = useCallback(
    (linkId: string, targetDocId?: string) => {
      const resolvedDocId = targetDocId ?? matterRef.current.activeDocId;
      if (!resolvedDocId) return;
      commitChange(
        (m) =>
          updateDocumentCanvas(
            m,
            resolvedDocId,
            (canvas) => ({
              ...canvas,
              links: canvas.links.map((l) =>
                l.id === linkId
                  ? { ...l, dashed: !l.dashed, color: l.color === 'blue' ? 'neutral' : 'blue' }
                  : l
              ),
            }),
            settingsRef.current.showGridDots
          ),
        true
      );
    },
    [commitChange]
  );

  const updateCanvasViewport = useCallback(
    (docId: string, viewport: Partial<DocumentCanvasViewport>) => {
      if (!docId) return;
      commitChange((m) => {
        const current = m.canvasesByDocId?.[docId];
        const nextViewport = normalizeCanvasViewport({
          ...(current?.viewport ?? {}),
          ...viewport,
        });
        if (
          current &&
          current.viewport.x === nextViewport.x &&
          current.viewport.y === nextViewport.y &&
          current.viewport.zoomPercent === nextViewport.zoomPercent
        ) {
          return m;
        }
        return updateDocumentCanvas(
          m,
          docId,
          (canvas) => ({
            ...canvas,
            viewport: nextViewport,
          }),
          settingsRef.current.showGridDots
        );
      }, false);
    },
    [commitChange]
  );

  const updateCanvasSelection = useCallback(
    (
      docId: string,
      selection: { selectedCardId?: string | null; selectedLinkId?: string | null }
    ) => {
      if (!docId) return;
      commitChange((m) => {
        const current = m.canvasesByDocId?.[docId];
        const nextCardId =
          selection.selectedCardId !== undefined
            ? selection.selectedCardId
            : current?.selectedCardId ?? null;
        const nextLinkId =
          selection.selectedLinkId !== undefined
            ? selection.selectedLinkId
            : current?.selectedLinkId ?? null;
        if (
          current &&
          (current.selectedCardId ?? null) === nextCardId &&
          (current.selectedLinkId ?? null) === nextLinkId
        ) {
          return m;
        }
        return updateDocumentCanvas(
          m,
          docId,
          (canvas) => ({
            ...canvas,
            selectedCardId: nextCardId,
            selectedLinkId: nextLinkId,
          }),
          settingsRef.current.showGridDots
        );
      }, false);
    },
    [commitChange]
  );

  const updateCanvasPreferences = useCallback(
    (docId: string, prefs: Partial<DocumentCanvasPreferences>) => {
      if (!docId) return;
      commitChange(
        (m) =>
          updateDocumentCanvas(
            m,
            docId,
            (canvas) => ({
              ...canvas,
              preferences: {
                ...(canvas.preferences ?? {}),
                ...prefs,
              },
            }),
            settingsRef.current.showGridDots
          ),
        false
      );
    },
    [commitChange]
  );

  const jumpToPdf = useCallback(
    (docId: string, pageNumber: number, paragraphId: string) => {
      commitChange(
        (m) => {
          const isOpen = m.documents.some((d) => d.id === docId);
          const closedDoc = !isOpen
            ? (m.closedDocuments ?? []).find((d) => d.id === docId)
            : undefined;
          const nextDocs = closedDoc ? [...m.documents, closedDoc] : m.documents;
          return {
            ...m,
            activeDocId: docId,
            closedDocuments: closedDoc
              ? (m.closedDocuments ?? []).filter((d) => d.id !== docId)
              : m.closedDocuments,
            documents: nextDocs.map((d) =>
              d.id === docId ? { ...d, currentPage: pageNumber } : d
            ),
          };
        },
        false
      );
      setFocusedParagraphId(paragraphId);
      if (focusParaTimerRef.current !== null) {
        window.clearTimeout(focusParaTimerRef.current);
      }
      focusParaTimerRef.current = window.setTimeout(() => {
        setFocusedParagraphId(null);
        focusParaTimerRef.current = null;
      }, 1800);
    },
    [commitChange]
  );

  const focusCard = useCallback((cardId: string) => {
    setFocusedCardId(cardId);
    if (focusCardTimerRef.current !== null) {
      window.clearTimeout(focusCardTimerRef.current);
    }
    focusCardTimerRef.current = window.setTimeout(() => {
      setFocusedCardId(null);
      focusCardTimerRef.current = null;
    }, 1800);
  }, []);

  const updateSettings = useCallback((patch: Partial<WorkspaceSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (patch.defaultHighlightColor) {
      setActiveColor(patch.defaultHighlightColor);
    }
  }, []);

  const resetWorkspace = useCallback(async () => {
    if (!userId) return;
    const fresh = await repository.resetWorkspace(userId);
    const migrated = migrateLegacySharedCanvas(fresh.matter, fresh.settings.showGridDots);
    lastSavedSignatureRef.current = buildPersistSignature(migrated, fresh.settings);
    setHistory({ matter: migrated, past: [], future: [] });
    setSettings(fresh.settings);
    setActiveColor(fresh.settings.defaultHighlightColor);
  }, [repository, userId]);

  const retryMigration = useCallback(async () => {
    if (!userId || !repository.retryMigration) return;
    setRetryingMigration(true);
    try {
      const res = await repository.retryMigration(userId);
      if (res.status === 'failed') {
        setMigrationError(
          res.error || 'Local database upgrade still could not complete. Legacy data remains safe.'
        );
      } else {
        setMigrationError(null);
        const reloaded = await repository.loadWorkspace(userId);
        const migratedMatter = migrateLegacySharedCanvas(
          reloaded.matter,
          reloaded.settings.showGridDots
        );
        lastSavedSignatureRef.current = buildPersistSignature(migratedMatter, reloaded.settings);
        setHistory({ matter: migratedMatter, past: [], future: [] });
        setSettings(reloaded.settings);
      }
    } finally {
      setRetryingMigration(false);
    }
  }, [repository, userId]);

  const reloadWorkspaceFromLocal = useCallback(async () => {
    if (!userId) return;
    const localRepo = new DexieWorkspaceRepository();
    const reloaded = await localRepo.loadWorkspace(userId);
    const migratedMatter = migrateLegacySharedCanvas(
      reloaded.matter,
      reloaded.settings.showGridDots
    );
    // Keep lastSavedSignatureRef aligned so restore does not auto-push directly to Firestore
    lastSavedSignatureRef.current = buildPersistSignature(migratedMatter, reloaded.settings);
    setHistory({ matter: migratedMatter, past: [], future: [] });
    setSettings(reloaded.settings);
    setActiveColor(reloaded.settings.defaultHighlightColor);
  }, [userId]);

  return {
    matter,
    activeCanvas,
    settings,
    isHydrating: Boolean(userId) && hydratedForUserId !== userId,
    saveStatus,
    migrationError,
    retryingMigration,
    retryMigration,
    reloadWorkspaceFromLocal,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    activeTool,
    activeColor,
    focusedCardId,
    focusedParagraphId,
    setActiveTool,
    setActiveColor,
    undo,
    redo,
    updateTitle,
    selectDocument,
    changePage,
    addDocument,
    renameDocument,
    attachLocalPdfToDocument,
    updateDocumentCloudMetadata,
    syncDocumentPages,
    closeDocumentTab,
    reopenDocument,
    deleteDocumentPermanently,
    addAnnotation,
    clearParagraphAnnotations,
    toggleBookmark,
    addStroke,
    deleteStrokes,
    clearStrokes,
    linkExcerptToCanvas,
    addImageClipCard,
    updateCards,
    addNoteCard,
    deleteCard,
    addLink,
    removeLink,
    toggleLinkStyle,
    updateCanvasViewport,
    updateCanvasSelection,
    updateCanvasPreferences,
    jumpToPdf,
    focusCard,
    updateSettings,
    resetWorkspace,
  };
}
