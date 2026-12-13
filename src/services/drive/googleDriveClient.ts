/**
 * Real Google Drive REST v3 API client for Lawyer Text.
 *
 * Capabilities:
 * - Creates or locates the user's "Lawyer Text" folder inside their Drive.
 * - Validates PDF file type, size (<= 50 MB), and %PDF- binary magic header.
 * - Uses true Google Drive Resumable Uploads (4 MB chunks, 256 KB aligned)
 *   with live byte-level progress, 308 resume recovery, and safe retries.
 * - Downloads PDFs via alt=media with progress reporting and PDF validation.
 * - Handles 401 (expired token), 403 (revoked/insufficient permissions),
 *   404 (deleted/missing file), and network failures with typed DriveApiError.
 * - Never simulates uploads or stores access tokens.
 */

export const LAWYER_TEXT_DRIVE_FOLDER_NAME = 'Lawyer Text';
export const MAX_DRIVE_PDF_BYTES = 50 * 1024 * 1024; // 50 MB
// Google Drive resumable upload chunks MUST be a multiple of 256 KiB (262,144 bytes)
export const RESUMABLE_CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MiB

const DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_ENDPOINT = 'https://www.googleapis.com/upload/drive/v3/files';

export type DriveApiErrorCode =
  | 'invalid_pdf'
  | 'file_too_large'
  | 'unauthorized'
  | 'permission_revoked'
  | 'not_found'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'network_error'
  | 'server_error'
  | 'upload_failed';

export class DriveApiError extends Error {
  readonly code: DriveApiErrorCode;
  readonly httpStatus?: number;
  readonly retryable: boolean;

  constructor(
    code: DriveApiErrorCode,
    message: string,
    options?: { httpStatus?: number; retryable?: boolean }
  ) {
    super(message);
    this.name = 'DriveApiError';
    this.code = code;
    this.httpStatus = options?.httpStatus;
    this.retryable = Boolean(options?.retryable);
  }
}

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime?: string;
  folderId?: string;
  verified?: boolean;
}

export interface DriveListedFile extends DriveFileSummary {
  parents?: string[];
  appProperties?: Record<string, string>;
  webViewLink?: string;
  isEditedVersion?: boolean;
}

export interface DriveFileListPage {
  files: DriveListedFile[];
  nextPageToken: string | null;
  folderId: string | null;
}

export interface DriveTransferProgress {
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  stage: string;
}

export type FetchLike = typeof fetch;

// In-memory folder cache per Firebase UID (cleared on disconnect/logout)
const cachedFolderIdByUser = new Map<string, string>();

export function clearCachedDriveFolders(): void {
  cachedFolderIdByUser.clear();
}

