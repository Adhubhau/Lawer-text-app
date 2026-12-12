import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import { FirebaseStorage, getStorage } from 'firebase/storage';
import {
  firestoreDatabaseId as provisionedFirestoreDatabaseId,
  projectId as provisionedProjectId,
} from '../../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export type FirebaseConnectionStatus =
  | 'checking'
  | 'connected'
  | 'configuration_missing'
  | 'connection_failed';

export const REQUIRED_FIREBASE_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export type RequiredFirebaseEnvKey = (typeof REQUIRED_FIREBASE_ENV_KEYS)[number];

export interface FirebaseConfigSummary {
  hasApiKey: boolean;
  hasAuthDomain: boolean;
  hasProjectId: boolean;
  hasStorageBucket: boolean;
  hasMessagingSenderId: boolean;
  hasAppId: boolean;
  missingVars: RequiredFirebaseEnvKey[];
  isConfigured: boolean;
  projectId: string | null;
  databaseId: string;
}

export interface FirebaseConnectionResult {
  status: Exclude<FirebaseConnectionStatus, 'checking'>;
  label: 'Connected' | 'Configuration Missing' | 'Connection Failed';
  message: string;
  checkedAt: string;
  config: FirebaseConfigSummary;
  clientInitialized: boolean;
}

interface RawFirebaseEnvConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  databaseId: string;
}

function cleanEnvValue(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  const unquoted = trimmed.replace(/^["']+|["']+$/g, '').trim();
  if (unquoted.startsWith('MY_') || unquoted.startsWith('your_')) {
    return '';
  }
  return unquoted;
}

function readFirebaseEnv(): RawFirebaseEnvConfig {
  const env = import.meta.env;
  const projectId = cleanEnvValue(env.VITE_FIREBASE_PROJECT_ID);
  const explicitDatabaseId = cleanEnvValue(env.VITE_FIREBASE_DATABASE_ID);
  const matchedProvisionedDb =
    !explicitDatabaseId &&
    projectId &&
    projectId === provisionedProjectId &&
    provisionedFirestoreDatabaseId
      ? provisionedFirestoreDatabaseId
      : '';

  return {
    apiKey: cleanEnvValue(env.VITE_FIREBASE_API_KEY),
    authDomain: cleanEnvValue(env.VITE_FIREBASE_AUTH_DOMAIN),
    projectId,
    storageBucket: cleanEnvValue(env.VITE_FIREBASE_STORAGE_BUCKET),
    messagingSenderId: cleanEnvValue(env.VITE_FIREBASE_MESSAGING_SENDER_ID),
    appId: cleanEnvValue(env.VITE_FIREBASE_APP_ID),
    databaseId: explicitDatabaseId || matchedProvisionedDb,
  };
}

export function getFirebaseConfigSummary(): FirebaseConfigSummary {
  const raw = readFirebaseEnv();

  const hasApiKey = Boolean(raw.apiKey);
  const hasAuthDomain = Boolean(raw.authDomain);
  const hasProjectId = Boolean(raw.projectId);
  const hasStorageBucket = Boolean(raw.storageBucket);
  const hasMessagingSenderId = Boolean(raw.messagingSenderId);
  const hasAppId = Boolean(raw.appId);

  const missingVars: RequiredFirebaseEnvKey[] = [];
  if (!hasApiKey) missingVars.push('VITE_FIREBASE_API_KEY');
  if (!hasAuthDomain) missingVars.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!hasProjectId) missingVars.push('VITE_FIREBASE_PROJECT_ID');
  if (!hasStorageBucket) missingVars.push('VITE_FIREBASE_STORAGE_BUCKET');
  if (!hasMessagingSenderId) missingVars.push('VITE_FIREBASE_MESSAGING_SENDER_ID');
  if (!hasAppId) missingVars.push('VITE_FIREBASE_APP_ID');

  return {
    hasApiKey,
    hasAuthDomain,
    hasProjectId,
    hasStorageBucket,
    hasMessagingSenderId,
    hasAppId,
    missingVars,
    isConfigured: missingVars.length === 0,
    projectId: hasProjectId ? raw.projectId : null,
    databaseId: raw.databaseId || '(default)',
  };
}

function initializeFirebaseSingleton(): {
  app: FirebaseApp | null;
  auth: Auth | null;
  db: Firestore | null;
  storage: FirebaseStorage | null;
} {
  const summary = getFirebaseConfigSummary();
  if (!summary.isConfigured) {
    return { app: null, auth: null, db: null, storage: null };
  }

  const raw = readFirebaseEnv();
  // Guarantee single initialization — never create duplicate Firebase apps
  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          apiKey: raw.apiKey,
          authDomain: raw.authDomain,
          projectId: raw.projectId,
          storageBucket: raw.storageBucket,
          messagingSenderId: raw.messagingSenderId,
          appId: raw.appId,
        });

  const authInstance = getAuth(app);
  const dbInstance = raw.databaseId
    ? getFirestore(app, raw.databaseId)
    : getFirestore(app);
  const storageInstance = getStorage(app);

  return {
    app,
    auth: authInstance,
    db: dbInstance,
    storage: storageInstance,
  };
}

