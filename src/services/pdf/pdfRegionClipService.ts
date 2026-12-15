import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PdfHighlightRect } from '../../types/workspace';
import {
  DbClipBlobRecord,
  getLawyerTextDb,
  isIndexedDbAvailable,
  LawyerTextDatabase,
} from '../db/lawyerTextDb';

export const MAX_CLIP_DIMENSION = 1500;
export const MAX_CLIP_PIXEL_BUDGET = 5_000_000;
export const DEFAULT_CLIP_TARGET_SCALE = 2.0;

export interface ClientPoint {
  x: number;
  y: number;
}

export interface ElementBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface BoundedClipRenderPlan {
  scale: number;
  cropX: number;
  cropY: number;
  outputWidth: number;
  outputHeight: number;
  fullPageWidth: number;
  fullPageHeight: number;
  wasClamped: boolean;
}

export interface CapturedPdfRegionClip {
  blob: Blob;
  width: number;
  height: number;
  normalizedRect: PdfHighlightRect;
  pageNumber: number;
  sizeBytes: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Maps two client-space drag points (start, end) inside a rendered PDF page container
 * to a normalized [0, 1] rectangle relative to the rendered (zoomed + rotated) page box.
 */
export function mapClientSelectionToNormalizedRect(
  start: ClientPoint,
  end: ClientPoint,
  bounds: ElementBounds
): PdfHighlightRect {
  if (bounds.width <= 0 || bounds.height <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const x1 = clamp01((start.x - bounds.left) / bounds.width);
  const y1 = clamp01((start.y - bounds.top) / bounds.height);
  const x2 = clamp01((end.x - bounds.left) / bounds.width);
  const y2 = clamp01((end.y - bounds.top) / bounds.height);

  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const right = Math.max(x1, x2);
  const bottom = Math.max(y1, y2);

  return {
    x: Number(left.toFixed(6)),
    y: Number(top.toFixed(6)),
    width: Number(Math.max(0, right - left).toFixed(6)),
    height: Number(Math.max(0, bottom - top).toFixed(6)),
  };
}

/**
 * Normalizes any arbitrary rotation angle to a PDF-valid multiple of 90 degrees (0, 90, 180, 270).
 */
export function normalizePdfRotation(rotation: number): 0 | 90 | 180 | 270 {
  const mod = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

/**
 * Maps a normalized viewport rectangle (in rendered page orientation) into the
 * PDF page's unrotated PDF user-space point rectangle (origin at bottom-left),
 * accurately accounting for page rotation (0, 90, 180, 270).
 */
export function mapNormalizedViewportRectToPdfSpace(
  normalizedRect: PdfHighlightRect,
  pageWidthPt: number,
  pageHeightPt: number,
  rotation: number = 0
): PdfHighlightRect {
  const rot = normalizePdfRotation(rotation);
  const nx = clamp01(normalizedRect.x);
  const ny = clamp01(normalizedRect.y);
  const nw = clamp01(normalizedRect.width);
  const nh = clamp01(normalizedRect.height);

  const corners: Array<[number, number]> = [
    [nx, ny],
    [nx + nw, ny],
    [nx + nw, ny + nh],
    [nx, ny + nh],
  ];

  // Convert normalized top-left viewport coordinates to unrotated PDF user-space (bottom-left origin)
  const pdfPoints = corners.map(([vx, vy]) => {
    switch (rot) {
      case 0:
        return [vx * pageWidthPt, (1 - vy) * pageHeightPt] as const;
      case 90:
        // Rotated 90deg clockwise: viewport right = unrotated bottom, viewport down = unrotated right
        return [vy * pageWidthPt, vx * pageHeightPt] as const;
      case 180:
        return [(1 - vx) * pageWidthPt, vy * pageHeightPt] as const;
      case 270:
        return [(1 - vy) * pageWidthPt, (1 - vx) * pageHeightPt] as const;
    }
  });

  const xs = pdfPoints.map((p) => p[0]);
  const ys = pdfPoints.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  return {
    x: Number(minX.toFixed(3)),
    y: Number(minY.toFixed(3)),
    width: Number(Math.max(0, maxX - minX).toFixed(3)),
    height: Number(Math.max(0, maxY - minY).toFixed(3)),
  };
}

/**
 * Computes a deterministic bounded render plan for cropping a region from a PDF page
 * at high clarity while strictly honoring maxDimension (<= 1500px) and maxPixels (<= 5,000,000).
 */
export function computeBoundedClipRenderPlan(params: {
  baseViewportWidth: number;
  baseViewportHeight: number;
  normalizedRect: PdfHighlightRect;
  desiredScale?: number;
  maxDimension?: number;
  maxPixels?: number;
}): BoundedClipRenderPlan {
  const maxDim = Math.max(64, Math.floor(params.maxDimension ?? MAX_CLIP_DIMENSION));
  const maxPix = Math.max(64 * 64, Math.floor(params.maxPixels ?? MAX_CLIP_PIXEL_BUDGET));
  const desiredScale = Math.max(0.5, params.desiredScale ?? DEFAULT_CLIP_TARGET_SCALE);

  const nx = clamp01(params.normalizedRect.x);
  const ny = clamp01(params.normalizedRect.y);
  const nw = Math.max(0.005, Math.min(1 - nx, clamp01(params.normalizedRect.width)));
  const nh = Math.max(0.005, Math.min(1 - ny, clamp01(params.normalizedRect.height)));

  const baseCropW = Math.max(1, params.baseViewportWidth * nw);
  const baseCropH = Math.max(1, params.baseViewportHeight * nh);

  let scale = desiredScale;
  let wasClamped = false;

  // Enforce max dimension on the cropped output canvas
  const dimLimitScale = Math.min(maxDim / baseCropW, maxDim / baseCropH);
  if (scale > dimLimitScale) {
    scale = dimLimitScale;
    wasClamped = true;
  }

  // Enforce max pixel budget on the cropped output canvas
  const projectedPixels = baseCropW * scale * (baseCropH * scale);
  if (projectedPixels > maxPix) {
    scale = scale * Math.sqrt(maxPix / projectedPixels);
    wasClamped = true;
  }

  scale = Math.max(0.1, scale);

  let outputWidth = Math.max(1, Math.min(maxDim, Math.round(baseCropW * scale)));
  let outputHeight = Math.max(1, Math.min(maxDim, Math.round(baseCropH * scale)));

  // Guarantee product <= maxPix even after integer rounding
  if (outputWidth * outputHeight > maxPix) {
    const shrink = Math.sqrt(maxPix / (outputWidth * outputHeight));
    outputWidth = Math.max(1, Math.floor(outputWidth * shrink));
    outputHeight = Math.max(1, Math.floor(outputHeight * shrink));
    wasClamped = true;
  }

  const fullPageWidth = params.baseViewportWidth * scale;
  const fullPageHeight = params.baseViewportHeight * scale;
  const cropX = nx * fullPageWidth;
  const cropY = ny * fullPageHeight;

  return {
    scale,
    cropX,
    cropY,
    outputWidth,
    outputHeight,
    fullPageWidth,
    fullPageHeight,
    wasClamped,
  };
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode PDF region clip as PNG.'));
          return;
        }
        resolve(blob);
      },
      'image/png'
    );
  });
}

