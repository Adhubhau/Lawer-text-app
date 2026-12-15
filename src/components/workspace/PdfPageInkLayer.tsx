import React, { useCallback, useEffect, useRef } from 'react';
import {
  extractCoalescedInkPoints,
  hitTestStrokesForEraser,
  renderStrokeOnCanvas,
  shouldAcceptInkPointer,
} from '../../services/pdf/pdfInkEngine';
import {
  FreehandStroke,
  PdfInkSettings,
  PdfStrokePoint,
  StrokeCoordSpace,
} from '../../types/workspace';

interface PdfPageInkLayerProps {
  pageNumber: number;
  width: number;
  height: number;
  strokes: FreehandStroke[];
  interactiveMode: 'none' | 'draw' | 'eraser';
  inkSettings: PdfInkSettings;
  onCommitStroke: (
    pageNumber: number,
    points: PdfStrokePoint[],
    options: {
      color: string;
      width: number;
      opacity: number;
      tool: 'pen' | 'highlighter';
      coordSpace: StrokeCoordSpace;
    }
  ) => void;
  onEraseStrokes: (pageNumber: number, strokeIds: string[]) => void;
}

/**
 * Imperative HTML5 <canvas> ink overlay for PDF pages.
 * - Zero React setState calls during pointermove (batches redraws in requestAnimationFrame).
 * - Supports pen, touch, and mouse with palm rejection and stylus-only mode.
 * - Accurately renders both legacy 0–1000 SVG strokes and Phase 2 normalized 0–1 pressure strokes.
 */
export const PdfPageInkLayer: React.FC<PdfPageInkLayerProps> = ({
  pageNumber,
  width,
  height,
  strokes,
  interactiveMode,
  inkSettings,
  onCommitStroke,
  onEraseStrokes,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const livePointsRef = useRef<PdfStrokePoint[]>([]);
  const lastStylusMsRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);
  const erasedInGestureRef = useRef<Set<string>>(new Set());
  const strokesRef = useRef<FreehandStroke[]>(strokes);
  strokesRef.current = strokes;

  const paintAll = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round(width * dpr));
    const targetH = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // 1. Committed strokes (both legacy svg_1000 and Phase 2 normalized_01)
    for (const stroke of strokesRef.current) {
      if (erasedInGestureRef.current.has(stroke.id)) continue;
      renderStrokeOnCanvas(ctx, stroke, width, height);
    }

    // 2. Active live stroke being drawn right now
    if (livePointsRef.current.length > 0 && interactiveMode === 'draw') {
      const liveTool = inkSettings.tool === 'highlighter' ? 'highlighter' : 'pen';
      renderStrokeOnCanvas(
        ctx,
        {
          id: '__live__',
          pageNumber,
          color: inkSettings.color,
          width: inkSettings.width,
          opacity: liveTool === 'highlighter' ? 0.34 : 0.95,
          tool: liveTool,
          coordSpace: 'normalized_01',
          points: livePointsRef.current,
        },
        width,
        height
      );
    }
  }, [width, height, pageNumber, interactiveMode, inkSettings]);

  const schedulePaint = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      paintAll();
    });
  }, [paintAll]);

  // Repaint whenever committed strokes or page dimensions change
  useEffect(() => {
    paintAll();
  }, [paintAll, strokes]);

  // Clean up pending animation frame on unmount
  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (interactiveMode === 'none') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const now = Date.now();
    if (e.pointerType === 'pen') {
      lastStylusMsRef.current = now;
    }

    const decision = shouldAcceptInkPointer(
      {
        pointerType: e.pointerType,
        width: e.width,
        height: e.height,
        button: e.button,
      },
      inkSettings,
      lastStylusMsRef.current,
      now
    );
    if (!decision.accepted) return;

    e.preventDefault();
    e.stopPropagation();
    activePointerIdRef.current = e.pointerId;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    const rect = canvas.getBoundingClientRect();
    const pts = extractCoalescedInkPoints(e.nativeEvent, rect);
    if (pts.length === 0) return;

    if (interactiveMode === 'eraser') {
      erasedInGestureRef.current.clear();
      for (const pt of pts) {
        const hits = hitTestStrokesForEraser(strokesRef.current, pt, 0.025);
        for (const id of hits) erasedInGestureRef.current.add(id);
      }
      schedulePaint();
      return;
    }

    livePointsRef.current = [...pts];
    schedulePaint();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (interactiveMode === 'none' || activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (e.pointerType === 'pen') {
      lastStylusMsRef.current = Date.now();
    }

    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const pts = extractCoalescedInkPoints(e.nativeEvent, rect);
    if (pts.length === 0) return;

    if (interactiveMode === 'eraser') {
      let changed = false;
      for (const pt of pts) {
        const hits = hitTestStrokesForEraser(strokesRef.current, pt, 0.025);
        for (const id of hits) {
          if (!erasedInGestureRef.current.has(id)) {
            erasedInGestureRef.current.add(id);
            changed = true;
          }
        }
      }
      if (changed) schedulePaint();
      return;
    }

    // Append with slight distance deduplication to keep stored strokes compact
    const current = livePointsRef.current;
    for (const pt of pts) {
      const prev = current[current.length - 1];
      if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.0015) {
        current.push(pt);
      }
    }
    schedulePaint();
  };

  const finishGesture = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (interactiveMode === 'eraser') {
      const toDelete = Array.from(erasedInGestureRef.current);
      erasedInGestureRef.current.clear();
      if (toDelete.length > 0) {
        onEraseStrokes(pageNumber, toDelete);
      } else {
        schedulePaint();
      }
      return;
    }

    const committed = livePointsRef.current;
    livePointsRef.current = [];
    if (committed.length > 0) {
      const liveTool = inkSettings.tool === 'highlighter' ? 'highlighter' : 'pen';
      onCommitStroke(pageNumber, committed, {
        color: inkSettings.color,
        width: inkSettings.width,
        opacity: liveTool === 'highlighter' ? 0.34 : 0.95,
        tool: liveTool,
        coordSpace: 'normalized_01',
      });
    } else {
      schedulePaint();
    }
  };

  const isActive = interactiveMode !== 'none';

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: `${width}px`,
        height: `${height}px`,
        touchAction: isActive ? 'none' : 'auto',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishGesture}
      onPointerCancel={finishGesture}
      className={`absolute inset-0 z-[4] ${
        interactiveMode === 'draw'
          ? 'cursor-crosshair pointer-events-auto'
          : interactiveMode === 'eraser'
          ? 'cursor-cell pointer-events-auto'
          : 'pointer-events-none'
      }`}
      aria-label={`Ink annotation layer for page ${pageNumber}`}
    />
  );
};
