import React, { useEffect, useState } from 'react';
import { AnnotationColor } from '../../types/workspace';

export interface PdfSelectionToolbarProps {
  selectedText: string;
  pageNumber: number;
  paragraphNumber: string;
  activeColor: AnnotationColor;
  anchorPoint?: { x: number; y: number } | null;
  hasCanvasRects: boolean;
  confirmDeleteSelection: boolean;
  onHighlight: (color: AnnotationColor) => void;
  onUnderline: () => void;
  onStrikeout: () => void;
  onCreateNote: (options: { tags: string[]; color: AnnotationColor; autoFocusComment: boolean }) => void;
  onSendToResearchWorkspace: (options: { tags: string[]; color: AnnotationColor }) => void;
  onCopy: () => void;
  onEditText?: () => void;
  onRequestDeleteText?: () => void;
  onConfirmDeleteText?: () => void;
  onCancelDeleteText?: () => void;
  onDismiss: () => void;
}

const COLOR_SWATCHES: Array<{ color: AnnotationColor; label: string; bg: string; ring: string }> = [
  { color: 'amber', label: 'Amber highlight', bg: 'bg-amber-300', ring: 'ring-amber-600' },
  { color: 'blue', label: 'Blue highlight', bg: 'bg-sky-300', ring: 'ring-sky-600' },
  { color: 'emerald', label: 'Green highlight', bg: 'bg-emerald-300', ring: 'ring-emerald-600' },
  { color: 'rose', label: 'Rose highlight', bg: 'bg-rose-300', ring: 'ring-rose-600' },
];

/**
 * Floating contextual toolbar anchored near selected PDF text.
 * Provides instant Highlight, Underline, Strikeout, Add Tag, Create Note,
 * Send to Research Workspace, Copy, and (when in PDF canvas mode) Edit/Delete Text.
 */
