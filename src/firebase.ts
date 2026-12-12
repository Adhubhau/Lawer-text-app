/**
 * Reusable Firebase entry module exporting the single initialized
 * Firebase App, Auth, GoogleAuthProvider, and Cloud Firestore instances.
 */
export {
  firebaseApp,
  auth,
  db,
  googleAuthProvider,
  getFirebaseConfigSummary,
  testFirebaseConnection,
  handleFirestoreError,
  OperationType,
  REQUIRED_FIREBASE_ENV_KEYS,
} from './services/firebase/firebaseApp';

export type {
  FirebaseConfigSummary,
  FirebaseConnectionResult,
  FirebaseConnectionStatus,
  FirestoreErrorInfo,
  RequiredFirebaseEnvKey,
} from './services/firebase/firebaseApp';