export function sanitizeDriveFilename(filename: string): string {
  const cleaned = filename
    .trim()
    .replace(/[\r\n\t/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 180);
  if (!cleaned) return 'Document.pdf';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

/**
 * Validates that a File or Blob is a genuine PDF within the size limit
 * by checking extension/MIME type, byte length, and the "%PDF-" header signature.
 */
export async function validatePdfBinary(
  source: Blob,
  filename?: string
): Promise<{ sizeBytes: number }> {
  const sizeBytes = source.size;
  if (sizeBytes <= 0) {
    throw new DriveApiError('invalid_pdf', 'The selected PDF file is empty (0 bytes).');
  }
  if (sizeBytes > MAX_DRIVE_PDF_BYTES) {
    throw new DriveApiError(
      'file_too_large',
      `PDF exceeds the 50 MB upload limit (${Math.round(sizeBytes / (1024 * 1024))} MB).`
    );
  }

  const nameLower = (filename ?? (source instanceof File ? source.name : 'document.pdf')).toLowerCase();
  const mimeOk = !source.type || source.type === 'application/pdf' || source.type === 'application/octet-stream';
  const extOk = nameLower.endsWith('.pdf');
  if (!mimeOk && !extOk) {
    throw new DriveApiError('invalid_pdf', 'Only valid PDF documents (.pdf) can be uploaded to Google Drive.');
  }

  const headerSlice = source.slice(0, 16);
  const headerBytes = new Uint8Array(await headerSlice.arrayBuffer());
  // PDF spec allows optional leading whitespace/BOM before %PDF-
  const headerAscii = Array.from(headerBytes)
    .map((b) => String.fromCharCode(b))
    .join('');
  if (!headerAscii.includes('%PDF-')) {
    throw new DriveApiError(
      'invalid_pdf',
      'File does not contain a valid PDF header (%PDF-). Please choose an uncorrupted PDF document.'
    );
  }

  return { sizeBytes };
}

/**
 * Maps Google Drive HTTP error responses into actionable typed DriveApiError instances.
 */
export async function parseDriveErrorResponse(
  response: Response,
  fallbackMessage: string
): Promise<DriveApiError> {
  let detail = '';
  let reason = '';
  try {
    const json = (await response.json()) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    detail = json?.error?.message ?? '';
    reason = json?.error?.errors?.[0]?.reason ?? '';
  } catch {
    try {
      detail = (await response.text()).slice(0, 200);
    } catch {
      detail = '';
    }
  }

  const status = response.status;
  if (status === 401) {
    return new DriveApiError(
      'unauthorized',
      'Your Google Drive session expired or was revoked. Reconnect Google Drive to continue.',
      { httpStatus: 401, retryable: false }
    );
  }
  if (status === 403) {
    if (/storageQuotaExceeded|quotaExceeded/i.test(reason) || /quota/i.test(detail)) {
      return new DriveApiError(
        'quota_exceeded',
        'Your Google Drive storage quota is full. Free up space in Google Drive and retry.',
        { httpStatus: 403, retryable: false }
      );
    }
    if (/rateLimitExceeded|userRateLimitExceeded/i.test(reason)) {
      return new DriveApiError(
        'rate_limited',
        'Google Drive temporarily rate-limited this request. Please retry in a moment.',
        { httpStatus: 403, retryable: true }
      );
    }
    return new DriveApiError(
      'permission_revoked',
      'Google Drive permission was revoked or insufficient for this file. Reconnect Google Drive to restore access.',
      { httpStatus: 403, retryable: false }
    );
  }
  if (status === 404) {
    return new DriveApiError(
      'not_found',
      'This PDF file was not found in your Google Drive (it may have been deleted or moved to Trash).',
      { httpStatus: 404, retryable: false }
    );
  }
  if (status === 429) {
    return new DriveApiError(
      'rate_limited',
      'Too many Google Drive requests. Retrying automatically...',
      { httpStatus: 429, retryable: true }
    );
  }
  if (status >= 500) {
    return new DriveApiError(
      'server_error',
      detail || 'Google Drive experienced a temporary server error. Please retry.',
      { httpStatus: status, retryable: true }
    );
  }

  return new DriveApiError(
    'upload_failed',
    detail || `${fallbackMessage} (HTTP ${status}).`,
    { httpStatus: status, retryable: false }
  );
}

/**
 * Parses Google Drive's HTTP 308 `Range: bytes=0-4194303` header into the next byte offset.
 */
export function parseResumeRangeOffset(rangeHeader: string | null): number {
  if (!rangeHeader) return 0;
  const match = /bytes=\d+-(\d+)/i.exec(rangeHeader);
  if (!match) return 0;
  const lastByteInclusive = Number.parseInt(match[1], 10);
  if (!Number.isFinite(lastByteInclusive) || lastByteInclusive < 0) return 0;
  return lastByteInclusive + 1;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidDriveId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 200 && /^[a-zA-Z0-9_-]+$/.test(id);
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Lists PDF files accessible to Lawyer Text via Google Drive API v3 `files.list`
 * with pagination (`nextPageToken`). Under the `drive.file` OAuth scope, Google Drive
 * returns only files created or opened with Lawyer Text.
 */
export async function listLawyerTextDriveFiles(
  accessToken: string,
  options?: {
    userId?: string;
    pageSize?: number;
    pageToken?: string;
    searchQuery?: string;
    onlyLawyerTextFolder?: boolean;
    fetchImpl?: FetchLike;
  }
): Promise<DriveFileListPage> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const pageSize = Math.max(1, Math.min(100, Math.round(options?.pageSize ?? 25)));

  let folderId: string | null = cachedFolderIdByUser.get(options?.userId || 'default') ?? null;

  if (options?.onlyLawyerTextFolder) {
    try {
      folderId = await findOrCreateLawyerTextFolder(accessToken, {
        userId: options?.userId,
        fetchImpl: fetchFn,
      });
    } catch (err) {
      if (err instanceof DriveApiError) throw err;
    }
  }

  const clauses: string[] = ["trashed = false", "mimeType = 'application/pdf'"];
  if (options?.onlyLawyerTextFolder && folderId && isValidDriveId(folderId)) {
    clauses.push(`'${folderId}' in parents`);
  }
  const trimmedSearch = options?.searchQuery?.trim();
  if (trimmedSearch) {
    clauses.push(`name contains '${escapeDriveQueryLiteral(trimmedSearch.slice(0, 120))}'`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    orderBy: 'modifiedTime desc',
    pageSize: String(pageSize),
    spaces: 'drive',
    fields:
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,appProperties,webViewLink)',
  });
  if (options?.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  let res: Response;
  try {
    res = await fetchFn(`${DRIVE_FILES_ENDPOINT}?${params.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
  } catch {
    throw new DriveApiError(
      'network_error',
      'Network error while loading files from Google Drive. Check your connection and retry.',
      { retryable: true }
    );
  }

  if (!res.ok) {
    throw await parseDriveErrorResponse(res, 'Unable to list files from Google Drive');
  }

  const json = (await res.json()) as {
    nextPageToken?: string;
    files?: Array<{
      id?: string;
      name?: string;
      mimeType?: string;
      size?: string | number;
      modifiedTime?: string;
      parents?: string[];
      appProperties?: Record<string, string>;
      webViewLink?: string;
    }>;
  };

  const files: DriveListedFile[] = [];
  for (const raw of json.files ?? []) {
    if (!raw.id || !isValidDriveId(raw.id)) continue;
    const name = raw.name || 'Document.pdf';
    const isEditedVersion =
      raw.appProperties?.lawyerTextKind === 'edited_version' || /_edited_v\d+\.pdf$/i.test(name);
    files.push({
      id: raw.id,
      name,
      mimeType: raw.mimeType || 'application/pdf',
      size: Number(raw.size ?? 0),
      modifiedTime: raw.modifiedTime,
      folderId: raw.parents?.[0],
      parents: raw.parents,
      appProperties: raw.appProperties,
      webViewLink: raw.webViewLink,
      isEditedVersion,
      verified: true,
    });
  }

  return {
    files,
    nextPageToken: typeof json.nextPageToken === 'string' && json.nextPageToken ? json.nextPageToken : null,
    folderId,
  };
}

/**
 * Finds or creates the "Lawyer Text" folder in the authenticated user's Google Drive.
 * Only sees/creates folders created by this app under drive.file scope.
 */
export async function findOrCreateLawyerTextFolder(
  accessToken: string,
  options?: { userId?: string; fetchImpl?: FetchLike }
): Promise<string> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const cacheKey = options?.userId || 'default';
  const cached = cachedFolderIdByUser.get(cacheKey);
  if (cached) {
    // Verify cached folder is still accessible and not trashed
    try {
      const verifyRes = await fetchFn(
        `${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(cached)}?fields=id,trashed`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (verifyRes.ok) {
        const meta = (await verifyRes.json()) as { id?: string; trashed?: boolean };
        if (meta.id && !meta.trashed) {
          return meta.id;
        }
      } else if (verifyRes.status === 401 || verifyRes.status === 403) {
        throw await parseDriveErrorResponse(verifyRes, 'Unable to verify Lawyer Text folder');
      }
    } catch (err) {
      if (err instanceof DriveApiError) throw err;
    }
    cachedFolderIdByUser.delete(cacheKey);
  }

  // Search for existing app-created "Lawyer Text" folder
  const query = `name = '${LAWYER_TEXT_DRIVE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const listUrl = `${DRIVE_FILES_ENDPOINT}?q=${encodeURIComponent(
    query
  )}&fields=files(id,name)&pageSize=5&spaces=drive`;

  let listRes: Response;
  try {
    listRes = await fetchFn(listUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw new DriveApiError(
      'network_error',
      'Network error while checking your Google Drive "Lawyer Text" folder.',
      { retryable: true }
    );
  }

  if (!listRes.ok) {
    throw await parseDriveErrorResponse(listRes, 'Unable to search Google Drive folders');
  }

  const listJson = (await listRes.json()) as { files?: Array<{ id?: string; name?: string }> };
  const existingId = listJson.files?.[0]?.id;
  if (existingId && isValidDriveId(existingId)) {
    cachedFolderIdByUser.set(cacheKey, existingId);
    return existingId;
  }

  // Create "Lawyer Text" folder
  let createRes: Response;
  try {
    createRes = await fetchFn(`${DRIVE_FILES_ENDPOINT}?fields=id,name`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: LAWYER_TEXT_DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
  } catch {
    throw new DriveApiError(
      'network_error',
      'Network error while creating the "Lawyer Text" folder in Google Drive.',
      { retryable: true }
    );
  }

  if (!createRes.ok) {
    throw await parseDriveErrorResponse(createRes, 'Unable to create Lawyer Text folder in Google Drive');
  }

  const created = (await createRes.json()) as { id?: string };
  if (!created.id || !isValidDriveId(created.id)) {
    throw new DriveApiError('upload_failed', 'Google Drive did not return a valid folder ID.');
  }

  cachedFolderIdByUser.set(cacheKey, created.id);
  return created.id;
}

/**
 * Multipart upload fallback (Google Drive v3 `uploadType=multipart`) for PDFs <= 5 MB
 * when a browser/proxy strips the resumable `Location` response header.
 */
async function uploadPdfMultipartToDrive(
  accessToken: string,
  pdfSource: Blob,
  metadata: Record<string, unknown>,
  safeName: string,
  folderId: string,
  totalBytes: number,
  fetchFn: FetchLike,
  onProgress?: (progress: DriveTransferProgress) => void
): Promise<DriveFileSummary> {
  const boundary = `lawyer_text_boundary_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;

  onProgress?.({
    percent: 30,
    loadedBytes: 0,
    totalBytes,
    stage: 'Uploading PDF via Google Drive multipart transfer...',
  });

  const multipartBody = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
    JSON.stringify(metadata),
    `\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`,
    pdfSource,
    `\r\n--${boundary}--`,
  ]);

  let res: Response;
  try {
    res = await fetchFn(
      `${DRIVE_UPLOAD_ENDPOINT}?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,parents`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
      }
    );
  } catch {
    throw new DriveApiError(
      'network_error',
      'Network error while uploading PDF to Google Drive. Check your connection and retry.',
      { retryable: true }
    );
  }

  if (!res.ok) {
    throw await parseDriveErrorResponse(res, 'Failed to upload PDF to Google Drive');
  }

  const fileJson = (await res.json()) as {
    id?: string;
    name?: string;
    mimeType?: string;
    size?: string | number;
    modifiedTime?: string;
    parents?: string[];
  };
  if (!fileJson.id || !isValidDriveId(fileJson.id)) {
    throw new DriveApiError(
      'upload_failed',
      'Google Drive multipart upload finished without returning a valid file ID.'
    );
  }

  return {
    id: fileJson.id,
    name: fileJson.name || safeName,
    mimeType: fileJson.mimeType || 'application/pdf',
    size: Number(fileJson.size ?? totalBytes),
    modifiedTime: fileJson.modifiedTime || new Date().toISOString(),
    folderId: fileJson.parents?.[0] || folderId,
  };
}

