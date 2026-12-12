import { PdfHighlightRect } from './workspace';

export type PdfEditFontFamily =
  | 'noto_sans_devanagari'
  | 'noto_serif_devanagari'
  | 'sans'
  | 'serif'
  | 'mono';

export type PdfTextAlign = 'left' | 'center' | 'right';

export type PdfEditOperationKind = 'replace' | 'add' | 'delete' | 'ocr_replace';

export type OcrLanguageMode =
  | 'eng'
  | 'mar'
  | 'hin'
  | 'eng+mar'
  | 'eng+hin'
  | 'eng+hin+mar';

export interface PdfTextEditOperation {
  id: string;
  kind: PdfEditOperationKind;
  pageNumber: number;
  /** Normalized top-left coordinates (0..1) relative to page width/height */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Exact normalized areas to mask/cover when replacing or deleting existing text */
  maskRects?: PdfHighlightRect[];
  /** Sampled page background color for seamless masking (hex, e.g. #FFFFFF) */
  backgroundColor: string;
  /** Original text before edit/deletion, kept for reference and undo clarity */
  originalText?: string;
  /** Edited or newly added text (empty string when kind === 'delete') */
  text: string;
  fontFamily: PdfEditFontFamily;
  /** Font size in PDF points (1/72 inch) */
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  align: PdfTextAlign;
  lineHeight: number;
  /** Reference to OCR block id if created from scanned-page OCR */
  sourceOcrBlockId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OcrRecognizedBlock {
  id: string;
  pageNumber: number;
  text: string;
  confidence: number;
  /** Normalized top-left coordinates (0..1) */
  x: number;
  y: number;
  width: number;
  height: number;
  language: OcrLanguageMode;
}

export interface PdfEditSessionState {
  docId: string;
  ownerId: string;
  edits: PdfTextEditOperation[];
  ocrBlocksByPage: Record<number, OcrRecognizedBlock[]>;
  scannedPages: number[];
  lastSavedAt?: string;
  hasSavedEditedBinary?: boolean;
  savedEditedSizeBytes?: number;
  version: number;
}

export interface PdfFontOption {
  id: PdfEditFontFamily;
  label: string;
  cssFamily: string;
  supportsDevanagari: boolean;
}

export const PDF_FONT_OPTIONS: PdfFontOption[] = [
  {
    id: 'noto_sans_devanagari',
    label: 'Noto Sans (Marathi / Hindi / English)',
    cssFamily: "'LawyerNotoSansDevanagari', 'Noto Sans Devanagari', 'Lato', sans-serif",
    supportsDevanagari: true,
  },
  {
    id: 'noto_serif_devanagari',
    label: 'Noto Serif (Marathi / Hindi / English)',
    cssFamily: "'LawyerNotoSerifDevanagari', 'Noto Serif Devanagari', Georgia, serif",
    supportsDevanagari: true,
  },
  {
    id: 'sans',
    label: 'Sans-Serif (Liberation / Helvetica)',
    cssFamily: "'Lato', 'Liberation Sans', Arial, sans-serif",
    supportsDevanagari: false,
  },
  {
    id: 'serif',
    label: 'Serif (Liberation / Times)',
    cssFamily: "Georgia, 'Liberation Serif', 'Times New Roman', serif",
    supportsDevanagari: false,
  },
  {
    id: 'mono',
    label: 'Monospace (Courier / Code)',
    cssFamily: "'Spline Sans Mono', 'Liberation Mono', ui-monospace, monospace",
    supportsDevanagari: false,
  },
];

export const OCR_LANGUAGE_OPTIONS: Array<{ id: OcrLanguageMode; label: string }> = [
  { id: 'eng+mar', label: 'English + Marathi (मराठी)' },
  { id: 'eng+hin', label: 'English + Hindi (हिन्दी)' },
  { id: 'eng+hin+mar', label: 'English + Hindi + Marathi' },
  { id: 'mar', label: 'Marathi Only (मराठी)' },
  { id: 'hin', label: 'Hindi Only (हिन्दी)' },
  { id: 'eng', label: 'English Only' },
];

export const PDF_TEXT_COLOR_PRESETS: Array<{ hex: string; label: string }> = [
  { hex: '#111827', label: 'Ink Black' },
  { hex: '#002046', label: 'Legal Navy' },
  { hex: '#1D4ED8', label: 'Citation Blue' },
  { hex: '#B91C1C', label: 'Redline Crimson' },
  { hex: '#15803D', label: 'Approval Green' },
  { hex: '#4B5563', label: 'Slate Gray' },
];

export function containsDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

export function getCssFontFamily(fontFamily: PdfEditFontFamily, text = ''): string {
  if (containsDevanagari(text)) {
    if (fontFamily === 'serif' || fontFamily === 'noto_serif_devanagari') {
      return PDF_FONT_OPTIONS[1].cssFamily;
    }
    return PDF_FONT_OPTIONS[0].cssFamily;
  }
  return (
    PDF_FONT_OPTIONS.find((opt) => opt.id === fontFamily)?.cssFamily ??
    PDF_FONT_OPTIONS[0].cssFamily
  );
}

export function buildEditedPdfFilename(originalFilename: string): string {
  const trimmed = (originalFilename || 'document.pdf').trim();
  const withoutExt = trimmed.replace(/\.pdf$/i, '');
  if (withoutExt.toLowerCase().endsWith('_edited')) {
    return `${withoutExt}.pdf`;
  }
  return `${withoutExt}_edited.pdf`;
}
