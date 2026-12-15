import React from 'react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

interface OfflineIndicatorProps {
  userId: string | null;
  cloudBackendConfigured: boolean;
  migrationError?: string | null;
  retryingMigration?: boolean;
  onRetryMigration?: () => void;
}

/**
 * Truthful, non-intrusive connectivity and local-sync status bar.
 * Clearly distinguishes:
 *  - Internet offline vs online
 *  - Local Dexie/IndexedDB availability on this device
 *  - Pending cloud sync operations vs failed retries vs local-only items
 *  - Non-destructive migration retry notice (only shown if migration failed)
 */
export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  userId,
  cloudBackendConfigured,
  migrationError,
  retryingMigration = false,
  onRetryMigration,
}) => {
  const { isOnline, localDatabaseAvailable, outboxSummary } = useOnlineStatus(userId);

  const showOfflineBanner = !isOnline;
  const showFailedSyncBanner = isOnline && outboxSummary.failedCount > 0;
  const showPendingSyncBanner =
    isOnline && outboxSummary.failedCount === 0 && outboxSummary.pendingSyncCount > 0;
  const showMigrationBanner = Boolean(migrationError);

  if (
    !showOfflineBanner &&
    !showFailedSyncBanner &&
    !showPendingSyncBanner &&
    !showMigrationBanner
  ) {
    return null;
  }

  return (
    <div className="shrink-0 flex flex-col">
      {showOfflineBanner && (
        <div
          role="status"
          className="bg-warning-container/75 border-b border-warning/35 px-gutter-md py-1.5 flex flex-wrap items-center justify-between gap-2 text-body-sm text-on-surface"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="material-symbols-outlined text-[16px] text-warning shrink-0"
              aria-hidden="true"
            >
              wifi_off
            </span>
            <span>
              <strong>Offline mode.</strong>{' '}
              {localDatabaseAvailable
                ? 'Local database is active — cached PDFs, annotations, and canvas notes remain editable on this device.'
                : 'Internet is unavailable and browser local storage is restricted.'}
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-mono-sm text-on-surface-variant shrink-0">
            {outboxSummary.totalUnsyncedCount > 0 ? (
              <span>
                {outboxSummary.totalUnsyncedCount} pending sync{' '}
                {outboxSummary.totalUnsyncedCount === 1 ? 'change' : 'changes'}
              </span>
            ) : (
              <span>
                {cloudBackendConfigured
                  ? 'Cloud sync paused until online'
                  : 'Local-only storage active'}
              </span>
            )}
          </div>
        </div>
      )}

      {showFailedSyncBanner && (
        <div
          role="alert"
          className="bg-error-container/55 border-b border-error/30 px-gutter-md py-1.5 flex flex-wrap items-center justify-between gap-2 text-body-sm text-error"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[16px] shrink-0" aria-hidden="true">
              sync_problem
            </span>
            <span>
              <strong>Cloud sync incomplete ({outboxSummary.failedCount}).</strong> Your changes are
              safely saved locally on this device and queued in the local sync outbox.
            </span>
          </div>
          <span className="font-mono text-mono-sm shrink-0">
            Local data safe · Retry queued
          </span>
        </div>
      )}

      {showPendingSyncBanner && (
        <div
          role="status"
          className="bg-accent-blue-soft/65 border-b border-accent-blue/25 px-gutter-md py-1 flex flex-wrap items-center justify-between gap-2 text-body-sm text-primary"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="material-symbols-outlined text-[15px] text-accent-blue shrink-0"
              aria-hidden="true"
            >
              cloud_queue
            </span>
            <span>
              Saved locally ({outboxSummary.pendingSyncCount}{' '}
              {outboxSummary.pendingSyncCount === 1 ? 'item' : 'items'} queued for cloud sync).
            </span>
          </div>
          {!cloudBackendConfigured && (
            <span className="font-mono text-mono-sm text-on-surface-variant shrink-0">
              Cloud sync unavailable (local-only mode)
            </span>
          )}
        </div>
      )}

      {showMigrationBanner && (
        <div
          role="alert"
          className="bg-warning-container/80 border-b border-warning/40 px-gutter-md py-1.5 flex flex-wrap items-center justify-between gap-2 text-body-sm text-on-surface"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className="material-symbols-outlined text-[16px] text-warning shrink-0"
              aria-hidden="true"
            >
              database
            </span>
            <span>
              <strong>Local database upgrade paused:</strong> {migrationError} Your previous local
              data has not been deleted.
            </span>
          </div>
          {onRetryMigration && (
            <button
              type="button"
              disabled={retryingMigration}
              onClick={onRetryMigration}
              className="px-2.5 py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:bg-primary-container cursor-pointer shrink-0 disabled:opacity-50"
            >
              {retryingMigration ? 'Retrying...' : 'Retry Upgrade'}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