/**
 * Verifies an uploaded file actually exists in Google Drive and is not trashed
 * before marking it as Cloud Saved.
 */
async function verifyUploadedDriveFile(
  accessToken: string,
  uploaded: DriveFileSummary,
  totalBytes: number,
  fetchFn: FetchLike,
  onProgress?: (progress: DriveTransferProgress) => void
): Promise<DriveFileSummary> {
  onProgress?.({
    percent: 98,
    loadedBytes: totalBytes,
    totalBytes,
    stage: 'Verifying uploaded PDF in Google Drive...',
  });

  const verifiedMeta = await getDriveFileMetadata(accessToken, uploaded.id, {
    fetchImpl: fetchFn,
  });

  if (!verifiedMeta.id || verifiedMeta.trashed) {
    throw new DriveApiError(
      'upload_failed',
      'Google Drive upload could not be verified (file missing or trashed after upload).'
    );
  }

  onProgress?.({
    percent: 100,
    loadedBytes: totalBytes,
    totalBytes,
    stage: 'Verified and saved to Google Drive.',
  });

  return {
    id: verifiedMeta.id,
    name: verifiedMeta.name || uploaded.name,
    mimeType: verifiedMeta.mimeType || uploaded.mimeType,
    size: verifiedMeta.size > 0 ? verifiedMeta.size : uploaded.size || totalBytes,
    modifiedTime: verifiedMeta.modifiedTime || uploaded.modifiedTime || new Date().toISOString(),
    folderId: verifiedMeta.folderId || uploaded.folderId,
    verified: true,
  };
}

