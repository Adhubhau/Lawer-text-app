import { DexiePdfStorageProvider } from './dexiePdfStorage';
import { PdfStorageProvider } from './pdfStorageProvider';

/**
 * Active PDF binary storage provider.
 * Uses unified Dexie v4 IndexedDB (`lawyer_text_workspace_db.pdfBlobs`) with
 * non-destructive read fallback to legacy `lawyer_text_pdf_vault_v1`.
 */
export const pdfStorageProvider: PdfStorageProvider = new DexiePdfStorageProvider();

export {
  DexiePdfStorageProvider,
  requestPersistentBrowserStorage,
  type PersistentStorageOutcome,
} from './dexiePdfStorage';
export { IndexedDbPdfStorageProvider } from './indexedDbPdfStorage';
export { createDexiePdfEditStorage, dexiePdfEditStorage as pdfEditStorage } from './dexiePdfEditStorage';
export { pdfEditStorage as legacyPdfEditStorage } from './pdfEditStorage';

export {
  buildLocalPdfStoragePath,
  formatBytes,
  isLocalIndexedDbPath,
  isOwnedLocalStoragePath,
  isSafeLocalBlobUrl,
  LOCAL_IDB_PREFIX,
  MAX_LOCAL_PDF_BYTES,
  sanitizePdfFilename,
  validateStoredPdfBlob,
} from './pdfStorageProvider';

export type {
  LocalStorageQuotaInfo,
  PdfStorageProvider,
  StoredPdfResult,
} from './pdfStorageProvider';
