import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { DriveListedFile, DriveTransferProgress } from '../../services/drive';
import { triggerPdfBlobDownload } from '../../services/pdf/pdfExportService';
import { extractPdfDocumentSummary } from '../../services/pdf/pdfjsRuntime';
import { formatBytes, pdfStorageProvider } from '../../services/storage';
import { findExistingDocumentByDriveId } from '../../services/workspace/documentCanvasUtils';
import { LegalDocument, MatterWorkspace } from '../../types/workspace';
import { Button } from '../ui/Button';

interface DriveFileManagerViewProps {
  userId: string | null;
  matter: MatterWorkspace;
  onAddDocument: (doc: LegalDocument) => void;
  onSelectDocument: (docId: string) => void;
  onReopenDocument: (docId: string) => void;
  onCloseDialog: () => void;
}

function formatModifiedDate(iso?: string): string {
  if (!iso) return 'Unknown date';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const DriveFileManagerView: React.FC<DriveFileManagerViewProps> = ({
  userId,
  matter,
  onAddDocument,
  onSelectDocument,
  onReopenDocument,
  onCloseDialog,
}) => {
  const googleDrive = useGoogleDrive();
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyFolder, setOnlyFolder] = useState(false);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'open' | 'download' | 'delete' | 'upload' | null>(
    null
  );
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<DriveListedFile | null>(null);
  const [transferProgress, setTransferProgress] = useState<DriveTransferProgress | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Auto-fetch app-accessible Drive files when opened while connected
  useEffect(() => {
    if (!googleDrive.isConnected) return;
    void googleDrive
      .refreshDriveFiles({
        interactive: false,
        onlyLawyerTextFolder: onlyFolder,
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleDrive.isConnected, onlyFolder]);

  const workspaceDocByDriveId = useMemo(() => {
    const map = new Map<string, { doc: LegalDocument; isClosed: boolean }>();
    for (const d of matter.documents) {
      if (d.driveFileId) map.set(d.driveFileId, { doc: d, isClosed: false });
      if (d.editedDriveFileId) map.set(d.editedDriveFileId, { doc: d, isClosed: false });
      for (const id of d.editedDriveFileIds ?? []) {
        if (id && !map.has(id)) map.set(id, { doc: d, isClosed: false });
      }
    }
    for (const d of matter.closedDocuments ?? []) {
      if (d.driveFileId && !map.has(d.driveFileId)) {
        map.set(d.driveFileId, { doc: d, isClosed: true });
      }
      if (d.editedDriveFileId && !map.has(d.editedDriveFileId)) {
        map.set(d.editedDriveFileId, { doc: d, isClosed: true });
      }
      for (const id of d.editedDriveFileIds ?? []) {
        if (id && !map.has(id)) map.set(id, { doc: d, isClosed: true });
      }
    }
    return map;
  }, [matter.documents, matter.closedDocuments]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return googleDrive.driveFiles;
    return googleDrive.driveFiles.filter((f) => f.name.toLowerCase().includes(q));
  }, [googleDrive.driveFiles, searchQuery]);

  const handleRefresh = useCallback(async () => {
    setActionError(null);
    setActionNotice(null);
    try {
      await googleDrive.refreshDriveFiles({
        interactive: true,
        searchQuery: searchQuery.trim() || undefined,
        onlyLawyerTextFolder: onlyFolder,
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to refresh files from Google Drive.'
      );
    }
  }, [googleDrive, onlyFolder, searchQuery]);

  const handleUploadNewPdfToDrive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!userId) {
      setActionError('Sign in to upload and store PDFs in your workspace.');
      return;
    }

    setActionError(null);
    setActionNotice(null);
    setBusyAction('upload');
    setTransferProgress({
      percent: 4,
      loadedBytes: 0,
      totalBytes: file.size,
      stage: `Validating and uploading ${file.name} to Google Drive...`,
    });

    const nextDocId = `doc-${Date.now()}`;
    try {
      // 0. Ensure Drive OAuth token BEFORE async PDF parsing so mobile/desktop popup blockers don't block GIS
      if (!googleDrive.isConnected) {
        const connected = await googleDrive.connectDrive({ prompt: 'consent' });
        if (!connected) {
          throw new Error('Google Drive authorization is required to upload files to Drive.');
        }
      }

      // 1. Validate PDF via PDF.js and extract metadata
      const summary = await extractPdfDocumentSummary(file, nextDocId, {
        filename: file.name,
        caseTitle: file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
      });

      // 2. Upload actual binary to Google Drive + verify existence
      const uploaded = await googleDrive.uploadPdfToDrive(file, file.name, {
        interactive: true,
        description: `Lawyer Text PDF (${matter.title})`,
        appProperties: {
          lawyerTextDocId: nextDocId,
          lawyerTextProjectId: matter.id,
          lawyerTextKind: 'original',
        },
        onProgress: (p) => setTransferProgress(p),
      });

      // 3. Cache locally in IndexedDB for immediate rendering
      const cached = await pdfStorageProvider.savePdf(userId, matter.id, nextDocId, file);

      // 4. Register verified Cloud Saved document in Firestore workspace
      const newDoc: LegalDocument = {
        id: nextDocId,
        ownerId: userId,
        filename: uploaded.name || cached.filename,
        icon: 'picture_as_pdf',
        storagePath: cached.storagePath,
        driveFileId: uploaded.id,
        driveFolderId: uploaded.folderId,
        fileSize: uploaded.size || file.size,
        mimeType: 'application/pdf',
        uploadStatus: 'cloud_saved',
        uploadedAt: uploaded.modifiedTime || new Date().toISOString(),
        lastModifiedAt: new Date().toISOString(),
        cloudSyncStatus: 'cloud_saved',
        totalPages: summary.totalPages,
        currentPage: 1,
        strokes: [],
        pages: summary.pages,
      };

      onAddDocument(newDoc);
      setActionNotice(
        `Uploaded and verified "${newDoc.filename}" in Google Drive (${googleDrive.folderName}) and added it to your reader.`
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Unable to upload PDF to Google Drive. Please check your connection and try again.'
      );
    } finally {
      setBusyAction(null);
      setTransferProgress(null);
    }
  };

  const handleOpenDriveFile = async (file: DriveListedFile) => {
    if (!userId) {
      setActionError('Sign in to open Google Drive PDFs in your workspace.');
      return;
    }

    // If this Drive file (original or tracked edited version) already belongs to a workspace document,
    // reopen/focus it directly so its existing independent canvas is restored without duplication.
    const existing = findExistingDocumentByDriveId(matter, file.id) ?? workspaceDocByDriveId.get(file.id);
    if (existing) {
      if (existing.isClosed) {
        onReopenDocument(existing.doc.id);
      } else {
        onSelectDocument(existing.doc.id);
      }
      onCloseDialog();
      return;
    }

    setActionError(null);
    setActionNotice(null);
    setBusyFileId(file.id);
    setBusyAction('open');
    setTransferProgress({
      percent: 5,
      loadedBytes: 0,
      totalBytes: file.size || 0,
      stage: `Downloading ${file.name} from Google Drive...`,
    });

    try {
      const pdfBlob = await googleDrive.downloadPdfFromDriveWithAuth(file.id, {
        interactive: true,
        expectedSizeBytes: file.size || undefined,
        onProgress: (p) => setTransferProgress(p),
      });

      const docId = `doc-drv-${Date.now()}`;
      setTransferProgress({
        percent: 96,
        loadedBytes: pdfBlob.size,
        totalBytes: pdfBlob.size,
        stage: 'Caching locally and preparing PDF.js reader...',
      });

      const cached = await pdfStorageProvider.savePdfBlob(
        userId,
        matter.id,
        docId,
        file.name,
        pdfBlob
      );

      const summary = await extractPdfDocumentSummary(pdfBlob, docId, {
        filename: file.name,
        caseTitle: file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
      });

      const newDoc: LegalDocument = {
        id: docId,
        ownerId: userId,
        filename: file.name,
        icon: 'picture_as_pdf',
        storagePath: cached.storagePath,
        driveFileId: file.id,
        driveFolderId: file.folderId,
        fileSize: file.size || pdfBlob.size,
        mimeType: 'application/pdf',
        uploadStatus: 'cloud_saved',
        uploadedAt: file.modifiedTime || new Date().toISOString(),
        lastModifiedAt: new Date().toISOString(),
        cloudSyncStatus: 'cloud_saved',
        totalPages: summary.totalPages,
        currentPage: 1,
        strokes: [],
        pages: summary.pages,
      };

      onAddDocument(newDoc);
      onCloseDialog();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Unable to open "${file.name}" from Google Drive.`
      );
    } finally {
      setBusyFileId(null);
      setBusyAction(null);
      setTransferProgress(null);
    }
  };

  const handleDownloadDriveFile = async (file: DriveListedFile) => {
    setActionError(null);
    setActionNotice(null);
    setBusyFileId(file.id);
    setBusyAction('download');
    setTransferProgress({
      percent: 5,
      loadedBytes: 0,
      totalBytes: file.size || 0,
      stage: `Downloading ${file.name} from Google Drive...`,
    });

    try {
      const blob = await googleDrive.downloadPdfFromDriveWithAuth(file.id, {
        interactive: true,
        expectedSizeBytes: file.size || undefined,
        onProgress: (p) => setTransferProgress(p),
      });
      triggerPdfBlobDownload(blob, file.name);
      setActionNotice(`Downloaded "${file.name}" from Google Drive.`);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Unable to download "${file.name}" from Google Drive.`
      );
    } finally {
      setBusyFileId(null);
      setBusyAction(null);
      setTransferProgress(null);
    }
  };

  const handleConfirmedDeleteDriveFile = async (file: DriveListedFile) => {
    setActionError(null);
    setActionNotice(null);
    setBusyFileId(file.id);
    setBusyAction('delete');

    try {
      await googleDrive.deleteDriveFileWithAuth(file.id, { interactive: true });
      setConfirmDeleteFile(null);
      setActionNotice(`Permanently deleted "${file.name}" from Google Drive.`);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Unable to delete "${file.name}" from Google Drive.`
      );
    } finally {
      setBusyFileId(null);
      setBusyAction(null);
    }
  };

  const isAnyBusy = Boolean(busyAction) || googleDrive.driveFilesLoading;

  return (
    <div className="flex flex-col gap-4">
      {/* Connection Status & Scope Explanation */}
      <div className="p-3.5 rounded border border-outline-variant bg-surface-container-low flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`material-symbols-outlined text-[18px] shrink-0 ${
                googleDrive.isConnected
                  ? 'text-success'
                  : googleDrive.status === 'expired' || googleDrive.status === 'revoked'
                  ? 'text-warning'
                  : 'text-primary'
              }`}
              aria-hidden="true"
            >
              {googleDrive.isConnected ? 'cloud_done' : 'add_to_drive'}
            </span>
            <div className="flex flex-col min-w-0">
              <span className="font-title text-title-sm text-primary">
                {googleDrive.isConnected
                  ? 'Google Drive Connected'
                  : googleDrive.status === 'expired'
                  ? 'Google Drive Session Expired'
                  : googleDrive.status === 'revoked'
                  ? 'Google Drive Permission Revoked'
                  : !googleDrive.isConfigured
                  ? 'Google Drive Not Configured'
                  : 'Google Drive Disconnected'}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant truncate">
                Folder: {googleDrive.folderName} · Scope: drive.file
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {googleDrive.isConnected ? (
              <Button
                variant="secondary"
                disabled={isAnyBusy}
                onClick={() => void googleDrive.disconnectDrive()}
              >
                Disconnect
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={!googleDrive.isConfigured || googleDrive.status === 'connecting'}
                onClick={() => void googleDrive.connectDrive({ prompt: 'consent' })}
              >
                {googleDrive.status === 'connecting'
                  ? 'Connecting...'
                  : googleDrive.status === 'expired' || googleDrive.status === 'revoked'
                  ? 'Reconnect Google Drive'
                  : 'Connect Google Drive'}
              </Button>
            )}
          </div>
        </div>

        <p className="text-body-sm text-on-surface-variant bg-surface-container-lowest border border-outline-variant/60 rounded px-2.5 py-2">
          <strong>Privacy-scoped access (drive.file):</strong> Lawyer Text can only list, open,
          upload, download, and delete PDF files created or opened with Lawyer Text. Unrelated files
          in your Google Drive remain private and hidden from this app.
        </p>

        {!googleDrive.isConfigured && (
          <p
            role="alert"
            className="text-body-sm text-warning bg-warning-container/60 border border-warning/35 rounded px-2.5 py-2"
          >
            Set <span className="font-mono">VITE_GOOGLE_CLIENT_ID</span> in your environment
            variables (and authorize this origin in Google Cloud Console) to connect Google Drive.
          </p>
        )}
      </div>

      {/* Action Toolbar: Upload, Search, Folder Filter, Refresh */}
      {googleDrive.isConnected && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <div className="relative flex-1">
              <span
                className="material-symbols-outlined text-[16px] text-on-surface-variant absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleRefresh();
                  }
                }}
                placeholder="Filter Drive PDFs by filename..."
                className="w-full pl-8 pr-3 py-1.5 rounded border border-outline-variant bg-surface-container-lowest text-body-sm text-on-surface focus:outline-none focus:border-accent-blue"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyFolder((prev) => !prev)}
              title="Filter to files inside the Lawyer Text folder"
              className={`px-2.5 py-1.5 rounded border font-label text-label-sm cursor-pointer whitespace-nowrap ${
                onlyFolder
                  ? 'bg-accent-blue-soft border-accent-blue text-accent-blue'
                  : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:text-primary'
              }`}
            >
              {onlyFolder ? 'Folder: Lawyer Text' : 'All App PDFs'}
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer whitespace-nowrap">
              <span
                className={`material-symbols-outlined text-[15px] ${
                  busyAction === 'upload' ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              >
                {busyAction === 'upload' ? 'progress_activity' : 'cloud_upload'}
              </span>
              <span>{busyAction === 'upload' ? 'Uploading...' : 'Upload PDF to Drive'}</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                disabled={isAnyBusy}
                onChange={handleUploadNewPdfToDrive}
                className="hidden"
              />
            </label>

            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleRefresh()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-outline-variant bg-surface-container-lowest text-primary hover:bg-surface-container font-label text-label-sm cursor-pointer disabled:opacity-50"
            >
              <span
                className={`material-symbols-outlined text-[15px] ${
                  googleDrive.driveFilesLoading ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              >
                refresh
              </span>
              <span>Refresh</span>
            </button>
          </div>
        </div>
      )}

      {/* Live Upload / Download Progress */}
      {transferProgress && (
        <div className="flex flex-col gap-1 bg-surface-container-low border border-accent-blue/35 rounded px-3 py-2">
          <div className="flex items-center justify-between gap-2 font-mono text-mono-sm text-primary">
            <span className="truncate">{transferProgress.stage}</span>
            <span className="tabular-nums shrink-0">
              {transferProgress.percent}%
              {transferProgress.totalBytes > 0
                ? ` (${formatBytes(transferProgress.loadedBytes)} / ${formatBytes(
                    transferProgress.totalBytes
                  )})`
                : ''}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
            <div
              className="h-full bg-accent-blue transition-all duration-150"
              style={{ width: `${Math.max(4, transferProgress.percent)}%` }}
            />
          </div>
        </div>
      )}

      {/* Action Notices & Errors */}
      {actionNotice && (
        <div
          role="status"
          className="px-3 py-2 rounded bg-success-container/65 border border-success/35 text-body-sm text-success flex items-center justify-between gap-2"
        >
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            aria-label="Dismiss notice"
            className="text-success hover:opacity-75 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {(actionError || googleDrive.driveFilesError || googleDrive.error) && (
        <div
          role="alert"
          className="px-3 py-2 rounded bg-error-container/50 border border-error/35 text-body-sm text-error flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex-1 min-w-[200px]">
            {actionError || googleDrive.driveFilesError || googleDrive.error}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {googleDrive.isConfigured && (
              <button
                type="button"
                onClick={() => void handleRefresh()}
                className="px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                googleDrive.clearError();
              }}
              aria-label="Dismiss error"
              className="text-error hover:opacity-75 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>
      )}

      {/* Explicit Delete Confirmation Box (Never deletes without user confirmation) */}
      {confirmDeleteFile && (
        <div
          role="alertdialog"
          aria-label="Confirm permanent Google Drive deletion"
          className="p-3.5 rounded border border-error/45 bg-error-container/35 flex flex-col gap-2.5"
        >
          <div className="flex items-start gap-2">
            <span className="material-symbols-outlined text-[18px] text-error shrink-0 mt-0.5">
              warning
            </span>
            <div className="text-body-sm text-on-surface">
              <strong>Permanently delete from Google Drive?</strong>{' '}
              <span className="font-mono">{confirmDeleteFile.name}</span> will be deleted from your
              Google Drive account. This cannot be undone from Lawyer Text.
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              disabled={busyAction === 'delete'}
              onClick={() => setConfirmDeleteFile(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={busyAction === 'delete'}
              onClick={() => void handleConfirmedDeleteDriveFile(confirmDeleteFile)}
            >
              {busyAction === 'delete' ? 'Deleting...' : 'Delete from Google Drive'}
            </Button>
          </div>
        </div>
      )}

      {/* Drive File List */}
      {googleDrive.isConnected ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-mono-sm font-mono text-on-surface-variant px-0.5">
            <span>
              {googleDrive.driveFilesLoading
                ? 'Loading files from Google Drive...'
                : `${filteredFiles.length} ${
                    filteredFiles.length === 1 ? 'PDF file' : 'PDF files'
                  } accessible in Google Drive`}
            </span>
          </div>

          {googleDrive.driveFilesLoading && filteredFiles.length === 0 ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-on-surface-variant">
              <span
                className="material-symbols-outlined text-[24px] text-primary animate-spin"
                aria-hidden="true"
              >
                progress_activity
              </span>
              <span className="font-body text-body-sm">
                Fetching your Lawyer Text files from Google Drive...
              </span>
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="py-8 px-4 rounded border border-dashed border-outline-variant bg-surface-container-low text-center flex flex-col items-center gap-2">
              <span
                className="material-symbols-outlined text-[28px] text-on-surface-variant"
                aria-hidden="true"
              >
                folder_open
              </span>
              <div className="font-title text-title-sm text-primary">
                No Lawyer Text PDFs found in Google Drive yet
              </div>
              <p className="text-body-sm text-on-surface-variant max-w-md">
                {searchQuery.trim()
                  ? `No files matched "${searchQuery.trim()}". Try clearing the filter or refreshing.`
                  : 'Upload a PDF using "Upload PDF to Drive" above, or sync an existing local document from your workspace toolbar.'}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2 max-h-[340px] overflow-y-auto pr-0.5">
              {filteredFiles.map((file) => {
                const linkedEntry = workspaceDocByDriveId.get(file.id);
                const isRowBusy = busyFileId === file.id;

                return (
                  <div
                    key={file.id}
                    className="p-3 rounded border border-outline-variant bg-surface-container-lowest hover:border-accent-blue/60 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <span
                        className="material-symbols-outlined text-[20px] text-primary mt-0.5 shrink-0"
                        aria-hidden="true"
                      >
                        picture_as_pdf
                      </span>
                      <div className="flex flex-col min-w-0 gap-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="font-mono text-mono-md text-on-surface font-medium truncate">
                            {file.name}
                          </span>
                          {file.isEditedVersion && (
                            <span className="px-1.5 py-0.5 rounded bg-accent-blue-soft text-accent-blue font-label text-[11px] shrink-0">
                              Edited Version
                            </span>
                          )}
                          {linkedEntry && (
                            <span className="px-1.5 py-0.5 rounded bg-success-container/70 text-success font-label text-[11px] shrink-0">
                              {linkedEntry.isClosed ? 'In Library (Closed)' : 'Open in Reader'}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-mono-sm text-on-surface-variant">
                          <span>{file.size > 0 ? formatBytes(file.size) : 'Size unavailable'}</span>
                          <span>{file.mimeType}</span>
                          <span>Modified {formatModifiedDate(file.modifiedTime)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        disabled={isAnyBusy}
                        onClick={() => void handleOpenDriveFile(file)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer disabled:opacity-50"
                      >
                        <span
                          className={`material-symbols-outlined text-[14px] ${
                            isRowBusy && busyAction === 'open' ? 'animate-spin' : ''
                          }`}
                          aria-hidden="true"
                        >
                          {isRowBusy && busyAction === 'open' ? 'progress_activity' : 'open_in_new'}
                        </span>
                        <span>
                          {isRowBusy && busyAction === 'open'
                            ? 'Opening...'
                            : linkedEntry && !linkedEntry.isClosed
                            ? 'Focus'
                            : 'Open'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isAnyBusy}
                        onClick={() => void handleDownloadDriveFile(file)}
                        title={`Download ${file.name}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-outline-variant bg-surface-container-low text-on-surface hover:text-primary font-label text-label-sm cursor-pointer disabled:opacity-50"
                      >
                        <span
                          className={`material-symbols-outlined text-[14px] ${
                            isRowBusy && busyAction === 'download' ? 'animate-spin' : ''
                          }`}
                          aria-hidden="true"
                        >
                          {isRowBusy && busyAction === 'download'
                            ? 'progress_activity'
                            : 'download'}
                        </span>
                        <span className="hidden sm:inline">Download</span>
                      </button>

                      <button
                        type="button"
                        disabled={isAnyBusy}
                        onClick={() => setConfirmDeleteFile(file)}
                        title={`Delete ${file.name} from Google Drive`}
                        className="inline-flex items-center p-1 rounded border border-outline-variant bg-surface-container-low text-on-surface-variant hover:text-error hover:border-error/40 cursor-pointer disabled:opacity-50"
                        aria-label={`Delete ${file.name} from Google Drive`}
                      >
                        <span className="material-symbols-outlined text-[15px]">delete</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination: Load More Files */}
          {googleDrive.driveFilesNextPageToken && (
            <div className="flex justify-center pt-1">
              <Button
                variant="secondary"
                disabled={googleDrive.driveFilesLoadingMore || isAnyBusy}
                onClick={() =>
                  void googleDrive.loadMoreDriveFiles({
                    searchQuery: searchQuery.trim() || undefined,
                    onlyLawyerTextFolder: onlyFolder,
                  })
                }
              >
                {googleDrive.driveFilesLoadingMore ? 'Loading more files...' : 'Load More Files'}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="py-6 px-4 rounded border border-dashed border-outline-variant bg-surface-container-low text-center flex flex-col items-center gap-2">
          <span
            className="material-symbols-outlined text-[28px] text-primary"
            aria-hidden="true"
          >
            add_to_drive
          </span>
          <div className="font-title text-title-sm text-primary">
            Connect Google Drive to browse your cloud PDFs
          </div>
          <p className="text-body-sm text-on-surface-variant max-w-md">
            Once connected, you can list, open, upload, download, and manage PDFs saved in your{' '}
            <span className="font-mono">{googleDrive.folderName}</span> folder across devices.
          </p>
        </div>
      )}
    </div>
  );
};
