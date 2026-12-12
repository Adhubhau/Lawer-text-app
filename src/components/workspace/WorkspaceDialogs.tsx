import React, { useMemo, useState } from 'react';
import { UseFirebaseStatusState } from '../../hooks/useFirebaseStatus';
import { uploadPrivatePdf } from '../../services/firebase/storageService';
import {
  AnnotationColor,
  LegalDocument,
  MatterWorkspace,
  WorkspaceSettings,
} from '../../types/workspace';
import { Button } from '../ui/Button';

export type ActiveDialog = 'add_doc' | 'share' | 'export' | 'settings' | 'remove_doc' | null;

interface WorkspaceDialogsProps {
  activeDialog: ActiveDialog;
  onClose: () => void;
  matter: MatterWorkspace;
  settings: WorkspaceSettings;
  firebaseStatus: UseFirebaseStatusState;
  pendingRemoveDoc: LegalDocument | null;
  onAddDocument: (doc: LegalDocument) => void;
  onCloseDocumentTab: (docId: string) => void;
  onDeleteDocumentPermanently: (docId: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<WorkspaceSettings>) => void;
  onResetWorkspace: () => void;
}

function buildMarkdownBrief(matter: MatterWorkspace): string {
  const lines: string[] = [];
  lines.push(`# ${matter.title}`);
  lines.push(`${matter.court}`);
  lines.push('');
  lines.push('## Authorities Referenced');
  for (const doc of matter.documents) {
    lines.push(`- **${doc.filename}** (${doc.totalPages} pages)`);
  }
  lines.push('');
  lines.push('## Research Canvas Cards & Submissions');
  for (const card of matter.cards) {
    if (card.type === 'excerpt') {
      lines.push(`### ${card.badgeText ?? 'Excerpt'} — ${card.categoryLabel ?? ''}`);
      lines.push(`> ${card.body ?? ''}`);
      if (card.footerMeta) lines.push(`*Source: ${card.footerMeta}*`);
      lines.push('');
    } else if (card.type === 'sticky') {
      lines.push(`### Note: ${card.title ?? 'Sticky Note'}`);
      lines.push(`${card.body ?? ''}`);
      lines.push('');
    } else if (card.type === 'editable_note') {
      lines.push(`### ${card.title ?? 'Written Submissions'}`);
      for (const b of card.bullets ?? []) {
        lines.push(`- ${b}`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

export const WorkspaceDialogs: React.FC<WorkspaceDialogsProps> = ({
  activeDialog,
  onClose,
  matter,
  settings,
  firebaseStatus,
  pendingRemoveDoc,
  onAddDocument,
  onCloseDocumentTab,
  onDeleteDocumentPermanently,
  onUpdateSettings,
  onResetWorkspace,
}) => {
  const [docFilename, setDocFilename] = useState('');
  const [docCaseTitle, setDocCaseTitle] = useState('');
  const [docCitation, setDocCitation] = useState('');
  const [docCourt, setDocCourt] = useState('');
  const [docBodyText, setDocBodyText] = useState('');
  const [uploadedStoragePath, setUploadedStoragePath] = useState<string | undefined>(undefined);
  const [uploadedDownloadUrl, setUploadedDownloadUrl] = useState<string | undefined>(undefined);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);

  const [deletingDoc, setDeletingDoc] = useState(false);
  const [deleteDocError, setDeleteDocError] = useState<string | null>(null);
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false);

  const [shareRole, setShareRole] = useState<'editor' | 'annotator' | 'viewer'>('annotator');
  const [copiedShare, setCopiedShare] = useState(false);
  const [copiedExport, setCopiedExport] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  // Firebase Email/Password auth form state (in Workspace Settings)
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);

  const markdownBrief = useMemo(() => buildMarkdownBrief(matter), [matter]);

  if (!activeDialog) return null;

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

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadNotice(null);
    setUploadedStoragePath(undefined);
    setUploadedDownloadUrl(undefined);
    setDocFilename(file.name);
    if (!docCaseTitle.trim()) {
      setDocCaseTitle(file.name.replace(/\.(pdf|txt|md)$/i, '').replace(/[_-]+/g, ' '));
    }

    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      setUploadingPdf(true);
      try {
        const uploaded = await uploadPrivatePdf(matter.id, file);
        setDocFilename(uploaded.filename);
        setUploadedStoragePath(uploaded.storagePath);
        setUploadedDownloadUrl(uploaded.downloadUrl);
        setUploadNotice(`Uploaded privately to your Firebase Storage (${uploaded.filename}).`);
      } catch (err) {
        setUploadNotice(
          err instanceof Error
            ? err.message
            : 'Unable to upload PDF to Firebase Storage. You can still attach transcript text locally.'
        );
      } finally {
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

    const fallbackParagraph = uploadedStoragePath
      ? `PDF uploaded to your private cloud library (${cleanFilename}). Paste judgment text here or annotate excerpts on the research canvas.`
      : 'No paragraph text provided yet.';

    const paragraphs = (rawParas.length > 0 ? rawParas : [fallbackParagraph]).map(
      (text, idx) => ({
        id: `doc-p-${Date.now()}-${idx + 1}`,
        number: String(idx + 1),
        text,
        annotations: [],
      })
    );

    const ensuredFilename = cleanFilename.toLowerCase().endsWith('.pdf')
      ? cleanFilename
      : `${cleanFilename}.pdf`;

    const newDoc: LegalDocument = {
      id: `doc-${Date.now()}`,
      ownerId: firebaseStatus.user?.uid,
      filename: ensuredFilename,
      icon: 'picture_as_pdf',
      storagePath: uploadedStoragePath,
      downloadUrl: uploadedDownloadUrl,
      uploadedAt: new Date().toISOString(),
      totalPages: 1,
      currentPage: 1,
      strokes: [],
      pages: [
        {
          pageNumber: 1,
          courtHeader: docCourt.trim() || undefined,
          caseTitle: docCaseTitle.trim() || ensuredFilename.replace(/\.pdf$/i, ''),
          citationLine: docCitation.trim() || undefined,
          paragraphs,
        },
      ],
    };

    onAddDocument(newDoc);
    setDocFilename('');
    setDocCaseTitle('');
    setDocCitation('');
    setDocCourt('');
    setDocBodyText('');
    setUploadedStoragePath(undefined);
    setUploadedDownloadUrl(undefined);
    setUploadNotice(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-primary/35 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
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
                : activeDialog === 'remove_doc'
                ? 'delete_sweep'
                : activeDialog === 'share'
                ? 'share'
                : activeDialog === 'export'
                ? 'ios_share'
                : 'settings'}
            </span>
            <h2 className="font-headline text-headline-md text-primary">
              {activeDialog === 'add_doc' && 'Upload PDF / Add Legal Document'}
              {activeDialog === 'remove_doc' && 'Remove PDF Document'}
              {activeDialog === 'share' && 'Share Research Workspace'}
              {activeDialog === 'export' && 'Export Research Brief'}
              {activeDialog === 'settings' && 'Workspace Settings'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="w-8 h-8 rounded flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-primary cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </header>

        <div className="p-5 sm:p-6 overflow-y-auto flex-1 flex flex-col gap-5">
          {activeDialog === 'add_doc' && (
            <form onSubmit={handleSubmitNewDoc} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2 bg-surface-container-low border border-outline-variant rounded p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-body-sm text-on-surface-variant">
                    Upload a private `.pdf` to Firebase Storage (signed-in users) or import a
                    `.txt`/`.md` transcript.
                  </div>
                  <label className="px-3 py-1.5 rounded bg-surface-container-lowest border border-outline-variant font-label text-label-sm text-primary hover:bg-surface-container cursor-pointer shrink-0">
                    {uploadingPdf ? 'Uploading...' : 'Upload PDF / Text'}
                    <input
                      type="file"
                      accept=".pdf,.txt,.md,application/pdf"
                      disabled={uploadingPdf}
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
                {uploadNotice && (
                  <p className="text-body-sm text-primary font-mono">{uploadNotice}</p>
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
                <Button variant="secondary" onClick={onClose}>
                  Cancel
                </Button>
                <Button variant="primary" type="submit" disabled={uploadingPdf}>
                  {uploadingPdf ? 'Uploading PDF...' : 'Add to Reader'}
                </Button>
              </div>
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
                    {pendingRemoveDoc.storagePath
                      ? 'Stored privately in your Firebase Storage & Cloud Firestore metadata.'
                      : 'Stored in your private workspace metadata.'}
                  </div>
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

              {/* Option 1: Close PDF Tab Only */}
              <div className="p-4 rounded border border-outline-variant bg-surface-container-lowest flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-title text-title-sm text-primary">
                    Close Tab Only
                  </div>
                  <div className="text-body-sm text-on-surface-variant mt-0.5">
                    Removes this PDF from your open reader tabs without deleting the original cloud file.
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

              {/* Option 2: Permanently Delete User's Document */}
              <div className="p-4 rounded border border-error/35 bg-error-container/20 flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-title text-title-sm text-error">
                      Delete Document Permanently
                    </div>
                    <div className="text-body-sm text-on-surface-variant mt-0.5">
                      Permanently deletes your PDF from Firebase Storage and removes its Firestore metadata. This action cannot be undone.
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
                  <div className="pt-2 border-t border-error/25 flex flex-wrap items-center justify-between gap-2">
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
                            await onDeleteDocumentPermanently(pendingRemoveDoc.id);
                            setConfirmPermanentDelete(false);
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
                )}
              </div>

              <div className="flex justify-end pt-1">
                <Button
                  variant="ghost"
                  disabled={deletingDoc}
                  onClick={() => {
                    setDeleteDocError(null);
                    setConfirmPermanentDelete(false);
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
                  {matter.documents.length} Authorities · {matter.cards.length} Canvas Cards ·{' '}
                  {matter.links.length} Citation Links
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
                      setTimeout(() => setCopiedShare(false), 2000);
                    }}
                  >
                    {copiedShare ? 'Copied' : 'Copy Link'}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {activeDialog === 'export' && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-body text-body-sm text-on-surface-variant">
                  Compiled from {matter.cards.length} canvas cards and {matter.documents.length}{' '}
                  PDF authorities.
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      navigator.clipboard?.writeText(markdownBrief);
                      setCopiedExport(true);
                      setTimeout(() => setCopiedExport(false), 2000);
                    }}
                  >
                    {copiedExport ? 'Copied' : 'Copy Markdown'}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      handleDownloadFile(
                        JSON.stringify(matter, null, 2),
                        `${matter.id}.json`,
                        'application/json'
                      )
                    }
                  >
                    JSON
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() =>
                      handleDownloadFile(
                        markdownBrief,
                        `${matter.id}-brief.md`,
                        'text/markdown'
                      )
                    }
                  >
                    Download Brief (.md)
                  </Button>
                </div>
              </div>

              <pre className="p-4 rounded border border-outline-variant bg-surface-container-low font-mono text-mono-sm text-on-surface whitespace-pre-wrap max-h-80 overflow-y-auto">
                {markdownBrief}
              </pre>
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
                      Read-only Cloud Firestore, Auth, and Storage verification.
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