/**
 * Queries the current uploaded byte offset of an active Google Drive resumable upload session.
 */
async function queryResumableUploadOffset(
  accessToken: string,
  sessionUri: string,
  totalBytes: number,
  fetchFn: FetchLike
): Promise<{ completed?: DriveFileSummary; nextOffset: number }> {
  const statusRes = await fetchFn(sessionUri, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Range': `bytes */${totalBytes}`,
    },
  });

  if (statusRes.status === 200 || statusRes.status === 201) {
    const json = (await statusRes.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      size?: string | number;
      modifiedTime?: string;
      parents?: string[];
    };
    if (!json.id) {
      throw new DriveApiError('upload_failed', 'Upload completed but Google Drive returned no file ID.');
    }
    return {
      completed: {
        id: json.id,
        name: json.name || 'Document.pdf',
        mimeType: json.mimeType || 'application/pdf',
        size: Number(json.size ?? totalBytes),
        modifiedTime: json.modifiedTime,
        folderId: json.parents?.[0],
      },
      nextOffset: totalBytes,
    };
  }

  if (statusRes.status === 308) {
    return {
      nextOffset: parseResumeRangeOffset(statusRes.headers.get('Range')),
    };
  }

  throw await parseDriveErrorResponse(statusRes, 'Resumable upload session expired or failed');
}

