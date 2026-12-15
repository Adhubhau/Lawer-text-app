import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { UseFirebaseStatusState } from '../../hooks/useFirebaseStatus';
import { DriveTransferProgress } from '../../services/drive';
import { extractPdfDocumentSummary } from '../../services/pdf/pdfjsRuntime';
import {
  formatBytes,
  isLocalIndexedDbPath,
  LocalStorageQuotaInfo,
  pdfStorageProvider,
} from '../../services/storage';
import { DeleteDocumentOptions } from '../../services/repository/workspaceRepository';
import {
  getAllRetainedCanvasCardsAndLinks,
  getCanvasSummaryForDoc,
} from '../../services/workspace/documentCanvasUtils';
import {
  buildLegalResearchMarkdown,
  createWorkspaceBackup,
  MAX_BACKUP_FILE_BYTES,
  PortabilityProgress,
  restoreWorkspaceBackup,
} from '../../services/portability/workspacePortability';
import {
  AnnotationColor,
  DocumentPage,
  LegalDocument,
  MatterWorkspace,
  WorkspaceSettings,
} from '../../types/workspace';
import { Button } from '../ui/Button';
import { PWAInstallButton } from '../pwa/PWAInstallButton';
import { SupabaseConnectionDiagnosticCard } from './SupabaseConnectionDiagnosticCard';

const LazyDriveFileManagerView = lazy(() =>
  import('./DriveFileManagerView').then((m) => ({ default: m.DriveFileManagerView }))
);

export type ActiveDialog =
  | 'add_doc'
  | 'drive_files'
  | 'share'
  | 'export'
  | 'settings'
  | 'remove_doc'
  | null;

interface WorkspaceDialogsProps {
  activeDialog: ActiveDialog;
  onClose: () => void;
  onOpenDriveFiles: () => void;
  matter: MatterWorkspace;
  settings: WorkspaceSettings;
  firebaseStatus: UseFirebaseStatusState;
  pendingRemoveDoc: LegalDocument | null;
  onAddDocument: (doc: LegalDocument) => void;
  onSelectDocument: (docId: string) => void;
  onReopenDocument: (docId: string) => void;
  onRenameDocument: (docId: string, nextFilename: string) => void;
  onRequestRemoveDoc: (doc: LegalDocument) => void;
  onCloseDocumentTab: (docId: string) => void;
  onDeleteDocumentPermanently: (docId: string, options?: DeleteDocumentOptions) => Promise<void>;
  onUpdateSettings: (patch: Partial<WorkspaceSettings>) => void;
  onResetWorkspace: () => void;
  onWorkspaceRestored?: () => Promise<void> | void;
}

