import React, { useState } from 'react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  /** Compact variant for top toolbar; full variant for settings panel */
  variant?: 'toolbar' | 'settings';
}

/**
 * Install Lawyer Text as a standalone desktop or mobile PWA.
 * Automatically hides when already running in standalone installed mode.
 */
export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'toolbar' }) => {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [installing, setInstalling] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (!isInstallable && !isIOS) {
    return null;
  }

  const handleClick = async () => {
    if (isIOS && !isInstallable) {
      setShowIosGuide((prev) => !prev);
      return;
    }
    setInstalling(true);
    try {
      await promptInstall();
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={installing}
        title="Install Lawyer Text on this device for fast offline access"
        className={
          variant === 'settings'
            ? 'inline-flex items-center gap-2 px-3.5 py-2 rounded bg-primary text-on-primary hover:bg-primary-container font-label text-label-md cursor-pointer transition-colors disabled:opacity-50'
            : 'inline-flex items-center gap-1 px-2.5 py-gutter-xs rounded border border-outline-variant bg-surface-container-low text-primary hover:border-primary font-label text-label-sm cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50'
        }
      >
        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
          install_desktop
        </span>
        <span className={variant === 'toolbar' ? 'hidden lg:inline' : ''}>
          {installing ? 'Installing...' : 'Install App'}
        </span>
      </button>

      {showIosGuide && isIOS && (
        <div
          role="dialog"
          aria-label="Install Lawyer Text on iOS"
          className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-2rem)] bg-surface-container-lowest border border-outline-variant rounded-lg shadow-xl p-3.5 z-40 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2 border-b border-surface-container pb-1.5">
            <span className="font-title text-title-sm text-primary">Install on iPad / iPhone</span>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              aria-label="Close install instructions"
              className="text-on-surface-variant hover:text-primary cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
          <p className="text-body-sm text-on-surface-variant leading-relaxed">
            In Safari, tap the <strong>Share</strong> icon in the browser toolbar, then select{' '}
            <strong>Add to Home Screen</strong> to launch Lawyer Text in full-screen standalone mode.
          </p>
        </div>
      )}
    </div>
  );
};
