import React, { useCallback, useEffect, useState } from 'react';
import {
  AuthSessionLoadingScreen,
  ProtectedRoute,
} from './components/auth/ProtectedRoute';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { AuthProvider, useAuth } from './context/AuthContext';
import { GoogleDriveProvider } from './context/GoogleDriveContext';
import { ForgotPasswordScreen } from './screens/ForgotPasswordScreen';
import { LoginScreen } from './screens/LoginScreen';
import { ProjectWorkspaceScreen } from './screens/ProjectWorkspaceScreen';
import { RegisterScreen } from './screens/RegisterScreen';

type AppRoute = '/login' | '/register' | '/forgot-password' | '/workspace';

const PUBLIC_ROUTES: ReadonlySet<AppRoute> = new Set([
  '/login',
  '/register',
  '/forgot-password',
]);

function normalizePathname(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/login') return '/login';
  if (clean === '/register') return '/register';
  if (clean === '/forgot-password') return '/forgot-password';
  return '/workspace';
}

const AppRouter: React.FC = () => {
  const { authReady, user } = useAuth();
  const [route, setRoute] = useState<AppRoute>(() =>
    normalizePathname(window.location.pathname)
  );

  const navigate = useCallback((nextRoute: AppRoute, options?: { replace?: boolean }) => {
    setRoute(nextRoute);
    try {
      const targetUrl = `${nextRoute}${window.location.hash}`;
      if (window.location.pathname !== nextRoute) {
        if (options?.replace) {
          window.history.replaceState(null, '', targetUrl);
        } else {
          window.history.pushState(null, '', targetUrl);
        }
      }
    } catch {
      // Ignore History API restrictions in sandboxed environments
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizePathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Redirect authenticated users away from public auth routes into the workspace
  useEffect(() => {
    if (!authReady) return;
    if (user && PUBLIC_ROUTES.has(route)) {
      navigate('/workspace', { replace: true });
    } else if (!user && !PUBLIC_ROUTES.has(route)) {
      navigate('/login', { replace: true });
    }
  }, [authReady, user, route, navigate]);

  if (!authReady) {
    return <AuthSessionLoadingScreen />;
  }

  if (route === '/login') {
    if (user) return null;
    return (
      <LoginScreen
        onNavigateRegister={() => navigate('/register')}
        onNavigateForgotPassword={() => navigate('/forgot-password')}
        onAuthSuccess={() => navigate('/workspace', { replace: true })}
      />
    );
  }

  if (route === '/register') {
    if (user) return null;
    return (
      <RegisterScreen
        onNavigateLogin={() => navigate('/login')}
        onAuthSuccess={() => navigate('/workspace', { replace: true })}
      />
    );
  }

  if (route === '/forgot-password') {
    if (user) return null;
    return <ForgotPasswordScreen onNavigateLogin={() => navigate('/login')} />;
  }

  return (
    <ProtectedRoute onUnauthenticated={() => navigate('/login', { replace: true })}>
      <ProjectWorkspaceScreen />
    </ProtectedRoute>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <GoogleDriveProvider>
          <AppRouter />
        </GoogleDriveProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
