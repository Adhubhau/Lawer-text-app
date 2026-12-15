import { PdfEditSessionState } from '../../types/pdfEditor';
import {
  DbEditedPdfBlobRecord,
  DbPdfEditSessionRecord,
  getLawyerTextDb,
  isIndexedDbAvailable,
  LawyerTextDatabase,
} from '../db/lawyerTextDb';
import { enqueueSyncOperation } from '../db/syncOutboxService';
import { pdfEditStorage as legacyPdfEditStorage } from './pdfEditStorage';
import { validateStoredPdfBlob } from './pdfStorageProvider';

function buildRecordKey(userId: string, docId: string): string {
  return `${userId}::${docId}`;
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

export function createDexiePdfEditStorage(customDb?: LawyerTextDatabase) {
  const getDb = (): LawyerTextDatabase => {
    if (customDb) return customDb;
    if (!isIndexedDbAvailable()) {
      throw new Error('Browser IndexedDB is unavailable. Cannot persist PDF edits locally.');
    }
    return getLawyerTextDb();
  };

  return {
    async loadEditSession(userId: string, docId: string): Promise<PdfEditSessionState | null> {
      if (!userId || !docId) return null;
      try {
        const db = getDb();
        const key = buildRecordKey(userId, docId);
        const record = await db.pdfEditSessions.get(key);
        if (record && record.ownerId === userId && Array.isArray(record.edits)) {
          return {
            docId: record.docId,
            ownerId: record.ownerId,
            edits: record.edits,
            ocrBlocksByPage:
              record.ocrBlocksByPage && typeof record.ocrBlocksByPage === 'object'
                ? record.ocrBlocksByPage
                : {},
            scannedPages: Array.isArray(record.scannedPages) ? record.scannedPages : [],
            lastSavedAt: record.lastSavedAt,
            hasSavedEditedBinary: record.hasSavedEditedBinary,
            savedEditedSizeBytes: record.savedEditedSizeBytes,
            version: record.version || 1,
          };
        }
      } catch {
        // Fallback cleanly below
      }

      if (!customDb) {
        return legacyPdfEditStorage.loadEditSession(userId, docId);
      }
      return null;
    },

    async saveEditSession(userId: string, session: PdfEditSessionState): Promise<void> {
      if (!userId || !session.docId) {
        throw new Error('Authentication required to save PDF edits.');
      }
      const db = getDb();
      const now = new Date().toISOString();
      const record: DbPdfEditSessionRecord = {
        recordKey: buildRecordKey(userId, session.docId),
        docId: session.docId,
        ownerId: userId,
        edits: session.edits,
        ocrBlocksByPage: session.ocrBlocksByPage ?? {},
        scannedPages: session.scannedPages ?? [],
        lastSavedAt: session.lastSavedAt,
        hasSavedEditedBinary: session.hasSavedEditedBinary,
        savedEditedSizeBytes: session.savedEditedSizeBytes,
        version: session.version || 1,
        updatedAt: now,
        syncStatus: 'local_only',
      };

      try {
        await db.pdfEditSessions.put(record);
        await enqueueSyncOperation(db, {
          ownerId: userId,
          entityType: 'pdf_edit_session',
          entityId: record.recordKey,
          operation: 'upsert',
          status: 'local_only',
          payloadSummary: `${session.edits.length} PDF edits`,
        });
      } catch (error) {
        throw new Error(formatEditStorageError(error, 'Unable to save PDF edit state.'));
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
      const db = getDb();
      const savedAt = new Date().toISOString();
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      const blob = new Blob([copy], { type: 'application/pdf' });

      const record: DbEditedPdfBlobRecord = {
        recordKey: buildRecordKey(userId, docId),
        docId,
        ownerId: userId,
        filename,
        sizeBytes: blob.size,
        blob,
        savedAt,
      };

      try {
        await db.editedPdfBlobs.put(record);
        await enqueueSyncOperation(db, {
          ownerId: userId,
          entityType: 'edited_pdf_blob',
          entityId: record.recordKey,
          operation: 'upsert',
          status: 'local_only',
          payloadSummary: `${filename} (${blob.size} bytes)`,
        });
        return { sizeBytes: blob.size, savedAt };
      } catch (error) {
        throw new Error(formatEditStorageError(error, 'Unable to store edited PDF version.'));
      }
    },

    async loadEditedPdfBinary(userId: string, docId: string): Promise<Blob | null> {
      if (!userId || !docId) return null;
      try {
        const db = getDb();
        const key = buildRecordKey(userId, docId);
        const record = await db.editedPdfBlobs.get(key);
        if (record && record.ownerId === userId) {
          const validation = await validateStoredPdfBlob(record.blob);
          if (validation.valid) {
            return record.blob;
          }
        }
      } catch {
        // Fallback cleanly below
      }

      if (!customDb) {
        return legacyPdfEditStorage.loadEditedPdfBinary(userId, docId);
      }
      return null;
    },

    async deleteDocumentEdits(userId: string, docId: string): Promise<void> {
      if (!userId || !docId) return;
      try {
        const db = getDb();
        const key = buildRecordKey(userId, docId);
        await db.transaction('rw', [db.pdfEditSessions, db.editedPdfBlobs], async () => {
          await db.pdfEditSessions.delete(key);
          await db.editedPdfBlobs.delete(key);
        });
      } catch {
        // Ignore if IndexedDB is unavailable
      }
    },
  };
}

export const dexiePdfEditStorage = createDexiePdfEditStorage();
