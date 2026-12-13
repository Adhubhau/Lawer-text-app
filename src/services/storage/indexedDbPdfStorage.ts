import {
  buildLocalPdfStoragePath,
  isLocalIndexedDbPath,
  isOwnedLocalStoragePath,
  LocalStorageQuotaInfo,
  MAX_LOCAL_PDF_BYTES,
  PdfStorageProvider,
  sanitizePdfFilename,
  StoredPdfResult,
  validateStoredPdfBlob,
} from './pdfStorageProvider';

const DB_NAME = 'lawyer_text_pdf_vault_v1';
const DB_VERSION = 1;
const STORE_NAME = 'pdf_files';

interface IndexedDbPdfRecord {
  storagePath: string;
  ownerId: string;
  projectId: string;
  docId: string;
  filename: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
  blob: Blob;
  savedAt: string;
}

function assertIndexedDbAvailable(): IDBFactory {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB) {
    throw new Error(
      'Local browser storage (IndexedDB) is unavailable in this browser or private window.'
    );
  }
  return window.indexedDB;
}

function openVaultDb(): Promise<IDBDatabase> {
  const idb = assertIndexedDbAvailable();
  return new Promise((resolve, reject) => {
    const request = idb.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'storagePath' });
        store.createIndex('ownerId', 'ownerId', { unique: false });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      reject(
        new Error(
          request.error?.message ||
            'Unable to open local PDF storage (IndexedDB). Check browser storage permissions.'
        )
      );
    };
    request.onblocked = () => {
      reject(
        new Error(
          'Local PDF storage is temporarily locked by another tab. Close duplicate tabs and try again.'
        )
      );
    };
  });
}

function formatIndexedDbError(error: unknown): string {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : '';
  const message = error instanceof Error ? error.message : String(error ?? '');

  if (name === 'QuotaExceededError' || /quota/i.test(message)) {
    return 'Browser local storage is full. Permanently delete unused PDFs to free space on this device.';
  }
  if (name === 'SecurityError' || /security|permission/i.test(message)) {
    return 'Browser blocked local IndexedDB access. Allow site storage or exit strict private browsing mode.';
  }
  if (name === 'InvalidStateError') {
    return 'Local PDF storage connection was interrupted. Refresh the page and try again.';
  }
  return message || 'Unable to access local PDF storage on this device.';
}

/**
 * Local IndexedDB implementation of PdfStorageProvider for Firebase Spark (Free) plan.
 * Stores PDF binaries privately per authenticated user on the current browser/device.
 * Persists across page refreshes, logouts, and subsequent logins on the same browser.
 */
export class IndexedDbPdfStorageProvider implements PdfStorageProvider {
  readonly mode = 'local_indexeddb' as const;
  readonly syncsAcrossDevices = false;

  async savePdf(
    userId: string,
    projectId: string,
    docId: string,
    file: File
  ): Promise<StoredPdfResult> {
    if (!userId) {
      throw new Error('Sign in to store PDF documents in your private local library.');
    }
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      throw new Error('Only PDF files (.pdf) can be stored in the PDF library.');
    }
    if (file.size <= 0 || file.size > MAX_LOCAL_PDF_BYTES) {
      throw new Error('PDF file must be between 1 byte and 50 MB.');
    }

    const validation = await validateStoredPdfBlob(file);
    if (!validation.valid) {
      throw new Error(validation.reason || 'Selected file is not a valid PDF document.');
    }

    // Pre-check browser quota when StorageManager estimate API is available
    const quota = await this.getQuotaInfo(userId);
    if (quota.supported && quota.quotaBytes > 0) {
      const remaining = Math.max(0, quota.quotaBytes - quota.usedBytes);
      if (file.size > remaining) {
        throw new Error(
          'Not enough free browser storage on this device for this PDF. Delete unused PDFs to free space.'
        );
      }
    }

    const safeName = sanitizePdfFilename(file.name);
    const storagePath = buildLocalPdfStoragePath(userId, projectId, docId, safeName);
    const savedAt = new Date().toISOString();

