import React, { useEffect, useRef } from 'react';
import {
  getCssFontFamily,
  OcrRecognizedBlock,
  PdfTextEditOperation,
} from '../../types/pdfEditor';
import { PdfEditSubTool } from './PdfEditToolbar';

interface PdfPageEditLayerProps {
  pageNumber: number;
  pageWidthCss: number;
  pageHeightCss: number;
  scale: number;
  editMode: boolean;
  editSubTool: PdfEditSubTool;
  pageEdits: PdfTextEditOperation[];
  ocrBlocks: OcrRecognizedBlock[];
  selectedEditId: string | null;
  onSelectEdit: (editId: string | null) => void;
  onUpdateEdit: (
    editId: string,
    patch: Partial<PdfTextEditOperation>,
    recordHistory?: boolean
  ) => void;
  onClickAddTextAt: (pageNumber: number, x: number, y: number) => void;
  onClickOcrBlock: (block: OcrRecognizedBlock) => void;
}

/**
 * Interactive PDF text editing layer rendered accurately over a PDF.js canvas page.
 * - Renders background masks + formatted Devanagari/Latin replacement/added text in both modes.
 * - In Edit Mode, enables drag repositioning, width resizing, inline IME text editing,
 *   click-anywhere Add Text placement, and clickable OCR blocks on scanned pages.
 */