/**
 * Captures a real high-resolution cropped PNG from a PDF.js page using a bounded offscreen
 * canvas (<= 1500px per dimension, <= 5,000,000 pixels) and immediately releases GPU/canvas memory.
 */
export async function capturePdfRegionClip(params: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  normalizedRect: PdfHighlightRect;
  desiredScale?: number;
  rotation?: number;
  maxDimension?: number;
  maxPixels?: number;
}): Promise<CapturedPdfRegionClip> {
  const { pdfDoc, pageNumber, normalizedRect } = params;
  const clampedRect: PdfHighlightRect = {
    x: clamp01(normalizedRect.x),
    y: clamp01(normalizedRect.y),
    width: Math.min(1 - clamp01(normalizedRect.x), clamp01(normalizedRect.width)),
    height: Math.min(1 - clamp01(normalizedRect.y), clamp01(normalizedRect.height)),
  };

  if (clampedRect.width < 0.008 || clampedRect.height < 0.008) {
    throw new Error('Selected region is too small to clip.');
  }

  const page = await pdfDoc.getPage(pageNumber);
  const rotation =
    typeof params.rotation === 'number'
      ? normalizePdfRotation(params.rotation)
      : normalizePdfRotation(page.rotate ?? 0);

  const baseViewport = page.getViewport({ scale: 1, rotation });
  const plan = computeBoundedClipRenderPlan({
    baseViewportWidth: baseViewport.width,
    baseViewportHeight: baseViewport.height,
    normalizedRect: clampedRect,
    desiredScale: params.desiredScale ?? DEFAULT_CLIP_TARGET_SCALE,
    maxDimension: params.maxDimension ?? MAX_CLIP_DIMENSION,
    maxPixels: params.maxPixels ?? MAX_CLIP_PIXEL_BUDGET,
  });

  const renderViewport = page.getViewport({ scale: plan.scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = plan.outputWidth;
  canvas.height = plan.outputHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error('Could not initialize 2D canvas context for PDF region clip.');
  }

  try {
    // Fill solid white background so transparent PDFs clip cleanly
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Translate the PDF.js render transform by (-cropX, -cropY) so only the selected region paints onto the bounded canvas
    const renderTask = page.render({
      canvas,
      canvasContext: ctx,
      viewport: renderViewport,
      transform: [1, 0, 0, 1, -plan.cropX, -plan.cropY],
    });
    await renderTask.promise;

    const blob = await canvasToPngBlob(canvas);
    return {
      blob,
      width: plan.outputWidth,
      height: plan.outputHeight,
      normalizedRect: clampedRect,
      pageNumber,
      sizeBytes: blob.size,
    };
  } finally {
    // Release backing store immediately
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function saveRegionClipBlob(
  record: DbClipBlobRecord,
  customDb?: LawyerTextDatabase
): Promise<DbClipBlobRecord> {
  const db = customDb ?? (isIndexedDbAvailable() ? getLawyerTextDb() : null);
  if (!db) {
    throw new Error('IndexedDB is unavailable for saving PDF region clips.');
  }
  await db.clipBlobs.put(record);
  return record;
}

export async function loadRegionClipBlob(
  ownerId: string,
  clipBlobId: string,
  customDb?: LawyerTextDatabase
): Promise<DbClipBlobRecord | null> {
  if (!ownerId || !clipBlobId) return null;
  const db = customDb ?? (isIndexedDbAvailable() ? getLawyerTextDb() : null);
  if (!db) return null;
  const record = await db.clipBlobs.get(clipBlobId);
  if (!record || record.ownerId !== ownerId) return null;
  return record;
}

export async function deleteRegionClipBlob(
  ownerId: string,
  clipBlobId: string,
  customDb?: LawyerTextDatabase
): Promise<void> {
  if (!ownerId || !clipBlobId) return;
  const db = customDb ?? (isIndexedDbAvailable() ? getLawyerTextDb() : null);
  if (!db) return;
  const existing = await db.clipBlobs.get(clipBlobId);
  if (existing && existing.ownerId === ownerId) {
    await db.clipBlobs.delete(clipBlobId);
  }
}