const singleton = initializeFirebaseSingleton();

export const firebaseApp: FirebaseApp | null = singleton.app;
export const auth: Auth | null = singleton.auth;
export const db: Firestore | null = singleton.db;
export const storage: FirebaseStorage | null = singleton.storage;
export const googleAuthProvider = new GoogleAuthProvider();

function sanitizeFirebaseMessage(rawMessage: string): string {
  const { apiKey } = readFirebaseEnv();
  let clean = rawMessage || 'Unable to connect to Firebase.';
  if (apiKey) {
    clean = clean.split(apiKey).join('[REDACTED]');
  }
  clean = clean.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]');
  clean = clean.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]');
  return clean;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: sanitizeFirebaseMessage(
      error instanceof Error ? error.message : String(error)
    ),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Strictly read-only Firestore server connectivity check.
 * Never creates, updates, or deletes any database record.
 */
export async function testFirebaseConnection(): Promise<FirebaseConnectionResult> {
  const checkedAt = new Date().toISOString();
  const config = getFirebaseConfigSummary();

  if (!config.isConfigured || !firebaseApp || !db) {
    return {
      status: 'configuration_missing',
      label: 'Configuration Missing',
      message: `Missing Firebase environment variable${
        config.missingVars.length > 1 ? 's' : ''
      }: ${config.missingVars.join(', ')}.`,
      checkedAt,
      config,
      clientInitialized: Boolean(firebaseApp && db),
    };
  }

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      status: 'connected',
      label: 'Connected',
      message: `Connected to Cloud Firestore (project: ${config.projectId}).`,
      checkedAt,
      config,
      clientInitialized: true,
    };
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    const message = error instanceof Error ? error.message : String(error);

    if (
      code === 'permission-denied' ||
      /missing or insufficient permissions/i.test(message)
    ) {
      return {
        status: 'connected',
        label: 'Connected',
        message: `Connected to Cloud Firestore (project: ${config.projectId}). Read-only probe confirmed live server & security rules.`,
        checkedAt,
        config,
        clientInitialized: true,
      };
    }

    if (message.toLowerCase().includes('the client is offline')) {
      return {
        status: 'connection_failed',
        label: 'Connection Failed',
        message:
          'Cloud Firestore client is offline. Verify your six VITE_FIREBASE_* values and Firestore database activation.',
        checkedAt,
        config,
        clientInitialized: true,
      };
    }

    return {
      status: 'connection_failed',
      label: 'Connection Failed',
      message: sanitizeFirebaseMessage(message),
      checkedAt,
      config,
      clientInitialized: true,
    };
  }
}
