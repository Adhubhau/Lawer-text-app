import React from 'react';

export type ResponsivePaneMode = 'pdf' | 'canvas' | 'split';

interface MobilePaneSwitcherProps {
  mode: ResponsivePaneMode;
  onChangeMode: (mode: ResponsivePaneMode) => void;
  cardCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}

export const MobilePaneSwitcher: React.FC<MobilePaneSwitcherProps> = ({
  mode,
  onChangeMode,
  cardCount,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}) => {
  return (
    <div className="lg:hidden bg-surface-container-lowest border-b border-outline-variant px-gutter-sm sm:px-gutter-md py-2 flex items-center justify-between gap-2 shrink-0 z-10">
      <div
        role="tablist"
        aria-label="Workspace view switcher"
        className="flex items-center gap-1 bg-surface-container-low p-1 rounded border border-outline-variant"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'pdf'}
          onClick={() => onChangeMode('pdf')}
          className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-sm font-label text-label-md transition-colors cursor-pointer whitespace-nowrap ${
            mode === 'pdf'
              ? 'bg-surface-container-lowest text-primary shadow-xs border border-outline-variant/60'
              : 'text-on-surface-variant hover:text-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            picture_as_pdf
          </span>
          <span>PDF Reader</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'canvas'}
          onClick={() => onChangeMode('canvas')}
          className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-sm font-label text-label-md transition-colors cursor-pointer whitespace-nowrap ${
            mode === 'canvas'
              ? 'bg-surface-container-lowest text-primary shadow-xs border border-outline-variant/60'
              : 'text-on-surface-variant hover:text-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            space_dashboard
          </span>
          <span>Canvas</span>
          <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
            ({cardCount})
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'split'}
          onClick={() => onChangeMode('split')}
          className={`hidden md:inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-sm font-label text-label-md transition-colors cursor-pointer whitespace-nowrap ${
            mode === 'split'
              ? 'bg-surface-container-lowest text-primary shadow-xs border border-outline-variant/60'
              : 'text-on-surface-variant hover:text-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            vertical_split
          </span>
          <span>Split</span>
        </button>
      </div>

      {/* Compact Undo / Redo for mobile phones where TopToolbar hides them */}
      <div className="flex md:hidden items-center gap-1 bg-surface-container-low p-1 rounded border border-outline-variant">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
          className={`w-9 h-9 inline-flex items-center justify-center rounded-sm ${
            canUndo
              ? 'text-on-surface-variant hover:text-primary cursor-pointer'
              : 'text-outline-variant cursor-not-allowed'
          }`}
        >
          <span className="material-symbols-outlined text-[18px]">undo</span>
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo"
          className={`w-9 h-9 inline-flex items-center justify-center rounded-sm ${
            canRedo
              ? 'text-on-surface-variant hover:text-primary cursor-pointer'
              : 'text-outline-variant cursor-not-allowed'
          }`}
        >
          <span className="material-symbols-outlined text-[18px]">redo</span>
        </button>
      </div>
    </div>
  );
};
