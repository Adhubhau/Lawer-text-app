/**
 * Lawyer Text — Safe Supabase Integration Feature Flag (Phase 1).
 *
 * Disabled by default. Firebase Authentication and Cloud Firestore remain the
 * active production authentication and persistence providers until a later,
 * explicitly approved migration phase.
 */

export const SUPABASE_INTEGRATION_ENABLED = false as const;

let runtimeConnectionVerified = false;

/**
 * Records whether the read-only Supabase server reachability diagnostic has
 * verified connectivity in the current runtime session.
 */
export function setSupabaseConnectionVerified(verified: boolean): void {
  runtimeConnectionVerified = Boolean(verified);
}

/**
 * Returns whether the Supabase server connection has been verified in this session.
 */
export function isSupabaseConnectionVerified(): boolean {
  return runtimeConnectionVerified;
}

/**
 * Evaluates whether Supabase integration may be considered active.
 *
 * Strictly disabled by default (`SUPABASE_INTEGRATION_ENABLED === false`), and
 * additionally requires a verified read-only server connection check before any
 * future opt-in integration can activate.
 */
export function isSupabaseIntegrationEnabled(options?: {
  flagOverride?: boolean;
  connectionVerifiedOverride?: boolean;
}): boolean {
  const flagEnabled =
    typeof options?.flagOverride === 'boolean'
      ? options.flagOverride
      : SUPABASE_INTEGRATION_ENABLED;

  if (!flagEnabled) {
    return false;
  }

  const verified =
    typeof options?.connectionVerifiedOverride === 'boolean'
      ? options.connectionVerifiedOverride
      : runtimeConnectionVerified;

  return verified;
}

/**
 * Resets runtime verification state (used by automated test suites).
 */
export function resetSupabaseFeatureFlagStateForTests(): void {
  runtimeConnectionVerified = false;
}
