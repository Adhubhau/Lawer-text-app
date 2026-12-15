import { useEffect, useState } from 'react';
import {
  getLawyerTextDb,
  getSyncOutboxSummary,
  isIndexedDbAvailable,
  subscribeSyncOutboxChanges,
  SyncOutboxSummary,
} from '../services/db';

export interface OnlineStatusState {
  isOnline: boolean;
  localDatabaseAvailable: boolean;
  outboxSummary: SyncOutboxSummary;
}

const EMPTY_SUMMARY: SyncOutboxSummary = {
  localOnlyCount: 0,
  pendingSyncCount: 0,
  failedCount: 0,
  syncedCount: 0,
  totalUnsyncedCount: 0,
};

/**
 * Tracks live browser connectivity and Dexie v4 `syncOutbox` status for the active user.
 * Truthfully distinguishes internet availability, local IndexedDB readiness, pending
 * cloud sync operations, failed sync retries, and local-only items.
 */
export function useOnlineStatus(userId: string | null): OnlineStatusState {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [localDatabaseAvailable] = useState<boolean>(() => isIndexedDbAvailable());
  const [outboxSummary, setOutboxSummary] = useState<SyncOutboxSummary>(EMPTY_SUMMARY);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!userId || !localDatabaseAvailable) {
      setOutboxSummary(EMPTY_SUMMARY);
      return;
    }

    let active = true;
    const refresh = () => {
      getSyncOutboxSummary(getLawyerTextDb(), userId)
        .then((summary) => {
          if (active) setOutboxSummary(summary);
        })
        .catch(() => {
          if (active) setOutboxSummary(EMPTY_SUMMARY);
        });
    };

    refresh();
    const unsubscribe = subscribeSyncOutboxChanges((changedOwnerId) => {
      if (changedOwnerId === userId) {
        refresh();
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [userId, localDatabaseAvailable, isOnline]);

  return {
    isOnline,
    localDatabaseAvailable,
    outboxSummary,
  };
}
