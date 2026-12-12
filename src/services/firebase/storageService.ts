import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes,
} from 'firebase/storage';
import { auth, storage } from './firebaseApp';

const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50 MB — matches storage.rules verbatim

export function sanitizePdfFilename(filename: string): string {
  const base = filename
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_');
  const ensuredPdf = base.toLowerCase().endsWith('.pdf') ? base : `${base || 'document'}.pdf`;
  return ensuredPdf.slice(0, 200);
}

export function buildPrivatePdfStoragePath(
  userId: string,
  projectId: string,
  filename: string
): string {
  const safeName = sanitizePdfFilename(filename);
  return `users/${userId}/projects/${projectId}/documents/${safeName}`;
}

export function isOwnedStoragePath(userId: string, storagePath: string): boolean {
  const normalized = storagePath.trim().replace(/^\/+/, '');
  return normalized.startsWith(`users/${userId}/`);
}

export async function uploadPrivatePdf(
  projectId: string,
  file: File
): Promise<{ storagePath: string; filename: string; downloadUrl: string; ownerId: string }> {
  if (!storage) {
    throw new Error('Firebase Storage is not initialized.');
  }
  const user = auth?.currentUser;
  if (!user) {
    throw new Error('Sign in to upload private PDF files to Firebase Storage.');
  }
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    throw new Error('Only PDF files (application/pdf) can be uploaded.');
  }
  if (file.size <= 0 || file.size > MAX_PDF_BYTES) {
    throw new Error('PDF file must be between 1 byte and 50 MB.');
  }

  const safeName = sanitizePdfFilename(file.name);
  const storagePath = buildPrivatePdfStoragePath(user.uid, projectId, safeName);
  const storageRef = ref(storage, storagePath);

  await uploadBytes(storageRef, file, {
    contentType: 'application/pdf',
    customMetadata: {
      ownerId: user.uid,
      projectId,
    },
  });

  const downloadUrl = await getDownloadURL(storageRef);
  return { storagePath, filename: safeName, downloadUrl, ownerId: user.uid };
}

export async function getPrivatePdfDownloadUrl(storagePath: string): Promise<string> {
  if (!storage) {
    throw new Error('Firebase Storage is not initialized.');
  }
  const user = auth?.currentUser;
  if (!user || !isOwnedStoragePath(user.uid, storagePath)) {
    throw new Error('Access denied: you can only access your own uploaded PDF files.');
  }
  const storageRef = ref(storage, storagePath);
  return getDownloadURL(storageRef);
}

/**
 * Permanently deletes a PDF file owned by the currently authenticated user.
 * Enforces strict UID path ownership before issuing deleteObject.
 */
export async function deletePrivatePdf(storagePath: string): Promise<void> {
  if (!storage) {
    throw new Error('Firebase Storage is not initialized.');
  }
  const user = auth?.currentUser;
  if (!user) {
    throw new Error('Sign in to delete uploaded PDF files.');
  }
  if (!isOwnedStoragePath(user.uid, storagePath)) {
    throw new Error('Access denied: you can only delete your own uploaded PDF files.');
  }

  const storageRef = ref(storage, storagePath);
  try {
    await deleteObject(storageRef);
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    // If the cloud file was already removed, treat deletion as idempotent
    if (code === 'storage/object-not-found') {
      return;
    }
    throw error;
  }
}