export const PdfSelectionToolbar: React.FC<PdfSelectionToolbarProps> = ({
  selectedText,
  pageNumber,
  paragraphNumber,
  activeColor,
  anchorPoint,
  hasCanvasRects,
  confirmDeleteSelection,
  onHighlight,
  onUnderline,
  onStrikeout,
  onCreateNote,
  onSendToResearchWorkspace,
  onCopy,
  onEditText,
  onRequestDeleteText,
  onConfirmDeleteText,
  onCancelDeleteText,
  onDismiss,
}) => {
  const [selectedColor, setSelectedColor] = useState<AnnotationColor>(activeColor);
  const [tagInputOpen, setTagInputOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [pendingTags, setPendingTags] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setSelectedColor(activeColor);
  }, [activeColor]);

  useEffect(() => {
    setCopied(false);
    setTagInputOpen(false);
    setTagDraft('');
    setPendingTags([]);
  }, [selectedText, pageNumber]);

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tagDraft.trim().replace(/^#+/, '');
    if (!cleaned) return;
    if (!pendingTags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      setPendingTags((prev) => [...prev, cleaned].slice(0, 8));
    }
    setTagDraft('');
  };

  const handleCopyClick = () => {
    onCopy();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  // Compute viewport-clamped floating position when anchorPoint is available
  const useFloatingPosition =
    Boolean(anchorPoint) && typeof window !== 'undefined' && window.innerWidth >= 640;

  let floatingStyle: React.CSSProperties | undefined;
  if (useFloatingPosition && anchorPoint) {
    const toolbarEstWidth = 540;
    const minLeft = 16;
    const maxLeft = Math.max(minLeft, window.innerWidth - toolbarEstWidth - 16);
    const left = Math.max(minLeft, Math.min(maxLeft, anchorPoint.x - toolbarEstWidth / 2));
    const placeAbove = anchorPoint.y > 160;
    const top = placeAbove
      ? Math.max(68, anchorPoint.y - 84)
      : Math.min(window.innerHeight - 120, anchorPoint.y + 28);
    floatingStyle = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      zIndex: 55,
    };
  }

  return (
    <div
      role="toolbar"
      aria-label="Selected PDF text actions"
      style={floatingStyle}
      onMouseDown={(e) => {
        // Keep text selection alive unless clicking inside an input
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          e.preventDefault();
        }
      }}
      className={
        useFloatingPosition
          ? 'max-w-[calc(100vw-32px)] bg-surface-container-lowest border border-outline-variant rounded-md shadow-[0_10px_28px_rgba(0,32,70,0.16)] px-2.5 py-2 flex flex-col gap-1.5'
          : 'bg-surface-container-lowest border-b border-outline-variant px-3 py-2 flex flex-col gap-1.5 shrink-0'
      }
    >
      {/* Top row: excerpt preview + quick color dots + dismiss */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-1.5 text-body-sm text-on-surface-variant">
          <span className="font-mono text-[11px] text-primary tabular-nums shrink-0">
            p. {pageNumber}
            {paragraphNumber && paragraphNumber !== String(pageNumber) ? ` · ¶${paragraphNumber}` : ''}
          </span>
          <span className="text-outline-variant shrink-0">·</span>
          <span className="truncate max-w-[260px] sm:max-w-[320px] font-body text-xs text-on-surface">
            “{selectedText}”
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {COLOR_SWATCHES.map((swatch) => (
            <button
              key={swatch.color}
              type="button"
              onClick={() => {
                setSelectedColor(swatch.color);
                onHighlight(swatch.color);
              }}
              title={swatch.label}
              aria-label={swatch.label}
              className={`w-4 h-4 rounded-full ${swatch.bg} border border-black/15 cursor-pointer transition-transform hover:scale-110 ${
                selectedColor === swatch.color ? `ring-2 ${swatch.ring} ring-offset-1` : ''
              }`}
            />
          ))}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close selection toolbar"
            className="ml-1 w-6 h-6 inline-flex items-center justify-center rounded text-on-surface-variant hover:text-primary hover:bg-surface-container cursor-pointer"
          >
            <span className="material-symbols-outlined text-[15px]">close</span>
          </button>
        </div>
      </div>

      {/* Primary actions row */}
      <div className="flex items-center flex-wrap gap-1">
        <button
          type="button"
          onClick={() => onHighlight(selectedColor)}
          className="inline-flex items-center gap-1 px-2 h-7 rounded-sm bg-surface-container-low hover:bg-surface-container text-on-surface border border-outline-variant/80 font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">ink_highlighter</span>
          <span>Highlight</span>
        </button>

        <button
          type="button"
          onClick={onUnderline}
          className="inline-flex items-center gap-1 px-2 h-7 rounded-sm bg-surface-container-low hover:bg-surface-container text-on-surface border border-outline-variant/80 font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">format_underlined</span>
          <span>Underline</span>
        </button>

        <button
          type="button"
          onClick={onStrikeout}
          className="inline-flex items-center gap-1 px-2 h-7 rounded-sm bg-surface-container-low hover:bg-surface-container text-on-surface border border-outline-variant/80 font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">strikethrough_s</span>
          <span>Strikeout</span>
        </button>

        <button
          type="button"
          onClick={() => setTagInputOpen((prev) => !prev)}
          aria-expanded={tagInputOpen}
          className={`inline-flex items-center gap-1 px-2 h-7 rounded-sm border font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer ${
            tagInputOpen || pendingTags.length > 0
              ? 'bg-primary/10 border-primary text-primary'
              : 'bg-surface-container-low hover:bg-surface-container text-on-surface border-outline-variant/80'
          }`}
        >
          <span className="material-symbols-outlined text-[14px]">sell</span>
          <span>{pendingTags.length > 0 ? `Tags (${pendingTags.length})` : 'Add Tag'}</span>
        </button>

        <button
          type="button"
          onClick={() =>
            onCreateNote({
              tags: pendingTags,
              color: selectedColor,
              autoFocusComment: true,
            })
          }
          className="inline-flex items-center gap-1 px-2.5 h-7 rounded-sm bg-surface-container-low hover:bg-surface-container text-primary border border-primary/40 font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">edit_note</span>
          <span>Create Note</span>
        </button>

        <button
          type="button"
          onClick={() =>
            onSendToResearchWorkspace({
              tags: pendingTags,
              color: selectedColor,
            })
          }
          className="inline-flex items-center gap-1 px-2.5 h-7 rounded-sm bg-primary text-on-primary hover:bg-primary-container font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">send</span>
          <span>Send to Notes</span>
        </button>

        <button
          type="button"
          onClick={handleCopyClick}
          className="inline-flex items-center gap-1 px-2 h-7 rounded-sm bg-surface-container-low hover:bg-surface-container text-on-surface border border-outline-variant/80 font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">
            {copied ? 'check' : 'content_copy'}
          </span>
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>

        {hasCanvasRects && onEditText && (
          <button
            type="button"
            onClick={onEditText}
            className="inline-flex items-center gap-1 px-2 h-7 rounded-sm bg-surface-container-low hover:bg-surface-container text-primary border border-outline-variant/80 font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
            title="Edit selected PDF text"
          >
            <span className="material-symbols-outlined text-[14px]">edit</span>
            <span>Edit PDF</span>
          </button>
        )}

        {hasCanvasRects && onRequestDeleteText && !confirmDeleteSelection && (
          <button
            type="button"
            onClick={onRequestDeleteText}
            className="inline-flex items-center gap-1 px-2 h-7 rounded-sm bg-surface-container-low hover:bg-error-container/30 text-error border border-error/30 font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
            title="Delete selected PDF text"
          >
            <span className="material-symbols-outlined text-[14px]">delete</span>
          </button>
        )}

        {hasCanvasRects && confirmDeleteSelection && onConfirmDeleteText && onCancelDeleteText && (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={onConfirmDeleteText}
              className="inline-flex items-center gap-1 px-2 h-7 rounded-sm bg-error text-on-error font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
            >
              Confirm Delete
            </button>
            <button
              type="button"
              onClick={onCancelDeleteText}
              className="px-2 h-7 rounded-sm border border-outline-variant text-on-surface-variant font-label text-label-sm whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {/* Optional inline tag drawer */}
      {tagInputOpen && (
        <div className="pt-1.5 border-t border-outline-variant/60 flex flex-wrap items-center gap-1.5">
          <form onSubmit={handleAddTag} className="flex items-center gap-1">
            <input
              type="text"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              placeholder="Add tag (e.g., Precedent, Issue 2)..."
              className="h-7 px-2 text-xs rounded-sm border border-outline-variant bg-surface-container-low text-on-surface focus:outline-none focus:border-primary w-48"
              autoFocus
            />
            <button
              type="submit"
              className="h-7 px-2 rounded-sm bg-surface-container border border-outline-variant text-primary font-label text-label-sm hover:border-primary cursor-pointer whitespace-nowrap shrink-0"
            >
              Add
            </button>
          </form>
          {pendingTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setPendingTags((prev) => prev.filter((t) => t !== tag))}
              className="inline-flex items-center gap-1 px-2 h-6 rounded-sm bg-primary/10 text-primary font-label text-[11px] hover:bg-primary/20 cursor-pointer"
              title="Remove tag"
            >
              <span>#{tag}</span>
              <span className="material-symbols-outlined text-[12px]">close</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
