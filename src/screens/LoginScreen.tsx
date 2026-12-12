import React, { useState } from 'react';
import { AuthLayout, GoogleLogoIcon } from '../components/auth/AuthLayout';
import { Button } from '../components/ui/Button';
import { useAuth } from '../context/AuthContext';

interface LoginScreenProps {
  onNavigateRegister: () => void;
  onNavigateForgotPassword: () => void;
  onAuthSuccess?: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onNavigateRegister,
  onNavigateForgotPassword,
  onAuthSuccess,
}) => {
  const { handleEmailSignIn, handleGoogleSignIn, authBusy, authError, clearAuthError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [submittingMode, setSubmittingMode] = useState<'email' | 'google' | null>(null);

  const validate = (): boolean => {
    const nextErrors: { email?: string; password?: string } = {};
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      nextErrors.email = 'Email address is required.';
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      nextErrors.email = 'Enter a valid email address.';
    }

    if (!password) {
      nextErrors.password = 'Password is required.';
    }

    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    if (!validate()) return;

    setSubmittingMode('email');
    try {
      const signedInUser = await handleEmailSignIn(email, password, rememberMe);
      if (signedInUser) {
        onAuthSuccess?.();
      }
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleGoogleClick = async () => {
    clearAuthError();
    setFieldErrors({});
    setSubmittingMode('google');
    try {
      const signedInUser = await handleGoogleSignIn(rememberMe);
      if (signedInUser) {
        onAuthSuccess?.();
      }
    } finally {
      setSubmittingMode(null);
    }
  };

  return (
    <AuthLayout
      title="Sign in to your chambers"
      subtitle="Access your private PDF authorities, highlights, and linked research canvas."
      footer={
        <span>
          New to Lawyer Text?{' '}
          <button
            type="button"
            onClick={() => {
              clearAuthError();
              onNavigateRegister();
            }}
            className="font-label text-label-md text-accent-blue hover:underline cursor-pointer"
          >
            Create an account
          </button>
        </span>
      }
    >
      <div className="flex flex-col gap-5">
        {authError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded border border-error/30 bg-error-container/50 text-on-error-container text-body-sm"
          >
            <span
              className="material-symbols-outlined text-[18px] text-error shrink-0 mt-0.5"
              aria-hidden="true"
            >
              error
            </span>
            <span>{authError}</span>
          </div>
        )}

        <button
          type="button"
          disabled={authBusy}
          onClick={handleGoogleClick}
          className="w-full h-10 px-4 rounded bg-surface-container-lowest border border-outline-variant hover:bg-surface-container-low text-on-surface font-label text-label-lg inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submittingMode === 'google' ? (
            <>
              <span
                className="material-symbols-outlined text-[18px] animate-spin text-primary"
                aria-hidden="true"
              >
                progress_activity
              </span>
              <span>Connecting with Google...</span>
            </>
          ) : (
            <>
              <GoogleLogoIcon />
              <span>Continue with Google</span>
            </>
          )}
        </button>

        <div className="flex items-center gap-3 text-label-sm text-on-surface-variant">
          <div className="h-px flex-1 bg-outline-variant" />
          <span className="uppercase tracking-wider">or sign in with email</span>
          <div className="h-px flex-1 bg-outline-variant" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="login-email"
              className="font-label text-label-md text-on-surface"
            >
              Email Address
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
                if (authError) clearAuthError();
              }}
              placeholder="counsel@chambers.in"
              aria-invalid={Boolean(fieldErrors.email)}
              className={`w-full h-10 px-3 rounded border bg-surface-container-lowest text-body-md text-on-surface placeholder:text-outline focus:outline-none transition-colors ${
                fieldErrors.email
                  ? 'border-error focus:border-error'
                  : 'border-outline-variant focus:border-accent-blue'
              }`}
            />
            {fieldErrors.email && (
              <span className="text-body-sm text-error">{fieldErrors.email}</span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="login-password"
                className="font-label text-label-md text-on-surface"
              >
                Password
              </label>
              <button
                type="button"
                onClick={() => {
                  clearAuthError();
                  onNavigateForgotPassword();
                }}
                className="font-label text-label-sm text-accent-blue hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
            </div>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password) {
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }
                  if (authError) clearAuthError();
                }}
                placeholder="Enter your password"
                aria-invalid={Boolean(fieldErrors.password)}
                className={`w-full h-10 pl-3 pr-10 rounded border bg-surface-container-lowest text-body-md text-on-surface placeholder:text-outline focus:outline-none transition-colors ${
                  fieldErrors.password
                    ? 'border-error focus:border-error'
                    : 'border-outline-variant focus:border-accent-blue'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded flex items-center justify-center text-on-surface-variant hover:text-primary cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  {showPassword ? 'visibility_off' : 'visibility'}
                </span>
              </button>
            </div>
            {fieldErrors.password && (
              <span className="text-body-sm text-error">{fieldErrors.password}</span>
            )}
          </div>

          <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="w-4 h-4 accent-primary rounded cursor-pointer"
            />
            <span className="font-body text-body-sm text-on-surface-variant">
              Keep me signed in on this device
            </span>
          </label>

          <Button
            type="submit"
            variant="primary"
            disabled={authBusy}
            className="w-full h-10 mt-1"
          >
            {submittingMode === 'email' ? (
              <>
                <span
                  className="material-symbols-outlined text-[18px] animate-spin"
                  aria-hidden="true"
                >
                  progress_activity
                </span>
                <span>Signing in...</span>
              </>
            ) : (
              <span>Sign In</span>
            )}
          </Button>
        </form>
      </div>
    </AuthLayout>
  );
};
