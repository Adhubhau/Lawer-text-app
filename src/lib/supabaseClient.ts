import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Placeholder typed database contract for Phase 1 connection foundation.
 * No tables, views, or functions are created or queried during Phase 1.
 */
export interface SupabaseDatabase {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export type TypedSupabaseClient = SupabaseClient<SupabaseDatabase>;

export const REQUIRED_SUPABASE_ENV_KEYS = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
] as const;

export type RequiredSupabaseEnvKey = (typeof REQUIRED_SUPABASE_ENV_KEYS)[number];

export type SupabaseConfigErrorCode =
  | 'missing_url'
  | 'missing_publishable_key'
  | 'missing_both'
  | 'invalid_url'
  | 'forbidden_secret_key';

export interface SupabaseEnvInput {
  VITE_SUPABASE_URL?: unknown;
  VITE_SUPABASE_PUBLISHABLE_KEY?: unknown;
}

export interface SupabaseConfigSummary {
  hasUrl: boolean;
  hasPublishableKey: boolean;
  isConfigured: boolean;
  missingVars: RequiredSupabaseEnvKey[];
  errorCode: SupabaseConfigErrorCode | null;
  configError: string | null;
  /** Safe hostname only (never exposes keys or credentials). */
  projectHost: string | null;
  clientInitialized: boolean;
}

export interface ValidatedSupabaseConfig {
  isValid: boolean;
  url: string | null;
  publishableKey: string | null;
  projectHost: string | null;
  missingVars: RequiredSupabaseEnvKey[];
  errorCode: SupabaseConfigErrorCode | null;
  configError: string | null;
}

function cleanEnvValue(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  const unquoted = trimmed.replace(/^["']+|["']+$/g, '').trim();
  if (
    !unquoted ||
    unquoted.startsWith('MY_') ||
    unquoted.startsWith('YOUR_') ||
    unquoted.startsWith('your_')
  ) {
    return '';
  }
  return unquoted;
}

/**
 * Defense-in-depth check ensuring a Supabase secret key (`sb_secret_...`) or
 * legacy `service_role` JWT is NEVER accepted by the frontend client.
 */
function isForbiddenSecretKey(candidateKey: string): boolean {
  if (/^sb_secret_/i.test(candidateKey)) {
    return true;
  }

  // Detect legacy JWT-formatted service_role keys by inspecting the unverified payload claim.
  const segments = candidateKey.split('.');
  if (segments.length === 3) {
    try {
      const base64 = segments[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const decoded =
        typeof atob === 'function'
          ? atob(padded)
          : typeof Buffer !== 'undefined'
          ? Buffer.from(padded, 'base64').toString('utf8')
          : '';
      if (decoded) {
        const parsed = JSON.parse(decoded) as Record<string, unknown>;
        if (parsed.role === 'service_role') {
          return true;
        }
      }
    } catch {
      // Non-JWT publishable keys (e.g. sb_publishable_...) simply pass through.
    }
  }

  return false;
}

function parseAndValidateSupabaseUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string | null;
  host: string | null;
  error: string | null;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      valid: false,
      normalizedUrl: null,
      host: null,
      error: 'VITE_SUPABASE_URL is not a valid URL. Expected an HTTPS Supabase project URL.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      normalizedUrl: null,
      host: null,
      error: 'VITE_SUPABASE_URL must use HTTPS (https://...).',
    };
  }

  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    return {
      valid: false,
      normalizedUrl: null,
      host: null,
      error: 'VITE_SUPABASE_URL must include a valid Supabase project hostname.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: null,
      host: null,
      error: 'VITE_SUPABASE_URL must not contain embedded credentials.',
    };
  }

  if (parsed.search || parsed.hash) {
    return {
      valid: false,
      normalizedUrl: null,
      host: null,
      error: 'VITE_SUPABASE_URL must be a base project origin without query parameters or fragments.',
    };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  if (normalizedPath && normalizedPath !== '') {
    return {
      valid: false,
      normalizedUrl: null,
      host: null,
      error: 'VITE_SUPABASE_URL must be the base project origin (e.g. https://<project-ref>.supabase.co).',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.origin,
    host: parsed.host,
    error: null,
  };
}

function readDefaultMetaEnv(): SupabaseEnvInput {
  if (
    typeof import.meta !== 'undefined' &&
    import.meta &&
    typeof import.meta.env === 'object' &&
    import.meta.env
  ) {
    const env = import.meta.env as Record<string, unknown>;
    return {
      VITE_SUPABASE_URL: env.VITE_SUPABASE_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: env.VITE_SUPABASE_PUBLISHABLE_KEY,
    };
  }
  return {};
}

/**
 * Pure configuration validator for Supabase frontend environment variables.
 * Never logs or echoes key material in returned errors.
 */
export function validateSupabaseConfig(envInput?: SupabaseEnvInput): ValidatedSupabaseConfig {
  const source = envInput ?? readDefaultMetaEnv();
  const rawUrl = cleanEnvValue(source.VITE_SUPABASE_URL);
  const rawKey = cleanEnvValue(source.VITE_SUPABASE_PUBLISHABLE_KEY);

  const missingVars: RequiredSupabaseEnvKey[] = [];
  if (!rawUrl) missingVars.push('VITE_SUPABASE_URL');
  if (!rawKey) missingVars.push('VITE_SUPABASE_PUBLISHABLE_KEY');

  if (missingVars.length > 0) {
    const errorCode: SupabaseConfigErrorCode =
      missingVars.length === 2
        ? 'missing_both'
        : missingVars[0] === 'VITE_SUPABASE_URL'
        ? 'missing_url'
        : 'missing_publishable_key';

    return {
      isValid: false,
      url: null,
      publishableKey: null,
      projectHost: null,
      missingVars,
      errorCode,
      configError: `Supabase configuration is missing required frontend environment variable${
        missingVars.length > 1 ? 's' : ''
      }: ${missingVars.join(', ')}.`,
    };
  }

  const urlCheck = parseAndValidateSupabaseUrl(rawUrl);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    return {
      isValid: false,
      url: null,
      publishableKey: null,
      projectHost: null,
      missingVars: [],
      errorCode: 'invalid_url',
      configError: urlCheck.error ?? 'VITE_SUPABASE_URL is invalid.',
    };
  }

  if (isForbiddenSecretKey(rawKey)) {
    return {
      isValid: false,
      url: null,
      publishableKey: null,
      projectHost: urlCheck.host,
      missingVars: [],
      errorCode: 'forbidden_secret_key',
      configError:
        'A Supabase secret or service_role key cannot be used in browser code. Set VITE_SUPABASE_PUBLISHABLE_KEY to a publishable key only.',
    };
  }

  return {
    isValid: true,
    url: urlCheck.normalizedUrl,
    publishableKey: rawKey,
    projectHost: urlCheck.host,
    missingVars: [],
    errorCode: null,
    configError: null,
  };
}

