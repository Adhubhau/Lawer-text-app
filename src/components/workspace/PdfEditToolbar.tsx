import React, { useState } from 'react';
import {
  OCR_LANGUAGE_OPTIONS,
  OcrLanguageMode,
  PDF_FONT_OPTIONS,
  PDF_TEXT_COLOR_PRESETS,
  PdfEditFontFamily,
  PdfTextAlign,
  PdfTextEditOperation,
} from '../../types/pdfEditor';
import type { EditFormattingDefaults } from '../../hooks/usePdfEditSession';
import type { OcrProgressUpdate } from '../../services/pdf/pdfOcrService';

export type PdfEditSubTool = 'select_edit' | 'add_text';

interface PdfEditToolbarProps {
  activeSubTool: PdfEditSubTool;
  onChangeSubTool: (tool: PdfEditSubTool) => void;
  activePageNumber: number;
  isCurrentPageScanned: boolean;
  ocrBlockCountOnPage: number;
  selectedEdit: PdfTextEditOperation | null;
  formattingDefaults: EditFormattingDefaults;
  onUpdateFormatting: (patch: Partial<EditFormattingDefaults>) => void;
  onNudgeSelectedEdit: (dx: number, dy: number) => void;
  onRequestDeleteSelectedEdit: () => void;
  canUndoEdit: boolean;
  canRedoEdit: boolean;
  onUndoEdit: () => void;
  onRedoEdit: () => void;
  editCount: number;
  hasUnsavedChanges: boolean;
  lastSavedAt: string | null;
  savingChanges: boolean;
  exportingPdf: boolean;
  exportProgress: { percent: number; message: string } | null;
  onSaveChanges: () => void;
  onDownloadEditedPdf: () => void;
  onRevertAllEdits: () => void;
  ocrLanguage: OcrLanguageMode;
  onChangeOcrLanguage: (lang: OcrLanguageMode) => void;
  ocrBusy: boolean;
  ocrProgress: OcrProgressUpdate | null;
  onRunPageOcr: () => void;
  onExitEditMode: () => void;
}

const FONT_SIZE_PRESETS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48];

