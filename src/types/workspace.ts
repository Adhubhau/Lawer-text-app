export type PdfTool =
  | 'select'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'draw'
  | 'eraser'
  | 'clip';

export type AnnotationColor = 'amber' | 'blue' | 'emerald' | 'rose';

export type AnnotationStyle = 'highlight' | 'underline' | 'strikeout';

export interface PdfHighlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextSpanAnnotation {
  id: string;
  start: number;
  end: number;
  style: AnnotationStyle;
  color: AnnotationColor;
  rects?: PdfHighlightRect[];
  selectedText?: string;
}

export interface DocumentParagraph {
  id: string;
  number: string;
  text: string;
  bookmarked?: boolean;
  linkedCardId?: string;
  linkedLabel?: string;
  annotations: TextSpanAnnotation[];
}

export type StrokeCoordSpace = 'svg_1000' | 'normalized_01';

export type PdfInkTool = 'pen' | 'highlighter' | 'eraser';

export interface PdfStrokePoint {
  x: number;
  y: number;
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
}

export interface PdfInkSettings {
  tool: PdfInkTool;
  color: string;
  width: number;
  stylusOnly: boolean;
  fingerDraw: boolean;
}

export interface FreehandStroke {
  id: string;
  pageNumber: number;
  points: PdfStrokePoint[];
  color: string;
  /** Legacy strokes omit coordSpace and use 0-1000 SVG coordinates; Phase 2 strokes use normalized 0-1 coordinates */
  coordSpace?: StrokeCoordSpace;
  width?: number;
  opacity?: number;
  tool?: 'pen' | 'highlighter';
}

export interface DocumentPage {
  pageNumber: number;
  courtHeader?: string;
  caseTitle?: string;
  citationLine?: string;
  paragraphs: DocumentParagraph[];
}

export type DocumentCloudSyncStatus =
  | 'local_only'
  | 'uploading'
  | 'cloud_saved'
  | 'downloading'
  | 'needs_drive_auth'
  | 'error';

export type DocumentUploadStatus = 'local_only' | 'cloud_saved' | 'sync_failed';

export interface LegalDocument {
  id: string;
  ownerId?: string;
  filename: string;
  icon: 'picture_as_pdf' | 'description' | 'gavel';
  storagePath?: string;
  downloadUrl?: string;
  uploadedAt?: string;
  lastModifiedAt?: string;
  /** Original uploaded PDF file ID in the user's Google Drive (never overwritten on edit) */
  driveFileId?: string;
  /** Google Drive folder ID ("Lawyer Text") storing the user's PDFs */
  driveFolderId?: string;
  fileSize?: number;
  mimeType?: string;
  /** Persistent cloud upload status stored in Firestore */
  uploadStatus?: DocumentUploadStatus;
  /** Latest edited PDF version uploaded separately to Google Drive */
  editedDriveFileId?: string;
  /** Bounded list of edited PDF version Drive file IDs (original preserved separately) */
  editedDriveFileIds?: string[];
  editedFilename?: string;
  editedVersionCount?: number;
  editedUpdatedAt?: string;
  /** Transient client-side sync status indicator (not stored in Firestore) */
  cloudSyncStatus?: DocumentCloudSyncStatus;
  totalPages: number;
  currentPage: number;
  pages: DocumentPage[];
  strokes: FreehandStroke[];
}

export type CanvasCardType = 'excerpt' | 'sticky' | 'editable_note' | 'image_clip';
export type CardTagTone = 'blue' | 'emerald' | 'rose' | 'amber' | 'neutral';