// Strict singleton storage so multiple Supabase clients are never initialized
let singletonClient: TypedSupabaseClient | null = null;
let singletonSignature: string | null = null;
let singletonCreationCount = 0;

function createPhase1Client(url: string, publishableKey: string): TypedSupabaseClient {
  // Phase 1 client foundation: disable session persistence and URL auth interception
  // so Firebase Authentication and Google Drive OAuth callbacks remain 100% isolated.
  return createClient<SupabaseDatabase>(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Returns the centralized singleton typed Supabase client, or `null` when
 * configuration is missing or invalid. Calling this repeatedly returns the exact
 * same client instance and never initializes duplicate clients.
 */
export function getSupabaseClient(envInput?: SupabaseEnvInput): TypedSupabaseClient | null {
  const validated = validateSupabaseConfig(envInput);
  if (!validated.isValid || !validated.url || !validated.publishableKey) {
    return null;
  }

  const nextSignature = `${validated.url}|${validated.publishableKey}`;
  if (singletonClient && singletonSignature === nextSignature) {
    return singletonClient;
  }

  singletonClient = createPhase1Client(validated.url, validated.publishableKey);
  singletonSignature = nextSignature;
  singletonCreationCount += 1;
  return singletonClient;
}

/**
 * Returns the centralized singleton Supabase client or throws a safe configuration
 * error (without exposing key material) when environment variables are missing or invalid.
 */
export function requireSupabaseClient(envInput?: SupabaseEnvInput): TypedSupabaseClient {
  const validated = validateSupabaseConfig(envInput);
  if (!validated.isValid) {
    throw new Error(validated.configError ?? 'Supabase client configuration is invalid.');
  }
  const client = getSupabaseClient(envInput);
  if (!client) {
    throw new Error('Unable to initialize Supabase client.');
  }
  return client;
}

/**
 * Safe configuration summary suitable for diagnostics and status reporting.
 * Never exposes keys, tokens, or secrets.
 */
export function getSupabaseConfigSummary(envInput?: SupabaseEnvInput): SupabaseConfigSummary {
  const validated = validateSupabaseConfig(envInput);
  const client = validated.isValid ? getSupabaseClient(envInput) : null;

  return {
    hasUrl: !validated.missingVars.includes('VITE_SUPABASE_URL'),
    hasPublishableKey: !validated.missingVars.includes('VITE_SUPABASE_PUBLISHABLE_KEY'),
    isConfigured: validated.isValid,
    missingVars: validated.missingVars,
    errorCode: validated.errorCode,
    configError: validated.configError,
    projectHost: validated.projectHost,
    clientInitialized: Boolean(client),
  };
}

/**
 * Read-only diagnostic counter for automated singleton verification tests.
 */
export function getSupabaseClientCreationCountForTests(): number {
  return singletonCreationCount;
}

/**
 * Resets singleton state (strictly for automated unit tests).
 */
export function resetSupabaseClientForTests(): void {
  singletonClient = null;
  singletonSignature = null;
  singletonCreationCount = 0;
}

/**
 * Centralized module-level singleton instance (null when env vars are not yet configured).
 */
export const supabaseClient: TypedSupabaseClient | null = getSupabaseClient();
