import { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  OcrLanguageMode,
  OcrRecognizedBlock,
  PdfEditFontFamily,
  PdfEditSessionState,
  PdfTextAlign,
  PdfTextEditOperation,
} from '../types/pdfEditor';
import { pdfEditStorage } from '../services/storage';
import type { OcrProgressUpdate } from '../services/pdf/pdfOcrService';

export interface EditFormattingDefaults {
  fontFamily: PdfEditFontFamily;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  align: PdfTextAlign;
}

const DEFAULT_FORMATTING: EditFormattingDefaults = {
  fontFamily: 'noto_sans_devanagari',
  fontSize: 12,
  bold: false,
  italic: false,
  underline: false,
  color: '#111827',
  align: 'left',
};

interface EditHistoryState {
  edits: PdfTextEditOperation[];
  past: PdfTextEditOperation[][];
  future: PdfTextEditOperation[][];
}

export interface UsePdfEditSessionResult {
  edits: PdfTextEditOperation[];
  selectedEditId: string | null;
  selectedEdit: PdfTextEditOperation | null;
  setSelectedEditId: (id: string | null) => void;
  formattingDefaults: EditFormattingDefaults;
  updateFormatting: (patch: Partial<EditFormattingDefaults>) => void;
  addEditOperation: (op: Omit<PdfTextEditOperation, 'id' | 'createdAt' | 'updatedAt'>) => string;
  updateEditOperation: (
    editId: string,
    patch: Partial<PdfTextEditOperation>,
    recordHistory?: boolean
  ) => void;
  removeEditOperation: (editId: string) => void;
  clearAllEdits: () => Promise<void>;
  canUndoEdit: boolean;
  canRedoEdit: boolean;
  undoEdit: () => void;
  redoEdit: () => void;
  ocrBlocksByPage: Record<number, OcrRecognizedBlock[]>;
  scannedPages: number[];
  ocrLanguage: OcrLanguageMode;
  setOcrLanguage: (lang: OcrLanguageMode) => void;
  ocrBusy: boolean;
  ocrProgress: OcrProgressUpdate | null;
  ocrError: string | null;
  clearOcrError: () => void;
  analyzeDocumentForScans: (pdfDoc: PDFDocumentProxy) => Promise<void>;
  runPageOcr: (pdfDoc: PDFDocumentProxy, pageNumber: number) => Promise<void>;
  isHydratingEdits: boolean;
  hasUnsavedChanges: boolean;
  lastSavedAt: string | null;
  hasSavedEditedBinary: boolean;
  savingChanges: boolean;
  exportingPdf: boolean;
  exportProgress: { percent: number; message: string } | null;
  editError: string | null;
  editNotice: string | null;
  clearEditFeedback: () => void;
  saveChanges: (
    originalPdfBlob: Blob,
    filename: string
  ) => Promise<{ blob: Blob; bytes: Uint8Array; filename: string; appliedEditCount: number } | null>;
  downloadEditedPdf: (originalPdfBlob: Blob, filename: string) => Promise<void>;
}