    const record: IndexedDbPdfRecord = {
      storagePath,
      ownerId: userId,
      projectId,
      docId,
      filename: safeName,
      mimeType: 'application/pdf',
      sizeBytes: file.size,
      blob: new Blob([await file.arrayBuffer()], { type: 'application/pdf' }),
      savedAt,
    };

    const db = await openVaultDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to write PDF to local storage.'));
        tx.onabort = () =>
          reject(tx.error ?? new Error('Local PDF storage transaction was aborted.'));
      });
    } catch (error) {
      throw new Error(formatIndexedDbError(error));
    } finally {
      db.close();
    }

    return {
      storagePath,
      filename: safeName,
      sizeBytes: file.size,
      ownerId: userId,
      savedAt,
    };
  }

  async savePdfBlob(
    userId: string,
    projectId: string,
    docId: string,
    filename: string,
    blob: Blob
  ): Promise<StoredPdfResult> {
    if (!userId) {
      throw new Error('Sign in to cache PDF documents in your private local library.');
    }
    if (blob.size <= 0 || blob.size > MAX_LOCAL_PDF_BYTES) {
      throw new Error('PDF file must be between 1 byte and 50 MB.');
    }

    const validation = await validateStoredPdfBlob(blob);
    if (!validation.valid) {
      throw new Error(validation.reason || 'Downloaded PDF data is invalid or corrupted.');
    }

    const quota = await this.getQuotaInfo(userId);
    if (quota.supported && quota.quotaBytes > 0) {
      const remaining = Math.max(0, quota.quotaBytes - quota.usedBytes);
      if (blob.size > remaining) {
        throw new Error(
          'Not enough free browser storage on this device to cache this PDF. Delete unused PDFs to free space.'
        );
      }
    }

    const safeName = sanitizePdfFilename(filename);
    const storagePath = buildLocalPdfStoragePath(userId, projectId, docId, safeName);
    const savedAt = new Date().toISOString();

    const record: IndexedDbPdfRecord = {
      storagePath,
      ownerId: userId,
      projectId,
      docId,
      filename: safeName,
      mimeType: 'application/pdf',
      sizeBytes: blob.size,
      blob: new Blob([await blob.arrayBuffer()], { type: 'application/pdf' }),
      savedAt,
    };

    const db = await openVaultDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to cache PDF in IndexedDB.'));
        tx.onabort = () => reject(tx.error ?? new Error('Local PDF cache transaction aborted.'));
      });
    } catch (error) {
      throw new Error(formatIndexedDbError(error));
    } finally {
      db.close();
    }

    return {
      storagePath,
      filename: safeName,
      sizeBytes: blob.size,
      ownerId: userId,
      savedAt,
    };
  }

  async loadPdfBlob(userId: string, storagePath: string): Promise<Blob | null> {
    if (!userId || !storagePath || !isLocalIndexedDbPath(storagePath)) {
      return null;
    }
    if (!isOwnedLocalStoragePath(userId, storagePath)) {
      throw new Error('Access denied: you can only open your own local PDF documents.');
    }

    let db: IDBDatabase;
    try {
      db = await openVaultDb();
    } catch {
      return null;
    }

    try {
      const record = await new Promise<IndexedDbPdfRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(storagePath);
        req.onsuccess = () => resolve(req.result as IndexedDbPdfRecord | undefined);
        req.onerror = () => reject(req.error);
      });

      if (!record) return null;
      if (record.ownerId !== userId) {
        throw new Error('Access denied: PDF belongs to another user account.');
      }
      const validation = await validateStoredPdfBlob(record.blob);
      if (!validation.valid) {
        // Self-heal: evict corrupted local cache entry so Drive re-download or re-upload succeeds
        await new Promise<void>((resolve) => {
          try {
            const cleanupTx = db.transaction(STORE_NAME, 'readwrite');
            cleanupTx.objectStore(STORE_NAME).delete(storagePath);
            cleanupTx.oncomplete = () => resolve();
            cleanupTx.onerror = () => resolve();
            cleanupTx.onabort = () => resolve();
          } catch {
            resolve();
          }
        });
        return null;
      }
      return record.blob;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Access denied:')) {
        throw error;
      }
      throw new Error(formatIndexedDbError(error));
    } finally {
      db.close();
    }
  }

  async renamePdf(userId: string, storagePath: string, newFilename: string): Promise<void> {
    if (!userId || !storagePath || !isLocalIndexedDbPath(storagePath)) return;
    if (!isOwnedLocalStoragePath(userId, storagePath)) return;

    const safeName = sanitizePdfFilename(newFilename);
    let db: IDBDatabase;
    try {
      db = await openVaultDb();
    } catch {
      return;
    }

    try {
      const existing = await new Promise<IndexedDbPdfRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(storagePath);
        req.onsuccess = () => resolve(req.result as IndexedDbPdfRecord | undefined);
        req.onerror = () => reject(req.error);
      });
      if (!existing || existing.ownerId !== userId) return;

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ ...existing, filename: safeName });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      // Non-fatal metadata alignment
    } finally {
      db.close();
    }
  }

  async deletePdf(userId: string, storagePath: string): Promise<void> {
    if (!userId) {
      throw new Error('Sign in to delete your PDF documents.');
    }
    if (!storagePath || !isLocalIndexedDbPath(storagePath)) {
      // Legacy non-IndexedDB paths (e.g., before Spark migration) require no local binary delete
      return;
    }
    if (!isOwnedLocalStoragePath(userId, storagePath)) {
      throw new Error('Access denied: you can only delete your own PDF documents.');
    }

    const db = await openVaultDb();
    try {
      const existing = await new Promise<IndexedDbPdfRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(storagePath);
        req.onsuccess = () => resolve(req.result as IndexedDbPdfRecord | undefined);
        req.onerror = () => reject(req.error);
      });

      if (!existing) return;
      if (existing.ownerId !== userId) {
        throw new Error('Access denied: PDF belongs to another user account.');
      }

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(storagePath);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Access denied:')) {
        throw error;
      }
      throw new Error(formatIndexedDbError(error));
    } finally {
      db.close();
    }
  }

  async getQuotaInfo(userId: string): Promise<LocalStorageQuotaInfo> {
    let usedBytes = 0;
    let quotaBytes = 0;
    let supported = false;

    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.estimate === 'function'
    ) {
      try {
        const estimate = await navigator.storage.estimate();
        usedBytes = Number(estimate.usage ?? 0);
        quotaBytes = Number(estimate.quota ?? 0);
        supported = quotaBytes > 0;
      } catch {
        supported = false;
      }
    }

    let userPdfBytes = 0;
    let userPdfCount = 0;

    if (userId) {
      try {
        const db = await openVaultDb();
        try {
          const userRecords = await new Promise<IndexedDbPdfRecord[]>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const index = tx.objectStore(STORE_NAME).index('ownerId');
            const req = index.getAll(IDBKeyRange.only(userId));
            req.onsuccess = () => resolve((req.result as IndexedDbPdfRecord[]) ?? []);
            req.onerror = () => reject(req.error);
          });
          userPdfCount = userRecords.length;
          userPdfBytes = userRecords.reduce((sum, rec) => sum + (rec.sizeBytes || 0), 0);
        } finally {
          db.close();
        }
      } catch {
        // Non-fatal if IndexedDB cannot be inspected
      }
    }

    const percentUsed =
      supported && quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0;

    const warningLevel: LocalStorageQuotaInfo['warningLevel'] =
      percentUsed >= 90 ? 'critical' : percentUsed >= 75 ? 'warning' : 'ok';

    return {
      supported,
      usedBytes,
      quotaBytes,
      percentUsed,
      userPdfBytes,
      userPdfCount,
      warningLevel,
    };
  }
}
