import React, { useEffect, useRef, useState } from 'react';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { UseFirebaseStatusState } from '../../hooks/useFirebaseStatus';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { PWAInstallButton } from '../pwa/PWAInstallButton';

interface TopToolbarProps {
  matterTitle: string;
  onUpdateTitle: (newTitle: string) => void;
  saveStatus: 'saved' | 'saving';
  firebaseStatus: UseFirebaseStatusState;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenDriveFiles: () => void;
  onOpenShare: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  matterTitle,
  onUpdateTitle,
  saveStatus,
  firebaseStatus,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenDriveFiles,
  onOpenShare,
  onOpenExport,
  onOpenSettings,
}) => {
  const googleDrive = useGoogleDrive();
  const headerRef = useRef<HTMLElement | null>(null);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(matterTitle);
  const [showConnPopover, setShowConnPopover] = useState(false);
  const [showDrivePopover, setShowDrivePopover] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);

  useEffect(() => {
    if (!showConnPopover && !showDrivePopover && !showAccountMenu) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setShowConnPopover(false);
        setShowDrivePopover(false);
        setShowAccountMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowConnPopover(false);
        setShowDrivePopover(false);
        setShowAccountMenu(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showConnPopover, showDrivePopover, showAccountMenu]);

  const userInitials = (() => {
    const source =
      firebaseStatus.user?.displayName?.trim() ||
      firebaseStatus.user?.email?.trim() ||
      'LT';
    const parts = source.split(/[\s@._-]+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return source.slice(0, 2).toUpperCase();
  })();

  const commitTitle = () => {
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== matterTitle) {
      onUpdateTitle(trimmed);
    } else {
      setDraftTitle(matterTitle);
    }
    setIsEditingTitle(false);
  };

  const connToneClass =
    firebaseStatus.status === 'connected'
      ? 'bg-success-container text-success'
      : firebaseStatus.status === 'connection_failed'
      ? 'bg-error-container text-error'
      : firebaseStatus.status === 'configuration_missing'
      ? 'bg-warning-container text-warning'
      : 'bg-surface-container text-on-surface-variant';

  const connIcon =
    firebaseStatus.status === 'connected'
      ? 'cloud_done'
      : firebaseStatus.status === 'connection_failed'
      ? 'error'
      : firebaseStatus.status === 'configuration_missing'
      ? 'cloud_off'
      : 'sync';

  const driveToneClass =
    googleDrive.status === 'connected'
      ? 'bg-success-container text-success'
      : googleDrive.status === 'expired' || googleDrive.status === 'revoked'
      ? 'bg-warning-container text-warning'
      : googleDrive.status === 'error'
      ? 'bg-error-container text-error'
      : googleDrive.status === 'connecting'
      ? 'bg-accent-blue-soft text-accent-blue'
      : 'bg-surface-container text-on-surface-variant hover:text-primary';

  const driveIcon =
    googleDrive.status === 'connected'
      ? 'add_to_drive'
      : googleDrive.status === 'connecting'
      ? 'sync'
      : googleDrive.status === 'expired' || googleDrive.status === 'revoked'
      ? 'warning'
      : googleDrive.status === 'error'
      ? 'cloud_off'
      : 'add_to_drive';

  const driveLabel =
    googleDrive.status === 'connected'
      ? 'Drive Connected'
      : googleDrive.status === 'connecting'
      ? 'Connecting...'
      : googleDrive.status === 'expired'
      ? 'Drive Expired'
      : googleDrive.status === 'revoked'
      ? 'Drive Reconnect'
      : googleDrive.status === 'not_configured'
      ? 'Drive Setup'
      : 'Connect Drive';

  return (
    <header
      ref={headerRef}
      className="bg-surface-container-lowest border-b border-outline-variant px-gutter-sm sm:px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm sm:gap-gutter-md z-20 shrink-0"
    >
      {/* Left: Brand + Matter Name + Save Status */}
      <div className="flex items-center gap-gutter-sm sm:gap-gutter-md min-w-0 flex-1">
        <a
          href="#workspace"
          onClick={(e) => e.preventDefault()}
          className="inline-flex items-center gap-gutter-sm px-1.5 sm:px-gutter-sm py-gutter-xs rounded hover:bg-surface-container-low transition-colors duration-100 shrink-0"
          aria-label="Lawyer Text Workspace"
        >
          <div className="w-8 h-8 rounded bg-primary text-on-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              balance
            </span>
          </div>
          <div className="hidden xl:flex flex-col">
            <span className="font-headline text-title-md text-primary leading-none whitespace-nowrap">
              Lawyer Text
            </span>
          </div>
        </a>

        <div className="h-5 w-px bg-outline-variant shrink-0" />

        <div className="flex items-center gap-gutter-sm min-w-0 flex-1">
          {isEditingTitle ? (
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
                if (e.key === 'Escape') {
                  setDraftTitle(matterTitle);
                  setIsEditingTitle(false);
                }
              }}
              autoFocus
              className="font-title text-title-sm sm:text-title-md text-on-surface bg-surface-container-low border border-accent-blue rounded px-2 py-0.5 w-full max-w-xl focus:outline-none"
            />
          ) : (
            <h1
              onClick={() => {
                setDraftTitle(matterTitle);
                setIsEditingTitle(true);
              }}
              title="Click to rename matter"
              className="font-title text-title-sm sm:text-title-md text-on-surface truncate cursor-text hover:text-primary transition-colors"
            >
              {matterTitle}
            </h1>
          )}

          <span
            className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-success-container text-success shrink-0"
            title={saveStatus === 'saving' ? 'Saving changes' : 'All changes saved'}
          >
            <span
              className="material-symbols-outlined text-[14px]"
              style={{ fontVariationSettings: "'FILL' 1" }}
              aria-hidden="true"
            >
              {saveStatus === 'saving' ? 'sync' : 'check_circle'}
            </span>
            <span className="hidden sm:inline font-label text-label-sm whitespace-nowrap">
              {saveStatus === 'saving' ? 'Saving...' : 'Saved'}
            </span>
          </span>

          {/* Non-intrusive Firebase Connection Status */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowDrivePopover(false);
                setShowAccountMenu(false);
                setShowConnPopover((prev) => !prev);
              }}
              aria-expanded={showConnPopover}
              aria-label={`Firebase status: ${firebaseStatus.label}`}
              title={firebaseStatus.result?.message ?? firebaseStatus.label}
              className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full cursor-pointer transition-opacity hover:opacity-90 ${connToneClass}`}
            >
              <span
                className="material-symbols-outlined text-[14px]"
                style={{ fontVariationSettings: "'FILL' 1" }}
                aria-hidden="true"
              >
                {connIcon}
              </span>
              <span className="font-label text-label-sm whitespace-nowrap">
                {firebaseStatus.label}
              </span>
            </button>

            {showConnPopover && (
              <div className="absolute right-0 sm:left-0 sm:right-auto top-full mt-2 w-80 max-w-[calc(100vw-2rem)] bg-surface-container-lowest border border-outline-variant rounded-lg shadow-xl p-4 z-40 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 border-b border-surface-container pb-2">
                  <span className="font-title text-title-sm text-primary">
                    Firebase Backend
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowConnPopover(false)}
                    aria-label="Close Firebase status"
                    className="text-on-surface-variant hover:text-primary cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">close</span>
                  </button>
                </div>

                <div className="flex flex-col gap-1.5 font-mono text-mono-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-on-surface-variant">Firestore</span>
                    <span className="font-semibold text-on-surface">
                      {firebaseStatus.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-on-surface-variant">Auth Account</span>
                    <span className="text-on-surface truncate max-w-[160px]">
                      {firebaseStatus.user
                        ? firebaseStatus.user.email ?? 'Signed in'
                        : 'Not signed in'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-on-surface-variant">SDK Initialized</span>
                    <span className="text-on-surface">
                      {firebaseStatus.result?.clientInitialized ? 'Yes' : 'No'}
                    </span>
                  </div>
                </div>

                {firebaseStatus.result?.message && (
                  <p className="text-body-sm text-on-surface bg-surface-container-low border border-outline-variant/70 rounded p-2.5">
                    {firebaseStatus.result.message}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowConnPopover(false);
                      onOpenSettings();
                    }}
                    className="font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
                  >
                    {firebaseStatus.user ? 'Account & Settings' : 'Sign In / Settings'}
                  </button>
                  <button
                    type="button"
                    disabled={firebaseStatus.status === 'checking'}
                    onClick={() => firebaseStatus.retest()}
                    className="px-3 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer disabled:opacity-50"
                  >
                    {firebaseStatus.status === 'checking' ? 'Testing...' : 'Re-test'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Google Drive Cloud PDF Sync Status & Connect/Disconnect Popover */}
          <div className="relative shrink-0 flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setShowConnPopover(false);
                setShowAccountMenu(false);
                setShowDrivePopover((prev) => !prev);
              }}
              aria-expanded={showDrivePopover}
              aria-label={`Google Drive status: ${driveLabel}`}
              title={
                googleDrive.isConnected
                  ? `Google Drive Connected (${googleDrive.folderName} folder)`
                  : 'Connect Google Drive to sync PDFs across devices'
              }
              className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full cursor-pointer transition-opacity hover:opacity-90 ${driveToneClass}`}
            >
              <span
                className={`material-symbols-outlined text-[14px] ${
                  googleDrive.status === 'connecting' ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              >
                {driveIcon}
              </span>
              <span className="hidden md:inline font-label text-label-sm whitespace-nowrap">
                {driveLabel}
              </span>
            </button>

            {googleDrive.isConnected && (
              <button
                type="button"
                onClick={() => {
                  setShowDrivePopover(false);
                  onOpenDriveFiles();
                }}
                title="Browse, open, upload, or manage your Google Drive PDFs"
                className="inline-flex items-center gap-1 px-2 py-gutter-xs rounded-full border border-outline-variant bg-surface-container-low text-primary hover:border-primary font-label text-label-sm cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                  folder_open
                </span>
                <span className="hidden lg:inline">
                  Drive Files
                  {googleDrive.driveFiles.length > 0 ? ` (${googleDrive.driveFiles.length})` : ''}
                </span>
              </button>
            )}

            {showDrivePopover && (
              <div className="absolute right-0 sm:left-0 sm:right-auto top-full mt-2 w-80 max-w-[calc(100vw-2rem)] bg-surface-container-lowest border border-outline-variant rounded-lg shadow-xl p-4 z-40 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 border-b border-surface-container pb-2">
                  <span className="font-title text-title-sm text-primary">
                    Google Drive PDF Sync
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowDrivePopover(false)}
                    aria-label="Close Google Drive panel"
                    className="text-on-surface-variant hover:text-primary cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">close</span>
                  </button>
                </div>

                <div className="flex flex-col gap-1.5 font-mono text-mono-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-on-surface-variant">Connection</span>
                    <span className="font-semibold text-on-surface">{driveLabel}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-on-surface-variant">Drive Folder</span>
                    <span className="text-on-surface">{googleDrive.folderName}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-on-surface-variant">Scope</span>
                    <span className="text-on-surface">drive.file (app files only)</span>
                  </div>
                  {googleDrive.isConnected && (
                    <div className="flex items-center justify-between">
                      <span className="text-on-surface-variant">App PDFs in Drive</span>
                      <span className="text-on-surface tabular-nums">
                        {googleDrive.driveFilesLoading
                          ? 'Loading...'
                          : googleDrive.driveFiles.length}
                      </span>
                    </div>
                  )}
                </div>

                {!googleDrive.isConfigured && (
                  <p className="text-body-sm text-warning bg-warning-container/60 border border-warning/35 rounded p-2.5">
                    Set <span className="font-mono">VITE_GOOGLE_CLIENT_ID</span> in your environment
                    to authorize Google Drive. Local IndexedDB PDFs continue working offline.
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

                <p className="text-body-sm text-on-surface-variant">
                  Separate from Firebase sign-in. Access tokens stay in browser memory only and are
                  never stored in Firestore or localStorage.
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDrivePopover(false);
                      onOpenDriveFiles();
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-accent-blue-soft text-accent-blue hover:bg-accent-blue hover:text-on-primary font-label text-label-sm cursor-pointer transition-colors"
                  >
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                      folder_open
                    </span>
                    <span>Browse Drive Files</span>
                  </button>

                  {googleDrive.isConnected ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await googleDrive.disconnectDrive();
                      }}
                      className="px-3 py-1.5 rounded border border-outline-variant bg-surface-container-low text-on-surface hover:text-error hover:border-error/40 font-label text-label-sm cursor-pointer"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={googleDrive.status === 'connecting' || !googleDrive.isConfigured}
                      onClick={async () => {
                        await googleDrive.connectDrive({ prompt: 'consent' });
                      }}
                      className="px-3 py-1.5 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer disabled:opacity-50"
                    >
                      {googleDrive.status === 'connecting'
                        ? 'Connecting...'
                        : googleDrive.status === 'expired' || googleDrive.status === 'revoked'
                        ? 'Reconnect Drive'
                        : 'Connect Drive'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Center/Right: Undo/Redo, Share, Export, Settings */}
      <div className="flex items-center gap-1.5 sm:gap-gutter-sm shrink-0">
        <div className="hidden md:flex items-center gap-gutter-xs bg-surface-container-low p-gutter-xs rounded border border-outline-variant">
          <IconButton
            icon="undo"
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            disabled={!canUndo}
            onClick={onUndo}
          />
          <IconButton
            icon="redo"
            aria-label="Redo"
            title="Redo (Ctrl+Y)"
            disabled={!canRedo}
            onClick={onRedo}
          />
        </div>

        <Button
          variant="secondary"
          icon="share"
          compactOnMobile
          onClick={onOpenShare}
          aria-label="Share workspace"
        >
          Share
        </Button>

        <Button
          variant="primary"
          icon="ios_share"
          compactOnMobile
          onClick={onOpenExport}
          aria-label="Export brief"
        >
          Export
        </Button>

        <PWAInstallButton variant="toolbar" />

        <IconButton
          icon="settings"
          bordered
          aria-label="Workspace settings"
          title="Workspace settings"
          onClick={onOpenSettings}
          className="rounded"
        />

        {firebaseStatus.user && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowConnPopover(false);
                setShowDrivePopover(false);
                setShowAccountMenu((prev) => !prev);
              }}
              aria-expanded={showAccountMenu}
              aria-label="Counsel account menu"
              title={firebaseStatus.user.displayName || firebaseStatus.user.email || 'Account'}
              className="w-8 h-8 rounded bg-primary text-on-primary font-label text-label-sm flex items-center justify-center overflow-hidden border border-primary-container hover:bg-primary-container transition-colors cursor-pointer shrink-0"
            >
              {firebaseStatus.user.photoURL?.startsWith('https://') ? (
                <img
                  src={firebaseStatus.user.photoURL}
                  alt={firebaseStatus.user.displayName || 'Account avatar'}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{userInitials}</span>
              )}
            </button>

            {showAccountMenu && (
              <div className="absolute right-0 top-full mt-2 w-64 bg-surface-container-lowest border border-outline-variant rounded-lg shadow-xl p-3 z-40 flex flex-col gap-2">
                <div className="pb-2 border-b border-surface-container flex flex-col">
                  <span className="font-title text-title-sm text-primary truncate">
                    {firebaseStatus.user.displayName || 'Counsel'}
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant truncate">
                    {firebaseStatus.user.email}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowAccountMenu(false);
                    onOpenSettings();
                  }}
                  className="w-full px-2.5 py-1.5 rounded text-left font-label text-label-md text-on-surface hover:bg-surface-container-low inline-flex items-center gap-2 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px] text-on-surface-variant">
                    manage_accounts
                  </span>
                  <span>Account &amp; Settings</span>
                </button>

                <button
                  type="button"
                  disabled={firebaseStatus.authBusy}
                  onClick={async () => {
                    setShowAccountMenu(false);
                    await firebaseStatus.handleSignOut();
                  }}
                  className="w-full px-2.5 py-1.5 rounded text-left font-label text-label-md text-error hover:bg-error-container/40 inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[16px]">logout</span>
                  <span>{firebaseStatus.authBusy ? 'Signing out...' : 'Sign Out'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
};