/**
 * Uploads a PDF binary to the user's Google Drive "Lawyer Text" folder using the
 * Google Drive v3 Resumable Upload protocol (with automatic multipart fallback for <= 5 MB
 * when the Location header is absent), live byte progress, 308 resume recovery,
 * exponential backoff retries, and mandatory post-upload existence verification.
 */
export async function uploadPdfResumableToDrive(
  accessToken: string,
  pdfSource: Blob,
  filename: string,
  options?: {
    userId?: string;
    folderId?: string;
    description?: string;
    appProperties?: Record<string, string>;
    chunkSizeBytes?: number;
    maxChunkRetries?: number;
    onProgress?: (progress: DriveTransferProgress) => void;
    fetchImpl?: FetchLike;
  }
): Promise<DriveFileSummary> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const safeName = sanitizeDriveFilename(filename);
  const { sizeBytes: totalBytes } = await validatePdfBinary(pdfSource, safeName);

  const rawChunk = options?.chunkSizeBytes ?? RESUMABLE_CHUNK_SIZE_BYTES;
  // Enforce Google Drive's 256 KiB multiple requirement
  const chunkUnit = 256 * 1024;
  const chunkSize = Math.max(chunkUnit, Math.floor(rawChunk / chunkUnit) * chunkUnit);
  const maxRetries = options?.maxChunkRetries ?? 3;

  options?.onProgress?.({
    percent: 2,
    loadedBytes: 0,
    totalBytes,
    stage: 'Preparing Lawyer Text folder in Google Drive...',
  });

  const folderId =
    options?.folderId ||
    (await findOrCreateLawyerTextFolder(accessToken, {
      userId: options?.userId,
      fetchImpl: fetchFn,
    }));

  options?.onProgress?.({
    percent: 6,
    loadedBytes: 0,
    totalBytes,
    stage: 'Initiating Google Drive upload session...',
  });

  const metadata: Record<string, unknown> = {
    name: safeName,
    mimeType: 'application/pdf',
    parents: [folderId],
  };
  if (options?.description) {
    metadata.description = options.description.slice(0, 300);
  }
  if (options?.appProperties) {
    metadata.appProperties = options.appProperties;
  }

  let initRes: Response;
  try {
    initRes = await fetchFn(
      `${DRIVE_UPLOAD_ENDPOINT}?uploadType=resumable&fields=id,name,mimeType,size,modifiedTime,parents`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': 'application/pdf',
          'X-Upload-Content-Length': String(totalBytes),
        },
        body: JSON.stringify(metadata),
      }
    );
  } catch {
    throw new DriveApiError(
      'network_error',
      'Network error while starting Google Drive upload. Check your connection and retry.',
      { retryable: true }
    );
  }

  if (!initRes.ok) {
    throw await parseDriveErrorResponse(initRes, 'Unable to start Google Drive upload session');
  }

  const sessionUri = initRes.headers.get('Location');
  if (!sessionUri) {
    // Fallback to Google Drive v3 multipart upload for PDFs <= 5 MB when Location header is withheld
    if (totalBytes <= 5 * 1024 * 1024) {
      const multipartSummary = await uploadPdfMultipartToDrive(
        accessToken,
        pdfSource,
        metadata,
        safeName,
        folderId,
        totalBytes,
        fetchFn,
        options?.onProgress
      );
      return verifyUploadedDriveFile(
        accessToken,
        multipartSummary,
        totalBytes,
        fetchFn,
        options?.onProgress
      );
    }
    throw new DriveApiError(
      'upload_failed',
      'Google Drive did not expose a resumable upload URL (missing Location header).'
    );
  }

  let offset = 0;

  while (offset < totalBytes) {
    const endExclusive = Math.min(totalBytes, offset + chunkSize);
    const chunkBlob = pdfSource.slice(offset, endExclusive);
    const contentRange = `bytes ${offset}-${endExclusive - 1}/${totalBytes}`;

    let attempt = 0;
    let chunkSucceeded = false;

    while (!chunkSucceeded) {
      attempt += 1;
      try {
        const putRes = await fetchFn(sessionUri, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/pdf',
            'Content-Range': contentRange,
          },
          body: chunkBlob,
        });

        if (putRes.status === 200 || putRes.status === 201) {
          const fileJson = (await putRes.json()) as {
            id?: string;
            name?: string;
            mimeType?: string;
            size?: string | number;
            modifiedTime?: string;
            parents?: string[];
          };
          if (!fileJson.id || !isValidDriveId(fileJson.id)) {
            throw new DriveApiError(
              'upload_failed',
              'Google Drive upload finished without returning a valid file ID.'
            );
          }

          const uploadedSummary: DriveFileSummary = {
            id: fileJson.id,
            name: fileJson.name || safeName,
            mimeType: fileJson.mimeType || 'application/pdf',
            size: Number(fileJson.size ?? totalBytes),
            modifiedTime: fileJson.modifiedTime || new Date().toISOString(),
            folderId: fileJson.parents?.[0] || folderId,
          };

          return verifyUploadedDriveFile(
            accessToken,
            uploadedSummary,
            totalBytes,
            fetchFn,
            options?.onProgress
          );
        }

        if (putRes.status === 308) {
          const confirmedOffset = parseResumeRangeOffset(putRes.headers.get('Range'));
          offset = confirmedOffset > offset ? confirmedOffset : endExclusive;
          chunkSucceeded = true;

          const pct = Math.min(96, Math.max(8, Math.round((offset / totalBytes) * 88) + 6));
          options?.onProgress?.({
            percent: pct,
            loadedBytes: offset,
            totalBytes,
            stage: `Uploading to Google Drive (${Math.round((offset / totalBytes) * 100)}%)...`,
          });
          break;
        }

        const apiErr = await parseDriveErrorResponse(putRes, 'Failed to upload PDF chunk to Google Drive');
        throw apiErr;
      } catch (err) {
        if (err instanceof DriveApiError && !err.retryable) {
          throw err;
        }
        if (attempt > maxRetries) {
          throw err instanceof DriveApiError
            ? err
            : new DriveApiError(
                'network_error',
                'Upload interrupted by a network failure. Click Retry to upload again.',
                { retryable: true }
              );
        }

        // Exponential backoff before querying Google Drive's exact resume offset
        await sleep(Math.min(4000, 500 * Math.pow(2, attempt - 1)));

        try {
          const status = await queryResumableUploadOffset(
            accessToken,
            sessionUri,
            totalBytes,
            fetchFn
          );
          if (status.completed) {
            return verifyUploadedDriveFile(
              accessToken,
              {
                ...status.completed,
                folderId: status.completed.folderId || folderId,
              },
              totalBytes,
              fetchFn,
              options?.onProgress
            );
          }
          if (status.nextOffset > offset) {
            offset = status.nextOffset;
            chunkSucceeded = true;
            break;
          }
        } catch (resumeErr) {
          if (resumeErr instanceof DriveApiError && !resumeErr.retryable) {
            throw resumeErr;
          }
          // Fall through and retry the chunk on next attempt
        }
      }
    }
  }

  throw new DriveApiError(
    'upload_failed',
    'Upload reached end of file without receiving a final file confirmation from Google Drive.'
  );
}

