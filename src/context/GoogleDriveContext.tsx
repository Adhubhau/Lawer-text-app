import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearCachedDriveFolders,
  clearInMemoryDriveToken,
  deleteDriveFile,
  downloadPdfFromDrive,
  DriveApiError,
  DriveAuthError,
  DriveFileSummary,
  DriveListedFile,
  DriveTransferProgress,
  getInMemoryDriveToken,
  GOOGLE_DRIVE_SCOPE,
  isDriveTokenValid,
  isGoogleDriveConfigured,
  LAWYER_TEXT_DRIVE_FOLDER_NAME,
  listLawyerTextDriveFiles,
  requestGoogleDriveToken,
  revokeGoogleDriveAccess,
  uploadPdfResumableToDrive,
} from '../services/drive';
import { useAuth } from './AuthContext';

export type GoogleDriveConnectionStatus =
  | 'not_configured'
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'expired'
  | 'revoked'
  | 'error';

export interface GoogleDriveContextValue {
  isConfigured: boolean;
  status: GoogleDriveConnectionStatus;
  isConnected: boolean;
  expiresAtMs: number | null;
  error: string | null;
  folderName: string;
  scope: string;
  driveFiles: DriveListedFile[];
  driveFilesLoading: boolean;
  driveFilesLoadingMore: boolean;
  driveFilesError: string | null;
  driveFilesNextPageToken: string | null;
  connectDrive: (options?: {
    prompt?: '' | 'consent' | 'select_account';
  }) => Promise<string | null>;
  disconnectDrive: () => Promise<void>;
  clearError: () => void;
  ensureAccessToken: (options?: { interactive?: boolean }) => Promise<string>;
  refreshDriveFiles: (options?: {
    interactive?: boolean;
    searchQuery?: string;
    onlyLawyerTextFolder?: boolean;
  }) => Promise<DriveListedFile[]>;
  loadMoreDriveFiles: (options?: {
    searchQuery?: string;
    onlyLawyerTextFolder?: boolean;
  }) => Promise<DriveListedFile[]>;
  uploadPdfToDrive: (
    pdfSource: Blob,
    filename: string,
    options?: {
      interactive?: boolean;
      description?: string;
      appProperties?: Record<string, string>;
      onProgress?: (progress: DriveTransferProgress) => void;
    }
  ) => Promise<DriveFileSummary>;
  downloadPdfFromDriveWithAuth: (
    fileId: string,
    options?: {
      interactive?: boolean;
      expectedSizeBytes?: number;
      onProgress?: (progress: DriveTransferProgress) => void;
    }
  ) => Promise<Blob>;
  deleteDriveFileWithAuth: (fileId: string, options?: { interactive?: boolean }) => Promise<void>;
}

const GoogleDriveContext = createContext<GoogleDriveContextValue | null>(null);