export interface CanvasCard {
  id: string;
  /** Stable owning PDF document ID for strict 1-to-1 per-PDF canvas isolation */
  documentId?: string;
  type: CanvasCardType;
  x: number;
  y: number;
  width: number;
  badgeText?: string;
  badgeTone: CardTagTone;
  categoryLabel?: string;
  title?: string;
  body?: string;
  bullets?: string[];
  footerMeta?: string;
  jumpTarget?: {
    docId: string;
    pageNumber: number;
    paragraphId: string;
    label: string;
  };
  highlightedBorder?: boolean;
  /** Local-only Dexie clipBlobs reference for type === 'image_clip' (never sent to Firestore) */
  clipBlobId?: string;
  /** Normalized 0-1 source rectangle on the PDF page */
  clipRect?: PdfHighlightRect;
  /** Raster width in pixels of the captured PNG clip */
  imageWidth?: number;
  /** Raster height in pixels of the captured PNG clip */
  imageHeight?: number;
  /** Additive local-first Research Notes workspace metadata (persisted in Dexie v4; never alters Firestore schema) */
  createdAt?: string;
  /** Manual vertical list ordering index when user drags/reorders research notes */
  noteOrder?: number;
  /** User's editable research commentary separate from the quoted source excerpt */
  comment?: string;
  /** User-defined tags for filtering and organizing research notes */
  tags?: string[];
  /** Collapsed state of a vertical research note card */
  collapsed?: boolean;
  /** Optional custom card body height in pixels for vertical research note resizing */
  cardHeight?: number;
  /** Un-truncated original excerpt text copied from the PDF source */
  sourceText?: string;
  /** Source PDF document title / filename captured at note creation */
  sourceDocTitle?: string;
  /** Exact normalized 0-1 bounding boxes on the PDF page for precise source scroll & emphasis */
  sourceRects?: PdfHighlightRect[];
  /** Source PDF zoom percentage at capture time for restoring reading context */
  sourceZoomPercent?: number;
  /** Highlight color applied to the source passage */
  highlightColor?: AnnotationColor;
}

export type SplitLayoutPreset = '70/30' | '60/40' | '50/50' | '40/60' | '30/70';

export type RightPaneMode = 'notes' | 'canvas';

export interface SourceJumpRequest {
  docId: string;
  pageNumber: number;
  paragraphId: string;
  sourceRects?: PdfHighlightRect[];
  sourceZoomPercent?: number;
  cardId?: string;
  nonce: number;
}

export interface CanvasLink {
  id: string;
  /** Stable owning PDF document ID for strict 1-to-1 per-PDF canvas isolation */
  documentId?: string;
  fromCardId: string;
  toCardId: string;
  color: 'blue' | 'neutral';
  dashed?: boolean;
}

export interface DocumentCanvasViewport {
  x: number;
  y: number;
  zoomPercent: number;
}

export interface DocumentCanvasPreferences {
  showGridDots?: boolean;
  backgroundTone?: 'default' | 'warm' | 'plain';
}

export interface DocumentCanvasState {
  /** Stable deterministic ID derived from documentId (e.g., canvas_<documentId>) */
  canvasId: string;
  documentId: string;
  /** Linked Google Drive file ID (when the PDF is synced to Google Drive) */
  driveFileId?: string;
  cards: CanvasCard[];
  links: CanvasLink[];
  viewport: DocumentCanvasViewport;
  selectedCardId?: string | null;
  selectedLinkId?: string | null;
  preferences?: DocumentCanvasPreferences;
  updatedAt: string;
}

export interface WorkspaceSettings {
  autoSave: boolean;
  showGridDots: boolean;
  defaultHighlightColor: AnnotationColor;
}

export interface MatterWorkspace {
  id: string;
  ownerId?: string;
  title: string;
  court: string;
  updatedAt: string;
  documents: LegalDocument[];
  closedDocuments?: LegalDocument[];
  activeDocId: string;
  /** Active PDF document's canvas cards (strictly mirrored from canvasesByDocId[activeDocId]) */
  cards: CanvasCard[];
  /** Active PDF document's canvas links (strictly mirrored from canvasesByDocId[activeDocId]) */
  links: CanvasLink[];
  /** Strict 1-to-1 per-PDF independent canvas state keyed by documentId */
  canvasesByDocId: Record<string, DocumentCanvasState>;
  /** Unassigned legacy shared canvas items preserved safely when multi-PDF migration is ambiguous */
  legacySharedCanvas?: {
    cards: CanvasCard[];
    links: CanvasLink[];
  };
}