/**
 * Downloads the actual PDF binary from Google Drive (`alt=media`), reporting progress
 * when streaming is available and validating the downloaded PDF header.
 */
export async function downloadPdfFromDrive(
  accessToken: string,
  fileId: string,
  options?: {
    expectedSizeBytes?: number;
    onProgress?: (progress: DriveTransferProgress) => void;
    fetchImpl?: FetchLike;
  }
): Promise<Blob> {
  if (!isValidDriveId(fileId)) {
    throw new DriveApiError('not_found', 'Invalid Google Drive file ID.');
  }
  const fetchFn = options?.fetchImpl ?? fetch;

  options?.onProgress?.({
    percent: 5,
    loadedBytes: 0,
    totalBytes: options?.expectedSizeBytes ?? 0,
    stage: 'Fetching PDF from Google Drive...',
  });

  let response: Response;
  try {
    response = await fetchFn(
      `${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}?alt=media`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
  } catch {
    throw new DriveApiError(
      'network_error',
      'Network error while downloading PDF from Google Drive. Check your connection and retry.',
      { retryable: true }
    );
  }

  if (!response.ok) {
    throw await parseDriveErrorResponse(response, 'Unable to download PDF from Google Drive');
  }

  const headerLength = Number.parseInt(response.headers.get('Content-Length') || '0', 10);
  const totalBytes =
    Number.isFinite(headerLength) && headerLength > 0
      ? headerLength
      : options?.expectedSizeBytes ?? 0;

  let blob: Blob;
  try {
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let loadedBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          loadedBytes += value.byteLength;
          const pct =
            totalBytes > 0
              ? Math.min(96, Math.max(10, Math.round((loadedBytes / totalBytes) * 92) + 5))
              : 50;
          options?.onProgress?.({
            percent: pct,
            loadedBytes,
            totalBytes,
            stage:
              totalBytes > 0
                ? `Downloading from Google Drive (${Math.round((loadedBytes / totalBytes) * 100)}%)...`
                : 'Downloading from Google Drive...',
          });
        }
      }
      blob = new Blob(chunks, { type: 'application/pdf' });
    } else {
      const buf = await response.arrayBuffer();
      blob = new Blob([buf], { type: 'application/pdf' });
    }
  } catch {
    throw new DriveApiError(
      'network_error',
      'Download from Google Drive was interrupted by a network drop. Please retry.',
      { retryable: true }
    );
  }

  // Validate downloaded file is a real PDF
  await validatePdfBinary(blob, 'downloaded.pdf');

  options?.onProgress?.({
    percent: 100,
    loadedBytes: blob.size,
    totalBytes: blob.size,
    stage: 'Downloaded from Google Drive.',
  });

  return blob;
}

