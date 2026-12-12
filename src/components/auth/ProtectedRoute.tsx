import React, { useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';

interface ProtectedRouteProps {
  children: React.ReactNode;
  onUnauthenticated: () => void;
}

export const AuthSessionLoadingScreen: React.FC = () => (
  <div className="min-h-[100dvh] bg-surface canvas-dot-grid flex flex-col items-center justify-center p-6">
    <div className="bg-surface-container-lowest border border-outline-variant rounded-lg px-8 py-7 shadow-sm flex flex-col items-center gap-4 max-w-sm w-full text-center">
      <div className="w-11 h-11 rounded bg-primary text-on-primary flex items-center justify-center">
        <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
          balance
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="font-headline text-headline-md text-primary">Lawyer Text</span>
        <span className="font-body text-body-sm text-on-surface-variant">
          Verifying authentication session...
        </span>
      </div>
      <span
        className="material-symbols-outlined text-[22px] text-primary animate-spin"
        aria-hidden="true"
      >
        progress_activity
      </span>
    </div>
  </div>
);

/**
 * Blocks rendering of private workspace screens until Firebase Authentication
 * confirms an active user session. Redirects unauthenticated visitors to /login.
 */
export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  onUnauthenticated,
}) => {
  const { authReady, user } = useAuth();

  useEffect(() => {
    if (authReady && !user) {
      onUnauthenticated();
    }
  }, [authReady, user, onUnauthenticated]);

  if (!authReady) {
    return <AuthSessionLoadingScreen />;
  }

  if (!user) {
    return null;
  }

  return <>{children}</>;
};
