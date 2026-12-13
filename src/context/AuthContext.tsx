import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  applyAuthPersistence,
  registerWithEmail,
  RegistrationResult,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  subscribeToAuthChanges,
} from '../services/firebase/authService';
import {
  FirebaseConnectionResult,
  FirebaseConnectionStatus,
  testFirebaseConnection,
} from '../services/firebase/firebaseApp';

export interface AuthContextValue {
  status: FirebaseConnectionStatus;
  label: 'Checking...' | 'Connected' | 'Configuration Missing' | 'Connection Failed';
  result: FirebaseConnectionResult | null;
  authReady: boolean;
  user: User | null;
  authError: string | null;
  authBusy: boolean;
  retest: () => Promise<void>;
  handleGoogleSignIn: (rememberMe?: boolean) => Promise<User | null>;
  handleEmailSignIn: (
    email: string,
    password: string,
    rememberMe?: boolean
  ) => Promise<User | null>;
  handleEmailRegister: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<RegistrationResult | null>;
  handlePasswordReset: (email: string) => Promise<boolean>;
  handleSignOut: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<FirebaseConnectionStatus>('checking');
  const [result, setResult] = useState<FirebaseConnectionResult | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const retest = useCallback(async () => {
    setStatus('checking');
    const res = await testFirebaseConnection();
    setResult(res);
    setStatus(res.status);
  }, []);

  useEffect(() => {
    let mounted = true;

    // Ensure persistent browser auth state before listening for restored sessions
    applyAuthPersistence(true).catch(() => {});

    testFirebaseConnection().then((res) => {
      if (!mounted) return;
      setResult(res);
      setStatus(res.status);
    });

    const unsubscribe = subscribeToAuthChanges((nextUser) => {
      if (!mounted) return;
      setUser(nextUser);
      setAuthReady(true);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const handleGoogleSignIn = useCallback(async (rememberMe = true) => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      return await signInWithGoogle(rememberMe);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
      return null;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleEmailSignIn = useCallback(
    async (email: string, password: string, rememberMe = true) => {
      setAuthError(null);
      setAuthBusy(true);
      try {
        return await signInWithEmail(email, password, rememberMe);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Email sign-in failed.');
        return null;
      } finally {
        setAuthBusy(false);
      }
    },
    []
  );

  const handleEmailRegister = useCallback(
    async (email: string, password: string, displayName?: string) => {
      setAuthError(null);
      setAuthBusy(true);
      try {
        return await registerWithEmail(email, password, displayName);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Account registration failed.');
        return null;
      } finally {
        setAuthBusy(false);
      }
    },
    []
  );

  const handlePasswordReset = useCallback(async (email: string) => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await sendPasswordReset(email);
      return true;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to send reset email.');
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await signOutUser();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const label =
    status === 'checking'
      ? 'Checking...'
      : result?.label ?? 'Configuration Missing';

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      status,
      label,
      result,
      authReady,
      user,
      authError,
      authBusy,
      retest,
      handleGoogleSignIn,
      handleEmailSignIn,
      handleEmailRegister,
      handlePasswordReset,
      handleSignOut,
      clearAuthError,
    }),
    [
      status,
      label,
      result,
      authReady,
      user,
      authError,
      authBusy,
      retest,
      handleGoogleSignIn,
      handleEmailSignIn,
      handleEmailRegister,
      handlePasswordReset,
      handleSignOut,
      clearAuthError,
    ]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