/**
 * Checks metadata for an existing Google Drive file (useful for verifying availability/permissions).
 */
export async function getDriveFileMetadata(
  accessToken: string,
  fileId: string,
  options?: { fetchImpl?: FetchLike }
): Promise<DriveFileSummary & { trashed: boolean }> {
  if (!isValidDriveId(fileId)) {
    throw new DriveApiError('not_found', 'Invalid Google Drive file ID.');
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(
      `${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(
        fileId
      )}?fields=id,name,mimeType,size,modifiedTime,trashed,parents`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
  } catch {
    throw new DriveApiError(
      'network_error',
      'Network error while checking Google Drive file metadata.',
      { retryable: true }
    );
  }

  if (!res.ok) {
    throw await parseDriveErrorResponse(res, 'Unable to read Google Drive file metadata');
  }

  const json = (await res.json()) as {
    id?: string;
    name?: string;
    mimeType?: string;
    size?: string | number;
    modifiedTime?: string;
    trashed?: boolean;
    parents?: string[];
  };

  if (!json.id) {
    throw new DriveApiError('not_found', 'Google Drive file metadata is incomplete.');
  }

  return {
    id: json.id,
    name: json.name || 'Document.pdf',
    mimeType: json.mimeType || 'application/pdf',
    size: Number(json.size ?? 0),
    modifiedTime: json.modifiedTime,
    folderId: json.parents?.[0],
    trashed: Boolean(json.trashed),
  };
}

/**
 * Deletes a file from the user's Google Drive.
 * Callers MUST obtain explicit user confirmation before invoking this method.
 */
export async function deleteDriveFile(
  accessToken: string,
  fileId: string,
  options?: { fetchImpl?: FetchLike }
): Promise<void> {
  if (!isValidDriveId(fileId)) return;
  const fetchFn = options?.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(`${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw new DriveApiError(
      'network_error',
      'Network error while deleting file from Google Drive.',
      { retryable: true }
    );
  }

  // Treat 404 as already deleted
  if (res.status === 404 || res.status === 204 || res.ok) {
    return;
  }

  throw await parseDriveErrorResponse(res, 'Unable to delete file from Google Drive');
}
