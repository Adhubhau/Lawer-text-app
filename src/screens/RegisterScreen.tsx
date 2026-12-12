import React, { useState } from 'react';
import { AuthLayout, GoogleLogoIcon } from '../components/auth/AuthLayout';
import { Button } from '../components/ui/Button';
import { useAuth } from '../context/AuthContext';

interface RegisterScreenProps {
  onNavigateLogin: () => void;
  onAuthSuccess?: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface RegisterFieldErrors {
  fullName?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}

export const RegisterScreen: React.FC<RegisterScreenProps> = ({
  onNavigateLogin,
  onAuthSuccess,
}) => {
  const { handleEmailRegister, handleGoogleSignIn, authBusy, authError, clearAuthError } =
    useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [submittingMode, setSubmittingMode] = useState<'email' | 'google' | null>(null);

  const validate = (): boolean => {
    const next: RegisterFieldErrors = {};
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      next.fullName = 'Full name is required.';
    } else if (trimmedName.length < 2) {
      next.fullName = 'Enter at least 2 characters for your name.';
    }

    if (!trimmedEmail) {
      next.email = 'Email address is required.';
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      next.email = 'Enter a valid email address.';
    }

    if (!password) {
      next.password = 'Password is required.';
    } else if (password.length < 6) {
      next.password = 'Password must be at least 6 characters.';
    }

    if (!confirmPassword) {
      next.confirmPassword = 'Please confirm your password.';
    } else if (confirmPassword !== password) {
      next.confirmPassword = 'Passwords do not match.';
    }

    setFieldErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    if (!validate()) return;

    setSubmittingMode('email');
    try {
      const result = await handleEmailRegister(email, password, fullName);
      if (result?.user) {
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
      const signedInUser = await handleGoogleSignIn(true);
      if (signedInUser) {
        onAuthSuccess?.();
      }
    } finally {
      setSubmittingMode(null);
    }
  };

  return (
    <AuthLayout
      title="Create your counsel account"
      subtitle="Set up your private Lawyer Text workspace with synced profile and case files."
      footer={
        <span>
          Already have an account?{' '}
          <button
            type="button"
            onClick={() => {
              clearAuthError();
              onNavigateLogin();
            }}
            className="font-label text-label-md text-accent-blue hover:underline cursor-pointer"
          >
            Sign in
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
          <span className="uppercase tracking-wider">or register with email</span>
          <div className="h-px flex-1 bg-outline-variant" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="register-name"
              className="font-label text-label-md text-on-surface"
            >
              Full Name
            </label>
            <input
              id="register-name"
              type="text"
              autoComplete="name"
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                if (fieldErrors.fullName) {
                  setFieldErrors((prev) => ({ ...prev, fullName: undefined }));
                }
                if (authError) clearAuthError();
              }}
              placeholder="Adv. Meera Krishnan"
              aria-invalid={Boolean(fieldErrors.fullName)}
              className={`w-full h-10 px-3 rounded border bg-surface-container-lowest text-body-md text-on-surface placeholder:text-outline focus:outline-none transition-colors ${
                fieldErrors.fullName
                  ? 'border-error focus:border-error'
                  : 'border-outline-variant focus:border-accent-blue'
              }`}
            />
            {fieldErrors.fullName && (
              <span className="text-body-sm text-error">{fieldErrors.fullName}</span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="register-email"
              className="font-label text-label-md text-on-surface"
            >
              Email Address
            </label>
            <input
              id="register-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (fieldErrors.email) {
                  setFieldErrors((prev) => ({ ...prev, email: undefined }));
                }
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
            <label
              htmlFor="register-password"
              className="font-label text-label-md text-on-surface"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="register-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password) {
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }
                  if (authError) clearAuthError();
                }}
                placeholder="At least 6 characters"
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
            {fieldErrors.password ? (
              <span className="text-body-sm text-error">{fieldErrors.password}</span>
            ) : (
              <span className="font-mono text-mono-sm text-on-surface-variant">
                Minimum 6 characters · Encrypted by Firebase Auth
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="register-confirm-password"
              className="font-label text-label-md text-on-surface"
            >
              Confirm Password
            </label>
            <input
              id="register-confirm-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (fieldErrors.confirmPassword) {
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                }
                if (authError) clearAuthError();
              }}
              placeholder="Re-enter your password"
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
              className={`w-full h-10 px-3 rounded border bg-surface-container-lowest text-body-md text-on-surface placeholder:text-outline focus:outline-none transition-colors ${
                fieldErrors.confirmPassword
                  ? 'border-error focus:border-error'
                  : 'border-outline-variant focus:border-accent-blue'
              }`}
            />
            {fieldErrors.confirmPassword && (
              <span className="text-body-sm text-error">{fieldErrors.confirmPassword}</span>
            )}
          </div>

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
                <span>Creating account...</span>
              </>
            ) : (
              <span>Create Account</span>
            )}
          </Button>
        </form>
      </div>
    </AuthLayout>
  );
};
