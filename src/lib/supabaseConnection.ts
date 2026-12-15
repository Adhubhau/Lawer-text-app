import {
  getSupabaseClient,
  getSupabaseConfigSummary,
  type SupabaseConfigErrorCode,
  type SupabaseConfigSummary,
  type SupabaseEnvInput,
  validateSupabaseConfig,
} from './supabaseClient';
import { setSupabaseConnectionVerified } from './supabaseFeatureFlag';

/**
 * Distinct Phase 1 Supabase connection diagnostic states.
 * Never equates `client_initialized` with `server_connection_verified`.
 */
export type SupabaseConnectionState =
  | 'configuration_missing'
  | 'client_initialized'
  | 'server_connection_verified'
  | 'connection_failed';

export type SupabaseConnectionLabel =
  | 'Configuration Missing'
  | 'Client Initialized'
  | 'Server Connection Verified'
  | 'Connection Failed';

export interface SupabaseConnectionDiagnostic {
  state: SupabaseConnectionState;
  label: SupabaseConnectionLabel;
  clientInitialized: boolean;
  serverVerified: boolean;
  message: string;
  checkedAt: string;
  projectHost: string | null;
  httpStatus: number | null;
  latencyMs: number | null;
  errorCode: SupabaseConfigErrorCode | 'network_error' | 'timeout' | 'auth_rejected' | 'http_error' | null;
  config: SupabaseConfigSummary;
}

export interface VerifySupabaseConnectionOptions {
  envInput?: SupabaseEnvInput;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 8000;

/**
 * Inspects local configuration and singleton client initialization WITHOUT
 * making any network call. Explicitly reports `client_initialized` rather than
 * claiming server connectivity.
 */
export function getSupabaseInitializationStatus(
  envInput?: SupabaseEnvInput
): SupabaseConnectionDiagnostic {
  const checkedAt = new Date().toISOString();
  const validated = validateSupabaseConfig(envInput);
  const config = getSupabaseConfigSummary(envInput);

  if (!validated.isValid) {
    if (validated.errorCode === 'invalid_url') {
      return {
        state: 'connection_failed',
        label: 'Connection Failed',
        clientInitialized: false,
        serverVerified: false,
        message: validated.configError ?? 'Supabase URL is invalid.',
        checkedAt,
        projectHost: validated.projectHost,
        httpStatus: null,
        latencyMs: null,
        errorCode: 'invalid_url',
        config,
      };
    }

    return {
      state: 'configuration_missing',
      label: 'Configuration Missing',
      clientInitialized: false,
      serverVerified: false,
      message:
        validated.configError ??
        'Supabase frontend environment variables (VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY) are not configured.',
      checkedAt,
      projectHost: validated.projectHost,
      httpStatus: null,
      latencyMs: null,
      errorCode: validated.errorCode,
      config,
    };
  }

  const client = getSupabaseClient(envInput);
  if (!client) {
    return {
      state: 'connection_failed',
      label: 'Connection Failed',
      clientInitialized: false,
      serverVerified: false,
      message: 'Supabase client could not be initialized from the provided configuration.',
      checkedAt,
      projectHost: validated.projectHost,
      httpStatus: null,
      latencyMs: null,
      errorCode: 'network_error',
      config,
    };
  }

  return {
    state: 'client_initialized',
    label: 'Client Initialized',
    clientInitialized: true,
    serverVerified: false,
    message:
      'Supabase client initialized with publishable key. Run server reachability check to verify live connectivity.',
    checkedAt,
    projectHost: validated.projectHost,
    httpStatus: null,
    latencyMs: null,
    errorCode: null,
    config,
  };
}

/**
 * Performs a safe, read-only Supabase Auth settings endpoint check (`GET /auth/v1/settings`)
 * using only the publishable key to verify server reachability without creating
 * tables or modifying any database data.
 */
export async function verifySupabaseConnection(
  options: VerifySupabaseConnectionOptions = {}
): Promise<SupabaseConnectionDiagnostic> {
  const checkedAt = new Date().toISOString();
  const initial = getSupabaseInitializationStatus(options.envInput);

  if (initial.state !== 'client_initialized') {
    setSupabaseConnectionVerified(false);
    return initial;
  }

  const validated = validateSupabaseConfig(options.envInput);
  if (!validated.isValid || !validated.url || !validated.publishableKey) {
    setSupabaseConnectionVerified(false);
    return initial;
  }

  const fetchFn = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchFn) {
    setSupabaseConnectionVerified(false);
    return {
      state: 'connection_failed',
      label: 'Connection Failed',
      clientInitialized: true,
      serverVerified: false,
      message: 'Fetch API is unavailable in this runtime environment.',
      checkedAt,
      projectHost: validated.projectHost,
      httpStatus: null,
      latencyMs: null,
      errorCode: 'network_error',
      config: initial.config,
    };
  }

