import {
  FreehandStroke,
  PdfInkSettings,
  PdfStrokePoint,
  StrokeCoordSpace,
} from '../../types/workspace';

export const DEFAULT_PDF_INK_SETTINGS: PdfInkSettings = {
  tool: 'pen',
  color: '#1E3A8A',
  width: 3.5,
  stylusOnly: false,
  fingerDraw: true,
};

export const INK_COLOR_SWATCHES: Array<{ label: string; value: string }> = [
  { label: 'Navy', value: '#1E3A8A' },
  { label: 'Ink Black', value: '#111827' },
  { label: 'Crimson', value: '#DC2626' },
  { label: 'Emerald', value: '#059669' },
  { label: 'Amber', value: '#D97706' },
  { label: 'Cobalt', value: '#2563EB' },
];

export const INK_WIDTH_OPTIONS: Array<{ label: string; value: number }> = [
  { label: 'Fine', value: 2 },
  { label: 'Med', value: 3.5 },
  { label: 'Bold', value: 6.5 },
  { label: 'Wide', value: 12 },
];

export const PALM_CONTACT_THRESHOLD_PX = 25;
export const STYLUS_PALM_COOLDOWN_MS = 700;

export interface InkPointerEventLike {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
  width?: number;
  height?: number;
  button?: number;
  getCoalescedEvents?: () => InkPointerEventLike[];
}

export interface InkBoundsLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Discriminates pen, mouse, and touch pointer events with hardware-aware palm rejection.
 */