export function usePdfEditSession(
  userId: string | null,
  docId: string | null
): UsePdfEditSessionResult {
  const [history, setHistory] = useState<EditHistoryState>({
    edits: [],
    past: [],
    future: [],
  });
  const [selectedEditId, setSelectedEditId] = useState<string | null>(null);
  const [formattingDefaults, setFormattingDefaults] =
    useState<EditFormattingDefaults>(DEFAULT_FORMATTING);

  const [ocrBlocksByPage, setOcrBlocksByPage] = useState<Record<number, OcrRecognizedBlock[]>>({});
  const [scannedPages, setScannedPages] = useState<number[]>([]);
  const [ocrLanguage, setOcrLanguage] = useState<OcrLanguageMode>('eng+mar');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgressUpdate | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);

  const [isHydratingEdits, setIsHydratingEdits] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [hasSavedEditedBinary, setHasSavedEditedBinary] = useState(false);
  const [savingChanges, setSavingChanges] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportProgress, setExportProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);

  const hydratedKeyRef = useRef<string | null>(null);
  const activeSessionKeyRef = useRef<string | null>(null);
  const mountedRef = useRef<boolean>(true);
  const ocrProgressTimerRef = useRef<number | null>(null);
  const exportProgressTimerRef = useRef<number | null>(null);
  const sessionRef = useRef({
    edits: history.edits,
    ocrBlocksByPage,
    scannedPages,
    lastSavedAt,
    hasSavedEditedBinary,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (ocrProgressTimerRef.current !== null) {
        window.clearTimeout(ocrProgressTimerRef.current);
      }
      if (exportProgressTimerRef.current !== null) {
        window.clearTimeout(exportProgressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    sessionRef.current = {
      edits: history.edits,
      ocrBlocksByPage,
      scannedPages,
      lastSavedAt,
      hasSavedEditedBinary,
    };
  }, [history.edits, ocrBlocksByPage, scannedPages, lastSavedAt, hasSavedEditedBinary]);

  // Hydrate persisted edit session from IndexedDB whenever userId or docId changes
  useEffect(() => {
    let active = true;
    const key = userId && docId ? `${userId}::${docId}` : null;
    activeSessionKeyRef.current = key;

    if (ocrProgressTimerRef.current !== null) {
      window.clearTimeout(ocrProgressTimerRef.current);
      ocrProgressTimerRef.current = null;
    }
    if (exportProgressTimerRef.current !== null) {
      window.clearTimeout(exportProgressTimerRef.current);
      exportProgressTimerRef.current = null;
    }

    setSelectedEditId(null);
    setEditError(null);
    setEditNotice(null);
    setOcrError(null);
    setOcrProgress(null);
    setExportProgress(null);

    if (!userId || !docId) {
      hydratedKeyRef.current = null;
      setHistory({ edits: [], past: [], future: [] });
      setOcrBlocksByPage({});
      setScannedPages([]);
      setHasUnsavedChanges(false);
      setLastSavedAt(null);
      setHasSavedEditedBinary(false);
      setIsHydratingEdits(false);
      return;
    }

    setIsHydratingEdits(true);
    pdfEditStorage
      .loadEditSession(userId, docId)
      .then((saved) => {
        if (!active) return;
        hydratedKeyRef.current = key;
        if (saved) {
          setHistory({ edits: saved.edits ?? [], past: [], future: [] });
          setOcrBlocksByPage(saved.ocrBlocksByPage ?? {});
          setScannedPages(saved.scannedPages ?? []);
          setLastSavedAt(saved.lastSavedAt ?? null);
          setHasSavedEditedBinary(Boolean(saved.hasSavedEditedBinary));
        } else {
          setHistory({ edits: [], past: [], future: [] });
          setOcrBlocksByPage({});
          setScannedPages([]);
          setLastSavedAt(null);
          setHasSavedEditedBinary(false);
        }
        setHasUnsavedChanges(false);
      })
      .catch(() => {
        if (!active) return;
        hydratedKeyRef.current = key;
        setHistory({ edits: [], past: [], future: [] });
        setOcrBlocksByPage({});
        setScannedPages([]);
      })
      .finally(() => {
        if (active) setIsHydratingEdits(false);
      });

    return () => {
      active = false;
    };
  }, [userId, docId]);

  // Auto-persist draft edits & OCR results to IndexedDB so refresh/page-nav never loses work
  useEffect(() => {
    if (!userId || !docId) return;
    const key = `${userId}::${docId}`;
    if (hydratedKeyRef.current !== key) return;

    const timer = window.setTimeout(() => {
      const payload: PdfEditSessionState = {
        docId,
        ownerId: userId,
        edits: history.edits,
        ocrBlocksByPage,
        scannedPages,
        lastSavedAt: lastSavedAt ?? undefined,
        hasSavedEditedBinary,
        version: 1,
      };
      pdfEditStorage.saveEditSession(userId, payload).catch(() => {});
    }, 320);

    return () => window.clearTimeout(timer);
  }, [
    userId,
    docId,
    history.edits,
    ocrBlocksByPage,
    scannedPages,
    lastSavedAt,
    hasSavedEditedBinary,
  ]);

  const commitEdits = useCallback(
    (updater: (prev: PdfTextEditOperation[]) => PdfTextEditOperation[], recordHistory = true) => {
      setHistory((prev) => {
        const next = updater(prev.edits);
        if (next === prev.edits) return prev;
        return {
          edits: next,
          past: recordHistory ? [...prev.past.slice(-39), prev.edits] : prev.past,
          future: recordHistory ? [] : prev.future,
        };
      });
      setHasUnsavedChanges(true);
      setEditNotice(null);
    },
    []
  );

  const addEditOperation = useCallback(
    (op: Omit<PdfTextEditOperation, 'id' | 'createdAt' | 'updatedAt'>): string => {
      const now = new Date().toISOString();
      const id = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const fullOp: PdfTextEditOperation = {
        ...op,
        id,
        createdAt: now,
        updatedAt: now,
      };
      commitEdits((prev) => [...prev, fullOp], true);
      setSelectedEditId(id);
      return id;
    },
    [commitEdits]
  );

  const updateEditOperation = useCallback(
    (editId: string, patch: Partial<PdfTextEditOperation>, recordHistory = true) => {
      const now = new Date().toISOString();
      commitEdits(
        (prev) =>
          prev.map((item) =>
            item.id === editId ? { ...item, ...patch, updatedAt: now } : item
          ),
        recordHistory
      );
    },
    [commitEdits]
  );

  const removeEditOperation = useCallback(
    (editId: string) => {
      commitEdits((prev) => prev.filter((item) => item.id !== editId), true);
      setSelectedEditId((prev) => (prev === editId ? null : prev));
    },
    [commitEdits]
  );

  const clearAllEdits = useCallback(async () => {
    setHistory({ edits: [], past: [], future: [] });
    setSelectedEditId(null);
    setHasUnsavedChanges(false);
    setLastSavedAt(null);
    setHasSavedEditedBinary(false);
    setEditNotice('Reverted all edits. Your original PDF remains untouched.');
    if (userId && docId) {
      await pdfEditStorage.deleteDocumentEdits(userId, docId).catch(() => {});
    }
  }, [userId, docId]);

  const undoEdit = useCallback(() => {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        edits: previous,
        past: prev.past.slice(0, -1),
        future: [prev.edits, ...prev.future.slice(0, 39)],
      };
    });
    setHasUnsavedChanges(true);
  }, []);

  const redoEdit = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      return {
        edits: next,
        past: [...prev.past.slice(-39), prev.edits],
        future: prev.future.slice(1),
      };
    });
    setHasUnsavedChanges(true);
  }, []);

  const selectedEdit =
    history.edits.find((e) => e.id === selectedEditId) ?? null;

  const updateFormatting = useCallback(
    (patch: Partial<EditFormattingDefaults>) => {
      setFormattingDefaults((prev) => ({ ...prev, ...patch }));
      if (selectedEditId) {
        updateEditOperation(selectedEditId, patch, true);
      }
    },
    [selectedEditId, updateEditOperation]
  );

  const analyzeDocumentForScans = useCallback(async (pdfDoc: PDFDocumentProxy) => {
    const startKey = activeSessionKeyRef.current;
    try {
      const { detectScannedPagesInDocument } = await import('../services/pdf/pdfOcrService');
      const detected = await detectScannedPagesInDocument(pdfDoc);
      if (!mountedRef.current || activeSessionKeyRef.current !== startKey) return;
      setScannedPages(detected);
    } catch {
      // Non-fatal
    }
  }, []);

  const runPageOcr = useCallback(
    async (pdfDoc: PDFDocumentProxy, pageNumber: number) => {
      const startKey = activeSessionKeyRef.current;
      if (ocrProgressTimerRef.current !== null) {
        window.clearTimeout(ocrProgressTimerRef.current);
        ocrProgressTimerRef.current = null;
      }
      setOcrBusy(true);
      setOcrError(null);
      setOcrProgress({ stage: `Starting OCR on page ${pageNumber}...`, percent: 2 });
      try {
        const { runOcrOnPdfPage } = await import('../services/pdf/pdfOcrService');
        const blocks = await runOcrOnPdfPage(pdfDoc, pageNumber, ocrLanguage, (upd) => {
          if (!mountedRef.current || activeSessionKeyRef.current !== startKey) return;
          setOcrProgress(upd);
        });
        if (!mountedRef.current || activeSessionKeyRef.current !== startKey) return;
        setOcrBlocksByPage((prev) => ({
          ...prev,
          [pageNumber]: blocks,
        }));
        if (blocks.length === 0) {
          setOcrError(
            `OCR completed on page ${pageNumber}, but no readable text was detected. Try switching the OCR language or adding text directly.`
          );
        } else {
          setEditNotice(
            `OCR recognized ${blocks.length} text ${
              blocks.length === 1 ? 'line' : 'lines'
            } on page ${pageNumber}. Click any recognized block to edit or replace it.`
          );
        }
      } catch (err) {
        if (!mountedRef.current || activeSessionKeyRef.current !== startKey) return;
        setOcrError(
          err instanceof Error
            ? `OCR failed: ${err.message}`
            : 'Unable to run OCR on this page. Check your internet connection for OCR language models and try again.'
        );
      } finally {
        if (mountedRef.current) {
          setOcrBusy(false);
          if (activeSessionKeyRef.current === startKey) {
            ocrProgressTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current) setOcrProgress(null);
              ocrProgressTimerRef.current = null;
            }, 1600);
          }
        }
      }
    },
    [ocrLanguage]
  );

  const saveChanges = useCallback(
    async (
      originalPdfBlob: Blob,
      filename: string
    ): Promise<{ blob: Blob; bytes: Uint8Array; filename: string; appliedEditCount: number } | null> => {
      if (!userId || !docId) {
        setEditError('Sign in to save your PDF edits.');
        return null;
      }
      const startKey = `${userId}::${docId}`;
      if (exportProgressTimerRef.current !== null) {
        window.clearTimeout(exportProgressTimerRef.current);
        exportProgressTimerRef.current = null;
      }
      setSavingChanges(true);
      setEditError(null);
      setEditNotice(null);
      setExportProgress({ percent: 5, message: 'Preparing edited PDF version...' });

      try {
        const current = sessionRef.current;
        const { exportEditedPdf } = await import('../services/pdf/pdfExportService');
        const result = await exportEditedPdf(originalPdfBlob, filename, current.edits, {
          onProgress: (percent, message) => {
            if (mountedRef.current && activeSessionKeyRef.current === startKey) {
              setExportProgress({ percent, message });
            }
          },
        });

        const stored = await pdfEditStorage.saveEditedPdfBinary(
          userId,
          docId,
          result.filename,
          result.bytes
        );

        const nextSession: PdfEditSessionState = {
          docId,
          ownerId: userId,
          edits: current.edits,
          ocrBlocksByPage: current.ocrBlocksByPage,
          scannedPages: current.scannedPages,
          lastSavedAt: stored.savedAt,
          hasSavedEditedBinary: true,
          savedEditedSizeBytes: stored.sizeBytes,
          version: 1,
        };

        await pdfEditStorage.saveEditSession(userId, nextSession);
        if (mountedRef.current && activeSessionKeyRef.current === startKey) {
          setLastSavedAt(stored.savedAt);
          setHasSavedEditedBinary(true);
          setHasUnsavedChanges(false);
          setEditNotice(
            `Saved edited version (${result.appliedEditCount} ${
              result.appliedEditCount === 1 ? 'edit' : 'edits'
            }). Original PDF remains unchanged.`
          );
        }
        return {
          blob: result.blob,
          bytes: result.bytes,
          filename: result.filename,
          appliedEditCount: result.appliedEditCount,
        };
      } catch (err) {
        if (mountedRef.current && activeSessionKeyRef.current === startKey) {
          setEditError(
            err instanceof Error ? err.message : 'Unable to save edited PDF changes.'
          );
        }
        return null;
      } finally {
        if (mountedRef.current) {
          setSavingChanges(false);
          exportProgressTimerRef.current = window.setTimeout(() => {
            if (mountedRef.current) setExportProgress(null);
            exportProgressTimerRef.current = null;
          }, 1200);
        }
      }
    },
    [userId, docId]
  );

  const downloadEditedPdf = useCallback(
    async (originalPdfBlob: Blob, filename: string) => {
      const startKey = activeSessionKeyRef.current;
      if (exportProgressTimerRef.current !== null) {
        window.clearTimeout(exportProgressTimerRef.current);
        exportProgressTimerRef.current = null;
      }
      setExportingPdf(true);
      setEditError(null);
      setEditNotice(null);
      setExportProgress({ percent: 5, message: 'Generating edited PDF...' });

      try {
        const current = sessionRef.current;
        const { exportEditedPdf, triggerPdfBlobDownload } = await import(
          '../services/pdf/pdfExportService'
        );
        const result = await exportEditedPdf(originalPdfBlob, filename, current.edits, {
          onProgress: (percent, message) => {
            if (mountedRef.current && activeSessionKeyRef.current === startKey) {
              setExportProgress({ percent, message });
            }
          },
        });

        triggerPdfBlobDownload(result.blob, result.filename);

        let cacheWarning: string | null = null;
        if (userId && docId) {
          try {
            const stored = await pdfEditStorage.saveEditedPdfBinary(
              userId,
              docId,
              result.filename,
              result.bytes
            );
            await pdfEditStorage.saveEditSession(userId, {
              docId,
              ownerId: userId,
              edits: current.edits,
              ocrBlocksByPage: current.ocrBlocksByPage,
              scannedPages: current.scannedPages,
              lastSavedAt: stored.savedAt,
              hasSavedEditedBinary: true,
              savedEditedSizeBytes: stored.sizeBytes,
              version: 1,
            });
            if (mountedRef.current && activeSessionKeyRef.current === startKey) {
              setLastSavedAt(stored.savedAt);
              setHasSavedEditedBinary(true);
              setHasUnsavedChanges(false);
            }
          } catch (cacheErr) {
            cacheWarning =
              cacheErr instanceof Error
                ? cacheErr.message
                : 'Local browser storage could not cache the edited copy.';
          }
        }

        if (mountedRef.current && activeSessionKeyRef.current === startKey) {
          setEditNotice(`Downloaded ${result.filename} (original file preserved unchanged).`);
          if (cacheWarning) {
            setEditError(`PDF downloaded, but local cache warning: ${cacheWarning}`);
          }
        }
      } catch (err) {
        if (mountedRef.current && activeSessionKeyRef.current === startKey) {
          setEditError(
            err instanceof Error ? err.message : 'Unable to export edited PDF file.'
          );
        }
      } finally {
        if (mountedRef.current) {
          setExportingPdf(false);
          exportProgressTimerRef.current = window.setTimeout(() => {
            if (mountedRef.current) setExportProgress(null);
            exportProgressTimerRef.current = null;
          }, 1400);
        }
      }
    },
    [userId, docId]
  );

  return {
    edits: history.edits,
    selectedEditId,
    selectedEdit,
    setSelectedEditId,
    formattingDefaults,
    updateFormatting,
    addEditOperation,
    updateEditOperation,
    removeEditOperation,
    clearAllEdits,
    canUndoEdit: history.past.length > 0,
    canRedoEdit: history.future.length > 0,
    undoEdit,
    redoEdit,
    ocrBlocksByPage,
    scannedPages,
    ocrLanguage,
    setOcrLanguage,
    ocrBusy,
    ocrProgress,
    ocrError,
    clearOcrError: () => setOcrError(null),
    analyzeDocumentForScans,
    runPageOcr,
    isHydratingEdits,
    hasUnsavedChanges,
    lastSavedAt,
    hasSavedEditedBinary,
    savingChanges,
    exportingPdf,
    exportProgress,
    editError,
    editNotice,
    clearEditFeedback: () => {
      setEditError(null);
      setEditNotice(null);
    },
    saveChanges,
    downloadEditedPdf,
  };
}
