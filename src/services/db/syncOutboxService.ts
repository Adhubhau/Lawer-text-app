import {
  DbSyncOutboxRecord,
  LawyerTextDatabase,
  SyncEntityType,
  SyncOperationType,
  SyncStatus,
} from './lawyerTextDb';

export interface EnqueueSyncParams {
  ownerId: string;
  projectId?: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  status?: SyncStatus;
  payloadSummary?: string;
}

export interface SyncOutboxSummary {
  localOnlyCount: number;
  pendingSyncCount: number;
  failedCount: number;
  syncedCount: number;
  totalUnsyncedCount: number;
}

type OutboxListener = (ownerId: string) => void;
const outboxListeners = new Set<OutboxListener>();

export function subscribeSyncOutboxChanges(listener: OutboxListener): () => void {
  outboxListeners.add(listener);
  return () => {
    outboxListeners.delete(listener);
  };
}

function notifyOutboxListeners(ownerId: string): void {
  outboxListeners.forEach((listener) => {
    try {
      listener(ownerId);
    } catch {
      // Ignore listener errors
    }
  });
}

function buildDeterministicOutboxId(
  ownerId: string,
  entityType: SyncEntityType,
  entityId: string
): string {
  return `${ownerId}::${entityType}::${entityId}`;
}

/**
 * Enqueues or deduplicates an entity mutation in `syncOutbox`.
 * Deduplicates by `(ownerId, entityType, entityId)` so rapid edits collapse cleanly
 * into a single deterministic outbox record without creating duplicate rows.
 */
export async function enqueueSyncOperation(
  db: LawyerTextDatabase,
  params: EnqueueSyncParams
): Promise<DbSyncOutboxRecord> {
  const now = new Date().toISOString();
  const id = buildDeterministicOutboxId(params.ownerId, params.entityType, params.entityId);
  const nextStatus: SyncStatus = params.status ?? 'pending_sync';

  const existing = await db.syncOutbox.get(id);
  const record: DbSyncOutboxRecord = existing
    ? {
        ...existing,
        projectId: params.projectId ?? existing.projectId,
        operation: params.operation,
        status: nextStatus,
        payloadSummary: params.payloadSummary ?? existing.payloadSummary,
        lastError: nextStatus === 'sync_failed' ? existing.lastError : undefined,
        nextRetryAt: nextStatus === 'sync_failed' ? existing.nextRetryAt : undefined,
        updatedAt: now,
      }
    : {
        id,
        ownerId: params.ownerId,
        projectId: params.projectId,
        entityType: params.entityType,
        entityId: params.entityId,
        operation: params.operation,
        status: nextStatus,
        retryCount: 0,
        payloadSummary: params.payloadSummary,
        createdAt: now,
        updatedAt: now,
      };

  await db.syncOutbox.put(record);
  notifyOutboxListeners(params.ownerId);
  return record;
}

export async function queryPendingSyncOperations(
  db: LawyerTextDatabase,
  ownerId: string
): Promise<DbSyncOutboxRecord[]> {
  if (!ownerId) return [];
  const all = await db.syncOutbox.where('ownerId').equals(ownerId).toArray();
  return all
    .filter((item) => item.status === 'pending_sync' || item.status === 'sync_failed')
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
}

export async function markSyncOperationsSynced(
  db: LawyerTextDatabase,
  ownerId: string,
  entityIds?: string[]
): Promise<number> {
  if (!ownerId) return 0;
  const now = new Date().toISOString();
  const entries = await db.syncOutbox.where('ownerId').equals(ownerId).toArray();
  const targets = entries.filter((entry) => {
    if (entry.status === 'local_only') return false;
    if (entityIds && entityIds.length > 0) {
      return entityIds.includes(entry.id) || entityIds.includes(entry.entityId);
    }
    return entry.status === 'pending_sync' || entry.status === 'sync_failed';
  });

  if (targets.length === 0) return 0;

  await db.syncOutbox.bulkPut(
    targets.map((entry) => ({
      ...entry,
      status: 'synced' as const,
      lastError: undefined,
      nextRetryAt: undefined,
      updatedAt: now,
    }))
  );
  notifyOutboxListeners(ownerId);
  return targets.length;
}

export async function markSyncOperationFailed(
  db: LawyerTextDatabase,
  ownerId: string,
  outboxId: string,
  errorMessage: string
): Promise<DbSyncOutboxRecord | null> {
  const existing = await db.syncOutbox.get(outboxId);
  if (!existing || existing.ownerId !== ownerId) return null;

  const nowMs = Date.now();
  const retryCount = (existing.retryCount ?? 0) + 1;
  const backoffMs = Math.min(30 * 60_000, Math.pow(2, Math.min(retryCount, 8)) * 1000);

  const updated: DbSyncOutboxRecord = {
    ...existing,
    status: 'sync_failed',
    retryCount,
    lastError: errorMessage.slice(0, 500),
    nextRetryAt: new Date(nowMs + backoffMs).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  };

  await db.syncOutbox.put(updated);
  notifyOutboxListeners(ownerId);
  return updated;
}

export async function markPendingOutboxFailed(
  db: LawyerTextDatabase,
  ownerId: string,
  errorMessage: string
): Promise<number> {
  if (!ownerId) return 0;
  const pending = await queryPendingSyncOperations(db, ownerId);
  if (pending.length === 0) return 0;

  const nowMs = Date.now();
  const updates = pending.map((entry) => {
    const retryCount = (entry.retryCount ?? 0) + 1;
    const backoffMs = Math.min(30 * 60_000, Math.pow(2, Math.min(retryCount, 8)) * 1000);
    return {
      ...entry,
      status: 'sync_failed' as const,
      retryCount,
      lastError: errorMessage.slice(0, 500),
      nextRetryAt: new Date(nowMs + backoffMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    };
  });

  await db.syncOutbox.bulkPut(updates);
  notifyOutboxListeners(ownerId);
  return updates.length;
}

export async function getSyncOutboxSummary(
  db: LawyerTextDatabase,
  ownerId: string
): Promise<SyncOutboxSummary> {
  if (!ownerId) {
    return {
      localOnlyCount: 0,
      pendingSyncCount: 0,
      failedCount: 0,
      syncedCount: 0,
      totalUnsyncedCount: 0,
    };
  }

  const all = await db.syncOutbox.where('ownerId').equals(ownerId).toArray();
  let localOnlyCount = 0;
  let pendingSyncCount = 0;
  let failedCount = 0;
  let syncedCount = 0;

  for (const item of all) {
    if (item.status === 'local_only') localOnlyCount++;
    else if (item.status === 'pending_sync') pendingSyncCount++;
    else if (item.status === 'sync_failed') failedCount++;
    else if (item.status === 'synced') syncedCount++;
  }

  return {
    localOnlyCount,
    pendingSyncCount,
    failedCount,
    syncedCount,
    totalUnsyncedCount: pendingSyncCount + failedCount,
  };
}
