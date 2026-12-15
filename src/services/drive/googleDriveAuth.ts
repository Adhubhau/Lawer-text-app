/**
 * Google Identity Services (GIS) OAuth 2.0 Token Client for Google Drive.
 *
 * Security guarantees:
 * - Separate from Firebase Authentication (does not alter Firebase login).
 * - Uses ONLY import.meta.env.VITE_GOOGLE_CLIENT_ID (public Web Application client ID).
 * - Never embeds or uses a Google OAuth Client Secret in frontend code.
 * - Requests minimum scope ONLY: https://www.googleapis.com/auth/drive.file.
 * - Keeps OAuth access tokens strictly in JS memory ONLY (never in localStorage,
 *   sessionStorage, or Firestore).
 * - Clears memory token automatically on Firebase logout, account switch, expiry, or revocation.
 */

export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file' as const;
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const TOKEN_EXPIRY_BUFFER_MS = 60 * 1000; // Refresh 60s before actual expiry
const TOKEN_REQUEST_TIMEOUT_MS = 120 * 1000; // Prevent permanent hang if mobile browser suppresses popup error_callback

export type DriveAuthErrorCode =
  | 'not_configured'
  | 'gis_load_failed'
  | 'popup_closed'
  | 'popup_blocked'
  | 'access_denied'
  | 'scope_missing'
  | 'token_expired'
  | 'permission_revoked'
  | 'origin_mismatch'
  | 'unknown';

export class DriveAuthError extends Error {
  readonly code: DriveAuthErrorCode;

  constructor(code: DriveAuthErrorCode, message: string) {
    super(message);
    this.name = 'DriveAuthError';
    this.code = code;
  }
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface GisErrorResponse {
  type?: 'popup_closed' | 'popup_failed_to_open' | 'unknown';
  message?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: {
    prompt?: '' | 'none' | 'consent' | 'select_account';
    hint?: string;
    scope?: string;
  }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: GisErrorResponse) => void;
    hint?: string;
    include_granted_scopes?: boolean;
  }) => GisTokenClient;
  revoke: (accessToken: string, done?: () => void) => void;
  hasGrantedAllScopes: (tokenResponse: GisTokenResponse, firstScope: string, ...restScopes: string[]) => boolean;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

export interface InMemoryDriveTokenState {
  accessToken: string;
  expiresAtMs: number;
  scope: string;
  boundFirebaseUid: string | null;
  grantedAtIso: string;
}

// Strictly in-memory token store — never written to localStorage, sessionStorage, or Firestore.
let memoryToken: InMemoryDriveTokenState | null = null;
let gisLoadPromise: Promise<GoogleAccountsOAuth2> | null = null;
let pendingTokenRequest: Promise<InMemoryDriveTokenState> | null = null;

