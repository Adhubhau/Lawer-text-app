import {
  DbPdfBlobRecord,
  getLawyerTextDb,
  isIndexedDbAvailable,
  LawyerTextDatabase,
} from '../db/lawyerTextDb';
import { enqueueSyncOperation } from '../db/syncOutboxService';
import { IndexedDbPdfStorageProvider } from './indexedDbPdfStorage';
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

function formatDexieStorageError(error: unknown): string {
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

export type PersistentStorageOutcome = 'granted' | 'denied' | 'unsupported';

/**
 * Best-effort request for persistent browser storage (`navigator.storage.persist()`).
 *
 * Browser eviction policies vary across Chrome, Android WebView, Safari, and Firefox;
 * persistence is never guaranteed, and unsupported or rejected calls are handled
 * gracefully without interrupting PDF import or workspace persistence.
 */
export async function requestPersistentBrowserStorage(): Promise<PersistentStorageOutcome> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.persist !== 'function'
    ) {
      return 'unsupported';
    }
    const granted = await navigator.storage.persist();
    return granted ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/**
 * Dexie v4 unified PDF binary storage provider (`lawyer_text_workspace_db.pdfBlobs`).
 * Preserves per-user isolation, `%PDF-` header validation, quota estimation, and
 * non-destructive read fallback to legacy `lawyer_text_pdf_vault_v1`.
 */
export class DexiePdfStorageProvider implements PdfStorageProvider {
  readonly mode = 'local_indexeddb' as const;
  readonly syncsAcrossDevices = false;

  private readonly customDb?: LawyerTextDatabase;
  private readonly legacyFallback = new IndexedDbPdfStorageProvider();

  constructor(db?: LawyerTextDatabase) {
    this.customDb = db;
  }

  private getDb(): LawyerTextDatabase {
    if (this.customDb) return this.customDb;
    if (!isIndexedDbAvailable()) {
      throw new Error(
        'Local browser storage (IndexedDB) is unavailable in this browser or private window.'
      );
    }
    return getLawyerTextDb();
  }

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
    return this.savePdfBlob(userId, projectId, docId, file.name, file);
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
      throw new Error(validation.reason || 'Selected PDF data is invalid or corrupted.');
    }

    const quota = await this.getQuotaInfo(userId);
    if (quota.supported && quota.quotaBytes > 0) {
      const remaining = Math.max(0, quota.quotaBytes - quota.usedBytes);
      if (blob.size > remaining) {
        throw new Error(
          'Not enough free browser storage on this device for this PDF. Delete unused PDFs to free space.'
        );
      }
    }

    const safeName = sanitizePdfFilename(filename);
    const storagePath = buildLocalPdfStoragePath(userId, projectId, docId, safeName);
    const savedAt = new Date().toISOString();

    const clonedBlob = new Blob([await blob.arrayBuffer()], { type: 'application/pdf' });
    const record: DbPdfBlobRecord = {
      storagePath,
      docId,
      projectId,
      ownerId: userId,
      filename: safeName,
      mimeType: 'application/pdf',
      sizeBytes: clonedBlob.size,
      blob: clonedBlob,
      savedAt,
    };

    const db = this.getDb();
    try {
      await db.pdfBlobs.put(record);
      await enqueueSyncOperation(db, {
        ownerId: userId,
        projectId,
        entityType: 'pdf_blob',
        entityId: docId,
        operation: 'upsert',
        status: 'local_only',
        payloadSummary: `${safeName} (${clonedBlob.size} bytes)`,
      });
    } catch (error) {
      throw new Error(formatDexieStorageError(error));
    }

    // Best-effort persistent storage request after successful PDF persistence (non-blocking)
    void requestPersistentBrowserStorage();

    return {
      storagePath,
      filename: safeName,
      sizeBytes: clonedBlob.size,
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

    let db: LawyerTextDatabase;
    try {
      db = this.getDb();
    } catch {
      return null;
    }

    try {
      const record = await db.pdfBlobs.get(storagePath);
      if (record) {
        if (record.ownerId !== userId) {
          throw new Error('Access denied: PDF belongs to another user account.');
        }
        const validation = await validateStoredPdfBlob(record.blob);
        if (!validation.valid) {
          await db.pdfBlobs.delete(storagePath).catch(() => {});
          return null;
        }
        return record.blob;
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Access denied:')) {
        throw error;
      }
      throw new Error(formatDexieStorageError(error));
    }

    // Non-destructive read fallback to legacy vault if blob wasn't yet migrated
    if (!this.customDb) {
      try {
        return await this.legacyFallback.loadPdfBlob(userId, storagePath);
      } catch {
        return null;
      }
    }

    return null;
  }

  async renamePdf(userId: string, storagePath: string, newFilename: string): Promise<void> {
    if (!userId || !storagePath || !isLocalIndexedDbPath(storagePath)) return;
    if (!isOwnedLocalStoragePath(userId, storagePath)) return;

    const safeName = sanitizePdfFilename(newFilename);
    try {
      const db = this.getDb();
      const existing = await db.pdfBlobs.get(storagePath);
      if (existing && existing.ownerId === userId) {
        await db.pdfBlobs.put({ ...existing, filename: safeName });
      }
    } catch {
      // Non-fatal metadata alignment
    }
  }

  async deletePdf(userId: string, storagePath: string): Promise<void> {
    if (!userId) {
      throw new Error('Sign in to delete your PDF documents.');
    }
    if (!storagePath || !isLocalIndexedDbPath(storagePath)) {
      return;
    }
    if (!isOwnedLocalStoragePath(userId, storagePath)) {
      throw new Error('Access denied: you can only delete your own PDF documents.');
    }

    const db = this.getDb();
    try {
      const existing = await db.pdfBlobs.get(storagePath);
      if (existing) {
        if (existing.ownerId !== userId) {
          throw new Error('Access denied: PDF belongs to another user account.');
        }
        await db.pdfBlobs.delete(storagePath);
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Access denied:')) {
        throw error;
      }
      throw new Error(formatDexieStorageError(error));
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
        const db = this.getDb();
        const userRecords = await db.pdfBlobs.where('ownerId').equals(userId).toArray();
        userPdfCount = userRecords.length;
        userPdfBytes = userRecords.reduce((sum, rec) => sum + (rec.sizeBytes || 0), 0);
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