export const WorkspaceDialogs: React.FC<WorkspaceDialogsProps> = ({
  activeDialog,
  onClose,
  onOpenDriveFiles,
  matter,
  settings,
  firebaseStatus,
  pendingRemoveDoc,
  onAddDocument,
  onSelectDocument,
  onReopenDocument,
  onRenameDocument,
  onRequestRemoveDoc,
  onCloseDocumentTab,
  onDeleteDocumentPermanently,
  onUpdateSettings,
  onResetWorkspace,
  onWorkspaceRestored,
}) => {
  const googleDrive = useGoogleDrive();
  const [docFilename, setDocFilename] = useState('');
  const [docCaseTitle, setDocCaseTitle] = useState('');
  const [docCitation, setDocCitation] = useState('');
  const [docCourt, setDocCourt] = useState('');
  const [docBodyText, setDocBodyText] = useState('');
  const [stagedDocId, setStagedDocId] = useState<string | null>(null);
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [uploadedStoragePath, setUploadedStoragePath] = useState<string | undefined>(undefined);
  const [stagedDriveFileId, setStagedDriveFileId] = useState<string | undefined>(undefined);
  const [stagedDriveFolderId, setStagedDriveFolderId] = useState<string | undefined>(undefined);
  const [stagedFileSize, setStagedFileSize] = useState<number | undefined>(undefined);
  const [stagedUploadedAt, setStagedUploadedAt] = useState<string | undefined>(undefined);
  const [stagedTotalPages, setStagedTotalPages] = useState<number>(1);
  const [stagedPages, setStagedPages] = useState<DocumentPage[] | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [driveUploading, setDriveUploading] = useState(false);
  const [driveUploadProgress, setDriveUploadProgress] = useState<DriveTransferProgress | null>(null);
  const [driveUploadError, setDriveUploadError] = useState<string | null>(null);
  const [quotaInfo, setQuotaInfo] = useState<LocalStorageQuotaInfo | null>(null);

  const [renameDraft, setRenameDraft] = useState('');
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [deleteDocError, setDeleteDocError] = useState<string | null>(null);
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false);
  const [alsoDeleteFromDrive, setAlsoDeleteFromDrive] = useState(false);
  const [alsoDeleteCanvas, setAlsoDeleteCanvas] = useState(false);

  const [shareRole, setShareRole] = useState<'editor' | 'annotator' | 'viewer'>('annotator');
  const [copiedShare, setCopiedShare] = useState(false);
  const [copiedExport, setCopiedExport] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [includeBackupPdfs, setIncludeBackupPdfs] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [portabilityProgress, setPortabilityProgress] = useState<PortabilityProgress | null>(null);
  const [portabilityNotice, setPortabilityNotice] = useState<string | null>(null);
  const [portabilityWarnings, setPortabilityWarnings] = useState<string[]>([]);
  const [portabilityError, setPortabilityError] = useState<string | null>(null);
  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);
  const copyShareTimerRef = useRef<number | null>(null);
  const copyExportTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyShareTimerRef.current !== null) window.clearTimeout(copyShareTimerRef.current);
      if (copyExportTimerRef.current !== null) window.clearTimeout(copyExportTimerRef.current);
    };
  }, []);

  // Firebase Email/Password auth form state (in Workspace Settings)
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);

  useEffect(() => {
    if (pendingRemoveDoc) {
      setRenameDraft(pendingRemoveDoc.filename);
      setDeleteDocError(null);
      setConfirmPermanentDelete(false);
      setAlsoDeleteFromDrive(false);
      setAlsoDeleteCanvas(false);
    }
  }, [pendingRemoveDoc]);

  useEffect(() => {
    if (activeDialog !== 'add_doc') return;
    let active = true;
    const uid = firebaseStatus.user?.uid ?? '';
    pdfStorageProvider
      .getQuotaInfo(uid)
      .then((info) => {
        if (active) setQuotaInfo(info);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeDialog, firebaseStatus.user?.uid, matter.documents.length, matter.closedDocuments?.length]);

  const markdownBrief = useMemo(() => buildLegalResearchMarkdown(matter), [matter]);
  const totalCanvasCounts = useMemo(() => {
    const retained = getAllRetainedCanvasCardsAndLinks(matter);
    return {
      cardCount: retained.cards.length,
      linkCount: retained.links.length,
    };
  }, [matter]);
  const pendingDocCanvasSummary = useMemo(
    () =>
      pendingRemoveDoc
        ? getCanvasSummaryForDoc(matter, pendingRemoveDoc.id)
        : { cardCount: 0, linkCount: 0 },
    [matter, pendingRemoveDoc]
  );

  useEffect(() => {
    if (!activeDialog) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (uploadingPdf || driveUploading || deletingDoc) return;
      const uid = firebaseStatus.user?.uid;
      if (activeDialog === 'add_doc' && uid && uploadedStoragePath) {
        pdfStorageProvider.deletePdf(uid, uploadedStoragePath).catch(() => {});
      }
      setStagedDocId(null);
      setStagedFile(null);
      setUploadedStoragePath(undefined);
      setStagedDriveFileId(undefined);
      setStagedDriveFolderId(undefined);
      setStagedFileSize(undefined);
      setStagedUploadedAt(undefined);
      setStagedTotalPages(1);
      setStagedPages(null);
      setUploadNotice(null);
      setUploadError(null);
      setDriveUploadProgress(null);
      setDriveUploadError(null);
      onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeDialog, deletingDoc, driveUploading, firebaseStatus.user?.uid, onClose, uploadedStoragePath, uploadingPdf]);

  if (!activeDialog) return null;

  const handleCloseWithCleanup = () => {
    const uid = firebaseStatus.user?.uid;
    if (activeDialog === 'add_doc' && uid && uploadedStoragePath) {
      pdfStorageProvider.deletePdf(uid, uploadedStoragePath).catch(() => {});
    }
    setStagedDocId(null);
    setStagedFile(null);
    setUploadedStoragePath(undefined);
    setStagedDriveFileId(undefined);
    setStagedDriveFolderId(undefined);
    setStagedFileSize(undefined);
    setStagedUploadedAt(undefined);
    setStagedTotalPages(1);
    setStagedPages(null);
    setUploadNotice(null);
    setUploadError(null);
    setDriveUploadProgress(null);
    setDriveUploadError(null);
    onClose();
  };

  const shareUrl = `${window.location.origin}${window.location.pathname}#matter=${encodeURIComponent(
    matter.id
  )}&role=${shareRole}`;

  const handleDownloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const uploadStagedPdfToDrive = async (file: File, filename: string, docId: string) => {
    if (!googleDrive.isConfigured) {
      return;
    }
    setDriveUploading(true);
    setDriveUploadError(null);
    setDriveUploadProgress({
      percent: 2,
      loadedBytes: 0,
      totalBytes: file.size,
      stage: 'Authorizing Google Drive...',
    });
    try {
      const uploaded = await googleDrive.uploadPdfToDrive(file, filename, {
        interactive: true,
        description: `Lawyer Text PDF (${matter.title})`,
        appProperties: {
          lawyerTextDocId: docId,
          lawyerTextProjectId: matter.id,
          lawyerTextKind: 'original',
        },
        onProgress: (progress) => setDriveUploadProgress(progress),
      });
      setStagedDriveFileId(uploaded.id);
      setStagedDriveFolderId(uploaded.folderId);
      setStagedFileSize(uploaded.size || file.size);
      setStagedUploadedAt(uploaded.modifiedTime || new Date().toISOString());
      setDriveUploadError(null);
    } catch (err) {
      setStagedDriveFileId(undefined);
      setDriveUploadError(
        err instanceof Error
          ? err.message
          : 'Google Drive upload did not complete. Your PDF is saved locally and you can retry Drive upload.'
      );
    } finally {
      setDriveUploading(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const uid = firebaseStatus.user?.uid;
    setUploadNotice(null);
    setUploadError(null);
    setDriveUploadError(null);
    setDriveUploadProgress(null);
    setStagedDriveFileId(undefined);
    setStagedDriveFolderId(undefined);
    setStagedFileSize(undefined);
    setStagedUploadedAt(undefined);

    // Replace any previously staged local PDF if user picks another file
    if (uid && uploadedStoragePath) {
      pdfStorageProvider.deletePdf(uid, uploadedStoragePath).catch(() => {});
      setUploadedStoragePath(undefined);
    }
    setStagedTotalPages(1);
    setStagedPages(null);
    setStagedFile(null);

    setDocFilename(file.name);
    if (!docCaseTitle.trim()) {
      setDocCaseTitle(file.name.replace(/\.(pdf|txt|md)$/i, '').replace(/[_-]+/g, ' '));
    }

    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      if (!uid) {
        setUploadError('Sign in to store PDF documents in your private library.');
        return;
      }
      setUploadingPdf(true);
      const nextDocId = stagedDocId ?? `doc-${Date.now()}`;
      setStagedDocId(nextDocId);
      try {
        // Validate PDF binary & extract real page count + text via PDF.js before saving
        const summary = await extractPdfDocumentSummary(file, nextDocId, {
          filename: file.name,
          courtHeader: docCourt.trim() || undefined,
          caseTitle:
            docCaseTitle.trim() ||
            file.name.replace(/\.(pdf|txt|md)$/i, '').replace(/[_-]+/g, ' '),
          citationLine: docCitation.trim() || undefined,
        });

        const stored = await pdfStorageProvider.savePdf(uid, matter.id, nextDocId, file);
        setStagedFile(file);
        setDocFilename(stored.filename);
        setUploadedStoragePath(stored.storagePath);
        setStagedFileSize(stored.sizeBytes);
        setStagedUploadedAt(stored.savedAt);
        setStagedTotalPages(summary.totalPages);
        setStagedPages(summary.pages);
        setUploadNotice(
          `Cached locally (${stored.filename} · ${summary.totalPages} ${
            summary.totalPages === 1 ? 'page' : 'pages'
          } · ${formatBytes(stored.sizeBytes)}).`
        );
        const updatedQuota = await pdfStorageProvider.getQuotaInfo(uid);
        setQuotaInfo(updatedQuota);
        setUploadingPdf(false);

        // Only auto-upload immediately if Google Drive is ALREADY connected (so Chrome never blocks an async OAuth popup).
        // If Drive is not yet connected, keep it as Local Only and present a direct user-gesture "Connect & Upload to Drive" button.
        if (googleDrive.isConfigured && googleDrive.isConnected) {
          await uploadStagedPdfToDrive(file, stored.filename, nextDocId);
        }
      } catch (err) {
        setStagedDocId(null);
        setStagedFile(null);
        setStagedTotalPages(1);
        setStagedPages(null);
        setUploadError(
          err instanceof Error
            ? err.message
            : 'Unable to validate or save PDF locally in this browser.'
        );
        setUploadingPdf(false);
      }
      return;
    }

    const text = await file.text();
    if (text.trim()) {
      setDocBodyText(text.slice(0, 12000));
      setUploadNotice(`Loaded text content from ${file.name}.`);
    }
  };

  const handleSubmitNewDoc = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanFilename = docFilename.trim() || 'Uploaded_Document.pdf';
    const rawParas = docBodyText
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    const ensuredFilename = cleanFilename.toLowerCase().endsWith('.pdf')
      ? cleanFilename
      : `${cleanFilename}.pdf`;

    const docId = stagedDocId ?? `doc-${Date.now()}`;
    const resolvedTitle = docCaseTitle.trim() || ensuredFilename.replace(/\.pdf$/i, '');

    let pages: DocumentPage[];
    let totalPages: number;

    if (rawParas.length > 0) {
      pages = [
        {
          pageNumber: 1,
          courtHeader: docCourt.trim() || undefined,
          caseTitle: resolvedTitle,
          citationLine: docCitation.trim() || undefined,
          paragraphs: rawParas.map((text, idx) => ({
            id: `${docId}-p1-para-${idx + 1}`,
            number: String(idx + 1),
            text,
            annotations: [],
          })),
        },
      ];
      totalPages = Math.max(1, stagedTotalPages);
    } else if (stagedPages && stagedPages.length > 0) {
      pages = stagedPages.map((page, index) =>
        index === 0
          ? {
              ...page,
              courtHeader: docCourt.trim() || page.courtHeader,
              caseTitle: resolvedTitle,
              citationLine: docCitation.trim() || page.citationLine,
            }
          : page
      );
      totalPages = Math.max(1, stagedTotalPages);
    } else {
      const fallbackParagraph = uploadedStoragePath
        ? `PDF stored locally in this browser (${ensuredFilename}). Local PDFs persist across refresh, logout, and login on this device, and do not automatically sync across devices.`
        : 'No paragraph text provided yet.';

      pages = [
        {
          pageNumber: 1,
          courtHeader: docCourt.trim() || undefined,
          caseTitle: resolvedTitle,
          citationLine: docCitation.trim() || undefined,
          paragraphs: [
            {
              id: `${docId}-p1-para-1`,
              number: '1',
              text: fallbackParagraph,
              annotations: [],
            },
          ],
        },
      ];
      totalPages = Math.max(1, stagedTotalPages);
    }

    const resolvedUploadStatus = stagedDriveFileId
      ? 'cloud_saved'
      : driveUploadError
      ? 'sync_failed'
      : 'local_only';

    const newDoc: LegalDocument = {
      id: docId,
      ownerId: firebaseStatus.user?.uid,
      filename: ensuredFilename,
      icon: 'picture_as_pdf',
      storagePath: uploadedStoragePath,
      driveFileId: stagedDriveFileId,
      driveFolderId: stagedDriveFolderId,
      fileSize: stagedFileSize,
      mimeType: uploadedStoragePath || stagedDriveFileId ? 'application/pdf' : undefined,
      uploadStatus: resolvedUploadStatus,
      uploadedAt: stagedUploadedAt ?? new Date().toISOString(),
      lastModifiedAt: new Date().toISOString(),
      cloudSyncStatus: stagedDriveFileId
        ? 'cloud_saved'
        : driveUploadError
        ? 'error'
        : 'local_only',
      totalPages,
      currentPage: 1,
      strokes: [],
      pages,
    };

    onAddDocument(newDoc);
    setDocFilename('');
    setDocCaseTitle('');
    setDocCitation('');
    setDocCourt('');
    setDocBodyText('');
    setStagedDocId(null);
    setStagedFile(null);
    setUploadedStoragePath(undefined);
    setStagedDriveFileId(undefined);
    setStagedDriveFolderId(undefined);
    setStagedFileSize(undefined);
    setStagedUploadedAt(undefined);
    setStagedTotalPages(1);
    setStagedPages(null);
    setUploadNotice(null);
    setUploadError(null);
    setDriveUploadProgress(null);
    setDriveUploadError(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-primary/35 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={handleCloseWithCleanup}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-surface-container-lowest border border-outline-variant rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]"
      >
        <header className="px-5 sm:px-6 py-4 border-b border-outline-variant flex items-center justify-between bg-surface-container-low">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[20px] text-primary">
              {activeDialog === 'add_doc'
                ? 'upload_file'
                : activeDialog === 'drive_files'
                ? 'add_to_drive'
                : activeDialog === 'remove_doc'
                ? 'delete_sweep'
                : activeDialog === 'share'
                ? 'share'
                : activeDialog === 'export'
                ? 'ios_share'
                : 'settings'}
            </span>
            <h2 className="font-headline text-headline-md text-primary">
              {activeDialog === 'add_doc' && 'Upload PDF & Document Library'}
              {activeDialog === 'drive_files' && 'Google Drive File Manager'}
              {activeDialog === 'remove_doc' && 'Manage PDF Document'}
              {activeDialog === 'share' && 'Share Research Workspace'}
              {activeDialog === 'export' && 'Export Research Brief'}
              {activeDialog === 'settings' && 'Workspace Settings'}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleCloseWithCleanup}
            aria-label="Close dialog"
            className="w-8 h-8 rounded flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-primary cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </header>

        <div className="p-5 sm:p-6 overflow-y-auto flex-1 flex flex-col gap-5">
          {activeDialog === 'drive_files' && (
            <Suspense
              fallback={
                <div className="py-10 flex flex-col items-center justify-center gap-2 text-body-sm text-on-surface-variant">
                  <span className="material-symbols-outlined text-[22px] text-primary animate-spin" aria-hidden="true">
                    progress_activity
                  </span>
                  <span>Loading Google Drive file manager...</span>
                </div>
              }
            >
              <LazyDriveFileManagerView
                userId={firebaseStatus.user?.uid ?? null}
                matter={matter}
                onAddDocument={onAddDocument}
                onSelectDocument={onSelectDocument}
                onReopenDocument={onReopenDocument}
                onCloseDialog={onClose}
              />
            </Suspense>
          )}

          {activeDialog === 'add_doc' && (
            <form onSubmit={handleSubmitNewDoc} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2.5 bg-surface-container-low border border-outline-variant rounded p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-body-sm text-on-surface-variant flex-1 min-w-[220px]">
                    Upload a private <span className="font-mono">.pdf</span> to your Google Drive (
                    <span className="font-mono">{googleDrive.folderName}</span> folder) with instant
                    local IndexedDB caching, or import a <span className="font-mono">.txt</span>/
                    <span className="font-mono">.md</span> transcript.
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-surface-container-lowest border border-outline-variant font-label text-label-sm text-primary hover:bg-surface-container cursor-pointer shrink-0">
                    {(uploadingPdf || driveUploading) && (
                      <span
                        className="material-symbols-outlined text-[14px] animate-spin"
                        aria-hidden="true"
                      >
                        progress_activity
                      </span>
                    )}
                    <span>
                      {uploadingPdf
                        ? 'Validating PDF...'
                        : driveUploading
                        ? 'Uploading to Drive...'
                        : 'Choose PDF / Text'}
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.txt,.md,application/pdf"
                      disabled={uploadingPdf || driveUploading}
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                {/* Google Drive Connection & Cloud Sync Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm bg-surface-container-lowest border border-outline-variant/60 rounded px-2.5 py-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span
                      className={`material-symbols-outlined text-[16px] shrink-0 ${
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
                    <span className="text-on-surface-variant">
                      {googleDrive.isConnected ? (
                        <>
                          <strong className="text-success">Google Drive Connected</strong> — PDFs
                          upload to your <span className="font-mono">{googleDrive.folderName}</span>{' '}
                          folder, are verified in Drive, and sync across devices.
                        </>
                      ) : googleDrive.isConfigured ? (
                        <>
                          <strong className="text-on-surface">Google Drive not connected.</strong>{' '}
                          Connect Drive first so PDFs upload automatically, or upload now as{' '}
                          <strong>Local Only</strong>.
                        </>
                      ) : (
                        <>
                          <strong className="text-on-surface">Local Only mode.</strong> Set{' '}
                          <span className="font-mono">VITE_GOOGLE_CLIENT_ID</span> to enable Google
                          Drive cross-device PDF sync.
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {googleDrive.isConnected && (
                      <button
                        type="button"
                        onClick={() => {
                          const uid = firebaseStatus.user?.uid;
                          if (uid && uploadedStoragePath) {
                            pdfStorageProvider.deletePdf(uid, uploadedStoragePath).catch(() => {});
                          }
                          setStagedDocId(null);
                          setStagedFile(null);
                          setUploadedStoragePath(undefined);
                          setStagedDriveFileId(undefined);
                          setStagedDriveFolderId(undefined);
                          onOpenDriveFiles();
                        }}
                        className="px-2.5 py-1 rounded border border-outline-variant bg-surface-container-low text-accent-blue hover:border-accent-blue font-label text-label-sm cursor-pointer"
                      >
                        Browse Drive Files
                      </button>
                    )}
                    {googleDrive.isConfigured && !googleDrive.isConnected && (
                      <button
                        type="button"
                        disabled={googleDrive.status === 'connecting' || driveUploading}
                        onClick={() => void googleDrive.connectDrive({ prompt: 'consent' })}
                        className="px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer disabled:opacity-50"
                      >
                        {googleDrive.status === 'connecting'
                          ? 'Connecting...'
                          : 'Connect Google Drive'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Live Resumable Google Drive Upload Progress */}
                {driveUploading && driveUploadProgress && (
                  <div className="flex flex-col gap-1 bg-surface-container-lowest border border-accent-blue/35 rounded px-3 py-2">
                    <div className="flex items-center justify-between gap-2 font-mono text-mono-sm text-primary">
                      <span className="truncate">{driveUploadProgress.stage}</span>
                      <span className="tabular-nums shrink-0">
                        {driveUploadProgress.percent}%
                        {driveUploadProgress.totalBytes > 0
                          ? ` (${formatBytes(driveUploadProgress.loadedBytes)} / ${formatBytes(
                              driveUploadProgress.totalBytes
                            )})`
                          : ''}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
                      <div
                        className="h-full bg-accent-blue transition-all duration-150"
                        style={{ width: `${Math.max(4, driveUploadProgress.percent)}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Real Verified Cloud Saved Confirmation */}
                {stagedDriveFileId && !driveUploading && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-success-container/70 border border-success/35 text-body-sm text-success">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        cloud_done
                      </span>
                      Cloud Saved &amp; Verified in Google Drive ({googleDrive.folderName})
                    </span>
                    <span className="font-mono text-mono-sm opacity-90">
                      ID: {stagedDriveFileId.slice(0, 14)}…
                    </span>
                  </div>
                )}

                {/* Local Only Notice + Direct Click Upload to Drive (when Drive wasn't connected yet) */}
                {stagedFile && !stagedDriveFileId && !driveUploading && !driveUploadError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded bg-warning-container/55 border border-warning/35 text-body-sm text-on-surface">
                    <span className="flex-1 min-w-[200px]">
                      <strong>Local Only:</strong> Saved in this browser only (will not appear on
                      other devices until uploaded to Google Drive).
                    </span>
                    {googleDrive.isConfigured && stagedDocId && (
                      <button
                        type="button"
                        onClick={() =>
                          void uploadStagedPdfToDrive(
                            stagedFile,
                            docFilename || stagedFile.name,
                            stagedDocId
                          )
                        }
                        className="px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer shrink-0"
                      >
                        {googleDrive.isConnected ? 'Upload to Google Drive' : 'Connect & Upload to Drive'}
                      </button>
                    )}
                  </div>
                )}

                {/* Drive Sync Failed Error + Safe Retry */}
                {driveUploadError && !driveUploading && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded bg-error-container/55 border border-error/35 text-body-sm text-error"
                  >
                    <span className="flex-1 min-w-[200px]">
                      <strong>Sync Failed:</strong> {driveUploadError} Your local copy is retained
                      in this browser.
                    </span>
                    {stagedFile && stagedDocId && (
                      <button
                        type="button"
                        onClick={() =>
                          void uploadStagedPdfToDrive(
                            stagedFile,
                            docFilename || stagedFile.name,
                            stagedDocId
                          )
                        }
                        className="px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer shrink-0"
                      >
                        Retry Upload
                      </button>
                    )}
                  </div>
                )}

                {quotaInfo && (
                  <div className="flex flex-col gap-1 pt-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-mono-sm text-on-surface-variant">
                      <span>
                        Local cache: {quotaInfo.userPdfCount}{' '}
                        {quotaInfo.userPdfCount === 1 ? 'file' : 'files'} (
                        {formatBytes(quotaInfo.userPdfBytes)})
                      </span>
                      {quotaInfo.supported && (
                        <span>
                          Browser quota: {formatBytes(quotaInfo.usedBytes)} /{' '}
                          {formatBytes(quotaInfo.quotaBytes)} ({quotaInfo.percentUsed}%)
                        </span>
                      )}
                    </div>
                    {quotaInfo.warningLevel !== 'ok' && (
                      <div
                        role="alert"
                        className={`px-2.5 py-1.5 rounded border text-body-sm ${
                          quotaInfo.warningLevel === 'critical'
                            ? 'bg-error-container/50 border-error/35 text-error'
                            : 'bg-warning-container/60 border-warning/35 text-warning'
                        }`}
                      >
                        {quotaInfo.warningLevel === 'critical'
                          ? 'Browser local storage is nearly full. Delete unused PDFs permanently to avoid upload failures.'
                          : 'Browser local storage usage is getting high. Consider deleting older unused PDFs from your library.'}
                      </div>
                    )}
                  </div>
                )}

                {uploadNotice && (
                  <p className="text-body-sm text-success font-mono">{uploadNotice}</p>
                )}
                {uploadError && (
                  <p
                    role="alert"
                    className="text-body-sm text-error bg-error-container/40 border border-error/30 rounded px-2.5 py-1.5"
                  >
                    {uploadError}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    PDF Filename
                  </span>
                  <input
                    type="text"
                    required
                    value={docFilename}
                    onChange={(e) => setDocFilename(e.target.value)}
                    placeholder="e.g., Judgment_2025.pdf"
                    className="px-3 py-2 rounded border border-outline-variant font-mono text-mono-md focus:outline-none focus:border-accent-blue"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Case / Document Title
                  </span>
                  <input
                    type="text"
                    required
                    value={docCaseTitle}
                    onChange={(e) => setDocCaseTitle(e.target.value)}
                    placeholder="e.g., Appellant v. Respondent"
                    className="px-3 py-2 rounded border border-outline-variant text-body-md focus:outline-none focus:border-accent-blue"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Court / Jurisdiction Header (optional)
                  </span>
                  <input
                    type="text"
                    value={docCourt}
                    onChange={(e) => setDocCourt(e.target.value)}
                    placeholder="e.g., HIGH COURT • WRIT JURISDICTION"
                    className="px-3 py-2 rounded border border-outline-variant text-body-sm focus:outline-none focus:border-accent-blue"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Citation Line (optional)
                  </span>
                  <input
                    type="text"
                    value={docCitation}
                    onChange={(e) => setDocCitation(e.target.value)}
                    placeholder="e.g., Case No. / Citation / Date"
                    className="px-3 py-2 rounded border border-outline-variant font-mono text-mono-sm focus:outline-none focus:border-accent-blue"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Document Text (optional if PDF uploaded — blank line separates paragraphs)
                </span>
                <textarea
                  rows={5}
                  value={docBodyText}
                  onChange={(e) => setDocBodyText(e.target.value)}
                  placeholder="Paste judgment paragraphs or statutory text for interactive highlighting and citation linking..."
                  className="px-3 py-2 rounded border border-outline-variant text-body-md focus:outline-none focus:border-accent-blue"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={handleCloseWithCleanup}>
                  Cancel
                </Button>
                <Button variant="primary" type="submit" disabled={uploadingPdf || driveUploading}>
                  {uploadingPdf
                    ? 'Saving PDF...'
                    : driveUploading
                    ? 'Uploading to Drive...'
                    : 'Add to Reader'}
                </Button>
              </div>

              {(matter.documents.length > 0 || (matter.closedDocuments?.length ?? 0) > 0) && (
                <div className="border-t border-outline-variant pt-4 mt-1 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-title text-title-sm text-primary">
                      Your Document Library
                    </span>
                    <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      {matter.documents.length} open · {matter.closedDocuments?.length ?? 0} closed
                    </span>
                  </div>

                  <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto">
                    {matter.documents.map((docItem) => (
                      <div
                        key={docItem.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-surface-container-low border border-outline-variant/60"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="material-symbols-outlined text-[16px] text-accent-blue shrink-0"
                            aria-hidden="true"
                          >
                            {docItem.icon}
                          </span>
                          <span className="font-mono text-mono-sm text-on-surface truncate">
                            {docItem.filename}
                          </span>
                          {docItem.driveFileId ? (
                            <span className="font-label text-label-sm text-success shrink-0">
                              Cloud Saved
                              {docItem.editedVersionCount ? ` · v${docItem.editedVersionCount}` : ''}
                            </span>
                          ) : docItem.uploadStatus === 'sync_failed' ||
                            docItem.cloudSyncStatus === 'error' ? (
                            <span className="font-label text-label-sm text-error shrink-0">
                              Sync Failed
                            </span>
                          ) : (
                            <span className="font-label text-label-sm text-warning shrink-0">
                              Local Only
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectDocument(docItem.id);
                              onClose();
                            }}
                            className="font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
                          >
                            Focus
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestRemoveDoc(docItem)}
                            className="font-label text-label-sm text-on-surface-variant hover:text-primary cursor-pointer"
                          >
                            Manage
                          </button>
                        </div>
                      </div>
                    ))}

                    {(matter.closedDocuments ?? []).map((closedDoc) => (
                      <div
                        key={closedDoc.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-surface-container-low border border-outline-variant/60"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="material-symbols-outlined text-[16px] text-on-surface-variant shrink-0"
                            aria-hidden="true"
                          >
                            {closedDoc.icon}
                          </span>
                          <span className="font-mono text-mono-sm text-on-surface truncate">
                            {closedDoc.filename}
                          </span>
                          <span className="font-label text-label-sm text-on-surface-variant shrink-0">
                            {closedDoc.driveFileId ? 'Closed · Cloud' : 'Closed'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onReopenDocument(closedDoc.id);
                              onClose();
                            }}
                            className="font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
                          >
                            Reopen
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestRemoveDoc(closedDoc)}
                            className="font-label text-label-sm text-error hover:underline cursor-pointer"
                          >
                            Manage
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </form>
          )}

          {activeDialog === 'remove_doc' && pendingRemoveDoc && (
            <div className="flex flex-col gap-4">
              <div className="p-3.5 rounded border border-outline-variant bg-surface-container-low flex items-start gap-3">
                <span
                  className="material-symbols-outlined text-[20px] text-primary mt-0.5 shrink-0"
                  aria-hidden="true"
                >
                  {pendingRemoveDoc.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-mono-md text-primary truncate">
                    {pendingRemoveDoc.filename}
                  </div>
                  <div className="text-body-sm text-on-surface-variant mt-0.5">
                    {pendingRemoveDoc.driveFileId
                      ? `Cloud Saved in Google Drive (${googleDrive.folderName}) · Metadata synced in Firestore.`
                      : isLocalIndexedDbPath(pendingRemoveDoc.storagePath)
                      ? 'PDF file stored locally on this device (IndexedDB) · Metadata synced in Firestore.'
                      : 'Metadata synced in your private Firestore workspace.'}
                  </div>
                  {pendingRemoveDoc.editedDriveFileId && (
                    <div className="font-mono text-mono-sm text-success mt-1">
                      Latest edited version in Drive:{' '}
                      {pendingRemoveDoc.editedFilename || `Edited v${pendingRemoveDoc.editedVersionCount ?? 1}`}
                    </div>
                  )}
                </div>
              </div>

              {deleteDocError && (
                <div
                  role="alert"
                  className="p-3 rounded border border-error/30 bg-error-container/50 text-error text-body-sm"
                >
                  {deleteDocError}
                </div>
              )}

              {/* Option 0: Rename Document */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = renameDraft.trim();
                  if (!trimmed) return;
                  onRenameDocument(pendingRemoveDoc.id, trimmed);
                  onClose();
                }}
                className="p-4 rounded border border-outline-variant bg-surface-container-lowest flex flex-col gap-2.5"
              >
                <div className="font-title text-title-sm text-primary">Rename Document</div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    aria-label="New PDF filename"
                    className="flex-1 px-3 py-1.5 rounded border border-outline-variant font-mono text-mono-sm text-on-surface focus:outline-none focus:border-accent-blue"
                  />
                  <Button
                    variant="secondary"
                    type="submit"
                    icon="edit"
                    disabled={deletingDoc || !renameDraft.trim()}
                  >
                    Save Name
                  </Button>
                </div>
              </form>

              {/* Option 1: Close PDF Tab Only */}
              {matter.documents.some((d) => d.id === pendingRemoveDoc.id) && (
                <div className="p-4 rounded border border-outline-variant bg-surface-container-lowest flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-title text-title-sm text-primary">
                      Close Tab Only
                    </div>
                    <div className="text-body-sm text-on-surface-variant mt-0.5">
                      Removes this PDF from your open reader tabs while preserving its local PDF file, Firestore metadata, and dedicated Research Canvas so everything restores when reopened.
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    icon="tab_close"
                    disabled={deletingDoc}
                    onClick={() => {
                      setDeleteDocError(null);
                      setConfirmPermanentDelete(false);
                      onCloseDocumentTab(pendingRemoveDoc.id);
                      onClose();
                    }}
                  >
                    Close Tab
                  </Button>
                </div>
              )}

              {/* Option 2: Permanently Delete User's Document */}
              <div className="p-4 rounded border border-error/35 bg-error-container/20 flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-title text-title-sm text-error">
                      Delete Document Permanently
                    </div>
                    <div className="text-body-sm text-on-surface-variant mt-0.5">
                      Permanently deletes this PDF from this browser&apos;s local storage (IndexedDB) and removes its Firestore metadata. You can choose whether to preserve or delete its Research Canvas data below.
                    </div>
                  </div>
                  {!confirmPermanentDelete && (
                    <Button
                      variant="danger"
                      icon="delete_forever"
                      disabled={deletingDoc}
                      onClick={() => {
                        setDeleteDocError(null);
                        setConfirmPermanentDelete(true);
                      }}
                    >
                      Delete Document
                    </Button>
                  )}
                </div>

                {confirmPermanentDelete && (
                  <div className="pt-2 border-t border-error/25 flex flex-col gap-2.5">
                    <label className="flex items-start gap-2 text-body-sm text-on-surface cursor-pointer">
                      <input
                        type="checkbox"
                        checked={alsoDeleteCanvas}
                        disabled={deletingDoc}
                        onChange={(e) => setAlsoDeleteCanvas(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-error cursor-pointer shrink-0"
                      />
                      <span>
                        Also permanently delete this PDF&apos;s independent Research Canvas (
                        <span className="font-mono">
                          {pendingDocCanvasSummary.cardCount}{' '}
                          {pendingDocCanvasSummary.cardCount === 1 ? 'card' : 'cards'} ·{' '}
                          {pendingDocCanvasSummary.linkCount}{' '}
                          {pendingDocCanvasSummary.linkCount === 1 ? 'link' : 'links'}
                        </span>
                        ). Leave unchecked to preserve your canvas notes and connections.
                      </span>
                    </label>

                    {(pendingRemoveDoc.driveFileId || pendingRemoveDoc.editedDriveFileId) && (
                      <label className="flex items-start gap-2 text-body-sm text-on-surface cursor-pointer">
                        <input
                          type="checkbox"
                          checked={alsoDeleteFromDrive}
                          disabled={deletingDoc || !googleDrive.isConfigured}
                          onChange={(e) => setAlsoDeleteFromDrive(e.target.checked)}
                          className="mt-0.5 w-4 h-4 accent-error cursor-pointer shrink-0"
                        />
                        <span>
                          Also permanently delete the cloud PDF copy from my Google Drive (
                          {pendingRemoveDoc.editedDriveFileId
                            ? 'original and latest edited version'
                            : 'original file'}
                          ). Leave unchecked to keep the file in Google Drive.
                        </span>
                      </label>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-label text-label-sm text-error">
                        Confirm permanent deletion of {pendingRemoveDoc.filename}?
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          disabled={deletingDoc}
                          onClick={() => setConfirmPermanentDelete(false)}
                        >
                          Keep File
                        </Button>
                        <Button
                          variant="danger"
                          disabled={deletingDoc}
                          onClick={async () => {
                            setDeleteDocError(null);
                            setDeletingDoc(true);
                            try {
                              if (alsoDeleteFromDrive) {
                                const uniqueDriveIds = Array.from(
                                  new Set(
                                    [
                                      pendingRemoveDoc.driveFileId,
                                      pendingRemoveDoc.editedDriveFileId,
                                      ...(pendingRemoveDoc.editedDriveFileIds ?? []),
                                    ].filter((id): id is string => Boolean(id))
                                  )
                                );
                                for (const driveId of uniqueDriveIds) {
                                  await googleDrive.deleteDriveFileWithAuth(driveId, {
                                    interactive: true,
                                  });
                                }
                              }
                              await onDeleteDocumentPermanently(pendingRemoveDoc.id, {
                                deleteCanvas: alsoDeleteCanvas,
                              });
                              setConfirmPermanentDelete(false);
                              setAlsoDeleteFromDrive(false);
                              setAlsoDeleteCanvas(false);
                              onClose();
                            } catch (err) {
                              setDeleteDocError(
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to delete document. Please try again.'
                              );
                            } finally {
                              setDeletingDoc(false);
                            }
                          }}
                        >
                          {deletingDoc ? 'Deleting...' : 'Confirm Permanent Delete'}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-1">
                <Button
                  variant="ghost"
                  disabled={deletingDoc}
                  onClick={() => {
                    setDeleteDocError(null);
                    setConfirmPermanentDelete(false);
                    setAlsoDeleteCanvas(false);
                    onClose();
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {activeDialog === 'share' && (
            <div className="flex flex-col gap-4">
              <div>
                <div className="font-title text-title-sm text-primary">{matter.title}</div>
                <div className="font-mono text-mono-sm text-on-surface-variant mt-0.5 tabular-nums">
                  {matter.documents.length} Open Authorities · {totalCanvasCounts.cardCount} Canvas
                  Cards · {totalCanvasCounts.linkCount} Citation Links
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Co-Counsel Access Level
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'annotator', label: 'Can Annotate' },
                      { id: 'editor', label: 'Full Editor' },
                      { id: 'viewer', label: 'Read-Only' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setShareRole(opt.id)}
                      className={`px-3 py-2 rounded border font-label text-label-md cursor-pointer transition-colors ${
                        shareRole === opt.id
                          ? 'bg-accent-blue-soft border-accent-blue text-accent-blue'
                          : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant hover:bg-surface-container-low'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Workspace Link
                </span>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    className="flex-1 px-3 py-2 rounded border border-outline-variant bg-surface-container-low font-mono text-mono-sm text-on-surface select-all"
                  />
                  <Button
                    variant="primary"
                    onClick={() => {
                      navigator.clipboard?.writeText(shareUrl);
                      setCopiedShare(true);
                      if (copyShareTimerRef.current !== null) {
                        window.clearTimeout(copyShareTimerRef.current);
                      }
                      copyShareTimerRef.current = window.setTimeout(() => {
                        setCopiedShare(false);
                        copyShareTimerRef.current = null;
                      }, 2000);
                    }}
                  >
                    {copiedShare ? 'Copied' : 'Copy Link'}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {activeDialog === 'export' && (
            <div className="flex flex-col gap-5">
              {/* Section 1: Markdown Legal Research Summary */}
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-title text-title-sm text-primary">
                      Export Markdown Summary
                    </div>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      Legal research brief compiled from {totalCanvasCounts.cardCount} canvas cards,
                      highlights, bookmarks, and links across{' '}
                      {matter.documents.length + (matter.closedDocuments?.length ?? 0)} PDF
                      authorities.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        navigator.clipboard?.writeText(markdownBrief);
                        setCopiedExport(true);
                        if (copyExportTimerRef.current !== null) {
                          window.clearTimeout(copyExportTimerRef.current);
                        }
                        copyExportTimerRef.current = window.setTimeout(() => {
                          setCopiedExport(false);
                          copyExportTimerRef.current = null;
                        }, 2000);
                      }}
                    >
                      {copiedExport ? 'Copied' : 'Copy Markdown'}
                    </Button>
                    <Button
                      variant="primary"
                      icon="description"
                      onClick={() =>
                        handleDownloadFile(
                          markdownBrief,
                          `${matter.id}-research-summary.md`,
                          'text/markdown;charset=utf-8'
                        )
                      }
                    >
                      Export Markdown Summary
                    </Button>
                  </div>
                </div>

                <pre className="p-4 rounded border border-outline-variant bg-surface-container-low font-mono text-mono-sm text-on-surface whitespace-pre-wrap max-h-60 overflow-y-auto">
                  {markdownBrief}
                </pre>
              </div>

              {/* Section 2: Full Workspace Backup & Safe Restore */}
              <div className="p-4 rounded border border-outline-variant bg-surface-container-low flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="font-title text-title-sm text-primary">
                      Full Workspace Backup &amp; Restore (.lawyertext.json)
                    </div>
                    <p className="text-body-sm text-on-surface-variant mt-0.5">
                      Download a versioned backup containing your PDFs, per-document canvases,
                      cards, links, highlights, bookmarks, ink strokes, and PDF edit sessions.
                      Credentials and OAuth tokens are never exported.
                    </p>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-body-sm text-on-surface cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeBackupPdfs}
                    disabled={backupBusy || restoreBusy}
                    onChange={(e) => setIncludeBackupPdfs(e.target.checked)}
                    className="w-4 h-4 accent-primary cursor-pointer shrink-0"
                  />
                  <span>
                    Include local PDF file binaries in backup (up to 50 MB per PDF / 120 MB total)
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    icon="download"
                    disabled={backupBusy || restoreBusy || !firebaseStatus.user?.uid}
                    onClick={async () => {
                      const uid = firebaseStatus.user?.uid;
                      if (!uid) {
                        setPortabilityError('Sign in to download a full workspace backup.');
                        return;
                      }
                      setBackupBusy(true);
                      setPortabilityError(null);
                      setPortabilityNotice(null);
                      setPortabilityWarnings([]);
                      try {
                        const result = await createWorkspaceBackup({
                          userId: uid,
                          matter,
                          settings,
                          includePdfBinaries: includeBackupPdfs,
                          onProgress: (p) => setPortabilityProgress(p),
                        });
                        handleDownloadFile(
                          result.json,
                          result.filename,
                          'application/json;charset=utf-8'
                        );
                        setPortabilityWarnings(result.warnings);
                        setPortabilityNotice(
                          `Backup downloaded (${result.backup.metadata.documentCount} docs, ${
                            result.backup.metadata.canvasCount
                          } canvases, ${result.backup.metadata.pdfBinaryCount} PDF binaries).`
                        );
                      } catch (err) {
                        setPortabilityError(
                          err instanceof Error
                            ? err.message
                            : 'Failed to create workspace backup.'
                        );
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                  >
                    {backupBusy ? 'Creating Backup...' : 'Download Full Workspace Backup'}
                  </Button>

                  <Button
                    variant="secondary"
                    icon="upload"
                    disabled={backupBusy || restoreBusy || !firebaseStatus.user?.uid}
                    onClick={() => restoreFileInputRef.current?.click()}
                  >
                    {restoreBusy ? 'Restoring...' : 'Restore Workspace Backup'}
                  </Button>

                  <input
                    ref={restoreFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    aria-label="Select Lawyer Text backup JSON file"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const uid = firebaseStatus.user?.uid;
                      if (!uid) {
                        setPortabilityError('Sign in to restore a workspace backup.');
                        return;
                      }
                      if (file.size > MAX_BACKUP_FILE_BYTES) {
                        setPortabilityError(
                          `Selected backup (${formatBytes(
                            file.size
                          )}) exceeds the maximum supported size of ${formatBytes(
                            MAX_BACKUP_FILE_BYTES
                          )}.`
                        );
                        return;
                      }
                      setRestoreBusy(true);
                      setPortabilityError(null);
                      setPortabilityNotice(null);
                      setPortabilityWarnings([]);
                      try {
                        const rawJson = await file.text();
                        const restored = await restoreWorkspaceBackup({
                          userId: uid,
                          rawJson,
                          rawByteLength: file.size,
                          onProgress: (p) => setPortabilityProgress(p),
                        });
                        if (onWorkspaceRestored) {
                          await onWorkspaceRestored();
                        }
                        setPortabilityWarnings(restored.warnings);
                        setPortabilityNotice(
                          `Safely merged ${restored.restoredDocumentCount} document${
                            restored.restoredDocumentCount === 1 ? '' : 's'
                          }, ${restored.restoredCanvasCount} canvas${
                            restored.restoredCanvasCount === 1 ? '' : 'es'
                          }, and ${restored.restoredPdfBinaryCount} local PDF${
                            restored.restoredPdfBinaryCount === 1 ? '' : 's'
                          } into your workspace without overwriting existing files.`
                        );
                      } catch (err) {
                        setPortabilityError(
                          err instanceof Error
                            ? err.message
                            : 'Failed to restore workspace backup.'
                        );
                      } finally {
                        setRestoreBusy(false);
                      }
                    }}
                  />
                </div>

                <p className="text-label-sm text-on-surface-variant">
                  Safe restore merges into your current signed-in workspace using fresh IDs so
                  existing documents are never overwritten. Restored PDFs are stored locally on
                  this device with foreign Google Drive links stripped.
                </p>

                {(backupBusy || restoreBusy) && portabilityProgress && (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-label-sm text-on-surface-variant">
                      <span>{portabilityProgress.message}</span>
                      <span className="font-mono tabular-nums">{portabilityProgress.percent}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded bg-surface-container-highest overflow-hidden">
                      <div
                        className="h-full bg-accent-blue transition-all duration-150"
                        style={{ width: `${Math.min(100, Math.max(0, portabilityProgress.percent))}%` }}
                      />
                    </div>
                  </div>
                )}

                {portabilityError && (
                  <div
                    role="alert"
                    className="p-2.5 rounded border border-error/35 bg-error-container/40 text-error text-body-sm"
                  >
                    {portabilityError}
                  </div>
                )}

                {portabilityNotice && (
                  <div
                    role="status"
                    className="p-2.5 rounded border border-success/35 bg-success-container/50 text-success text-body-sm"
                  >
                    {portabilityNotice}
                  </div>
                )}

                {portabilityWarnings.length > 0 && (
                  <ul className="p-2.5 rounded border border-warning/35 bg-warning-container/40 text-warning text-body-sm list-disc pl-6 space-y-1">
                    {portabilityWarnings.map((warn, idx) => (
                      <li key={idx}>{warn}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {activeDialog === 'settings' && (
            <div className="flex flex-col gap-4">
              {/* Safe Read-Only Firebase Connection Status */}
              <div className="hidden p-4 rounded border border-outline-variant bg-surface-container-low flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-title text-title-sm text-primary">
                      Firebase Connection Status
                    </div>
                    <div className="text-body-sm text-on-surface-variant">
                      Read-only Cloud Firestore and Authentication verification (Spark plan).
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-label text-label-sm ${
                      firebaseStatus.status === 'connected'
                        ? 'bg-success-container text-success'
                        : firebaseStatus.status === 'connection_failed'
                        ? 'bg-error-container text-error'
                        : firebaseStatus.status === 'configuration_missing'
                        ? 'bg-warning-container text-warning'
                        : 'bg-surface-container text-on-surface-variant'
                    }`}
                  >
                    {firebaseStatus.label}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-mono-sm">
                  {(
                    [
                      ['VITE_FIREBASE_API_KEY', firebaseStatus.result?.config.hasApiKey],
                      ['VITE_FIREBASE_AUTH_DOMAIN', firebaseStatus.result?.config.hasAuthDomain],
                      ['VITE_FIREBASE_PROJECT_ID', firebaseStatus.result?.config.hasProjectId],
                      ['VITE_FIREBASE_STORAGE_BUCKET', firebaseStatus.result?.config.hasStorageBucket],
                      [
                        'VITE_FIREBASE_MESSAGING_SENDER_ID',
                        firebaseStatus.result?.config.hasMessagingSenderId,
                      ],
                      ['VITE_FIREBASE_APP_ID', firebaseStatus.result?.config.hasAppId],
                    ] as Array<[string, boolean | undefined]>
                  ).map(([varName, isPresent]) => (
                    <div
                      key={varName}
                      className="bg-surface-container-lowest border border-outline-variant/60 rounded px-2.5 py-1.5 flex items-center justify-between gap-2"
                    >
                      <span className="text-on-surface-variant truncate">{varName}</span>
                      <span
                        className={`shrink-0 ${
                          isPresent ? 'text-success font-semibold' : 'text-warning font-semibold'
                        }`}
                      >
                        {isPresent ? 'Configured' : 'Missing'}
                      </span>
                    </div>
                  ))}
                </div>

                {firebaseStatus.result?.message && (
                  <p className="text-body-sm text-on-surface bg-surface-container-lowest border border-outline-variant/60 rounded p-2.5">
                    {firebaseStatus.result.message}
                  </p>
                )}

                <div className="flex justify-end">
                  <Button
                    variant="secondary"
                    icon="refresh"
                    disabled={firebaseStatus.status === 'checking'}
                    onClick={() => firebaseStatus.retest()}
                  >
                    {firebaseStatus.status === 'checking' ? 'Testing...' : 'Re-test Connection'}
                  </Button>
                </div>
              </div>

              {/* Firebase Authentication (Google + Email/Password) */}
              <div className="hidden p-4 rounded border border-outline-variant flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-title text-title-sm text-primary">
                      Firebase Account (Cloud Sync &amp; Private PDFs)
                    </div>
                    <div className="text-body-sm text-on-surface-variant">
                      Sign in with Google or email/password to sync projects to Firestore.
                    </div>
                  </div>
                </div>

                {firebaseStatus.user ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-container-low border border-outline-variant/70 rounded p-3">
                    <div className="flex flex-col">
                      <span className="font-title text-title-sm text-on-surface">
                        {firebaseStatus.user.displayName || firebaseStatus.user.email}
                      </span>
                      <span className="font-mono text-mono-sm text-on-surface-variant">
                        {firebaseStatus.user.email} ·{' '}
                        {firebaseStatus.user.emailVerified
                          ? 'Verified'
                          : 'Email verification pending'}
                      </span>
                    </div>
                    <Button
                      variant="secondary"
                      icon="logout"
                      disabled={firebaseStatus.authBusy}
                      onClick={() => firebaseStatus.handleSignOut()}
                    >
                      Sign Out
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <Button
                      variant="secondary"
                      icon="login"
                      disabled={firebaseStatus.authBusy}
                      onClick={() => firebaseStatus.handleGoogleSignIn()}
                      className="w-full"
                    >
                      Continue with Google
                    </Button>

                    <div className="flex items-center gap-2 text-label-sm text-on-surface-variant">
                      <div className="h-px flex-1 bg-outline-variant" />
                      <span>or email &amp; password</span>
                      <div className="h-px flex-1 bg-outline-variant" />
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setVerificationNotice(null);
                        if (authMode === 'signin') {
                          await firebaseStatus.handleEmailSignIn(authEmail, authPassword);
                        } else {
                          const res = await firebaseStatus.handleEmailRegister(
                            authEmail,
                            authPassword,
                            authName
                          );
                          if (res?.verificationSent) {
                            setVerificationNotice(
                              'Account created. Check your inbox to verify your email before syncing to Firestore.'
                            );
                          }
                        }
                      }}
                      className="flex flex-col gap-2"
                    >
                      {authMode === 'register' && (
                        <input
                          type="text"
                          value={authName}
                          onChange={(e) => setAuthName(e.target.value)}
                          placeholder="Full name (optional)"
                          className="px-3 py-1.5 rounded border border-outline-variant text-body-sm focus:outline-none focus:border-accent-blue"
                        />
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="email"
                          required
                          value={authEmail}
                          onChange={(e) => setAuthEmail(e.target.value)}
                          placeholder="counsel@chambers.in"
                          className="px-3 py-1.5 rounded border border-outline-variant text-body-sm focus:outline-none focus:border-accent-blue"
                        />
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={authPassword}
                          onChange={(e) => setAuthPassword(e.target.value)}
                          placeholder="Password (min. 6 chars)"
                          className="px-3 py-1.5 rounded border border-outline-variant text-body-sm focus:outline-none focus:border-accent-blue"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            firebaseStatus.clearAuthError();
                            setVerificationNotice(null);
                            setAuthMode((m) => (m === 'signin' ? 'register' : 'signin'));
                          }}
                          className="font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
                        >
                          {authMode === 'signin'
                            ? 'Create an email account'
                            : 'Already have an account? Sign in'}
                        </button>
                        <Button variant="primary" type="submit" disabled={firebaseStatus.authBusy}>
                          {authMode === 'signin' ? 'Sign In' : 'Register'}
                        </Button>
                      </div>
                    </form>
                  </div>
                )}

                {firebaseStatus.authError && (
                  <p className="text-body-sm text-error bg-error-container/40 border border-error/30 rounded p-2">
                    {firebaseStatus.authError}
                  </p>
                )}
                {verificationNotice && (
                  <p className="text-body-sm text-success bg-success-container/60 border border-success/30 rounded p-2">
                    {verificationNotice}
                  </p>
                )}
              </div>

              {/* Google Drive Cloud PDF Sync Settings */}
              <div className="p-4 rounded border border-outline-variant bg-surface-container-low flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-title text-title-sm text-primary">
                      Google Drive Cloud Storage
                    </div>
                    <div className="text-body-sm text-on-surface-variant">
                      Store and sync your original and edited PDFs across devices using your own
                      Google Drive (<span className="font-mono">{googleDrive.folderName}</span>{' '}
                      folder).
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-label text-label-sm ${
                      googleDrive.isConnected
                        ? 'bg-success-container text-success'
                        : googleDrive.status === 'expired' || googleDrive.status === 'revoked'
                        ? 'bg-warning-container text-warning'
                        : googleDrive.status === 'error'
                        ? 'bg-error-container text-error'
                        : 'bg-surface-container text-on-surface-variant'
                    }`}
                  >
                    {googleDrive.isConnected
                      ? 'Connected'
                      : googleDrive.status === 'connecting'
                      ? 'Connecting...'
                      : googleDrive.status === 'expired'
                      ? 'Session Expired'
                      : googleDrive.status === 'revoked'
                      ? 'Permission Revoked'
                      : googleDrive.status === 'not_configured'
                      ? 'Client ID Missing'
                      : 'Not Connected'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-mono-sm">
                  <div className="bg-surface-container-lowest border border-outline-variant/60 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="text-on-surface-variant">Scope</span>
                    <span className="text-on-surface font-semibold">drive.file</span>
                  </div>
                  <div className="bg-surface-container-lowest border border-outline-variant/60 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="text-on-surface-variant">Token Storage</span>
                    <span className="text-on-surface font-semibold">Memory Only</span>
                  </div>
                </div>

                {!googleDrive.isConfigured && (
                  <p className="text-body-sm text-warning bg-warning-container/60 border border-warning/35 rounded p-2.5">
                    Configure <span className="font-mono">VITE_GOOGLE_CLIENT_ID</span> in your
                    environment variables and add your site origin under Authorized JavaScript
                    Origins in Google Cloud Console.
                  </p>
                )}

                {googleDrive.error && (
                  <p
                    role="alert"
                    className="text-body-sm text-error bg-error-container/45 border border-error/30 rounded p-2.5"
                  >
                    {googleDrive.error}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {googleDrive.isConnected ? (
                    <Button
                      variant="secondary"
                      icon="link_off"
                      onClick={() => void googleDrive.disconnectDrive()}
                    >
                      Disconnect Google Drive
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      icon="add_to_drive"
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

              <label className="flex items-center justify-between gap-4 p-3 rounded border border-outline-variant cursor-pointer">
                <div>
                  <div className="font-title text-title-sm text-primary">
                    Auto-save Workspace State
                  </div>
                  <div className="text-body-sm text-on-surface-variant">
                    Persist annotations, cards, and connectors via local repository.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoSave}
                  onChange={(e) => onUpdateSettings({ autoSave: e.target.checked })}
                  className="w-4 h-4 accent-primary cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-4 p-3 rounded border border-outline-variant cursor-pointer">
                <div>
                  <div className="font-title text-title-sm text-primary">
                    Canvas Alignment Dot Grid
                  </div>
                  <div className="text-body-sm text-on-surface-variant">
                    Display 20px dot grid behind the infinite research canvas.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.showGridDots}
                  onChange={(e) => onUpdateSettings({ showGridDots: e.target.checked })}
                  className="w-4 h-4 accent-primary cursor-pointer shrink-0"
                />
              </label>

              <div className="p-3 rounded border border-outline-variant flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-title text-title-sm text-primary">
                    Default Highlighter Tint
                  </div>
                  <div className="text-body-sm text-on-surface-variant">
                    Initial tint used by the PDF Highlighter tool.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {(['amber', 'blue', 'emerald', 'rose'] as AnnotationColor[]).map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => onUpdateSettings({ defaultHighlightColor: color })}
                      className={`px-2.5 py-1 rounded font-label text-label-sm capitalize border cursor-pointer ${
                        settings.defaultHighlightColor === color
                          ? 'border-accent-blue bg-accent-blue-soft text-accent-blue'
                          : 'border-outline-variant text-on-surface-variant'
                      }`}
                    >
                      {color}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded border border-outline-variant flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-title text-title-sm text-primary">
                    Installable Web App (PWA) &amp; Local Database
                  </div>
                  <div className="text-body-sm text-on-surface-variant">
                    Workspace data is persisted locally in Dexie IndexedDB for offline reading and
                    fast startup. Install Lawyer Text for full-screen standalone access.
                  </div>
                </div>
                <PWAInstallButton variant="settings" />
              </div>

              <SupabaseConnectionDiagnosticCard />

              <div className="hidden border-t border-outline-variant pt-4 flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-title text-title-sm text-error">Reset Local Workspace</div>
                  <div className="text-body-sm text-on-surface-variant">
                    Clear your current local workspace view back to an empty state (preserves cloud files).
                  </div>
                </div>
                {confirmReset ? (
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" onClick={() => setConfirmReset(false)}>
                      Cancel
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() => {
                        onResetWorkspace();
                        setConfirmReset(false);
                        onClose();
                      }}
                    >
                      Confirm Reset
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="px-3 py-1.5 rounded border border-error text-error font-label text-label-sm hover:bg-error-container/40 cursor-pointer"
                  >
                    Reset Workspace
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