export function getConfiguredGoogleClientId(): string {
  const raw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)
      : undefined;
  const trimmed = (raw ?? '').trim().replace(/^["']+|["']+$/g, '').trim();
  if (!trimmed || trimmed.startsWith('MY_') || trimmed.startsWith('your_')) {
    return '';
  }
  return trimmed;
}

export function isGoogleDriveConfigured(): boolean {
  return getConfiguredGoogleClientId().length > 10;
}

export function getInMemoryDriveToken(firebaseUid: string | null): InMemoryDriveTokenState | null {
  if (!memoryToken) return null;
  if (firebaseUid && memoryToken.boundFirebaseUid && memoryToken.boundFirebaseUid !== firebaseUid) {
    memoryToken = null;
    return null;
  }
  return memoryToken;
}

export function isDriveTokenValid(firebaseUid: string | null, nowMs = Date.now()): boolean {
  const state = getInMemoryDriveToken(firebaseUid);
  if (!state) return false;
  return state.expiresAtMs - TOKEN_EXPIRY_BUFFER_MS > nowMs;
}

export function clearInMemoryDriveToken(): void {
  memoryToken = null;
  pendingTokenRequest = null;
}

/**
 * Ensures the Google Identity Services browser script is loaded and returns `google.accounts.oauth2`.
 */
export function loadGisOAuth2(timeoutMs = 10000): Promise<GoogleAccountsOAuth2> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(
      new DriveAuthError('gis_load_failed', 'Google Drive authorization is only available in a browser.')
    );
  }

  if (window.google?.accounts?.oauth2) {
    return Promise.resolve(window.google.accounts.oauth2);
  }

  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<GoogleAccountsOAuth2>((resolve, reject) => {
    const startedAt = Date.now();

    const finishCheck = () => {
      if (window.google?.accounts?.oauth2) {
        resolve(window.google.accounts.oauth2);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        gisLoadPromise = null;
        reject(
          new DriveAuthError(
            'gis_load_failed',
            'Google Identity Services failed to load. Check your internet connection or ad-blocker and try again.'
          )
        );
        return;
      }
      window.setTimeout(finishCheck, 120);
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src^="${GIS_SCRIPT_SRC}"]`
    );

    if (!existingScript) {
      const script = document.createElement('script');
      script.src = GIS_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onerror = () => {
        gisLoadPromise = null;
        reject(
          new DriveAuthError(
            'gis_load_failed',
            'Unable to load Google Identity Services script (accounts.google.com). Check network access.'
          )
        );
      };
      document.head.appendChild(script);
    }

    finishCheck();
  });

  return gisLoadPromise;
}

/**
 * Requests a fresh Google Drive OAuth 2.0 access token via GIS Token Client.
 * Must be invoked from a user interaction when prompt is 'consent' or '' so popups are allowed.
 */
export async function requestGoogleDriveToken(options: {
  firebaseUid: string | null;
  loginHint?: string | null;
  prompt?: '' | 'consent' | 'select_account';
}): Promise<InMemoryDriveTokenState> {
  const clientId = getConfiguredGoogleClientId();
  if (!clientId) {
    throw new DriveAuthError(
      'not_configured',
      'Google Drive is not configured yet. Set VITE_GOOGLE_CLIENT_ID in your environment variables and restart the app.'
    );
  }

  if (pendingTokenRequest) {
    return pendingTokenRequest;
  }

  const oauth2 = await loadGisOAuth2();

  pendingTokenRequest = new Promise<InMemoryDriveTokenState>((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      finalize(() =>
        reject(
          new DriveAuthError(
            'popup_closed',
            'Google Drive authorization timed out before completing. Click Connect Drive to try again.'
          )
        )
      );
    }, TOKEN_REQUEST_TIMEOUT_MS);

    const finalize = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      pendingTokenRequest = null;
      fn();
    };

    try {
      const tokenClient = oauth2.initTokenClient({
        client_id: clientId,
        scope: GOOGLE_DRIVE_SCOPE,
        hint: options.loginHint || undefined,
        include_granted_scopes: false,
        callback: (response: GisTokenResponse) => {
          if (response.error) {
            const code = response.error.toLowerCase();
            if (code === 'access_denied') {
              finalize(() =>
                reject(
                  new DriveAuthError(
                    'access_denied',
                    'Google Drive permission was declined. You can continue working locally and connect Drive anytime.'
                  )
                )
              );
              return;
            }
            if (code.includes('origin') || code.includes('redirect_uri')) {
              finalize(() =>
                reject(
                  new DriveAuthError(
                    'origin_mismatch',
                    `This origin (${window.location.origin}) is not listed under Authorized JavaScript Origins for your Google OAuth client.`
                  )
                )
              );
              return;
            }
            finalize(() =>
              reject(
                new DriveAuthError(
                  'unknown',
                  response.error_description || `Google Drive authorization failed (${response.error}).`
                )
              )
            );
            return;
          }

          if (!response.access_token) {
            finalize(() =>
              reject(
                new DriveAuthError(
                  'unknown',
                  'Google did not return a Drive access token. Please try connecting again.'
                )
              )
            );
            return;
          }

          const hasDriveFileScope =
            typeof oauth2.hasGrantedAllScopes === 'function'
              ? oauth2.hasGrantedAllScopes(response, GOOGLE_DRIVE_SCOPE)
              : (response.scope ?? '').split(/\s+/).includes(GOOGLE_DRIVE_SCOPE);

          if (!hasDriveFileScope) {
            finalize(() =>
              reject(
                new DriveAuthError(
                  'scope_missing',
                  'Google Drive file access permission was not granted. Please approve the Drive permission checkbox to upload and sync PDFs.'
                )
              )
            );
            return;
          }

          const expiresInSec = Math.max(60, Number(response.expires_in ?? 3599));
          const tokenState: InMemoryDriveTokenState = {
            accessToken: response.access_token,
            expiresAtMs: Date.now() + expiresInSec * 1000,
            scope: response.scope || GOOGLE_DRIVE_SCOPE,
            boundFirebaseUid: options.firebaseUid,
            grantedAtIso: new Date().toISOString(),
          };
          memoryToken = tokenState;
          finalize(() => resolve(tokenState));
        },
        error_callback: (err: GisErrorResponse) => {
          if (err?.type === 'popup_closed') {
            finalize(() =>
              reject(
                new DriveAuthError(
                  'popup_closed',
                  'Google Drive authorization window was closed before granting access.'
                )
              )
            );
            return;
          }
          if (err?.type === 'popup_failed_to_open') {
            finalize(() =>
              reject(
                new DriveAuthError(
                  'popup_blocked',
                  'Browser blocked the Google Drive authorization popup. Allow popups for this site and retry.'
                )
              )
            );
            return;
          }
          finalize(() =>
            reject(
              new DriveAuthError(
                'unknown',
                err?.message || 'Unable to open Google Drive authorization window.'
              )
            )
          );
        },
      });

      tokenClient.requestAccessToken({
        prompt: options.prompt ?? 'consent',
        hint: options.loginHint || undefined,
      });
    } catch (err) {
      finalize(() =>
        reject(
          new DriveAuthError(
            'unknown',
            err instanceof Error ? err.message : 'Unable to initialize Google Drive authorization.'
          )
        )
      );
    }
  });

  return pendingTokenRequest;
}

/**
 * Revokes the active Google Drive access token (when GIS is loaded) and clears in-memory state.
 */
export async function revokeGoogleDriveAccess(): Promise<void> {
  const tokenToRevoke = memoryToken?.accessToken ?? null;
  memoryToken = null;
  pendingTokenRequest = null;

  if (!tokenToRevoke || typeof window === 'undefined') {
    return;
  }

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2 || typeof oauth2.revoke !== 'function') {
    return;
  }

  await new Promise<void>((resolve) => {
    let done = false;
    const timer = window.setTimeout(() => {
      if (!done) {
        done = true;
        resolve();
      }
    }, 2500);

    try {
      oauth2.revoke(tokenToRevoke, () => {
        if (!done) {
          done = true;
          window.clearTimeout(timer);
          resolve();
        }
      });
    } catch {
      if (!done) {
        done = true;
        window.clearTimeout(timer);
        resolve();
      }
    }
  });
}
