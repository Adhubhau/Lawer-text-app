import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createEmptyMatter, DEFAULT_SETTINGS } from '../data/initialWorkspace';
import { createWorkspaceRepository } from '../services/repository/firebaseWorkspaceRepository';
import {
  AnnotationColor,
  CanvasCard,
  LegalDocument,
  MatterWorkspace,
  PdfTool,
  TextSpanAnnotation,
  WorkspaceSettings,
} from '../types/workspace';

export function useWorkspaceStore(userId: string | null) {
  const repository = useMemo(() => createWorkspaceRepository(), []);

  const [matter, setMatter] = useState<MatterWorkspace>(() => createEmptyMatter(userId));
  const [settings, setSettings] = useState<WorkspaceSettings>(() => ({ ...DEFAULT_SETTINGS }));
  const [hydratedForUserId, setHydratedForUserId] = useState<string | null>(null);

  const [past, setPast] = useState<MatterWorkspace[]>([]);
  const [future, setFuture] = useState<MatterWorkspace[]>([]);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');

  const [activeTool, setActiveTool] = useState<PdfTool>('highlight');
  const [activeColor, setActiveColor] = useState<AnnotationColor>(
    DEFAULT_SETTINGS.defaultHighlightColor
  );
  const [focusedCardId, setFocusedCardId] = useState<string | null>(null);
  const [focusedParagraphId, setFocusedParagraphId] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const matterRef = useRef<MatterWorkspace>(matter);
  const settingsRef = useRef<WorkspaceSettings>(settings);
  matterRef.current = matter;
  settingsRef.current = settings;

  // Hydrate strictly isolated workspace whenever authenticated userId changes
  useEffect(() => {
    let active = true;
    setPast([]);
    setFuture([]);
    setFocusedCardId(null);
    setFocusedParagraphId(null);

    if (!userId) {
      setMatter(createEmptyMatter(null));
      setSettings({ ...DEFAULT_SETTINGS });
      setHydratedForUserId(null);
      return;
    }

    // Immediately clear any previous user's state before async load resolves
    setMatter(createEmptyMatter(userId));
    setHydratedForUserId(null);

    repository
      .loadWorkspace(userId)
      .then((snapshot) => {
        if (!active) return;
        setMatter(snapshot.matter);
        setSettings(snapshot.settings);
        setActiveColor(snapshot.settings.defaultHighlightColor);
        setHydratedForUserId(userId);
      })
      .catch(() => {
        if (!active) return;
        setMatter(createEmptyMatter(userId));
        setHydratedForUserId(userId);
      });

    return () => {
      active = false;
    };
  }, [repository, userId]);

  // Persist changes through user-scoped repository with >= 1s debounce
  useEffect(() => {
    if (!userId || hydratedForUserId !== userId || !settings.autoSave) return;
    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      repository
        .saveWorkspace(userId, { matter, settings })
        .catch(() => {
          // Local user cache already saved; errors sanitized by handleFirestoreError
        })
        .finally(() => setSaveStatus('saved'));
    }, 1000);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [matter, settings, hydratedForUserId, repository, userId]);

  const commitChange = useCallback(
    (updater: (prev: MatterWorkspace) => MatterWorkspace, recordHistory = true) => {
      setMatter((prev) => {
        const next = updater(prev);
        if (recordHistory) {
          setPast((p) => [...p.slice(-29), prev]);
          setFuture([]);
        }
        return { ...next, updatedAt: new Date().toISOString() };
      });
    },
    []
  );

  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setMatter((current) => {
        setFuture((f) => [current, ...f]);
        return previous;
      });
      return prevPast.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setMatter((current) => {
        setPast((p) => [...p, current]);
        return next;
      });
      return prevFuture.slice(1);
    });
  }, []);

  const updateTitle = useCallback(
    (title: string) => commitChange((m) => ({ ...m, title }), true),
    [commitChange]
  );

  const selectDocument = useCallback(
    (docId: string) => commitChange((m) => ({ ...m, activeDocId: docId }), false),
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
      commitChange(
        (m) => ({
          ...m,
          activeDocId: ownedDoc.id,
          documents: [...m.documents, ownedDoc],
          closedDocuments: (m.closedDocuments ?? []).filter((d) => d.id !== ownedDoc.id),
        }),
        true
      );
    },
    [commitChange, userId]
  );

  /**
   * Closes a PDF tab from the active reader without deleting its cloud file
   * or Firestore metadata. Updates activeDocId immediately.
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
        const nextClosed = closingDoc.storagePath
          ? [closingDoc, ...existingClosed]
          : [closingDoc, ...existingClosed];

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
        return {
          ...m,
          activeDocId: target.id,
          documents: [...m.documents, target],
          closedDocuments: (m.closedDocuments ?? []).filter((d) => d.id !== docId),
        };
      }, true);
    },
    [commitChange]
  );

  /**
   * Permanently deletes a user's own PDF document from Firebase Storage
   * and its Firestore metadata, then updates the workspace immediately.
   */
  const deleteDocumentPermanently = useCallback(
    async (docId: string): Promise<void> => {
      if (!userId) {
        throw new Error('Authentication required to permanently delete documents.');
      }

      const currentMatter = matterRef.current;
      const targetDoc =
        currentMatter.documents.find((d) => d.id === docId) ??
        (currentMatter.closedDocuments ?? []).find((d) => d.id === docId);

      if (!targetDoc) return;

      await repository.deleteDocumentPermanently(userId, currentMatter.id, targetDoc);

      const closingIndex = currentMatter.documents.findIndex((d) => d.id === docId);
      const remainingDocs = currentMatter.documents.filter((d) => d.id !== docId);
      let nextActiveDocId = currentMatter.activeDocId;
      if (currentMatter.activeDocId === docId) {
        const fallbackDoc =
          remainingDocs[closingIndex] ??
          remainingDocs[closingIndex - 1] ??
          remainingDocs[0];
        nextActiveDocId = fallbackDoc?.id ?? '';
      }

      const nextMatter: MatterWorkspace = {
        ...currentMatter,
        activeDocId: nextActiveDocId,
        documents: remainingDocs,
        closedDocuments: (currentMatter.closedDocuments ?? []).filter((d) => d.id !== docId),
        cards: currentMatter.cards.map((card) =>
          card.jumpTarget?.docId === docId ? { ...card, jumpTarget: undefined } : card
        ),
        updatedAt: new Date().toISOString(),
      };

      setMatter(nextMatter);
      setPast([]);
      setFuture([]);

      await repository
        .saveWorkspace(userId, { matter: nextMatter, settings: settingsRef.current })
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
                            para.id !== paragraphId
                              ? para
                              : {
                                  ...para,
                                  annotations: [...para.annotations, { ...annotation, id }],
                                }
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
                            para.id !== paragraphId ? para : { ...para, annotations: [] }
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
                            para.id !== paragraphId
                              ? para
                              : { ...para, bookmarked: !para.bookmarked }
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

  const addStroke = useCallback(
    (docId: string, pageNumber: number, points: Array<{ x: number; y: number }>) => {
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
                    { id: `stroke-${Date.now()}`, pageNumber, points, color: '#2563EB' },
                  ],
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
        const excerptCount = m.cards.filter((c) => c.type === 'excerpt').length + 1;
        const offset = (m.cards.length % 4) * 28;
        const newCard: CanvasCard = {
          id: cardId,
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

        return {
          ...m,
          cards: [...m.cards, newCard],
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
                            para.id !== paragraphId
                              ? para
                              : {
                                  ...para,
                                  bookmarked: true,
                                  linkedCardId: cardId,
                                  linkedLabel: `Excerpt #${excerptCount} →`,
                                }
                          ),
                        }
                  ),
                }
          ),
        };
      }, true);

      setFocusedCardId(cardId);
      window.setTimeout(() => setFocusedCardId(null), 1800);
      return cardId;
    },
    [commitChange]
  );

  const updateCards = useCallback(
    (cards: CanvasCard[], recordHistory = true) =>
      commitChange((m) => ({ ...m, cards }), recordHistory),
    [commitChange]
  );

  const addNoteCard = useCallback(
    (type: 'sticky' | 'editable_note', x: number, y: number): string => {
      const id = `card-${Date.now()}`;
      const newCard: CanvasCard =
        type === 'sticky'
          ? {
              id,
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
              type: 'editable_note',
              x,
              y,
              width: 288,
              badgeTone: 'neutral',
              title: 'Written Submissions — New Ground',
              bullets: ['Cite authority and statutory standard.'],
            };

      commitChange((m) => ({ ...m, cards: [...m.cards, newCard] }), true);
      return id;
    },
    [commitChange]
  );

  const deleteCard = useCallback(
    (cardId: string) => {
      commitChange(
        (m) => ({
          ...m,
          cards: m.cards.filter((c) => c.id !== cardId),
          links: m.links.filter((l) => l.fromCardId !== cardId && l.toCardId !== cardId),
          documents: m.documents.map((d) => ({
            ...d,
            pages: d.pages.map((p) => ({
              ...p,
              paragraphs: p.paragraphs.map((para) =>
                para.linkedCardId === cardId
                  ? { ...para, linkedCardId: undefined, linkedLabel: undefined }
                  : para
              ),
            })),
          })),
        }),
        true
      );
    },
    [commitChange]
  );

  const addLink = useCallback(
    (fromCardId: string, toCardId: string) => {
      commitChange((m) => {
        const exists = m.links.some(
          (l) =>
            (l.fromCardId === fromCardId && l.toCardId === toCardId) ||
            (l.fromCardId === toCardId && l.toCardId === fromCardId)
        );
        if (exists) return m;
        return {
          ...m,
          links: [
            ...m.links,
            {
              id: `link-${Date.now()}`,
              fromCardId,
              toCardId,
              color: 'blue',
              dashed: false,
            },
          ],
        };
      }, true);
    },
    [commitChange]
  );

  const removeLink = useCallback(
    (linkId: string) =>
      commitChange((m) => ({ ...m, links: m.links.filter((l) => l.id !== linkId) }), true),
    [commitChange]
  );

  const toggleLinkStyle = useCallback(
    (linkId: string) =>
      commitChange(
        (m) => ({
          ...m,
          links: m.links.map((l) =>
            l.id === linkId
              ? { ...l, dashed: !l.dashed, color: l.color === 'blue' ? 'neutral' : 'blue' }
              : l
          ),
        }),
        true
      ),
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
      window.setTimeout(() => setFocusedParagraphId(null), 1800);
    },
    [commitChange]
  );

  const focusCard = useCallback((cardId: string) => {
    setFocusedCardId(cardId);
    window.setTimeout(() => setFocusedCardId(null), 1800);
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
    setMatter(fresh.matter);
    setSettings(fresh.settings);
    setActiveColor(fresh.settings.defaultHighlightColor);
    setPast([]);
    setFuture([]);
  }, [repository, userId]);

  return {
    matter,
    settings,
    saveStatus,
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
    closeDocumentTab,
    reopenDocument,
    deleteDocumentPermanently,
    addAnnotation,
    clearParagraphAnnotations,
    toggleBookmark,
    addStroke,
    clearStrokes,
    linkExcerptToCanvas,
    updateCards,
    addNoteCard,
    deleteCard,
    addLink,
    removeLink,
    toggleLinkStyle,
    jumpToPdf,
    focusCard,
    updateSettings,
    resetWorkspace,
  };
}
