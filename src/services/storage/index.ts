import { IndexedDbPdfStorageProvider } from './indexedDbPdfStorage';
import { PdfStorageProvider } from './pdfStorageProvider';

/**
 * Active PDF binary storage provider.
 * Uses local IndexedDB for Firebase Spark (Free) plan compatibility.
 * Swap this factory to a FirebaseStorageProvider when upgrading to cloud PDF storage later.
 */
export const pdfStorageProvider: PdfStorageProvider = new IndexedDbPdfStorageProvider();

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

export { pdfEditStorage } from './pdfEditStorage';

export type {
  LocalStorageQuotaInfo,
  PdfStorageProvider,
  StoredPdfResult,
} from './pdfStorageProvider';