  const endpoint = `${validated.url}/auth/v1/settings`;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  const timeoutId = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;

  const startedAt = Date.now();

  try {
    const response = await fetchFn(endpoint, {
      method: 'GET',
      headers: {
        apikey: validated.publishableKey,
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: controller?.signal,
    });

    const latencyMs = Math.max(0, Date.now() - startedAt);

    if (response.status === 401 || response.status === 403) {
      setSupabaseConnectionVerified(false);
      return {
        state: 'connection_failed',
        label: 'Connection Failed',
        clientInitialized: true,
        serverVerified: false,
        message: `Supabase Auth endpoint rejected the configured publishable key (HTTP ${response.status}).`,
        checkedAt,
        projectHost: validated.projectHost,
        httpStatus: response.status,
        latencyMs,
        errorCode: 'auth_rejected',
        config: initial.config,
      };
    }

    if (!response.ok) {
      setSupabaseConnectionVerified(false);
      return {
        state: 'connection_failed',
        label: 'Connection Failed',
        clientInitialized: true,
        serverVerified: false,
        message: `Supabase Auth endpoint returned HTTP ${response.status}.`,
        checkedAt,
        projectHost: validated.projectHost,
        httpStatus: response.status,
        latencyMs,
        errorCode: 'http_error',
        config: initial.config,
      };
    }

    // Confirm the response body is a valid JSON object from GoTrue Auth settings
    let parsedJson: unknown = null;
    try {
      parsedJson = await response.json();
    } catch {
      parsedJson = null;
    }

    if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
      setSupabaseConnectionVerified(false);
      return {
        state: 'connection_failed',
        label: 'Connection Failed',
        clientInitialized: true,
        serverVerified: false,
        message: 'Supabase Auth endpoint returned an unexpected non-JSON response.',
        checkedAt,
        projectHost: validated.projectHost,
        httpStatus: response.status,
        latencyMs,
        errorCode: 'http_error',
        config: initial.config,
      };
    }

    setSupabaseConnectionVerified(true);
    return {
      state: 'server_connection_verified',
      label: 'Server Connection Verified',
      clientInitialized: true,
      serverVerified: true,
      message: `Verified read-only connectivity to Supabase Auth at ${validated.projectHost} (HTTP ${response.status}).`,
      checkedAt,
      projectHost: validated.projectHost,
      httpStatus: response.status,
      latencyMs,
      errorCode: null,
      config: initial.config,
    };
  } catch (err) {
    const latencyMs = Math.max(0, Date.now() - startedAt);
    setSupabaseConnectionVerified(false);

    const isAbort =
      timedOut || (err instanceof Error && err.name === 'AbortError');

    return {
      state: 'connection_failed',
      label: 'Connection Failed',
      clientInitialized: true,
      serverVerified: false,
      message: isAbort
        ? `Supabase server reachability check timed out after ${timeoutMs}ms.`
        : `Unable to reach Supabase server at ${validated.projectHost ?? 'configured URL'}.`,
      checkedAt,
      projectHost: validated.projectHost,
      httpStatus: null,
      latencyMs,
      errorCode: isAbort ? 'timeout' : 'network_error',
      config: initial.config,
    };
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}
