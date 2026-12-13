import { PdfEditSessionState } from '../../types/pdfEditor';
import { validateStoredPdfBlob } from './pdfStorageProvider';

const EDIT_DB_NAME = 'lawyer_text_pdf_edits_v1';
const EDIT_DB_VERSION = 1;
const SESSIONS_STORE = 'edit_sessions';
const EDITED_BINARIES_STORE = 'edited_pdf_binaries';

interface StoredEditSessionRecord extends PdfEditSessionState {
  recordKey: string;
}

interface StoredEditedBinaryRecord {
  recordKey: string;
  ownerId: string;
  docId: string;
  filename: string;
  sizeBytes: number;
  blob: Blob;
  savedAt: string;
}

function buildRecordKey(userId: string, docId: string): string {
  return `${userId}::${docId}`;
}

function assertIndexedDb(): IDBFactory {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB) {
    throw new Error('Browser IndexedDB is unavailable. Cannot persist PDF edits locally.');
  }
  return window.indexedDB;
}

function openEditDb(): Promise<IDBDatabase> {
  const idb = assertIndexedDb();
  return new Promise((resolve, reject) => {
    const request = idb.open(EDIT_DB_NAME, EDIT_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const store = db.createObjectStore(SESSIONS_STORE, { keyPath: 'recordKey' });
        store.createIndex('ownerId', 'ownerId', { unique: false });
      }
      if (!db.objectStoreNames.contains(EDITED_BINARIES_STORE)) {
        const binStore = db.createObjectStore(EDITED_BINARIES_STORE, { keyPath: 'recordKey' });
        binStore.createIndex('ownerId', 'ownerId', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error(request.error?.message || 'Unable to open local PDF edit storage.'));
  });
}

function formatEditStorageError(error: unknown, fallback: string): string {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : '';
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (name === 'QuotaExceededError' || /quota/i.test(message)) {
    return 'Browser local storage is full. Delete unused local PDFs or clear old edits to free space.';
  }
  if (name === 'SecurityError' || /security|permission/i.test(message)) {
    return 'Browser blocked local IndexedDB access. Allow site storage or exit strict private browsing mode.';
  }
  return message || fallback;
}

/**
 * Per-user IndexedDB storage for PDF editing sessions and separate saved edited PDF binaries.
 * Strictly isolated by ownerId and NEVER overwrites the original PDF in lawyer_text_pdf_vault_v1.
 */
export const pdfEditStorage = {
  async loadEditSession(userId: string, docId: string): Promise<PdfEditSessionState | null> {
    if (!userId || !docId) return null;
    let db: IDBDatabase;
    try {
      db = await openEditDb();
    } catch {
      return null;
    }

    try {
      const key = buildRecordKey(userId, docId);
      const record = await new Promise<StoredEditSessionRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readonly');
        const req = tx.objectStore(SESSIONS_STORE).get(key);
        req.onsuccess = () => resolve(req.result as StoredEditSessionRecord | undefined);
        req.onerror = () => reject(req.error);
      });

      if (!record || record.ownerId !== userId || !Array.isArray(record.edits)) return null;
      const { recordKey: _ignored, ...session } = record;
      void _ignored;
      return {
        ...session,
        edits: record.edits,
        ocrBlocksByPage:
          record.ocrBlocksByPage && typeof record.ocrBlocksByPage === 'object'
            ? record.ocrBlocksByPage
            : {},
        scannedPages: Array.isArray(record.scannedPages) ? record.scannedPages : [],
      };
    } catch {
      return null;
    } finally {
      db.close();
    }
  },

  async saveEditSession(userId: string, session: PdfEditSessionState): Promise<void> {
    if (!userId || !session.docId) {
      throw new Error('Authentication required to save PDF edits.');
    }
    const db = await openEditDb();
    try {
      const record: StoredEditSessionRecord = {
        ...session,
        ownerId: userId,
        recordKey: buildRecordKey(userId, session.docId),
      };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readwrite');
        tx.objectStore(SESSIONS_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Unable to save PDF edit state.'));
        tx.onabort = () => reject(tx.error ?? new Error('PDF edit save aborted.'));
      });
    } catch (error) {
      throw new Error(formatEditStorageError(error, 'Unable to save PDF edit state.'));
    } finally {
      db.close();
    }
  },

  async saveEditedPdfBinary(
    userId: string,
    docId: string,
    filename: string,
    pdfBytes: Uint8Array
  ): Promise<{ sizeBytes: number; savedAt: string }> {
    if (!userId || !docId) {
      throw new Error('Authentication required to save edited PDF version.');
    }
    const db = await openEditDb();
    const savedAt = new Date().toISOString();
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy], { type: 'application/pdf' });

    try {
      const record: StoredEditedBinaryRecord = {
        recordKey: buildRecordKey(userId, docId),
        ownerId: userId,
        docId,
        filename,
        sizeBytes: blob.size,
        blob,
        savedAt,
      };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(EDITED_BINARIES_STORE, 'readwrite');
        tx.objectStore(EDITED_BINARIES_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Unable to store edited PDF version.'));
        tx.onabort = () => reject(tx.error ?? new Error('Edited PDF save aborted.'));
      });
      return { sizeBytes: blob.size, savedAt };
    } catch (error) {
      throw new Error(formatEditStorageError(error, 'Unable to store edited PDF version.'));
    } finally {
      db.close();
    }
  },

  async loadEditedPdfBinary(userId: string, docId: string): Promise<Blob | null> {
    if (!userId || !docId) return null;
    let db: IDBDatabase;
    try {
      db = await openEditDb();
    } catch {
      return null;
    }

    try {
      const key = buildRecordKey(userId, docId);
      const record = await new Promise<StoredEditedBinaryRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(EDITED_BINARIES_STORE, 'readonly');
        const req = tx.objectStore(EDITED_BINARIES_STORE).get(key);
        req.onsuccess = () => resolve(req.result as StoredEditedBinaryRecord | undefined);
        req.onerror = () => reject(req.error);
      });
      if (!record || record.ownerId !== userId) return null;
      const validation = await validateStoredPdfBlob(record.blob);
      if (!validation.valid) return null;
      return record.blob;
    } catch {
      return null;
    } finally {
      db.close();
    }
  },

  async deleteDocumentEdits(userId: string, docId: string): Promise<void> {
    if (!userId || !docId) return;
    let db: IDBDatabase;
    try {
      db = await openEditDb();
    } catch {
      return;
    }
    try {
      const key = buildRecordKey(userId, docId);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([SESSIONS_STORE, EDITED_BINARIES_STORE], 'readwrite');
        tx.objectStore(SESSIONS_STORE).delete(key);
        tx.objectStore(EDITED_BINARIES_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  },
};
