export interface StoredPdfResult {
  storagePath: string;
  filename: string;
  sizeBytes: number;
  ownerId: string;
  savedAt: string;
}

export interface LocalStorageQuotaInfo {
  supported: boolean;
  usedBytes: number;
  quotaBytes: number;
  percentUsed: number;
  userPdfBytes: number;
  userPdfCount: number;
  warningLevel: 'ok' | 'warning' | 'critical';
}

export interface PdfStorageProvider {
  readonly mode: 'local_indexeddb' | 'firebase_storage';
  readonly syncsAcrossDevices: boolean;
  savePdf(
    userId: string,
    projectId: string,
    docId: string,
    file: File
  ): Promise<StoredPdfResult>;
  savePdfBlob(
    userId: string,
    projectId: string,
    docId: string,
    filename: string,
    blob: Blob
  ): Promise<StoredPdfResult>;
  loadPdfBlob(userId: string, storagePath: string): Promise<Blob | null>;
  renamePdf?(userId: string, storagePath: string, newFilename: string): Promise<void>;
  deletePdf(userId: string, storagePath: string): Promise<void>;
  getQuotaInfo(userId: string): Promise<LocalStorageQuotaInfo>;
}

export const MAX_LOCAL_PDF_BYTES = 50 * 1024 * 1024; // 50 MB per PDF
export const LOCAL_IDB_PREFIX = 'local-idb://';

/**
 * Verifies that a Blob is non-empty, within the 50 MB limit, and begins with
 * a valid PDF header (%PDF-) within the first 1024 bytes per ISO 32000-1.
 */
export async function validateStoredPdfBlob(
  blob: unknown
): Promise<{ valid: boolean; reason?: string }> {
  if (!(blob instanceof Blob)) {
    return { valid: false, reason: 'Stored entry is not a valid binary Blob.' };
  }
  if (blob.size <= 0) {
    return { valid: false, reason: 'PDF file is empty (0 bytes).' };
  }
  if (blob.size > MAX_LOCAL_PDF_BYTES) {
    return { valid: false, reason: 'PDF file exceeds the 50 MB local storage limit.' };
  }
  try {
    const headerBuffer = await blob.slice(0, 1024).arrayBuffer();
    const bytes = new Uint8Array(headerBuffer);
    for (let i = 0; i <= bytes.byteLength - 5; i++) {
      if (
        bytes[i] === 0x25 && // %
        bytes[i + 1] === 0x50 && // P
        bytes[i + 2] === 0x44 && // D
        bytes[i + 3] === 0x46 && // F
        bytes[i + 4] === 0x2d // -
      ) {
        return { valid: true };
      }
    }
    return { valid: false, reason: 'Missing %PDF- header signature (file is invalid or corrupted).' };
  } catch {
    return { valid: false, reason: 'Unable to read stored PDF binary data.' };
  }
}

export function sanitizePdfFilename(filename: string): string {
  const base = filename
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_');
  const ensuredPdf = base.toLowerCase().endsWith('.pdf') ? base : `${base || 'document'}.pdf`;
  return ensuredPdf.slice(0, 180);
}

export function buildLocalPdfStoragePath(
  userId: string,
  projectId: string,
  docId: string,
  filename: string
): string {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const safeProject = projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const safeDoc = docId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const safeName = sanitizePdfFilename(filename);
  const full = `${LOCAL_IDB_PREFIX}users/${safeUid}/projects/${safeProject}/documents/${safeDoc}/${safeName}`;
  return full.slice(0, 500);
}

export function isLocalIndexedDbPath(storagePath?: string | null): boolean {
  return typeof storagePath === 'string' && storagePath.startsWith(LOCAL_IDB_PREFIX);
}

export function isOwnedLocalStoragePath(userId: string, storagePath: string): boolean {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return storagePath.startsWith(`${LOCAL_IDB_PREFIX}users/${safeUid}/`);
}

export function isSafeLocalBlobUrl(url?: string | null): boolean {
  return typeof url === 'string' && url.startsWith('blob:');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  return `${value >= 10 || unitIdx === 0 ? Math.round(value) : value.toFixed(1)} ${units[unitIdx]}`;
}
