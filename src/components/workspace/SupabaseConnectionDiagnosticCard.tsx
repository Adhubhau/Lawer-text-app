import React, { useState } from 'react';
import {
  type SupabaseConnectionState,
  verifySupabaseConnection,
} from '../../lib/supabaseConnection';
import { Button } from '../ui/Button';

const ALLOWED_DIAGNOSTIC_STATES: ReadonlySet<SupabaseConnectionState> = new Set([
  'configuration_missing',
  'client_initialized',
  'server_connection_verified',
  'connection_failed',
]);

function toSafeDiagnosticState(raw: unknown): SupabaseConnectionState {
  if (typeof raw === 'string' && ALLOWED_DIAGNOSTIC_STATES.has(raw as SupabaseConnectionState)) {
    return raw as SupabaseConnectionState;
  }
  return 'connection_failed';
}

function getStatusToneClass(state: SupabaseConnectionState): string {
  switch (state) {
    case 'server_connection_verified':
      return 'text-success';
    case 'client_initialized':
      return 'text-accent-blue';
    case 'configuration_missing':
      return 'text-warning';
    case 'connection_failed':
      return 'text-error';
  }
}

/**
 * Safe, read-only Supabase connection diagnostic rendered inside Workspace Settings.
 * Displays only the 4 allowed diagnostic status tokens and never displays or logs
 * URLs, keys, credentials, or environment variable names.
 */
export const SupabaseConnectionDiagnosticCard: React.FC = () => {
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<SupabaseConnectionState | null>(null);

  const handleCheckConnection = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const result = await verifySupabaseConnection();
      setStatus(toSafeDiagnosticState(result?.state));
    } catch {
      setStatus('connection_failed');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="p-3 rounded border border-outline-variant flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="font-title text-title-sm text-primary">
          Supabase Connection Diagnostic
        </div>
        <div className="text-body-sm text-on-surface-variant">
          Read-only reachability check. Does not modify Firebase, authentication, or workspace data.
        </div>
        {checking ? (
          <div
            role="status"
            aria-live="polite"
            className="mt-1.5 inline-flex items-center gap-1.5 font-mono text-mono-sm text-on-surface-variant"
          >
            <span
              className="material-symbols-outlined text-[14px] animate-spin"
              aria-hidden="true"
            >
              progress_activity
            </span>
            <span>Checking...</span>
          </div>
        ) : (
          status && (
            <div
              role="status"
              aria-live="polite"
              data-supabase-status={status}
              className={`mt-1.5 font-mono text-mono-sm font-semibold ${getStatusToneClass(status)}`}
            >
              {status}
            </div>
          )
        )}
      </div>

      <Button
        variant="secondary"
        disabled={checking}
        onClick={() => void handleCheckConnection()}
      >
        {checking ? 'Checking...' : 'Check Supabase Connection'}
      </Button>
    </div>
  );
};