export const PdfEditToolbar: React.FC<PdfEditToolbarProps> = ({
  activeSubTool,
  onChangeSubTool,
  activePageNumber,
  isCurrentPageScanned,
  ocrBlockCountOnPage,
  selectedEdit,
  formattingDefaults,
  onUpdateFormatting,
  onNudgeSelectedEdit,
  onRequestDeleteSelectedEdit,
  canUndoEdit,
  canRedoEdit,
  onUndoEdit,
  onRedoEdit,
  editCount,
  hasUnsavedChanges,
  lastSavedAt,
  savingChanges,
  exportingPdf,
  exportProgress,
  onSaveChanges,
  onDownloadEditedPdf,
  onRevertAllEdits,
  ocrLanguage,
  onChangeOcrLanguage,
  ocrBusy,
  ocrProgress,
  onRunPageOcr,
  onExitEditMode,
}) => {
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [showOcrPanel, setShowOcrPanel] = useState(false);

  const activeFontFamily: PdfEditFontFamily =
    selectedEdit?.fontFamily ?? formattingDefaults.fontFamily;
  const activeFontSize = selectedEdit?.fontSize ?? formattingDefaults.fontSize;
  const activeBold = selectedEdit?.bold ?? formattingDefaults.bold;
  const activeItalic = selectedEdit?.italic ?? formattingDefaults.italic;
  const activeUnderline = selectedEdit?.underline ?? formattingDefaults.underline;
  const activeColor = selectedEdit?.color ?? formattingDefaults.color;
  const activeAlign: PdfTextAlign = selectedEdit?.align ?? formattingDefaults.align;

  const isOcrVisible = isCurrentPageScanned || showOcrPanel || ocrBusy || ocrBlockCountOnPage > 0;

  return (
    <div className="bg-accent-blue-soft/65 border-b border-accent-blue/35 px-gutter-sm sm:px-gutter-md py-2 flex flex-col gap-2 shrink-0">
      {/* Row 1: Edit Mode Identity, Primary Actions (Add Text, OCR, Undo/Redo, Save, Download) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary text-on-primary font-label text-label-sm tracking-wide uppercase">
            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
              edit_document
            </span>
            Edit Mode
          </span>

          <div className="inline-flex items-center rounded border border-outline-variant bg-surface-container-lowest p-0.5">
            <button
              type="button"
              onClick={() => onChangeSubTool('select_edit')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-sm font-label text-label-sm cursor-pointer transition-colors ${
                activeSubTool === 'select_edit'
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:text-primary'
              }`}
              title="Select existing PDF text to edit or delete, or click any edit box"
            >
              <span className="material-symbols-outlined text-[14px]">text_select_start</span>
              <span>Select / Edit</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeSubTool('add_text')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-sm font-label text-label-sm cursor-pointer transition-colors ${
                activeSubTool === 'add_text'
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:text-primary'
              }`}
              title="Click anywhere on a PDF page to add new Marathi, Hindi, or English text"
            >
              <span className="material-symbols-outlined text-[14px]">add_box</span>
              <span>Add Text</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowOcrPanel((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-label text-label-sm cursor-pointer transition-colors ${
              isOcrVisible
                ? 'bg-warning-container/70 border-warning/40 text-warning'
                : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant hover:text-primary'
            }`}
            title="Run OCR on scanned/image PDF pages (English, Marathi, Hindi)"
          >
            <span className="material-symbols-outlined text-[14px]">document_scanner</span>
            <span>{isCurrentPageScanned ? 'Scanned Page OCR' : 'OCR'}</span>
          </button>

          <div className="inline-flex items-center rounded border border-outline-variant bg-surface-container-lowest">
            <button
              type="button"
              onClick={onUndoEdit}
              disabled={!canUndoEdit}
              aria-label="Undo PDF text edit"
              title="Undo PDF edit"
              className={`p-1 inline-flex items-center ${
                canUndoEdit
                  ? 'text-on-surface-variant hover:text-primary cursor-pointer'
                  : 'text-outline-variant cursor-not-allowed'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">undo</span>
            </button>
            <button
              type="button"
              onClick={onRedoEdit}
              disabled={!canRedoEdit}
              aria-label="Redo PDF text edit"
              title="Redo PDF edit"
              className={`p-1 inline-flex items-center border-l border-outline-variant/60 ${
                canRedoEdit
                  ? 'text-on-surface-variant hover:text-primary cursor-pointer'
                  : 'text-outline-variant cursor-not-allowed'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">redo</span>
            </button>
          </div>
        </div>

        {/* Save, Download Edited PDF, Revert, Exit Edit Mode */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-mono-sm text-on-surface-variant px-1.5">
            {editCount} {editCount === 1 ? 'edit' : 'edits'}
            {hasUnsavedChanges
              ? ' • Unsaved'
              : lastSavedAt
              ? ' • Saved'
              : ''}
          </span>

          <button
            type="button"
            onClick={onSaveChanges}
            disabled={savingChanges || exportingPdf}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-primary bg-surface-container-lowest text-primary hover:bg-surface-container font-label text-label-sm cursor-pointer disabled:opacity-50"
            title="Save edited version separately in IndexedDB without overwriting the original PDF"
          >
            <span className="material-symbols-outlined text-[14px]">
              {savingChanges ? 'progress_activity' : 'save'}
            </span>
            <span>{savingChanges ? 'Saving...' : 'Save Changes'}</span>
          </button>

          <button
            type="button"
            onClick={onDownloadEditedPdf}
            disabled={exportingPdf || savingChanges}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-primary text-on-primary hover:bg-primary-container font-label text-label-sm cursor-pointer disabled:opacity-50"
            title="Export and download edited PDF as document_edited.pdf (original preserved)"
          >
            <span className="material-symbols-outlined text-[14px]">
              {exportingPdf ? 'progress_activity' : 'download'}
            </span>
            <span>{exportingPdf ? 'Exporting...' : 'Download Edited PDF'}</span>
          </button>

          {editCount > 0 && !confirmRevert && (
            <button
              type="button"
              onClick={() => setConfirmRevert(true)}
              className="px-2 py-1 rounded border border-outline-variant bg-surface-container-lowest text-error hover:bg-error-container/40 font-label text-label-sm cursor-pointer"
              title="Discard all edits and restore original PDF view"
            >
              Revert
            </button>
          )}

          {confirmRevert && (
            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-error-container/80 border border-error/40">
              <span className="font-label text-label-sm text-error">Discard all edits?</span>
              <button
                type="button"
                onClick={() => {
                  setConfirmRevert(false);
                  onRevertAllEdits();
                }}
                className="px-1.5 py-0.5 rounded bg-error text-white font-label text-label-sm cursor-pointer"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmRevert(false)}
                className="px-1.5 py-0.5 rounded bg-surface-container-lowest text-on-surface font-label text-label-sm cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onExitEditMode}
            className="px-2 py-1 rounded border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:text-primary font-label text-label-sm cursor-pointer"
            title="Switch back to Reading Mode"
          >
            Done
          </button>
        </div>
      </div>

      {/* Row 2: Text Formatting Controls (Font, Size, B/I/U, Color, Alignment, Positioning) */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-accent-blue/20">
        {/* Font Family */}
        <select
          aria-label="Text font family"
          value={activeFontFamily}
          onChange={(e) =>
            onUpdateFormatting({ fontFamily: e.target.value as PdfEditFontFamily })
          }
          className="h-7 px-2 rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-body text-body-sm focus:outline-none focus:border-accent-blue max-w-[215px]"
        >
          {PDF_FONT_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>

        {/* Font Size */}
        <div className="inline-flex items-center rounded border border-outline-variant bg-surface-container-lowest h-7">
          <button
            type="button"
            onClick={() => onUpdateFormatting({ fontSize: Math.max(8, activeFontSize - 1) })}
            aria-label="Decrease font size"
            className="px-1.5 h-full text-on-surface-variant hover:text-primary cursor-pointer"
          >
            −
          </button>
          <select
            aria-label="Font size in points"
            value={FONT_SIZE_PRESETS.includes(activeFontSize) ? activeFontSize : ''}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (Number.isFinite(val) && val >= 8) {
                onUpdateFormatting({ fontSize: val });
              }
            }}
            className="h-full px-1 bg-transparent font-mono text-mono-sm text-on-surface focus:outline-none"
          >
            {!FONT_SIZE_PRESETS.includes(activeFontSize) && (
              <option value="">{activeFontSize}pt</option>
            )}
            {FONT_SIZE_PRESETS.map((sz) => (
              <option key={sz} value={sz}>
                {sz}pt
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onUpdateFormatting({ fontSize: Math.min(72, activeFontSize + 1) })}
            aria-label="Increase font size"
            className="px-1.5 h-full text-on-surface-variant hover:text-primary cursor-pointer"
          >
            +
          </button>
        </div>

        {/* Bold / Italic / Underline */}
        <div className="inline-flex items-center rounded border border-outline-variant bg-surface-container-lowest h-7 overflow-hidden">
          <button
            type="button"
            onClick={() => onUpdateFormatting({ bold: !activeBold })}
            aria-label="Bold"
            title="Bold"
            className={`px-2 h-full font-bold text-body-sm cursor-pointer ${
              activeBold
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-low'
            }`}
          >
            B
          </button>
          <button
            type="button"
            onClick={() => onUpdateFormatting({ italic: !activeItalic })}
            aria-label="Italic"
            title="Italic"
            className={`px-2 h-full italic font-serif text-body-sm border-l border-outline-variant/60 cursor-pointer ${
              activeItalic
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-low'
            }`}
          >
            I
          </button>
          <button
            type="button"
            onClick={() => onUpdateFormatting({ underline: !activeUnderline })}
            aria-label="Underline"
            title="Underline"
            className={`px-2 h-full underline text-body-sm border-l border-outline-variant/60 cursor-pointer ${
              activeUnderline
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-low'
            }`}
          >
            U
          </button>
        </div>

        {/* Text Alignment */}
        <div className="inline-flex items-center rounded border border-outline-variant bg-surface-container-lowest h-7 overflow-hidden">
          {(
            [
              { id: 'left', icon: 'format_align_left', label: 'Align left' },
              { id: 'center', icon: 'format_align_center', label: 'Align center' },
              { id: 'right', icon: 'format_align_right', label: 'Align right' },
            ] as Array<{ id: PdfTextAlign; icon: string; label: string }>
          ).map((al, idx) => (
            <button
              key={al.id}
              type="button"
              onClick={() => onUpdateFormatting({ align: al.id })}
              aria-label={al.label}
              title={al.label}
              className={`px-1.5 h-full inline-flex items-center cursor-pointer ${
                idx > 0 ? 'border-l border-outline-variant/60' : ''
              } ${
                activeAlign === al.id
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:bg-surface-container-low'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">{al.icon}</span>
            </button>
          ))}
        </div>

        {/* Text Color Presets + Custom Picker */}
        <div className="inline-flex items-center gap-1 px-1.5 h-7 rounded border border-outline-variant bg-surface-container-lowest">
          {PDF_TEXT_COLOR_PRESETS.map((preset) => (
            <button
              key={preset.hex}
              type="button"
              onClick={() => onUpdateFormatting({ color: preset.hex })}
              aria-label={`Text color ${preset.label}`}
              title={preset.label}
              style={{ backgroundColor: preset.hex }}
              className={`w-3.5 h-3.5 rounded-full cursor-pointer ${
                activeColor.toLowerCase() === preset.hex.toLowerCase()
                  ? 'ring-2 ring-accent-blue ring-offset-1'
                  : ''
              }`}
            />
          ))}
          <input
            type="color"
            value={activeColor}
            onChange={(e) => onUpdateFormatting({ color: e.target.value })}
            aria-label="Custom text color"
            title="Custom text color"
            className="w-4 h-4 p-0 border-0 bg-transparent cursor-pointer"
          />
        </div>

        {/* Fine-Tune Position & Delete Selected Edit */}
        {selectedEdit && (
          <div className="inline-flex items-center gap-1 ml-auto">
            <div
              className="inline-flex items-center rounded border border-outline-variant bg-surface-container-lowest h-7 overflow-hidden"
              title="Nudge selected text position"
            >
              <button
                type="button"
                onClick={() => onNudgeSelectedEdit(-0.005, 0)}
                aria-label="Move text left"
                className="px-1 h-full text-on-surface-variant hover:text-primary cursor-pointer"
              >
                ←
              </button>
              <button
                type="button"
                onClick={() => onNudgeSelectedEdit(0, -0.004)}
                aria-label="Move text up"
                className="px-1 h-full border-l border-outline-variant/60 text-on-surface-variant hover:text-primary cursor-pointer"
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() => onNudgeSelectedEdit(0, 0.004)}
                aria-label="Move text down"
                className="px-1 h-full border-l border-outline-variant/60 text-on-surface-variant hover:text-primary cursor-pointer"
              >
                ↓
              </button>
              <button
                type="button"
                onClick={() => onNudgeSelectedEdit(0.005, 0)}
                aria-label="Move text right"
                className="px-1 h-full border-l border-outline-variant/60 text-on-surface-variant hover:text-primary cursor-pointer"
              >
                →
              </button>
            </div>
            <button
              type="button"
              onClick={onRequestDeleteSelectedEdit}
              className="inline-flex items-center gap-0.5 px-2 h-7 rounded border border-error/40 bg-error-container/40 text-error hover:bg-error-container font-label text-label-sm cursor-pointer"
              title="Remove this text edit box"
            >
              <span className="material-symbols-outlined text-[14px]">delete</span>
              <span>Remove</span>
            </button>
          </div>
        )}
      </div>

      {/* Row 3: Scanned Page OCR Strip (visible when page is scanned or user opens OCR tools) */}
      {isOcrVisible && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-accent-blue/20 bg-surface-container-lowest/90 rounded px-2.5 py-1.5">
          <div className="flex flex-wrap items-center gap-2 text-body-sm text-on-surface">
            <span className="material-symbols-outlined text-[16px] text-warning" aria-hidden="true">
              document_scanner
            </span>
            <span>
              {isCurrentPageScanned
                ? `Page ${activePageNumber} appears to be a scanned/image page.`
                : `Run OCR on Page ${activePageNumber} to recognize text in images or scans.`}
            </span>
            {ocrBlockCountOnPage > 0 && (
              <span className="font-mono text-mono-sm text-success">
                ({ocrBlockCountOnPage} lines recognized — click any dashed box to edit)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="OCR Language"
              value={ocrLanguage}
              disabled={ocrBusy}
              onChange={(e) => onChangeOcrLanguage(e.target.value as OcrLanguageMode)}
              className="h-7 px-2 rounded border border-outline-variant bg-surface-container-lowest text-on-surface text-body-sm focus:outline-none focus:border-accent-blue"
            >
              {OCR_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onRunPageOcr}
              disabled={ocrBusy}
              className="inline-flex items-center gap-1 px-2.5 h-7 rounded bg-primary text-on-primary hover:bg-primary-container font-label text-label-sm cursor-pointer disabled:opacity-50"
            >
              <span
                className={`material-symbols-outlined text-[14px] ${ocrBusy ? 'animate-spin' : ''}`}
                aria-hidden="true"
              >
                {ocrBusy ? 'progress_activity' : 'document_scanner'}
              </span>
              <span>
                {ocrBusy ? 'Running OCR...' : `Run OCR (Page ${activePageNumber})`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Live Progress Bar for OCR or PDF Export */}
      {(ocrProgress || exportProgress) && (
        <div className="flex flex-col gap-1 bg-surface-container-lowest border border-outline-variant rounded px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-2 font-mono text-mono-sm text-primary">
            <span className="truncate">
              {ocrProgress ? ocrProgress.stage : exportProgress?.message}
            </span>
            <span className="tabular-nums shrink-0">
              {ocrProgress ? ocrProgress.percent : exportProgress?.percent}%
            </span>
          </div>
          <div className="w-full h-1.5 bg-surface-container rounded-full overflow-hidden">
            <div
              className="h-full bg-accent-blue transition-all duration-200"
              style={{
                width: `${Math.min(
                  100,
                  Math.max(4, ocrProgress ? ocrProgress.percent : exportProgress?.percent ?? 0)
                )}%`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