export const PdfPageEditLayer: React.FC<PdfPageEditLayerProps> = ({
  pageNumber,
  pageWidthCss,
  pageHeightCss,
  scale,
  editMode,
  editSubTool,
  pageEdits,
  ocrBlocks,
  selectedEditId,
  onSelectEdit,
  onUpdateEdit,
  onClickAddTextAt,
  onClickOcrBlock,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const activePointerCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      activePointerCleanupRef.current?.();
      activePointerCleanupRef.current = null;
    };
  }, []);

  const handleLayerBackgroundClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editMode) return;
    if (e.target !== e.currentTarget) return;

    if (editSubTool === 'add_text' && layerRef.current) {
      const rect = layerRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const x = Math.max(0.02, Math.min(0.82, (e.clientX - rect.left) / rect.width));
        const y = Math.max(0.02, Math.min(0.92, (e.clientY - rect.top) / rect.height));
        onClickAddTextAt(pageNumber, x, y);
        return;
      }
    }

    onSelectEdit(null);
  };

  const startDragMove = (
    e: React.PointerEvent<HTMLDivElement>,
    edit: PdfTextEditOperation
  ) => {
    if (!editMode) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectEdit(edit.id);

    activePointerCleanupRef.current?.();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = edit.x;
    const startY = edit.y;
    const safeW = Math.max(1, pageWidthCss);
    const safeH = Math.max(1, pageHeightCss);

    const onMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startClientX) / safeW;
      const dy = (moveEvent.clientY - startClientY) / safeH;
      const nextX = Math.max(0, Math.min(1 - Math.min(edit.width, 0.95), startX + dx));
      const nextY = Math.max(0, Math.min(0.96, startY + dy));
      onUpdateEdit(edit.id, { x: nextX, y: nextY }, false);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
    };

    const onUp = (upEvent: PointerEvent) => {
      cleanup();
      const dx = (upEvent.clientX - startClientX) / safeW;
      const dy = (upEvent.clientY - startClientY) / safeH;
      if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
        const nextX = Math.max(0, Math.min(1 - Math.min(edit.width, 0.95), startX + dx));
        const nextY = Math.max(0, Math.min(0.96, startY + dy));
        onUpdateEdit(edit.id, { x: nextX, y: nextY }, true);
      }
    };

    const onCancel = () => {
      cleanup();
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const startResizeWidth = (
    e: React.PointerEvent<HTMLDivElement>,
    edit: PdfTextEditOperation
  ) => {
    if (!editMode) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectEdit(edit.id);

    activePointerCleanupRef.current?.();

    const startClientX = e.clientX;
    const startWidth = edit.width;
    const safeW = Math.max(1, pageWidthCss);

    const onMove = (moveEvent: PointerEvent) => {
      const dw = (moveEvent.clientX - startClientX) / safeW;
      const nextWidth = Math.max(0.08, Math.min(1 - edit.x, startWidth + dw));
      onUpdateEdit(edit.id, { width: nextWidth }, false);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
    };

    const onUp = (upEvent: PointerEvent) => {
      cleanup();
      const dw = (upEvent.clientX - startClientX) / safeW;
      const nextWidth = Math.max(0.08, Math.min(1 - edit.x, startWidth + dw));
      onUpdateEdit(edit.id, { width: nextWidth }, true);
    };

    const onCancel = () => {
      cleanup();
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // Track which OCR blocks already have an active replacement edit so we don't duplicate
  const editedOcrIds = new Set(
    pageEdits.map((e) => e.sourceOcrBlockId).filter((id): id is string => Boolean(id))
  );

  const isAddTextClickLayer = editMode && editSubTool === 'add_text';

  return (
    <div
      ref={layerRef}
      onClick={handleLayerBackgroundClick}
      className={`absolute inset-0 z-[5] ${
        isAddTextClickLayer ? 'pointer-events-auto cursor-text' : 'pointer-events-none'
      }`}
    >
      {/* 1. Opaque Background Masks for Replaced / Deleted / OCR-Replaced Text */}
      {pageEdits.map((edit) => {
        if (edit.kind !== 'replace' && edit.kind !== 'delete' && edit.kind !== 'ocr_replace') {
          return null;
        }
        const rects =
          edit.maskRects && edit.maskRects.length > 0
            ? edit.maskRects
            : [{ x: edit.x, y: edit.y, width: edit.width, height: edit.height }];

        return rects.map((r, idx) => (
          <div
            key={`mask-${edit.id}-${idx}`}
            onClick={(e) => {
              if (!editMode) return;
              e.stopPropagation();
              onSelectEdit(edit.id);
            }}
            style={{
              left: `${Math.max(0, r.x * 100 - 0.25)}%`,
              top: `${Math.max(0, r.y * 100 - 0.2)}%`,
              width: `${Math.min(100, r.width * 100 + 0.5)}%`,
              height: `${Math.min(100, r.height * 100 + 0.4)}%`,
              backgroundColor: edit.backgroundColor || '#FFFFFF',
            }}
            className={`absolute ${
              editMode && edit.kind === 'delete'
                ? 'pointer-events-auto cursor-pointer border border-dashed border-error/50'
                : 'pointer-events-none'
            } ${
              editMode && selectedEditId === edit.id && edit.kind === 'delete'
                ? 'ring-2 ring-error/70'
                : ''
            }`}
            title={
              editMode && edit.kind === 'delete'
                ? `Deleted text${edit.originalText ? `: "${edit.originalText}"` : ''} (click to select or undo)`
                : undefined
            }
          />
        ));
      })}

      {/* 2. Clickable OCR Recognized Text Blocks (visible in Edit Mode on scanned pages) */}
      {editMode &&
        ocrBlocks.map((block) => {
          if (editedOcrIds.has(block.id)) return null;
          return (
            <button
              key={block.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClickOcrBlock(block);
              }}
              style={{
                left: `${block.x * 100}%`,
                top: `${block.y * 100}%`,
                width: `${block.width * 100}%`,
                height: `${block.height * 100}%`,
              }}
              title={`OCR (${block.confidence}%): "${block.text}" — Click to edit or replace`}
              className="pointer-events-auto absolute border border-dashed border-warning/80 bg-warning-container/20 hover:bg-warning-container/45 hover:border-accent-blue rounded-[2px] cursor-pointer transition-colors"
            />
          );
        })}

      {/* 3. Interactive & Rendered Text Edit Boxes */}
      {pageEdits.map((edit) => {
        if (edit.kind === 'delete') return null;
        const isSelected = editMode && selectedEditId === edit.id;
        const cssFontSize = Math.max(8, edit.fontSize * scale);
        const cssFontFamily = getCssFontFamily(edit.fontFamily, edit.text);

        return (
          <div
            key={edit.id}
            onClick={(e) => {
              if (!editMode) return;
              e.stopPropagation();
              onSelectEdit(edit.id);
            }}
            style={{
              left: `${edit.x * 100}%`,
              top: `${edit.y * 100}%`,
              width: `${edit.width * 100}%`,
              minHeight: `${Math.max(cssFontSize * 1.3, edit.height * pageHeightCss)}px`,
            }}
            className={`absolute ${
              editMode ? 'pointer-events-auto' : 'pointer-events-none'
            } ${
              isSelected
                ? 'ring-2 ring-accent-blue bg-white/90 shadow-md z-[8] rounded-[2px]'
                : editMode
                ? 'border border-dashed border-accent-blue/65 hover:border-accent-blue rounded-[2px] z-[6]'
                : 'z-[6]'
            }`}
          >
            {/* Drag Handle Bar when Selected in Edit Mode */}
            {isSelected && (
              <div
                onPointerDown={(e) => startDragMove(e, edit)}
                className="absolute -top-5 left-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-t bg-accent-blue text-white font-mono text-[10px] cursor-grab active:cursor-grabbing select-none whitespace-nowrap shadow-sm"
                title="Drag to reposition text"
              >
                <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                  drag_indicator
                </span>
                <span>
                  {edit.kind === 'add'
                    ? 'Added Text'
                    : edit.kind === 'ocr_replace'
                    ? 'OCR Edit'
                    : 'Edited Text'}
                </span>
              </div>
            )}

            {/* Editable Textarea when Selected in Edit Mode, or Crisp Rendered Text */}
            {isSelected ? (
              <textarea
                value={edit.text}
                autoFocus
                rows={Math.max(1, edit.text.split('\n').length)}
                onChange={(e) =>
                  onUpdateEdit(edit.id, { text: e.target.value }, true)
                }
                onClick={(e) => e.stopPropagation()}
                placeholder="Type Marathi, Hindi, or English text..."
                style={{
                  fontFamily: cssFontFamily,
                  fontSize: `${cssFontSize}px`,
                  lineHeight: edit.lineHeight || 1.25,
                  fontWeight: edit.bold ? 700 : 400,
                  fontStyle: edit.italic ? 'italic' : 'normal',
                  textDecoration: edit.underline ? 'underline' : 'none',
                  color: edit.color,
                  textAlign: edit.align,
                }}
                className="w-full min-h-full bg-transparent resize-y focus:outline-none p-0.5 overflow-hidden"
              />
            ) : (
              <div
                onPointerDown={(e) => {
                  if (editMode) startDragMove(e, edit);
                }}
                style={{
                  fontFamily: cssFontFamily,
                  fontSize: `${cssFontSize}px`,
                  lineHeight: edit.lineHeight || 1.25,
                  fontWeight: edit.bold ? 700 : 400,
                  fontStyle: edit.italic ? 'italic' : 'normal',
                  textDecoration: edit.underline ? 'underline' : 'none',
                  color: edit.color,
                  textAlign: edit.align,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
                className={`w-full h-full ${editMode ? 'cursor-move' : ''}`}
              >
                {edit.text}
              </div>
            )}

            {/* Right-Edge Width Resize Handle */}
            {isSelected && (
              <div
                onPointerDown={(e) => startResizeWidth(e, edit)}
                title="Drag to resize text box width"
                className="absolute top-1/2 -right-1.5 -translate-y-1/2 w-3 h-6 rounded-full bg-accent-blue border-2 border-white cursor-ew-resize shadow"
              />
            )}
          </div>
        );
      })}
    </div>
  );
};
