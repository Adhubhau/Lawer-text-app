import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  db,
  googleAuthProvider,
  handleFirestoreError,
  OperationType,
} from './firebaseApp';

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
}

export interface RegistrationResult {
  user: User;
  profileSynced: boolean;
  verificationSent: boolean;
}

/**
 * Maps Firebase Auth error codes to concise, user-facing messages
 * without ever exposing API keys or internal stack details.
 */
export function formatAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact your workspace administrator.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email address or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 6 characters with a mix of letters and numbers.';
    case 'auth/too-many-requests':
      return 'Too many unsuccessful attempts. Please wait a moment before trying again.';
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In was closed before completing. Please try again.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google Sign-In popup. Allow popups for this site and try again.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in request is already in progress.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in the Firebase project yet. Enable it under Firebase Console → Authentication → Sign-in method.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Firebase Authentication. Add this preview host under Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Check your connection and try again.';
    case 'auth/requires-recent-login':
      return 'Please sign in again to complete this security-sensitive action.';
    default: {
      const raw = error instanceof Error ? error.message : String(error ?? '');
      const cleaned = raw
        .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
        .replace(/^Firebase:\s*/i, '')
        .trim();
      return cleaned || 'Authentication failed. Please try again.';
    }
  }
}

/**
 * Configures Firebase Authentication browser persistence.
 * Defaults to local persistence so sessions survive reloads and tab closes.
 */
export async function applyAuthPersistence(rememberMe = true): Promise<void> {
  if (!auth) return;
  try {
    await setPersistence(
      auth,
      rememberMe ? browserLocalPersistence : browserSessionPersistence
    );
  } catch {
    // Environments without IndexedDB/localStorage fall back gracefully to default SDK persistence
  }
}

export function subscribeToAuthChanges(
  callback: (user: User | null) => void
): () => void {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

/**
 * Creates or updates the user's isolated profile document under /users/{uid}.
 * Strictly omits passwords or credentials — stores only public profile metadata.
 */
export async function syncUserProfile(
  user: User,
  displayNameOverride?: string
): Promise<UserProfileRecord | null> {
  if (!db) return null;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const resolvedName = (
    displayNameOverride?.trim() ||
    user.displayName?.trim() ||
    user.email?.split('@')[0] ||
    'Counsel'
  ).slice(0, 120);
  const email = (user.email ?? '').slice(0, 320);
  const photoUrl = (user.photoURL ?? '').slice(0, 1000);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email,
        displayName: resolvedName,
        photoUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email,
        displayName: resolvedName,
        photoUrl,
        updatedAt: serverTimestamp(),
      });
    }
    return {
      uid: user.uid,
      email,
      displayName: resolvedName,
      photoUrl,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function signInWithGoogle(rememberMe = true): Promise<User> {
  if (!auth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  await applyAuthPersistence(rememberMe);
  googleAuthProvider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    try {
      await syncUserProfile(cred.user);
    } catch {
      // Profile sync failure should not block sign-in; retried on next session check
    }
    return cred.user;
  } catch (error) {
    throw new Error(formatAuthError(error));
  }
}

export async function signInWithEmail(
  email: string,
  password: string,
  rememberMe = true
): Promise<User> {
  if (!auth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  await applyAuthPersistence(rememberMe);
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    try {
      await syncUserProfile(cred.user);
    } catch {
      // Non-fatal if Firestore is temporarily unreachable
    }
    return cred.user;
  } catch (error) {
    throw new Error(formatAuthError(error));
  }
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName?: string
): Promise<RegistrationResult> {
  if (!auth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  await applyAuthPersistence(true);
  try {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const cleanName = displayName?.trim().slice(0, 120) || '';
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName });
    }

    let profileSynced = false;
    try {
      await syncUserProfile(cred.user, cleanName || undefined);
      profileSynced = true;
    } catch {
      profileSynced = false;
    }

    let verificationSent = false;
    try {
      await sendEmailVerification(cred.user);
      verificationSent = true;
    } catch {
      verificationSent = false;
    }

    return { user: cred.user, profileSynced, verificationSent };
  } catch (error) {
    throw new Error(formatAuthError(error));
  }
}

export async function sendPasswordReset(email: string): Promise<void> {
  if (!auth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (error) {
    throw new Error(formatAuthError(error));
  }
}

export async function signOutUser(): Promise<void> {
  if (!auth) return;
  try {
    await firebaseSignOut(auth);
  } catch (error) {
    throw new Error(formatAuthError(error));
  }
}