export function shouldAcceptInkPointer(
  event: Pick<InkPointerEventLike, 'pointerType' | 'width' | 'height' | 'button'>,
  settings: Pick<PdfInkSettings, 'stylusOnly' | 'fingerDraw'>,
  lastStylusTimestampMs: number = 0,
  nowMs: number = Date.now()
): { accepted: boolean; reason?: string } {
  const pType = event.pointerType || 'mouse';

  // Reject non-primary mouse buttons (e.g. right-click)
  if (pType === 'mouse' && typeof event.button === 'number' && event.button !== 0) {
    return { accepted: false, reason: 'non_primary_mouse_button' };
  }

  // Always accept stylus / pen
  if (pType === 'pen') {
    return { accepted: true };
  }

  // Reject non-pen input when Stylus-only mode is enabled
  if (settings.stylusOnly) {
    return { accepted: false, reason: 'stylus_only_enabled' };
  }

  if (pType === 'touch') {
    // Reject touch if Finger Draw is disabled
    if (!settings.fingerDraw) {
      return { accepted: false, reason: 'finger_draw_disabled' };
    }
    // Palm rejection: large contact patch indicates resting palm
    const contactW = Number(event.width ?? 0);
    const contactH = Number(event.height ?? 0);
    if (contactW > PALM_CONTACT_THRESHOLD_PX || contactH > PALM_CONTACT_THRESHOLD_PX) {
      return { accepted: false, reason: 'palm_contact_area_rejected' };
    }
    // Palm rejection: touch arriving right after active stylus contact
    if (lastStylusTimestampMs > 0 && nowMs - lastStylusTimestampMs < STYLUS_PALM_COOLDOWN_MS) {
      return { accepted: false, reason: 'palm_cooldown_after_stylus' };
    }
    return { accepted: true };
  }

  // Desktop mouse accepted when not in stylus-only mode
  return { accepted: true };
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Extracts normalized [0, 1] stroke points (including coalesced high-frequency events,
 * stylus pressure, and tiltX/tiltY) from a PointerEvent.
 */
export function extractCoalescedInkPoints(
  event: InkPointerEventLike,
  bounds: InkBoundsLike
): PdfStrokePoint[] {
  if (bounds.width <= 0 || bounds.height <= 0) return [];
  const rawEvents =
    typeof event.getCoalescedEvents === 'function'
      ? event.getCoalescedEvents()
      : [];
  const sourceEvents = rawEvents && rawEvents.length > 0 ? rawEvents : [event];

  const points: PdfStrokePoint[] = [];
  for (const e of sourceEvents) {
    const x = clamp((e.clientX - bounds.left) / bounds.width, 0, 1);
    const y = clamp((e.clientY - bounds.top) / bounds.height, 0, 1);
    const rawPressure =
      typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : 0.5;
    const point: PdfStrokePoint = {
      x: Number(x.toFixed(5)),
      y: Number(y.toFixed(5)),
      pressure: Number(clamp(rawPressure, 0.05, 1).toFixed(3)),
    };
    if (typeof e.tiltX === 'number' && Number.isFinite(e.tiltX) && e.tiltX !== 0) {
      point.tiltX = Math.round(e.tiltX);
    }
    if (typeof e.tiltY === 'number' && Number.isFinite(e.tiltY) && e.tiltY !== 0) {
      point.tiltY = Math.round(e.tiltY);
    }
    points.push(point);
  }
  return points;
}

/**
 * Computes effective stroke width in CSS pixels from base width, stylus pressure, and tool type.
 */
export function computePressureStrokeWidth(
  baseWidth: number,
  pressure: number = 0.5,
  tool: 'pen' | 'highlighter' = 'pen'
): number {
  const safeBase = Math.max(1, baseWidth);
  if (tool === 'highlighter') {
    return Number((safeBase * 3.2).toFixed(2));
  }
  const p = clamp(pressure, 0.1, 1);
  // Subtle pressure modulation: 0.45x at light touch -> 1.55x at firm press
  return Number((safeBase * (0.45 + p * 1.1)).toFixed(2));
}

/**
 * Resolves the effective coordinate space of a stroke, preserving strict backward
 * compatibility with legacy 0–1000 SVG strokes (which omit `coordSpace`).
 */
export function resolveStrokeCoordSpace(stroke: Pick<FreehandStroke, 'coordSpace'>): StrokeCoordSpace {
  return stroke.coordSpace === 'normalized_01' ? 'normalized_01' : 'svg_1000';
}

/**
 * Converts a point from either legacy `svg_1000` (0–1000) or Phase 2 `normalized_01` (0–1)
 * into unit [0, 1] coordinates without mutating the source stroke.
 */
export function toNormalizedUnitPoint(
  point: PdfStrokePoint,
  coordSpace: StrokeCoordSpace
): { x: number; y: number; pressure: number } {
  const divisor = coordSpace === 'normalized_01' ? 1 : 1000;
  return {
    x: clamp(point.x / divisor, 0, 1),
    y: clamp(point.y / divisor, 0, 1),
    pressure: typeof point.pressure === 'number' ? clamp(point.pressure, 0.05, 1) : 0.5,
  };
}

/**
 * Renders a single stroke (supporting both legacy `svg_1000` and Phase 2 `normalized_01`
 * pressure-sensitive pen & translucent highlighter strokes) onto a 2D canvas context.
 */
export function renderStrokeOnCanvas(
  ctx: CanvasRenderingContext2D,
  stroke: FreehandStroke,
  canvasWidth: number,
  canvasHeight: number
): void {
  if (!stroke.points || stroke.points.length === 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return;
  }

  const coordSpace = resolveStrokeCoordSpace(stroke);
  const tool = stroke.tool ?? 'pen';
  const baseWidth = stroke.width ?? (coordSpace === 'svg_1000' ? 3 : 3.5);
  const opacity =
    typeof stroke.opacity === 'number'
      ? clamp(stroke.opacity, 0.05, 1)
      : tool === 'highlighter'
      ? 0.34
      : 0.95;

  const scaleFactor = Math.max(0.6, canvasWidth / 800);

  ctx.save();
  ctx.strokeStyle = stroke.color || '#2563EB';
  ctx.fillStyle = stroke.color || '#2563EB';
  ctx.globalAlpha = opacity;
  ctx.lineCap = tool === 'highlighter' ? 'butt' : 'round';
  ctx.lineJoin = 'round';
  if (tool === 'highlighter') {
    ctx.globalCompositeOperation = 'multiply';
  }

  const pts = stroke.points.map((pt) => {
    const unit = toNormalizedUnitPoint(pt, coordSpace);
    return {
      x: unit.x * canvasWidth,
      y: unit.y * canvasHeight,
      pressure: unit.pressure,
    };
  });

  if (pts.length === 1) {
    const radius = (computePressureStrokeWidth(baseWidth, pts[0].pressure, tool) * scaleFactor) / 2;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, Math.max(1, radius), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (tool === 'highlighter' || coordSpace === 'svg_1000') {
    ctx.lineWidth = computePressureStrokeWidth(baseWidth, 0.5, tool) * scaleFactor;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = (prev.x + curr.x) / 2;
      const midY = (prev.y + curr.y) / 2;
      ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Variable-width pressure-sensitive pen segments for Phase 2 normalized_01 strokes
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const avgPressure = (p0.pressure + p1.pressure) / 2;
    ctx.lineWidth = computePressureStrokeWidth(baseWidth, avgPressure, 'pen') * scaleFactor;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }

  ctx.restore();
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Hit-tests strokes on a page against an eraser position in normalized [0, 1] coordinates.
 * Works accurately for BOTH legacy `svg_1000` strokes and Phase 2 `normalized_01` strokes.
 */
export function hitTestStrokesForEraser(
  strokes: FreehandStroke[],
  eraserPointNormalized: { x: number; y: number },
  radiusNormalized: number = 0.022
): string[] {
  const hitIds: string[] = [];
  const radius = Math.max(0.005, radiusNormalized);

  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    const coordSpace = resolveStrokeCoordSpace(stroke);
    const unitPts = stroke.points.map((pt) => toNormalizedUnitPoint(pt, coordSpace));

    if (unitPts.length === 1) {
      const dist = Math.hypot(
        eraserPointNormalized.x - unitPts[0].x,
        eraserPointNormalized.y - unitPts[0].y
      );
      if (dist <= radius) {
        hitIds.push(stroke.id);
      }
      continue;
    }

    let hit = false;
    for (let i = 1; i < unitPts.length; i++) {
      const dist = pointToSegmentDistance(
        eraserPointNormalized.x,
        eraserPointNormalized.y,
        unitPts[i - 1].x,
        unitPts[i - 1].y,
        unitPts[i].x,
        unitPts[i].y
      );
      if (dist <= radius) {
        hit = true;
        break;
      }
    }
    if (hit) {
      hitIds.push(stroke.id);
    }
  }

  return hitIds;
}