export const GoogleDriveProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const firebaseUid = user?.uid ?? null;
  const firebaseEmail = user?.email ?? null;
  const isConfigured = isGoogleDriveConfigured();

  const [status, setStatus] = useState<GoogleDriveConnectionStatus>(() =>
    isConfigured ? 'disconnected' : 'not_configured'
  );
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [driveFiles, setDriveFiles] = useState<DriveListedFile[]>([]);
  const [driveFilesLoading, setDriveFilesLoading] = useState(false);
  const [driveFilesLoadingMore, setDriveFilesLoadingMore] = useState(false);
  const [driveFilesError, setDriveFilesError] = useState<string | null>(null);
  const [driveFilesNextPageToken, setDriveFilesNextPageToken] = useState<string | null>(null);

  const activeUidRef = useRef<string | null>(firebaseUid);
  const driveFilesRef = useRef<DriveListedFile[]>(driveFiles);
  const driveFilesReqSeqRef = useRef<number>(0);
  activeUidRef.current = firebaseUid;
  driveFilesRef.current = driveFiles;

  // Clear in-memory Drive token, folder cache & listed files whenever Firebase user logs out or switches
  useEffect(() => {
    driveFilesReqSeqRef.current += 1;
    clearInMemoryDriveToken();
    clearCachedDriveFolders();
    setExpiresAtMs(null);
    setError(null);
    setDriveFiles([]);
    setDriveFilesError(null);
    setDriveFilesNextPageToken(null);
    setStatus(isConfigured ? 'disconnected' : 'not_configured');
  }, [firebaseUid, isConfigured]);

  // Monitor in-memory token expiration proactively so status updates when token expires
  useEffect(() => {
    if (status !== 'connected' || !expiresAtMs) return;
    const msUntilExpiryBuffer = Math.max(0, expiresAtMs - 60_000 - Date.now());
    const timer = window.setTimeout(() => {
      if (!isDriveTokenValid(firebaseUid)) {
        clearInMemoryDriveToken();
        setExpiresAtMs(null);
        setStatus('expired');
        setError('Your Google Drive session expired. Click Reconnect Google Drive to continue syncing.');
      }
    }, msUntilExpiryBuffer + 500);

    return () => window.clearTimeout(timer);
  }, [status, expiresAtMs, firebaseUid]);

  const handleDriveFailure = useCallback((err: unknown): never => {
    if (err instanceof DriveApiError) {
      if (err.code === 'unauthorized') {
        clearInMemoryDriveToken();
        clearCachedDriveFolders();
        setExpiresAtMs(null);
        setStatus('expired');
        setError(err.message);
      } else if (err.code === 'permission_revoked') {
        clearInMemoryDriveToken();
        clearCachedDriveFolders();
        setExpiresAtMs(null);
        setStatus('revoked');
        setError(err.message);
      } else {
        setError(err.message);
      }
      throw err;
    }

    if (err instanceof DriveAuthError) {
      if (err.code === 'not_configured') {
        setStatus('not_configured');
      } else if (err.code === 'access_denied' || err.code === 'popup_closed') {
        setStatus((prev) => (prev === 'connecting' ? 'disconnected' : prev));
      } else if (err.code === 'permission_revoked') {
        setStatus('revoked');
      } else if (err.code === 'token_expired') {
        setStatus('expired');
      } else {
        setStatus('error');
      }
      setError(err.message);
      throw err;
    }

    const message =
      err instanceof Error ? err.message : 'An unexpected Google Drive error occurred.';
    setError(message);
    throw new Error(message);
  }, []);

  const ensureAccessToken = useCallback(
    async (options?: { interactive?: boolean }): Promise<string> => {
      if (!isConfigured) {
        throw new DriveAuthError(
          'not_configured',
          'Google Drive is not configured yet. Set VITE_GOOGLE_CLIENT_ID to enable Drive sync.'
        );
      }

      const existing = getInMemoryDriveToken(firebaseUid);
      if (existing && isDriveTokenValid(firebaseUid)) {
        return existing.accessToken;
      }

      // Token missing or expired
      if (existing) {
        clearInMemoryDriveToken();
        setExpiresAtMs(null);
        setStatus('expired');
      }

      if (options?.interactive === false) {
        throw new DriveAuthError(
          existing ? 'token_expired' : 'access_denied',
          existing
            ? 'Your Google Drive authorization expired. Reconnect Google Drive to continue.'
            : 'Connect Google Drive to sync or open cloud-stored PDFs.'
        );
      }

      setStatus('connecting');
      setError(null);
      try {
        const tokenState = await requestGoogleDriveToken({
          firebaseUid,
          loginHint: firebaseEmail,
          prompt: existing ? 'consent' : '',
        });
        setExpiresAtMs(tokenState.expiresAtMs);
        setStatus('connected');
        return tokenState.accessToken;
      } catch (err) {
        return handleDriveFailure(err);
      }
    },
    [isConfigured, firebaseUid, firebaseEmail, handleDriveFailure]
  );

  const refreshDriveFilesWithToken = useCallback(
    async (
      token: string,
      options?: { searchQuery?: string; onlyLawyerTextFolder?: boolean }
    ): Promise<DriveListedFile[]> => {
      const reqSeq = ++driveFilesReqSeqRef.current;
      const targetUid = firebaseUid;
      setDriveFilesLoading(true);
      setDriveFilesError(null);
      try {
        const page = await listLawyerTextDriveFiles(token, {
          userId: targetUid ?? undefined,
          pageSize: 25,
          searchQuery: options?.searchQuery,
          onlyLawyerTextFolder: options?.onlyLawyerTextFolder,
        });
        if (driveFilesReqSeqRef.current !== reqSeq || activeUidRef.current !== targetUid) {
          return page.files;
        }
        setDriveFiles(page.files);
        setDriveFilesNextPageToken(page.nextPageToken);
        setDriveFilesError(null);
        return page.files;
      } catch (err) {
        if (driveFilesReqSeqRef.current !== reqSeq || activeUidRef.current !== targetUid) {
          return [];
        }
        const msg =
          err instanceof Error ? err.message : 'Unable to load files from Google Drive.';
        setDriveFilesError(msg);
        return handleDriveFailure(err);
      } finally {
        if (driveFilesReqSeqRef.current === reqSeq && activeUidRef.current === targetUid) {
          setDriveFilesLoading(false);
        }
      }
    },
    [firebaseUid, handleDriveFailure]
  );

  const refreshDriveFiles = useCallback(
    async (options?: {
      interactive?: boolean;
      searchQuery?: string;
      onlyLawyerTextFolder?: boolean;
    }): Promise<DriveListedFile[]> => {
      setDriveFilesError(null);
      try {
        const token = await ensureAccessToken({ interactive: options?.interactive ?? false });
        return await refreshDriveFilesWithToken(token, {
          searchQuery: options?.searchQuery,
          onlyLawyerTextFolder: options?.onlyLawyerTextFolder,
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to load files from Google Drive.';
        setDriveFilesError(msg);
        throw err;
      }
    },
    [ensureAccessToken, refreshDriveFilesWithToken]
  );

  const loadMoreDriveFiles = useCallback(
    async (options?: {
      searchQuery?: string;
      onlyLawyerTextFolder?: boolean;
    }): Promise<DriveListedFile[]> => {
      if (!driveFilesNextPageToken || driveFilesLoadingMore) return driveFilesRef.current;
      const reqSeq = driveFilesReqSeqRef.current;
      const targetUid = firebaseUid;
      setDriveFilesLoadingMore(true);
      setDriveFilesError(null);
      try {
        const token = await ensureAccessToken({ interactive: false });
        const page = await listLawyerTextDriveFiles(token, {
          userId: targetUid ?? undefined,
          pageSize: 25,
          pageToken: driveFilesNextPageToken,
          searchQuery: options?.searchQuery,
          onlyLawyerTextFolder: options?.onlyLawyerTextFolder,
        });
        if (driveFilesReqSeqRef.current !== reqSeq || activeUidRef.current !== targetUid) {
          return driveFilesRef.current;
        }
        const prevList = driveFilesRef.current;
        const seen = new Set(prevList.map((f) => f.id));
        const combined = [...prevList, ...page.files.filter((f) => !seen.has(f.id))];
        setDriveFiles(combined);
        setDriveFilesNextPageToken(page.nextPageToken);
        return combined;
      } catch (err) {
        if (driveFilesReqSeqRef.current !== reqSeq || activeUidRef.current !== targetUid) {
          return driveFilesRef.current;
        }
        const msg =
          err instanceof Error ? err.message : 'Unable to load more files from Google Drive.';
        setDriveFilesError(msg);
        return handleDriveFailure(err);
      } finally {
        if (driveFilesReqSeqRef.current === reqSeq && activeUidRef.current === targetUid) {
          setDriveFilesLoadingMore(false);
        }
      }
    },
    [driveFilesLoadingMore, driveFilesNextPageToken, ensureAccessToken, firebaseUid, handleDriveFailure]
  );

  const connectDrive = useCallback(
    async (options?: { prompt?: '' | 'consent' | 'select_account' }): Promise<string | null> => {
      if (!isConfigured) {
        const msg =
          'Google Drive OAuth Client ID (VITE_GOOGLE_CLIENT_ID) is not configured in this environment.';
        setStatus('not_configured');
        setError(msg);
        return null;
      }

      setError(null);
      setStatus('connecting');
      try {
        const tokenState = await requestGoogleDriveToken({
          firebaseUid,
          loginHint: firebaseEmail,
          prompt: options?.prompt ?? 'consent',
        });
        setExpiresAtMs(tokenState.expiresAtMs);
        setStatus('connected');
        setError(null);
        // Immediately load the user's Lawyer Text Drive files after connecting
        void refreshDriveFilesWithToken(tokenState.accessToken).catch(() => {});
        return tokenState.accessToken;
      } catch (err) {
        if (err instanceof DriveAuthError) {
          if (err.code === 'access_denied' || err.code === 'popup_closed') {
            setStatus('disconnected');
          } else if (err.code === 'not_configured') {
            setStatus('not_configured');
          } else {
            setStatus('error');
          }
          setError(err.message);
          return null;
        }
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Unable to connect Google Drive.');
        return null;
      }
    },
    [isConfigured, firebaseUid, firebaseEmail, refreshDriveFilesWithToken]
  );

  const disconnectDrive = useCallback(async (): Promise<void> => {
    setError(null);
    await revokeGoogleDriveAccess();
    clearCachedDriveFolders();
    setExpiresAtMs(null);
    setDriveFiles([]);
    setDriveFilesError(null);
    setDriveFilesNextPageToken(null);
    setStatus(isConfigured ? 'disconnected' : 'not_configured');
  }, [isConfigured]);

  const uploadPdfToDrive = useCallback(
    async (
      pdfSource: Blob,
      filename: string,
      options?: {
        interactive?: boolean;
        description?: string;
        appProperties?: Record<string, string>;
        onProgress?: (progress: DriveTransferProgress) => void;
      }
    ): Promise<DriveFileSummary> => {
      const token = await ensureAccessToken({ interactive: options?.interactive ?? true });
      try {
        const uploaded = await uploadPdfResumableToDrive(token, pdfSource, filename, {
          userId: firebaseUid ?? undefined,
          description: options?.description,
          appProperties: options?.appProperties,
          onProgress: options?.onProgress,
        });
        setError(null);
        // Prepend verified file into the in-memory Drive file list immediately
        const listedEntry: DriveListedFile = {
          ...uploaded,
          parents: uploaded.folderId ? [uploaded.folderId] : undefined,
          appProperties: options?.appProperties,
          isEditedVersion:
            options?.appProperties?.lawyerTextKind === 'edited_version' ||
            /_edited_v\d+\.pdf$/i.test(uploaded.name),
          verified: true,
        };
        setDriveFiles((prev) => [listedEntry, ...prev.filter((f) => f.id !== uploaded.id)]);
        return uploaded;
      } catch (err) {
        return handleDriveFailure(err);
      }
    },
    [ensureAccessToken, firebaseUid, handleDriveFailure]
  );

  const downloadPdfFromDriveWithAuth = useCallback(
    async (
      fileId: string,
      options?: {
        interactive?: boolean;
        expectedSizeBytes?: number;
        onProgress?: (progress: DriveTransferProgress) => void;
      }
    ): Promise<Blob> => {
      const token = await ensureAccessToken({ interactive: options?.interactive ?? true });
      try {
        const blob = await downloadPdfFromDrive(token, fileId, {
          expectedSizeBytes: options?.expectedSizeBytes,
          onProgress: options?.onProgress,
        });
        setError(null);
        return blob;
      } catch (err) {
        return handleDriveFailure(err);
      }
    },
    [ensureAccessToken, handleDriveFailure]
  );

  const deleteDriveFileWithAuth = useCallback(
    async (fileId: string, options?: { interactive?: boolean }): Promise<void> => {
      const token = await ensureAccessToken({ interactive: options?.interactive ?? false });
      try {
        await deleteDriveFile(token, fileId);
        setDriveFiles((prev) => prev.filter((f) => f.id !== fileId));
        setError(null);
      } catch (err) {
        handleDriveFailure(err);
      }
    },
    [ensureAccessToken, handleDriveFailure]
  );

  const clearError = useCallback(() => {
    setError(null);
    setDriveFilesError(null);
  }, []);

  const isConnected = status === 'connected' && isDriveTokenValid(firebaseUid);

  const value = useMemo<GoogleDriveContextValue>(
    () => ({
      isConfigured,
      status,
      isConnected,
      expiresAtMs,
      error,
      folderName: LAWYER_TEXT_DRIVE_FOLDER_NAME,
      scope: GOOGLE_DRIVE_SCOPE,
      driveFiles,
      driveFilesLoading,
      driveFilesLoadingMore,
      driveFilesError,
      driveFilesNextPageToken,
      connectDrive,
      disconnectDrive,
      clearError,
      ensureAccessToken,
      refreshDriveFiles,
      loadMoreDriveFiles,
      uploadPdfToDrive,
      downloadPdfFromDriveWithAuth,
      deleteDriveFileWithAuth,
    }),
    [
      isConfigured,
      status,
      isConnected,
      expiresAtMs,
      error,
      driveFiles,
      driveFilesLoading,
      driveFilesLoadingMore,
      driveFilesError,
      driveFilesNextPageToken,
      connectDrive,
      disconnectDrive,
      clearError,
      ensureAccessToken,
      refreshDriveFiles,
      loadMoreDriveFiles,
      uploadPdfToDrive,
      downloadPdfFromDriveWithAuth,
      deleteDriveFileWithAuth,
    ]
  );

  return <GoogleDriveContext.Provider value={value}>{children}</GoogleDriveContext.Provider>;
};

export function useGoogleDrive(): GoogleDriveContextValue {
  const ctx = useContext(GoogleDriveContext);
  if (!ctx) {
    throw new Error('useGoogleDrive must be used within a GoogleDriveProvider.');
  }
  return ctx;
}
