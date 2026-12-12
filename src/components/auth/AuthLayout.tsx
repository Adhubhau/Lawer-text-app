import React from 'react';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const GoogleLogoIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1z"
    />
    <path
      fill="#EA4335"
      d="M12 4.76c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.94 1.19 15.23 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1C6.23 6.87 8.88 4.76 12 4.76z"
    />
  </svg>
);

export const AuthLayout: React.FC<AuthLayoutProps> = ({
  title,
  subtitle,
  children,
  footer,
}) => {
  return (
    <div className="min-h-[100dvh] bg-surface text-on-surface grid grid-cols-1 lg:grid-cols-12">
      {/* Left Architectural Brand Panel (Desktop / Laptop) */}
      <aside className="hidden lg:flex lg:col-span-5 bg-primary text-on-primary flex-col justify-between p-10 xl:p-12 relative overflow-hidden border-r border-primary-container">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded bg-on-primary text-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              balance
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-[26px] font-bold leading-none tracking-tight text-on-primary">
              Lawyer Text
            </span>
            <span className="font-mono text-mono-sm text-on-primary-container/80 mt-1">
              LEGAL PDF RESEARCH WORKSPACE
            </span>
          </div>
        </div>

        <div className="my-auto py-10 max-w-md">
          <div className="h-px w-12 bg-inverse-primary/60 mb-6" />
          <h1 className="font-headline text-display-lg text-on-primary">
            Precision citation mapping for appellate and chambers research.
          </h1>
          <p className="font-body text-body-lg text-on-primary-container/90 mt-5">
            Annotate judgments, link authoritative paragraphs directly to your argument canvas, and organize private case files in one distraction-free desk.
          </p>

          <dl className="mt-10 border-t border-on-primary/15 pt-6 flex flex-col gap-5">
            <div className="flex items-start gap-3">
              <span
                className="material-symbols-outlined text-[18px] text-inverse-primary mt-0.5 shrink-0"
                aria-hidden="true"
              >
                menu_book
              </span>
              <div>
                <dt className="font-title text-title-sm text-on-primary">
                  Synchronized PDF &amp; Canvas Desk
                </dt>
                <dd className="font-body text-body-sm text-on-primary-container/80 mt-0.5">
                  Jump straight from any research card back to the exact cited judgment paragraph.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <span
                className="material-symbols-outlined text-[18px] text-inverse-primary mt-0.5 shrink-0"
                aria-hidden="true"
              >
                lock
              </span>
              <div>
                <dt className="font-title text-title-sm text-on-primary">
                  Private Counsel Isolation
                </dt>
                <dd className="font-body text-body-sm text-on-primary-container/80 mt-0.5">
                  Authenticated access protects every matter, brief, and uploaded legal authority.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <span
                className="material-symbols-outlined text-[18px] text-inverse-primary mt-0.5 shrink-0"
                aria-hidden="true"
              >
                ios_share
              </span>
              <div>
                <dt className="font-title text-title-sm text-on-primary">
                  Court-Ready Brief Export
                </dt>
                <dd className="font-body text-body-sm text-on-primary-container/80 mt-0.5">
                  Compile structured authorities and submissions into clean Markdown or JSON briefs.
                </dd>
              </div>
            </div>
          </dl>
        </div>

        <div className="border-t border-on-primary/15 pt-5 flex items-center justify-between font-mono text-mono-sm text-on-primary-container/70">
          <span>CHAMBERS EDITION</span>
          <span>END-TO-END PRIVATE AUTH</span>
        </div>
      </aside>

      {/* Right Authentication Form Surface */}
      <main className="lg:col-span-7 flex flex-col min-h-[100dvh] bg-surface canvas-dot-grid">
        {/* Compact Brand Bar (Mobile & Tablet) */}
        <header className="lg:hidden bg-surface-container-lowest border-b border-outline-variant px-5 py-3.5 flex items-center gap-3">
          <div className="w-8 h-8 rounded bg-primary text-on-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              balance
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-[20px] font-bold text-primary leading-none">
              Lawyer Text
            </span>
            <span className="font-mono text-[10px] text-on-surface-variant tracking-wide mt-0.5">
              LEGAL PDF RESEARCH WORKSPACE
            </span>
          </div>
        </header>

        <div className="flex-1 flex items-center justify-center p-5 sm:p-8 lg:p-12">
          <div className="w-full max-w-[440px]">
            <div className="bg-surface-container-lowest border border-outline-variant rounded-lg shadow-sm overflow-hidden">
              <div className="px-6 sm:px-8 pt-7 pb-5 border-b border-surface-container bg-surface-container-low/50">
                <h2 className="font-headline text-headline-lg text-primary">{title}</h2>
                <p className="font-body text-body-md text-on-surface-variant mt-1.5">
                  {subtitle}
                </p>
              </div>

              <div className="px-6 sm:px-8 py-6">{children}</div>
            </div>

            {footer && (
              <div className="mt-5 text-center font-body text-body-sm text-on-surface-variant">
                {footer}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
