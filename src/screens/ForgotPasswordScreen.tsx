import React, { useState } from 'react';
import { AuthLayout } from '../components/auth/AuthLayout';
import { Button } from '../components/ui/Button';
import { useAuth } from '../context/AuthContext';

interface ForgotPasswordScreenProps {
  onNavigateLogin: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ForgotPasswordScreen: React.FC<ForgotPasswordScreenProps> = ({
  onNavigateLogin,
}) => {
  const { handlePasswordReset, authBusy, authError, clearAuthError } = useAuth();
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [sentToEmail, setSentToEmail] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setFieldError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setFieldError('Please enter the email address associated with your account.');
      return;
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setFieldError('Enter a valid email address.');
      return;
    }

    const ok = await handlePasswordReset(trimmedEmail);
    if (ok) {
      setSentToEmail(trimmedEmail);
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your registered email address and we will send a Firebase password reset link."
      footer={
        <button
          type="button"
          onClick={() => {
            clearAuthError();
            onNavigateLogin();
          }}
          className="inline-flex items-center gap-1.5 font-label text-label-md text-accent-blue hover:underline cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            arrow_back
          </span>
          <span>Back to Sign In</span>
        </button>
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

        {sentToEmail ? (
          <div className="flex flex-col gap-4">
            <div
              role="status"
              className="flex items-start gap-2.5 p-3.5 rounded border border-success/30 bg-success-container/60 text-success text-body-sm"
            >
              <span
                className="material-symbols-outlined text-[18px] shrink-0 mt-0.5"
                aria-hidden="true"
              >
                mark_email_read
              </span>
              <div className="flex flex-col gap-1">
                <span className="font-title text-title-sm text-success">
                  Password reset email sent
                </span>
                <span className="text-on-surface">
                  If an account exists for <span className="font-mono">{sentToEmail}</span>, a
                  password reset link has been dispatched. Check your inbox and spam folder.
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <Button
                variant="primary"
                className="flex-1 h-10"
                onClick={() => {
                  clearAuthError();
                  onNavigateLogin();
                }}
              >
                Return to Sign In
              </Button>
              <Button
                variant="secondary"
                className="h-10"
                onClick={() => setSentToEmail(null)}
              >
                Use Another Email
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="reset-email"
                className="font-label text-label-md text-on-surface"
              >
                Registered Email Address
              </label>
              <input
                id="reset-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldError) setFieldError(null);
                  if (authError) clearAuthError();
                }}
                placeholder="counsel@chambers.in"
                aria-invalid={Boolean(fieldError)}
                className={`w-full h-10 px-3 rounded border bg-surface-container-lowest text-body-md text-on-surface placeholder:text-outline focus:outline-none transition-colors ${
                  fieldError
                    ? 'border-error focus:border-error'
                    : 'border-outline-variant focus:border-accent-blue'
                }`}
              />
              {fieldError && <span className="text-body-sm text-error">{fieldError}</span>}
            </div>

            <Button
              type="submit"
              variant="primary"
              disabled={authBusy}
              className="w-full h-10"
            >
              {authBusy ? (
                <>
                  <span
                    className="material-symbols-outlined text-[18px] animate-spin"
                    aria-hidden="true"
                  >
                    progress_activity
                  </span>
                  <span>Sending reset link...</span>
                </>
              ) : (
                <span>Send Reset Link</span>
              )}
            </Button>
          </form>
        )}
      </div>
    </AuthLayout>
  );
};
