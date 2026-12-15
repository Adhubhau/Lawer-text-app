/**
 * Lawyer Text — Workspace Backup, Safe Restore & Markdown Legal Research Summary Export.
 *
 * Architectural attribution:
 * Defensive schema validation, chunked Base64 PDF binary serialization, and structured
 * Markdown research summary formatting patterns were adapted from SolidText
 * (`src/portability.ts`, MIT License — see THIRD_PARTY_NOTICES.md).
 *
 * All data models, multi-user ownership checks, per-PDF 1-to-1 canvas mapping,
 * Google Drive ID stripping, Dexie v4 transactional merge/rollback, and Firestore
 * rules compatibility are designed specifically for Lawyer Text.
 */

import { createUserProjectId, DEFAULT_SETTINGS } from '../../data/initialWorkspace';
import {
  DbCanvasCardRecord,
  DbCanvasLinkRecord,
  DbCanvasRecord,
  DbCanvasStrokeRecord,
  DbDocumentRecord,
  DbMigrationMetadataRecord,
  DbPdfAnnotationRecord,
  DbPdfBlobRecord,
  DbPdfEditSessionRecord,
  DbPdfStrokeRecord,
  DbProjectRecord,
  getLawyerTextDb,
  isIndexedDbAvailable,
  LawyerTextDatabase,
} from '../db/lawyerTextDb';
import { hasValidPdfSignature } from '../pdf/pdfjsRuntime';
import {
  buildLocalPdfStoragePath,
  MAX_LOCAL_PDF_BYTES,
  requestPersistentBrowserStorage,
  sanitizePdfFilename,
} from '../storage';
import {
  createDocumentCanvasId,
  normalizeCanvasViewport,
} from '../workspace/documentCanvasUtils';
import {
  AnnotationColor,
  AnnotationStyle,
  CanvasCard,
  CanvasCardType,
  CanvasLink,
  CardTagTone,
  DocumentCanvasPreferences,
  DocumentCanvasState,
  DocumentCanvasViewport,
  DocumentPage,
  DocumentParagraph,
  FreehandStroke,
  LegalDocument,
  MatterWorkspace,
  PdfHighlightRect,
  TextSpanAnnotation,
  WorkspaceSettings,
} from '../../types/workspace';
import { OcrRecognizedBlock, PdfTextEditOperation } from '../../types/pdfEditor';

export const WORKSPACE_BACKUP_FORMAT = 'LawyerText' as const;
export const WORKSPACE_BACKUP_VERSION = 1 as const;

/** Maximum size for any single PDF binary embedded in a backup (50 MB). */
export const MAX_BACKUP_PDF_BYTES = MAX_LOCAL_PDF_BYTES;
/** Mobile-safe cumulative cap for embedded PDF binaries inside a single JSON backup (120 MB). */
export const MAX_BACKUP_TOTAL_BINARY_BYTES = 120 * 1024 * 1024;
/** Maximum accepted JSON backup file size on restore to protect Android RAM (180 MB). */
export const MAX_BACKUP_FILE_BYTES = 180 * 1024 * 1024;

/** Chunk size divisible by 3 bytes for clean chunked Base64 encoding/decoding without stack overflow. */
const BASE64_ENCODE_CHUNK_BYTES = 24_576;
const BASE64_DECODE_CHUNK_CHARS = 32_768;

const VALID_ANNOTATION_COLORS = new Set<AnnotationColor>(['amber', 'blue', 'emerald', 'rose']);
const VALID_ANNOTATION_STYLES = new Set<AnnotationStyle>(['highlight', 'underline', 'strikeout']);
const VALID_CARD_TYPES = new Set<CanvasCardType>(['excerpt', 'sticky', 'editable_note', 'image_clip']);
const VALID_TAG_TONES = new Set<CardTagTone>(['blue', 'emerald', 'rose', 'amber', 'neutral']);
const VALID_DOC_ICONS = new Set<LegalDocument['icon']>(['picture_as_pdf', 'description', 'gavel']);
const VALID_BG_TONES = new Set<NonNullable<DocumentCanvasPreferences['backgroundTone']>>([
  'default',
  'warm',
  'plain',
]);

/** Keys that must NEVER appear anywhere inside an exported backup file. */
const FORBIDDEN_SECRET_KEYS = new Set([
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'idtoken',
  'id_token',
  'apikey',
  'api_key',
  'clientsecret',
  'client_secret',
  'firebaseconfig',
  'authorization',
  'password',
  'credential',
  'credentials',
  'privatekey',
  'private_key',
  'oauthtoken',
  'oauth_token',
  'drivefileid',
  'drivefolderid',
  'editeddrivefileid',
  'editeddrivefileids',
]);

export interface PortabilityProgress {
  phase: 'reading' | 'encoding' | 'validating' | 'decoding' | 'committing' | 'complete';
  percent: number;
  message: string;
}

export interface BackupDocumentRecord {
  id: string;
  filename: string;
  icon: LegalDocument['icon'];
  isClosed: boolean;
  totalPages: number;
  currentPage: number;
  fileSize?: number;
  mimeType?: string;
  uploadedAt?: string;
  lastModifiedAt?: string;
  pages: DocumentPage[];
  strokes: FreehandStroke[];
}

export interface BackupCanvasRecord {
  canvasId: string;
  documentId: string;
  cards: CanvasCard[];
  links: CanvasLink[];
  viewport: DocumentCanvasViewport;
  selectedCardId?: string | null;
  selectedLinkId?: string | null;
  preferences?: DocumentCanvasPreferences;
  updatedAt: string;
}

export interface BackupCanvasStrokeRecord {
  id: string;
  documentId: string;
  color: string;
  width: number;
  opacity?: number;
  tool?: 'pen' | 'highlighter';
  points: Array<{ x: number; y: number; pressure?: number }>;
  createdAt: string;
  updatedAt: string;
}

export interface BackupPdfEditSessionRecord {
  docId: string;
  edits: PdfTextEditOperation[];
  ocrBlocksByPage: Record<number, OcrRecognizedBlock[]>;
  scannedPages: number[];
  lastSavedAt?: string;
  version: number;
  updatedAt: string;
}

export interface BackupPdfBinaryRecord {
  docId: string;
  filename: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
  savedAt: string;
  dataBase64: string;
}

export interface WorkspaceBackupMetadata {
  app: 'Lawyer Text';
  includesPdfBinaries: boolean;
  documentCount: number;
  canvasCount: number;
  cardCount: number;
  linkCount: number;
  annotationCount: number;
  bookmarkCount: number;
  pdfStrokeCount: number;
  canvasStrokeCount: number;
  editSessionCount: number;
  pdfBinaryCount: number;
  totalPdfBinaryBytes: number;
}

export interface LawyerTextWorkspaceBackupV1 {
  format: typeof WORKSPACE_BACKUP_FORMAT;
  version: typeof WORKSPACE_BACKUP_VERSION;
  exportedAt: string;
  backupId: string;
  project: {
    title: string;
    court: string;
    activeDocId: string;
    settings: WorkspaceSettings;
    legacySharedCanvas?: {
      cards: CanvasCard[];
      links: CanvasLink[];
    };
  };
  documents: BackupDocumentRecord[];
  canvasesByDocId: Record<string, BackupCanvasRecord>;
  canvasStrokes: BackupCanvasStrokeRecord[];
  pdfEditSessions: BackupPdfEditSessionRecord[];
  pdfBinaries: BackupPdfBinaryRecord[];
  metadata: WorkspaceBackupMetadata;
}

export interface CreateWorkspaceBackupOptions {
  userId: string;
  matter: MatterWorkspace;
  settings: WorkspaceSettings;
  db?: LawyerTextDatabase;
  includePdfBinaries?: boolean;
  maxTotalBinaryBytes?: number;
  onProgress?: (progress: PortabilityProgress) => void;
}

export interface CreateWorkspaceBackupResult {
  backup: LawyerTextWorkspaceBackupV1;
  json: string;
  filename: string;
  skippedPdfCount: number;
  warnings: string[];
}

export interface BackupValidationResult {
  valid: boolean;
  backup?: LawyerTextWorkspaceBackupV1;
  error?: string;
}

export interface RestoreWorkspaceBackupOptions {
  userId: string;
  rawJson: string;
  rawByteLength?: number;
  db?: LawyerTextDatabase;
  maxBackupFileBytes?: number;
  allowDuplicateRestore?: boolean;
  onProgress?: (progress: PortabilityProgress) => void;
  /** Internal test hook: throws inside the Dexie transaction after writes to verify atomic rollback. */
  _testInjectFailureAfterWrite?: boolean;
}

export interface RestoreWorkspaceBackupResult {
  backupId: string;
  projectId: string;
  restoredDocumentCount: number;
  restoredCanvasCount: number;
  restoredCardCount: number;
  restoredLinkCount: number;
  restoredAnnotationCount: number;
  restoredBookmarkCount: number;
  restoredPdfStrokeCount: number;
  restoredCanvasStrokeCount: number;
  restoredEditSessionCount: number;
  restoredPdfBinaryCount: number;
  docIdMap: Record<string, string>;
  firstRestoredDocId: string | null;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Internal helpers: chunked Base64, deterministic hash, safe IDs & guards
// ---------------------------------------------------------------------------

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampString(value: unknown, maxLength: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

/**
 * Generates a Firestore-rules-safe entity ID (`^[a-zA-Z0-9_-]{1,128}$`) that
 * will never collide with existing workspace documents or canvases.
 */
function generateSafeEntityId(prefix: string, index: number): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'item';
  const ts = Date.now().toString(36);
  let rand = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint8Array(6);
    crypto.getRandomValues(arr);
    rand = Array.from(arr, (b) => b.toString(36).padStart(2, '0'))
      .join('')
      .slice(0, 8);
  } else {
    rand = Math.random().toString(36).slice(2, 10);
  }
  return `${cleanPrefix}_${ts}_${index}_${rand}`.slice(0, 120);
}

/**
 * Deterministic 64-bit FNV-1a-style hex fingerprint for duplicate backup detection.
 */
function computeFingerprint(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `ltb_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export async function encodeUint8ArrayToBase64Chunked(
  bytes: Uint8Array,
  onProgress?: (ratio: number) => void
): Promise<string> {
  if (bytes.byteLength === 0) return '';

  const parts: string[] = [];
  const total = bytes.byteLength;
  let chunksProcessed = 0;

  for (let offset = 0; offset < total; offset += BASE64_ENCODE_CHUNK_BYTES) {
    const slice = bytes.subarray(offset, Math.min(total, offset + BASE64_ENCODE_CHUNK_BYTES));
    if (typeof btoa === 'function') {
      let binary = '';
      for (let i = 0; i < slice.length; i++) {
        binary += String.fromCharCode(slice[i]);
      }
      parts.push(btoa(binary));
    } else if (typeof Buffer !== 'undefined') {
      parts.push(Buffer.from(slice).toString('base64'));
    } else {
      throw new Error('Base64 encoding is unavailable in this environment.');
    }

    chunksProcessed += 1;
    onProgress?.(Math.min(1, (offset + slice.length) / total));
    if (chunksProcessed % 16 === 0) {
      await yieldToEventLoop();
    }
  }

  return parts.join('');
}

export async function decodeBase64ToUint8ArrayChunked(
  rawBase64: string,
  maxBytes: number
): Promise<Uint8Array> {
  const cleaned = rawBase64.replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Embedded PDF binary payload is empty.');
  }
  if (cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw new Error('Embedded PDF binary payload is not valid Base64.');
  }

  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const expectedBytes = Math.floor((cleaned.length * 3) / 4) - padding;
  if (expectedBytes <= 0 || expectedBytes > maxBytes) {
    throw new Error(
      `Embedded PDF binary size (${expectedBytes} bytes) exceeds the permitted limit of ${maxBytes} bytes.`
    );
  }

  const out = new Uint8Array(expectedBytes);
  let writeOffset = 0;
  let chunksProcessed = 0;

  for (let offset = 0; offset < cleaned.length; offset += BASE64_DECODE_CHUNK_CHARS) {
    const chunk = cleaned.slice(offset, Math.min(cleaned.length, offset + BASE64_DECODE_CHUNK_CHARS));
    if (typeof atob === 'function') {
      const binary = atob(chunk);
      for (let i = 0; i < binary.length; i++) {
        out[writeOffset++] = binary.charCodeAt(i);
      }
    } else if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(chunk, 'base64');
      out.set(buf, writeOffset);
      writeOffset += buf.byteLength;
    } else {
      throw new Error('Base64 decoding is unavailable in this environment.');
    }

    chunksProcessed += 1;
    if (chunksProcessed % 16 === 0) {
      await yieldToEventLoop();
    }
  }

  return writeOffset === expectedBytes ? out : out.subarray(0, writeOffset);
}

/**
 * Recursively asserts that no forbidden secret/credential/OAuth/Drive keys exist
 * inside a backup payload prior to export.
 */
function assertNoSecretsInBackup(node: unknown, path = 'root'): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      assertNoSecretsInBackup(node[i], `${path}[${i}]`);
    }
    return;
  }
  if (!isPlainObject(node)) return;
  for (const [key, value] of Object.entries(node)) {
    const normalizedKey = key.toLowerCase();
    if (FORBIDDEN_SECRET_KEYS.has(normalizedKey)) {
      throw new Error(`Security guard blocked export: forbidden field "${key}" found at ${path}.`);
    }
    assertNoSecretsInBackup(value, `${path}.${key}`);
  }
}

// ---------------------------------------------------------------------------
// Sanitization & validation helpers for individual entities
// ---------------------------------------------------------------------------

function sanitizeRects(raw: unknown): PdfHighlightRect[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const rects: PdfHighlightRect[] = [];
  for (const r of raw) {
    if (!isPlainObject(r)) continue;
    if (
      isFiniteNumber(r.x) &&
      isFiniteNumber(r.y) &&
      isFiniteNumber(r.width) &&
      isFiniteNumber(r.height) &&
      r.width >= 0 &&
      r.height >= 0
    ) {
      rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
    }
  }
  return rects.length > 0 ? rects : undefined;
}

function sanitizeAnnotation(raw: unknown, fallbackId: string): TextSpanAnnotation | null {
  if (!isPlainObject(raw)) return null;
  const style = raw.style as AnnotationStyle;
  const color = raw.color as AnnotationColor;
  if (!VALID_ANNOTATION_STYLES.has(style) || !VALID_ANNOTATION_COLORS.has(color)) {
    return null;
  }
  const start = isFiniteNumber(raw.start) ? Math.max(0, Math.floor(raw.start)) : 0;
  const end = isFiniteNumber(raw.end) ? Math.max(start, Math.floor(raw.end)) : start;
  const ann: TextSpanAnnotation = {
    id: clampString(raw.id, 120, fallbackId) || fallbackId,
    start,
    end,
    style,
    color,
  };
  const rects = sanitizeRects(raw.rects);
  if (rects) ann.rects = rects;
  if (typeof raw.selectedText === 'string' && raw.selectedText.length > 0) {
    ann.selectedText = clampString(raw.selectedText, 4000);
  }
  return ann;
}

function sanitizeParagraph(raw: unknown, docId: string, pageNumber: number, idx: number): DocumentParagraph | null {
  if (!isPlainObject(raw)) return null;
  const id = clampString(raw.id, 120, `${docId}-p${pageNumber}-para-${idx + 1}`);
  const number = clampString(raw.number, 32, `${pageNumber}.${idx + 1}`);
  const text = clampString(raw.text, 12000, '');
  const rawAnns = Array.isArray(raw.annotations) ? raw.annotations : [];
  const annotations: TextSpanAnnotation[] = [];
  for (let i = 0; i < rawAnns.length; i++) {
    const ann = sanitizeAnnotation(rawAnns[i], `${id}-ann-${i + 1}`);
    if (ann) annotations.push(ann);
  }
  const para: DocumentParagraph = {
    id,
    number,
    text,
    annotations,
  };
  if (raw.bookmarked === true) para.bookmarked = true;
  if (typeof raw.linkedCardId === 'string' && raw.linkedCardId.trim()) {
    para.linkedCardId = clampString(raw.linkedCardId.trim(), 120);
  }
  if (typeof raw.linkedLabel === 'string' && raw.linkedLabel.trim()) {
    para.linkedLabel = clampString(raw.linkedLabel.trim(), 200);
  }
  return para;
}

function sanitizePage(raw: unknown, docId: string, idx: number): DocumentPage | null {
  if (!isPlainObject(raw)) return null;
  const pageNumber =
    isFiniteNumber(raw.pageNumber) && raw.pageNumber >= 1
      ? Math.floor(raw.pageNumber)
      : idx + 1;
  const rawParagraphs = Array.isArray(raw.paragraphs) ? raw.paragraphs : [];
  const paragraphs: DocumentParagraph[] = [];
  for (let i = 0; i < rawParagraphs.length; i++) {
    const p = sanitizeParagraph(rawParagraphs[i], docId, pageNumber, i);
    if (p) paragraphs.push(p);
  }
  const page: DocumentPage = {
    pageNumber,
    paragraphs,
  };
  if (typeof raw.courtHeader === 'string') page.courtHeader = clampString(raw.courtHeader, 300);
  if (typeof raw.caseTitle === 'string') page.caseTitle = clampString(raw.caseTitle, 300);
  if (typeof raw.citationLine === 'string') page.citationLine = clampString(raw.citationLine, 300);
  return page;
}

function sanitizePdfStroke(raw: unknown, fallbackId: string): FreehandStroke | null {
  if (!isPlainObject(raw)) return null;
  if (!isFiniteNumber(raw.pageNumber) || raw.pageNumber < 1) return null;
  if (!Array.isArray(raw.points) || raw.points.length === 0) return null;
  const points: FreehandStroke['points'] = [];
  for (const pt of raw.points) {
    if (isPlainObject(pt) && isFiniteNumber(pt.x) && isFiniteNumber(pt.y)) {
      const cleanPt: FreehandStroke['points'][number] = { x: pt.x, y: pt.y };
      if (isFiniteNumber(pt.pressure)) cleanPt.pressure = pt.pressure;
      if (isFiniteNumber(pt.tiltX)) cleanPt.tiltX = pt.tiltX;
      if (isFiniteNumber(pt.tiltY)) cleanPt.tiltY = pt.tiltY;
      points.push(cleanPt);
    }
  }
  if (points.length === 0) return null;
  const stroke: FreehandStroke = {
    id: clampString(raw.id, 120, fallbackId) || fallbackId,
    pageNumber: Math.floor(raw.pageNumber),
    color: clampString(raw.color, 40, '#1e3a8a') || '#1e3a8a',
    points,
  };
  if (raw.coordSpace === 'normalized_01' || raw.coordSpace === 'svg_1000') {
    stroke.coordSpace = raw.coordSpace;
  }
  if (isFiniteNumber(raw.width) && raw.width > 0) stroke.width = raw.width;
  if (isFiniteNumber(raw.opacity) && raw.opacity > 0 && raw.opacity <= 1) stroke.opacity = raw.opacity;
  if (raw.tool === 'pen' || raw.tool === 'highlighter') stroke.tool = raw.tool;
  return stroke;
}

function sanitizeCard(raw: unknown, docId: string | undefined, fallbackId: string): CanvasCard | null {
  if (!isPlainObject(raw)) return null;
  const type = raw.type as CanvasCardType;
  if (!VALID_CARD_TYPES.has(type)) return null;
  if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.y) || !isFiniteNumber(raw.width)) return null;
  const badgeTone = VALID_TAG_TONES.has(raw.badgeTone as CardTagTone)
    ? (raw.badgeTone as CardTagTone)
    : 'neutral';

  const card: CanvasCard = {
    id: clampString(raw.id, 120, fallbackId) || fallbackId,
    type,
    x: raw.x,
    y: raw.y,
    width: Math.max(120, Math.min(2400, raw.width)),
    badgeTone,
  };
  if (docId) card.documentId = docId;
  if (typeof raw.badgeText === 'string') card.badgeText = clampString(raw.badgeText, 120);
  if (typeof raw.categoryLabel === 'string') card.categoryLabel = clampString(raw.categoryLabel, 120);
  if (typeof raw.title === 'string') card.title = clampString(raw.title, 300);
  if (typeof raw.body === 'string') card.body = clampString(raw.body, 20000);
  if (Array.isArray(raw.bullets)) {
    card.bullets = raw.bullets
      .filter((b): b is string => typeof b === 'string')
      .map((b) => clampString(b, 2000));
  }
  if (typeof raw.footerMeta === 'string') card.footerMeta = clampString(raw.footerMeta, 400);
  if (raw.highlightedBorder === true) card.highlightedBorder = true;
  if (typeof raw.clipBlobId === 'string' && raw.clipBlobId.trim()) {
    card.clipBlobId = clampString(raw.clipBlobId.trim(), 160);
  }
  if (
    isPlainObject(raw.clipRect) &&
    isFiniteNumber(raw.clipRect.x) &&
    isFiniteNumber(raw.clipRect.y) &&
    isFiniteNumber(raw.clipRect.width) &&
    isFiniteNumber(raw.clipRect.height)
  ) {
    card.clipRect = {
      x: raw.clipRect.x,
      y: raw.clipRect.y,
      width: raw.clipRect.width,
      height: raw.clipRect.height,
    };
  }
  if (isFiniteNumber(raw.imageWidth) && raw.imageWidth > 0) {
    card.imageWidth = Math.round(raw.imageWidth);
  }
  if (isFiniteNumber(raw.imageHeight) && raw.imageHeight > 0) {
    card.imageHeight = Math.round(raw.imageHeight);
  }
  if (typeof raw.createdAt === 'string' && raw.createdAt.trim()) {
    card.createdAt = clampString(raw.createdAt.trim(), 40);
  }
  if (isFiniteNumber(raw.noteOrder)) {
    card.noteOrder = Math.round(raw.noteOrder);
  }
  if (typeof raw.comment === 'string') {
    card.comment = clampString(raw.comment, 20000);
  }
  if (Array.isArray(raw.tags)) {
    card.tags = raw.tags
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .map((t) => clampString(t.trim(), 40))
      .slice(0, 20);
  }
  if (typeof raw.collapsed === 'boolean') {
    card.collapsed = raw.collapsed;
  }
  if (isFiniteNumber(raw.cardHeight) && raw.cardHeight >= 80 && raw.cardHeight <= 1600) {
    card.cardHeight = Math.round(raw.cardHeight);
  }
  if (typeof raw.sourceText === 'string') {
    card.sourceText = clampString(raw.sourceText, 20000);
  }
  if (typeof raw.sourceDocTitle === 'string') {
    card.sourceDocTitle = clampString(raw.sourceDocTitle, 240);
  }
  if (Array.isArray(raw.sourceRects)) {
    const rects: PdfHighlightRect[] = [];
    for (const r of raw.sourceRects) {
      if (
        isPlainObject(r) &&
        isFiniteNumber(r.x) &&
        isFiniteNumber(r.y) &&
        isFiniteNumber(r.width) &&
        isFiniteNumber(r.height)
      ) {
        rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
      }
      if (rects.length >= 120) break;
    }
    if (rects.length > 0) {
      card.sourceRects = rects;
    }
  }
  if (isFiniteNumber(raw.sourceZoomPercent) && raw.sourceZoomPercent >= 25 && raw.sourceZoomPercent <= 400) {
    card.sourceZoomPercent = Math.round(raw.sourceZoomPercent);
  }
  if (VALID_ANNOTATION_COLORS.has(raw.highlightColor as AnnotationColor)) {
    card.highlightColor = raw.highlightColor as AnnotationColor;
  }

  if (isPlainObject(raw.jumpTarget)) {
    const jt = raw.jumpTarget;
    if (
      typeof jt.docId === 'string' &&
      jt.docId.trim() &&
      isFiniteNumber(jt.pageNumber) &&
      jt.pageNumber >= 1 &&
      typeof jt.paragraphId === 'string'
    ) {
      card.jumpTarget = {
        docId: clampString(jt.docId.trim(), 120),
        pageNumber: Math.floor(jt.pageNumber),
        paragraphId: clampString(jt.paragraphId, 120),
        label: clampString(jt.label, 120, `Page ${Math.floor(jt.pageNumber)}`),
      };
    }
  }
  return card;
}

function sanitizeLink(raw: unknown, docId: string | undefined, fallbackId: string): CanvasLink | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.fromCardId !== 'string' || !raw.fromCardId.trim()) return null;
  if (typeof raw.toCardId !== 'string' || !raw.toCardId.trim()) return null;
  const color: CanvasLink['color'] = raw.color === 'blue' ? 'blue' : 'neutral';
  const link: CanvasLink = {
    id: clampString(raw.id, 120, fallbackId) || fallbackId,
    fromCardId: clampString(raw.fromCardId.trim(), 120),
    toCardId: clampString(raw.toCardId.trim(), 120),
    color,
  };
  if (docId) link.documentId = docId;
  if (raw.dashed === true) link.dashed = true;
  return link;
}

function sanitizeCanvasStroke(raw: unknown, fallbackId: string): BackupCanvasStrokeRecord | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.documentId !== 'string' || !raw.documentId.trim()) return null;
  if (!Array.isArray(raw.points) || raw.points.length === 0) return null;
  const points: Array<{ x: number; y: number; pressure?: number }> = [];
  for (const pt of raw.points) {
    if (isPlainObject(pt) && isFiniteNumber(pt.x) && isFiniteNumber(pt.y)) {
      const point: { x: number; y: number; pressure?: number } = { x: pt.x, y: pt.y };
      if (isFiniteNumber(pt.pressure)) point.pressure = pt.pressure;
      points.push(point);
    }
  }
  if (points.length === 0) return null;
  const now = new Date().toISOString();
  return {
    id: clampString(raw.id, 120, fallbackId) || fallbackId,
    documentId: clampString(raw.documentId.trim(), 120),
    color: clampString(raw.color, 40, '#1e3a8a') || '#1e3a8a',
    width: isFiniteNumber(raw.width) && raw.width > 0 ? Math.min(64, raw.width) : 2,
    opacity: isFiniteNumber(raw.opacity) ? Math.max(0.05, Math.min(1, raw.opacity)) : undefined,
    tool: raw.tool === 'highlighter' ? 'highlighter' : 'pen',
    points,
    createdAt: clampString(raw.createdAt, 64, now) || now,
    updatedAt: clampString(raw.updatedAt, 64, now) || now,
  };
}

function sanitizeEditSession(raw: unknown): BackupPdfEditSessionRecord | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.docId !== 'string' || !raw.docId.trim()) return null;
  const edits: PdfTextEditOperation[] = Array.isArray(raw.edits)
    ? raw.edits.filter((e): e is PdfTextEditOperation => isPlainObject(e) && typeof e.id === 'string')
    : [];
  const ocrBlocksByPage: Record<number, OcrRecognizedBlock[]> = {};
  if (isPlainObject(raw.ocrBlocksByPage)) {
    for (const [pageKey, blocks] of Object.entries(raw.ocrBlocksByPage)) {
      const pageNum = Number(pageKey);
      if (!Number.isInteger(pageNum) || pageNum < 1 || !Array.isArray(blocks)) continue;
      ocrBlocksByPage[pageNum] = blocks.filter(
        (b): b is OcrRecognizedBlock => isPlainObject(b) && typeof b.id === 'string'
      );
    }
  }
  const scannedPages = Array.isArray(raw.scannedPages)
    ? raw.scannedPages.filter((n): n is number => Number.isInteger(n) && n >= 1)
    : [];
  const now = new Date().toISOString();
  return {
    docId: clampString(raw.docId.trim(), 120),
    edits,
    ocrBlocksByPage,
    scannedPages,
    lastSavedAt: typeof raw.lastSavedAt === 'string' ? clampString(raw.lastSavedAt, 64) : undefined,
    version: isFiniteNumber(raw.version) && raw.version >= 1 ? Math.floor(raw.version) : 1,
    updatedAt: clampString(raw.updatedAt, 64, now) || now,
  };
}

function sanitizeSettings(raw: unknown): WorkspaceSettings {
  if (!isPlainObject(raw)) return { ...DEFAULT_SETTINGS };
  return {
    autoSave: typeof raw.autoSave === 'boolean' ? raw.autoSave : DEFAULT_SETTINGS.autoSave,
    showGridDots:
      typeof raw.showGridDots === 'boolean' ? raw.showGridDots : DEFAULT_SETTINGS.showGridDots,
    defaultHighlightColor: VALID_ANNOTATION_COLORS.has(raw.defaultHighlightColor as AnnotationColor)
      ? (raw.defaultHighlightColor as AnnotationColor)
      : DEFAULT_SETTINGS.defaultHighlightColor,
  };
}

// ---------------------------------------------------------------------------
// 1. Complete Lawyer Text JSON Workspace Backup
// ---------------------------------------------------------------------------

export async function createWorkspaceBackup(
  options: CreateWorkspaceBackupOptions
): Promise<CreateWorkspaceBackupResult> {
  const {
    userId,
    matter,
    settings,
    includePdfBinaries = true,
    maxTotalBinaryBytes = MAX_BACKUP_TOTAL_BINARY_BYTES,
    onProgress,
  } = options;

  if (!userId) {
    throw new Error('Sign in to export a workspace backup.');
  }

  onProgress?.({
    phase: 'reading',
    percent: 10,
    message: 'Collecting documents, per-PDF canvases, annotations, and local records...',
  });

  const db = options.db ?? (isIndexedDbAvailable() ? getLawyerTextDb() : null);
  const exportedAt = new Date().toISOString();
  const warnings: string[] = [];

  const allDocs: Array<{ doc: LegalDocument; isClosed: boolean }> = [
    ...matter.documents.map((doc) => ({ doc, isClosed: false })),
    ...(matter.closedDocuments ?? []).map((doc) => ({ doc, isClosed: true })),
  ];
  const validDocIds = new Set(allDocs.map((entry) => entry.doc.id));

  let annotationCount = 0;
  let bookmarkCount = 0;
  let pdfStrokeCount = 0;

  const backupDocs: BackupDocumentRecord[] = allDocs.map(({ doc, isClosed }) => {
    const pages: DocumentPage[] = (doc.pages ?? []).map((page) => ({
      pageNumber: page.pageNumber,
      ...(page.courtHeader ? { courtHeader: page.courtHeader } : {}),
      ...(page.caseTitle ? { caseTitle: page.caseTitle } : {}),
      ...(page.citationLine ? { citationLine: page.citationLine } : {}),
      paragraphs: (page.paragraphs ?? []).map((para) => {
        if (para.bookmarked) bookmarkCount += 1;
        annotationCount += (para.annotations ?? []).length;
        return {
          id: para.id,
          number: para.number,
          text: para.text,
          ...(para.bookmarked ? { bookmarked: true } : {}),
          ...(para.linkedCardId ? { linkedCardId: para.linkedCardId } : {}),
          ...(para.linkedLabel ? { linkedLabel: para.linkedLabel } : {}),
          annotations: (para.annotations ?? []).map((ann) => ({
            id: ann.id,
            start: ann.start,
            end: ann.end,
            style: ann.style,
            color: ann.color,
            ...(ann.rects ? { rects: ann.rects } : {}),
            ...(ann.selectedText ? { selectedText: ann.selectedText } : {}),
          })),
        };
      }),
    }));

    const strokes: FreehandStroke[] = (doc.strokes ?? []).map((s) => ({
      id: s.id,
      pageNumber: s.pageNumber,
      color: s.color,
      ...(s.coordSpace ? { coordSpace: s.coordSpace } : {}),
      ...(typeof s.width === 'number' ? { width: s.width } : {}),
      ...(typeof s.opacity === 'number' ? { opacity: s.opacity } : {}),
      ...(s.tool ? { tool: s.tool } : {}),
      points: s.points.map((pt) => ({
        x: pt.x,
        y: pt.y,
        ...(typeof pt.pressure === 'number' ? { pressure: pt.pressure } : {}),
        ...(typeof pt.tiltX === 'number' ? { tiltX: pt.tiltX } : {}),
        ...(typeof pt.tiltY === 'number' ? { tiltY: pt.tiltY } : {}),
      })),
    }));
    pdfStrokeCount += strokes.length;

    // Deliberately excludes ownerId, storagePath, downloadUrl, and all Google Drive IDs
    return {
      id: doc.id,
      filename: doc.filename,
      icon: VALID_DOC_ICONS.has(doc.icon) ? doc.icon : 'picture_as_pdf',
      isClosed,
      totalPages: Math.max(1, doc.totalPages || 1),
      currentPage: Math.max(1, doc.currentPage || 1),
      ...(typeof doc.fileSize === 'number' ? { fileSize: doc.fileSize } : {}),
      ...(doc.mimeType ? { mimeType: doc.mimeType } : {}),
      ...(doc.uploadedAt ? { uploadedAt: doc.uploadedAt } : {}),
      ...(doc.lastModifiedAt ? { lastModifiedAt: doc.lastModifiedAt } : {}),
      pages,
      strokes,
    };
  });

  // Per-PDF canvases (explicitly strips driveFileId)
  const canvasesByDocId: Record<string, BackupCanvasRecord> = {};
  let cardCount = 0;
  let linkCount = 0;

  for (const [docId, canvas] of Object.entries(matter.canvasesByDocId ?? {})) {
    if (!canvas) continue;
    const cleanCards = (canvas.cards ?? []).map((c) => ({ ...c, documentId: docId }));
    const cleanLinks = (canvas.links ?? []).map((l) => ({ ...l, documentId: docId }));
    cardCount += cleanCards.length;
    linkCount += cleanLinks.length;
    canvasesByDocId[docId] = {
      canvasId: canvas.canvasId || createDocumentCanvasId(docId),
      documentId: docId,
      cards: cleanCards,
      links: cleanLinks,
      viewport: normalizeCanvasViewport(canvas.viewport),
      selectedCardId: canvas.selectedCardId ?? null,
      selectedLinkId: canvas.selectedLinkId ?? null,
      preferences: canvas.preferences,
      updatedAt: canvas.updatedAt || exportedAt,
    };
  }

  // Pull canvasStrokes, pdfEditSessions, and pdfBlobs from Dexie (user-scoped only)
  const canvasStrokes: BackupCanvasStrokeRecord[] = [];
  const pdfEditSessions: BackupPdfEditSessionRecord[] = [];
  const pdfBinaries: BackupPdfBinaryRecord[] = [];
  let totalPdfBinaryBytes = 0;
  let skippedPdfCount = 0;

  if (db) {
    const [dbCanvasStrokes, dbEditSessions, dbPdfBlobs] = await Promise.all([
      db.canvasStrokes.where('ownerId').equals(userId).toArray(),
      db.pdfEditSessions.where('ownerId').equals(userId).toArray(),
      includePdfBinaries ? db.pdfBlobs.where('ownerId').equals(userId).toArray() : Promise.resolve([]),
    ]);

    for (const s of dbCanvasStrokes) {
      if (s.projectId !== matter.id && !validDocIds.has(s.documentId)) continue;
      canvasStrokes.push({
        id: s.id,
        documentId: s.documentId,
        color: s.color,
        width: s.width,
        ...(typeof s.opacity === 'number' ? { opacity: s.opacity } : {}),
        ...(s.tool ? { tool: s.tool } : {}),
        points: s.points.map((pt) => ({
          x: pt.x,
          y: pt.y,
          ...(typeof pt.pressure === 'number' ? { pressure: pt.pressure } : {}),
        })),
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      });
    }

    for (const session of dbEditSessions) {
      if (!validDocIds.has(session.docId)) continue;
      pdfEditSessions.push({
        docId: session.docId,
        edits: session.edits ?? [],
        ocrBlocksByPage: session.ocrBlocksByPage ?? {},
        scannedPages: session.scannedPages ?? [],
        ...(session.lastSavedAt ? { lastSavedAt: session.lastSavedAt } : {}),
        version: session.version ?? 1,
        updatedAt: session.updatedAt,
      });
    }

    if (includePdfBinaries && dbPdfBlobs.length > 0) {
      // Match blobs belonging to documents in this workspace
      const matchingBlobs = dbPdfBlobs.filter(
        (b) => b.ownerId === userId && validDocIds.has(b.docId)
      );
      const seenDocBlob = new Set<string>();

      for (let i = 0; i < matchingBlobs.length; i++) {
        const rec = matchingBlobs[i];
        if (seenDocBlob.has(rec.docId)) continue;

        onProgress?.({
          phase: 'encoding',
          percent: Math.round(25 + (i / Math.max(1, matchingBlobs.length)) * 60),
          message: `Encoding local PDF ${i + 1} of ${matchingBlobs.length}: ${rec.filename}...`,
        });

        try {
          const buffer = await rec.blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);

          if (bytes.byteLength === 0 || bytes.byteLength > MAX_BACKUP_PDF_BYTES) {
            skippedPdfCount += 1;
            warnings.push(
              `Skipped PDF binary "${rec.filename}": exceeds single-PDF backup limit (${Math.round(
                MAX_BACKUP_PDF_BYTES / (1024 * 1024)
              )} MB).`
            );
            continue;
          }

          if (!hasValidPdfSignature(bytes)) {
            skippedPdfCount += 1;
            warnings.push(`Skipped PDF binary "${rec.filename}": invalid PDF signature.`);
            continue;
          }

          if (totalPdfBinaryBytes + bytes.byteLength > maxTotalBinaryBytes) {
            skippedPdfCount += 1;
            warnings.push(
              `Skipped PDF binary "${rec.filename}": cumulative backup binary limit (${Math.round(
                maxTotalBinaryBytes / (1024 * 1024)
              )} MB) reached. Metadata and annotations were still exported.`
            );
            continue;
          }

          const dataBase64 = await encodeUint8ArrayToBase64Chunked(bytes);
          pdfBinaries.push({
            docId: rec.docId,
            filename: sanitizePdfFilename(rec.filename),
            mimeType: 'application/pdf',
            sizeBytes: bytes.byteLength,
            savedAt: rec.savedAt || exportedAt,
            dataBase64,
          });
          totalPdfBinaryBytes += bytes.byteLength;
          seenDocBlob.add(rec.docId);
        } catch (err) {
          skippedPdfCount += 1;
          warnings.push(
            `Skipped PDF binary "${rec.filename}": ${
              err instanceof Error ? err.message : 'Unable to read local PDF blob.'
            }`
          );
        }
      }
    }
  }

  const fingerprintSeed = JSON.stringify({
    title: matter.title,
    court: matter.court,
    docs: backupDocs.map((d) => ({
      id: d.id,
      filename: d.filename,
      pages: d.pages.length,
      strokes: d.strokes.length,
    })),
    canvases: Object.keys(canvasesByDocId)
      .sort()
      .map((k) => ({
        docId: k,
        cards: canvasesByDocId[k].cards.length,
        links: canvasesByDocId[k].links.length,
      })),
    binaries: pdfBinaries.map((b) => ({ docId: b.docId, sizeBytes: b.sizeBytes })),
    annotationCount,
    bookmarkCount,
  });
  const backupId = computeFingerprint(fingerprintSeed);

  const backup: LawyerTextWorkspaceBackupV1 = {
    format: WORKSPACE_BACKUP_FORMAT,
    version: WORKSPACE_BACKUP_VERSION,
    exportedAt,
    backupId,
    project: {
      title: matter.title.trim() || 'Untitled Legal Matter',
      court: matter.court ?? '',
      activeDocId: matter.activeDocId ?? '',
      settings: sanitizeSettings(settings),
      ...(matter.legacySharedCanvas &&
      (matter.legacySharedCanvas.cards.length > 0 || matter.legacySharedCanvas.links.length > 0)
        ? {
            legacySharedCanvas: {
              cards: matter.legacySharedCanvas.cards,
              links: matter.legacySharedCanvas.links,
            },
          }
        : {}),
    },
    documents: backupDocs,
    canvasesByDocId,
    canvasStrokes,
    pdfEditSessions,
    pdfBinaries,
    metadata: {
      app: 'Lawyer Text',
      includesPdfBinaries: includePdfBinaries && pdfBinaries.length > 0,
      documentCount: backupDocs.length,
      canvasCount: Object.keys(canvasesByDocId).length,
      cardCount,
      linkCount,
      annotationCount,
      bookmarkCount,
      pdfStrokeCount,
      canvasStrokeCount: canvasStrokes.length,
      editSessionCount: pdfEditSessions.length,
      pdfBinaryCount: pdfBinaries.length,
      totalPdfBinaryBytes,
    },
  };

  // Hard security invariant: verify zero credentials/tokens/Drive IDs exist in the backup
  assertNoSecretsInBackup(backup);

  onProgress?.({
    phase: 'complete',
    percent: 100,
    message: 'Workspace backup ready.',
  });

  const safeSlug = (matter.title || 'lawyer-text-workspace')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const dateTag = exportedAt.slice(0, 10);
  const filename = `${safeSlug || 'lawyer-text'}-backup-${dateTag}.lawyertext.json`;

  return {
    backup,
    json: JSON.stringify(backup, null, 2),
    filename,
    skippedPdfCount,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 2. Strict Schema Validation for Workspace Backups
// ---------------------------------------------------------------------------

export function validateWorkspaceBackup(
  rawJson: string,
  maxBytes = MAX_BACKUP_FILE_BYTES
): BackupValidationResult {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { valid: false, error: 'Backup file is empty.' };
  }
  if (rawJson.length > maxBytes) {
    return {
      valid: false,
      error: `Backup file exceeds maximum supported size (${Math.round(
        maxBytes / (1024 * 1024)
      )} MB).`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      valid: false,
      error: 'Invalid JSON file. Please select an unmodified Lawyer Text backup (.json).',
    };
  }

  if (!isPlainObject(parsed)) {
    return { valid: false, error: 'Invalid backup structure: root JSON value must be an object.' };
  }

  if (parsed.format !== WORKSPACE_BACKUP_FORMAT) {
    return {
      valid: false,
      error: `Unsupported backup format "${String(
        parsed.format ?? 'unknown'
      )}". Expected "${WORKSPACE_BACKUP_FORMAT}".`,
    };
  }

  if (parsed.version !== WORKSPACE_BACKUP_VERSION) {
    return {
      valid: false,
      error: `Unsupported backup version "${String(
        parsed.version ?? 'unknown'
      )}". Supported version: ${WORKSPACE_BACKUP_VERSION}.`,
    };
  }

  if (!isPlainObject(parsed.project)) {
    return { valid: false, error: 'Invalid backup: missing "project" section.' };
  }

  const projectTitle = clampString(parsed.project.title, 200).trim();
  if (!projectTitle) {
    return { valid: false, error: 'Invalid backup: project title must be a non-empty string.' };
  }

  if (!Array.isArray(parsed.documents)) {
    return { valid: false, error: 'Invalid backup: "documents" must be an array.' };
  }

  if (!isPlainObject(parsed.canvasesByDocId)) {
    return { valid: false, error: 'Invalid backup: "canvasesByDocId" must be an object.' };
  }

  const sanitizedDocs: BackupDocumentRecord[] = [];
  const seenDocIds = new Set<string>();
  let annotationCount = 0;
  let bookmarkCount = 0;
  let pdfStrokeCount = 0;

  for (let i = 0; i < parsed.documents.length; i++) {
    const rawDoc = parsed.documents[i];
    if (!isPlainObject(rawDoc)) {
      return { valid: false, error: `Invalid backup: document at index ${i} is malformed.` };
    }
    const id = clampString(rawDoc.id, 120).trim();
    const filename = clampString(rawDoc.filename, 200).trim();
    if (!id || !filename) {
      return {
        valid: false,
        error: `Invalid backup: document at index ${i} is missing id or filename.`,
      };
    }
    if (seenDocIds.has(id)) {
      return {
        valid: false,
        error: `Invalid backup: duplicate document id "${id}" detected.`,
      };
    }
    seenDocIds.add(id);

    const rawPages = Array.isArray(rawDoc.pages) ? rawDoc.pages : [];
    const pages: DocumentPage[] = [];
    for (let p = 0; p < rawPages.length; p++) {
      const sanitizedPage = sanitizePage(rawPages[p], id, p);
      if (sanitizedPage) {
        for (const para of sanitizedPage.paragraphs) {
          if (para.bookmarked) bookmarkCount += 1;
          annotationCount += para.annotations.length;
        }
        pages.push(sanitizedPage);
      }
    }

    const rawStrokes = Array.isArray(rawDoc.strokes) ? rawDoc.strokes : [];
    const strokes: FreehandStroke[] = [];
    for (let s = 0; s < rawStrokes.length; s++) {
      const st = sanitizePdfStroke(rawStrokes[s], `${id}-stroke-${s + 1}`);
      if (st) strokes.push(st);
    }
    pdfStrokeCount += strokes.length;

    const totalPages =
      isFiniteNumber(rawDoc.totalPages) && rawDoc.totalPages >= 1
        ? Math.floor(rawDoc.totalPages)
        : Math.max(1, pages.length);
    const currentPage =
      isFiniteNumber(rawDoc.currentPage) && rawDoc.currentPage >= 1
        ? Math.min(totalPages, Math.floor(rawDoc.currentPage))
        : 1;

    // Foreign Drive IDs, ownerId, storagePath, and downloadUrl are intentionally ignored/stripped
    sanitizedDocs.push({
      id,
      filename,
      icon: VALID_DOC_ICONS.has(rawDoc.icon as LegalDocument['icon'])
        ? (rawDoc.icon as LegalDocument['icon'])
        : 'picture_as_pdf',
      isClosed: rawDoc.isClosed === true,
      totalPages,
      currentPage,
      fileSize:
        isFiniteNumber(rawDoc.fileSize) && rawDoc.fileSize >= 0
          ? Math.floor(rawDoc.fileSize)
          : undefined,
      mimeType: typeof rawDoc.mimeType === 'string' ? clampString(rawDoc.mimeType, 100) : 'application/pdf',
      uploadedAt: typeof rawDoc.uploadedAt === 'string' ? clampString(rawDoc.uploadedAt, 64) : undefined,
      lastModifiedAt:
        typeof rawDoc.lastModifiedAt === 'string' ? clampString(rawDoc.lastModifiedAt, 64) : undefined,
      pages,
      strokes,
    });
  }

  // Validate per-PDF canvases
  const canvasesByDocId: Record<string, BackupCanvasRecord> = {};
  let cardCount = 0;
  let linkCount = 0;
  const nowIso = new Date().toISOString();

  for (const [docIdKey, rawCanvas] of Object.entries(parsed.canvasesByDocId)) {
    if (!isPlainObject(rawCanvas)) continue;
    const docId = clampString(rawCanvas.documentId, 120, docIdKey).trim() || docIdKey;
    const rawCards = Array.isArray(rawCanvas.cards) ? rawCanvas.cards : [];
    const cards: CanvasCard[] = [];
    for (let i = 0; i < rawCards.length; i++) {
      const card = sanitizeCard(rawCards[i], docId, `${docId}-card-${i + 1}`);
      if (card) cards.push(card);
    }
    const rawLinks = Array.isArray(rawCanvas.links) ? rawCanvas.links : [];
    const links: CanvasLink[] = [];
    for (let i = 0; i < rawLinks.length; i++) {
      const link = sanitizeLink(rawLinks[i], docId, `${docId}-link-${i + 1}`);
      if (link) links.push(link);
    }
    cardCount += cards.length;
    linkCount += links.length;

    const rawPrefs = isPlainObject(rawCanvas.preferences) ? rawCanvas.preferences : undefined;
    const preferences: DocumentCanvasPreferences | undefined = rawPrefs
      ? {
          showGridDots:
            typeof rawPrefs.showGridDots === 'boolean' ? rawPrefs.showGridDots : undefined,
          backgroundTone: VALID_BG_TONES.has(
            rawPrefs.backgroundTone as NonNullable<DocumentCanvasPreferences['backgroundTone']>
          )
            ? (rawPrefs.backgroundTone as NonNullable<DocumentCanvasPreferences['backgroundTone']>)
            : 'default',
        }
      : undefined;

    canvasesByDocId[docId] = {
      canvasId: clampString(rawCanvas.canvasId, 128, createDocumentCanvasId(docId)),
      documentId: docId,
      cards,
      links,
      viewport: normalizeCanvasViewport(
        isPlainObject(rawCanvas.viewport)
          ? (rawCanvas.viewport as Partial<DocumentCanvasViewport>)
          : undefined
      ),
      selectedCardId:
        typeof rawCanvas.selectedCardId === 'string'
          ? clampString(rawCanvas.selectedCardId, 120)
          : null,
      selectedLinkId:
        typeof rawCanvas.selectedLinkId === 'string'
          ? clampString(rawCanvas.selectedLinkId, 120)
          : null,
      preferences,
      updatedAt: clampString(rawCanvas.updatedAt, 64, nowIso) || nowIso,
    };
  }

  // Validate optional canvas strokes
  const canvasStrokes: BackupCanvasStrokeRecord[] = [];
  if (Array.isArray(parsed.canvasStrokes)) {
    for (let i = 0; i < parsed.canvasStrokes.length; i++) {
      const st = sanitizeCanvasStroke(parsed.canvasStrokes[i], `cstroke-${i + 1}`);
      if (st) canvasStrokes.push(st);
    }
  }

  // Validate optional PDF edit sessions
  const pdfEditSessions: BackupPdfEditSessionRecord[] = [];
  if (Array.isArray(parsed.pdfEditSessions)) {
    for (const rawSess of parsed.pdfEditSessions) {
      const sess = sanitizeEditSession(rawSess);
      if (sess) pdfEditSessions.push(sess);
    }
  }

  // Validate optional PDF binaries metadata
  const pdfBinaries: BackupPdfBinaryRecord[] = [];
  let totalPdfBinaryBytes = 0;
  if (Array.isArray(parsed.pdfBinaries)) {
    for (let i = 0; i < parsed.pdfBinaries.length; i++) {
      const rawBin = parsed.pdfBinaries[i];
      if (!isPlainObject(rawBin)) {
        return { valid: false, error: `Invalid backup: PDF binary entry ${i} is malformed.` };
      }
      const docId = clampString(rawBin.docId, 120).trim();
      const filename = clampString(rawBin.filename, 200).trim();
      const dataBase64 = typeof rawBin.dataBase64 === 'string' ? rawBin.dataBase64 : '';
      if (!docId || !filename || !dataBase64) {
        return {
          valid: false,
          error: `Invalid backup: PDF binary entry ${i} is missing docId, filename, or dataBase64.`,
        };
      }
      const sizeBytes = isFiniteNumber(rawBin.sizeBytes) ? Math.floor(rawBin.sizeBytes) : 0;
      if (sizeBytes < 0 || sizeBytes > MAX_BACKUP_PDF_BYTES) {
        return {
          valid: false,
          error: `Invalid backup: PDF binary "${filename}" exceeds the 50 MB per-PDF limit.`,
        };
      }
      totalPdfBinaryBytes += sizeBytes;
      pdfBinaries.push({
        docId,
        filename: sanitizePdfFilename(filename),
        mimeType: 'application/pdf',
        sizeBytes,
        savedAt: clampString(rawBin.savedAt, 64, nowIso) || nowIso,
        dataBase64,
      });
    }
  }

  // Optional legacySharedCanvas
  let legacySharedCanvas: LawyerTextWorkspaceBackupV1['project']['legacySharedCanvas'];
  if (isPlainObject(parsed.project.legacySharedCanvas)) {
    const rawLsc = parsed.project.legacySharedCanvas;
    const lCards: CanvasCard[] = [];
    if (Array.isArray(rawLsc.cards)) {
      for (let i = 0; i < rawLsc.cards.length; i++) {
        const c = sanitizeCard(rawLsc.cards[i], undefined, `legacy-card-${i + 1}`);
        if (c) lCards.push(c);
      }
    }
    const lLinks: CanvasLink[] = [];
    if (Array.isArray(rawLsc.links)) {
      for (let i = 0; i < rawLsc.links.length; i++) {
        const l = sanitizeLink(rawLsc.links[i], undefined, `legacy-link-${i + 1}`);
        if (l) lLinks.push(l);
      }
    }
    if (lCards.length > 0 || lLinks.length > 0) {
      legacySharedCanvas = { cards: lCards, links: lLinks };
    }
  }

  const backupId =
    typeof parsed.backupId === 'string' && parsed.backupId.trim()
      ? clampString(parsed.backupId.trim(), 120)
      : computeFingerprint(rawJson.slice(0, 16_384) + String(rawJson.length));

  const validated: LawyerTextWorkspaceBackupV1 = {
    format: WORKSPACE_BACKUP_FORMAT,
    version: WORKSPACE_BACKUP_VERSION,
    exportedAt: clampString(parsed.exportedAt, 64, nowIso) || nowIso,
    backupId,
    project: {
      title: projectTitle,
      court: clampString(parsed.project.court, 200, ''),
      activeDocId: clampString(parsed.project.activeDocId, 120, ''),
      settings: sanitizeSettings(parsed.project.settings),
      ...(legacySharedCanvas ? { legacySharedCanvas } : {}),
    },
    documents: sanitizedDocs,
    canvasesByDocId,
    canvasStrokes,
    pdfEditSessions,
    pdfBinaries,
    metadata: {
      app: 'Lawyer Text',
      includesPdfBinaries: pdfBinaries.length > 0,
      documentCount: sanitizedDocs.length,
      canvasCount: Object.keys(canvasesByDocId).length,
      cardCount,
      linkCount,
      annotationCount,
      bookmarkCount,
      pdfStrokeCount,
      canvasStrokeCount: canvasStrokes.length,
      editSessionCount: pdfEditSessions.length,
      pdfBinaryCount: pdfBinaries.length,
      totalPdfBinaryBytes,
    },
  };

  return { valid: true, backup: validated };
}

// ---------------------------------------------------------------------------
// 3. Safe Non-Destructive Atomic Workspace Restore
// ---------------------------------------------------------------------------

export async function restoreWorkspaceBackup(
  options: RestoreWorkspaceBackupOptions
): Promise<RestoreWorkspaceBackupResult> {
  const {
    userId,
    rawJson,
    rawByteLength,
    maxBackupFileBytes = MAX_BACKUP_FILE_BYTES,
    allowDuplicateRestore = false,
    onProgress,
    _testInjectFailureAfterWrite = false,
  } = options;

  if (!userId || !userId.trim()) {
    throw new Error('Authentication required: sign in before restoring a workspace backup.');
  }

  if (typeof rawByteLength === 'number' && rawByteLength > maxBackupFileBytes) {
    throw new Error(
      `Backup file is too large (${Math.round(
        rawByteLength / (1024 * 1024)
      )} MB). Maximum supported backup size is ${Math.round(
        maxBackupFileBytes / (1024 * 1024)
      )} MB.`
    );
  }

  onProgress?.({
    phase: 'validating',
    percent: 10,
    message: 'Validating backup schema and integrity...',
  });

  const validation = validateWorkspaceBackup(rawJson, maxBackupFileBytes);
  if (!validation.valid || !validation.backup) {
    throw new Error(validation.error || 'Backup validation failed.');
  }

  const backup = validation.backup;
  const db = options.db ?? (isIndexedDbAvailable() ? getLawyerTextDb() : null);
  if (!db) {
    throw new Error('Local IndexedDB storage is unavailable in this browser environment.');
  }

  const restoreMarkerId = `backup_restore::${userId}::${backup.backupId}`;
  if (!allowDuplicateRestore) {
    const existingMarker = await db.migrationMetadata.get(restoreMarkerId);
    if (existingMarker && existingMarker.status === 'completed') {
      throw new Error(
        'This backup has already been restored into your workspace. Duplicate restoration was prevented to protect against duplicate copies.'
      );
    }
  }

  const projectId = createUserProjectId(userId);
  const now = new Date().toISOString();
  const warnings: string[] = [];

  // Step A: Decode and validate ALL PDF binaries BEFORE starting the Dexie transaction
  const decodedBinariesByOldDocId = new Map<
    string,
    { filename: string; bytes: Uint8Array; savedAt: string }
  >();
  let cumulativeBinaryBytes = 0;

  for (let i = 0; i < backup.pdfBinaries.length; i++) {
    const bin = backup.pdfBinaries[i];
    onProgress?.({
      phase: 'decoding',
      percent: Math.round(20 + (i / Math.max(1, backup.pdfBinaries.length)) * 45),
      message: `Verifying PDF binary ${i + 1} of ${backup.pdfBinaries.length}: ${bin.filename}...`,
    });

    const bytes = await decodeBase64ToUint8ArrayChunked(bin.dataBase64, MAX_BACKUP_PDF_BYTES);
    if (!hasValidPdfSignature(bytes)) {
      throw new Error(
        `Restore aborted: PDF binary "${bin.filename}" failed %PDF- signature verification.`
      );
    }
    cumulativeBinaryBytes += bytes.byteLength;
    if (cumulativeBinaryBytes > MAX_BACKUP_TOTAL_BINARY_BYTES) {
      throw new Error(
        `Restore aborted: total decoded PDF binary size exceeds the ${Math.round(
          MAX_BACKUP_TOTAL_BINARY_BYTES / (1024 * 1024)
        )} MB safety limit.`
      );
    }
    decodedBinariesByOldDocId.set(bin.docId, {
      filename: sanitizePdfFilename(bin.filename),
      bytes,
      savedAt: bin.savedAt || now,
    });
  }

  // Step B: Build fresh non-colliding IDs for every entity while preserving 100% of relationships
  const docIdMap = new Map<string, string>();
  const cardIdMap = new Map<string, string>();
  const paraIdMap = new Map<string, string>(); // key: `${oldDocId}::${oldParaId}` -> newParaId

  backup.documents.forEach((doc, idx) => {
    docIdMap.set(doc.id, generateSafeEntityId('doc', idx));
  });

  // Also assign IDs for any canvas whose docId wasn't in documents array (archived canvases)
  let orphanCanvasIdx = backup.documents.length;
  for (const oldDocId of Object.keys(backup.canvasesByDocId)) {
    if (!docIdMap.has(oldDocId)) {
      docIdMap.set(oldDocId, generateSafeEntityId('doc', orphanCanvasIdx++));
    }
  }

  // Pre-generate fresh card IDs so paragraph.linkedCardId and canvas links resolve accurately
  let cardCounter = 0;
  for (const canvas of Object.values(backup.canvasesByDocId)) {
    for (const card of canvas.cards) {
      if (!cardIdMap.has(card.id)) {
        cardIdMap.set(card.id, generateSafeEntityId('card', cardCounter++));
      }
    }
  }

  // Pre-generate fresh paragraph IDs scoped to new doc IDs
  for (const doc of backup.documents) {
    const newDocId = docIdMap.get(doc.id)!;
    for (const page of doc.pages) {
      page.paragraphs.forEach((para, idx) => {
        const key = `${doc.id}::${para.id}`;
        paraIdMap.set(key, `${newDocId}-p${page.pageNumber}-para-${idx + 1}`);
      });
    }
  }

  const newDocRecords: DbDocumentRecord[] = [];
  const newPdfBlobRecords: DbPdfBlobRecord[] = [];
  const newAnnotationRecords: DbPdfAnnotationRecord[] = [];
  const newPdfStrokeRecords: DbPdfStrokeRecord[] = [];
  const newCanvasRecords: DbCanvasRecord[] = [];
  const newCanvasCardRecords: DbCanvasCardRecord[] = [];
  const newCanvasLinkRecords: DbCanvasLinkRecord[] = [];
  const newCanvasStrokeRecords: DbCanvasStrokeRecord[] = [];
  const newEditSessionRecords: DbPdfEditSessionRecord[] = [];

  let restoredAnnotationCount = 0;
  let restoredBookmarkCount = 0;
  let annCounter = 0;
  let pdfStrokeCounter = 0;

  for (const doc of backup.documents) {
    const newDocId = docIdMap.get(doc.id)!;
    const decodedBin = decodedBinariesByOldDocId.get(doc.id);
    const safeFilename = sanitizePdfFilename(doc.filename);

    let storagePath: string | undefined;
    if (decodedBin) {
      storagePath = buildLocalPdfStoragePath(userId, projectId, newDocId, decodedBin.filename);
      const blob = new Blob([new Uint8Array(decodedBin.bytes)], { type: 'application/pdf' });
      newPdfBlobRecords.push({
        storagePath,
        docId: newDocId,
        projectId,
        ownerId: userId,
        filename: decodedBin.filename,
        mimeType: 'application/pdf',
        sizeBytes: blob.size,
        blob,
        savedAt: now,
      });
    }

    const remappedPages: DocumentPage[] = doc.pages.map((page) => ({
      ...page,
      paragraphs: page.paragraphs.map((para) => {
        const newParaId =
          paraIdMap.get(`${doc.id}::${para.id}`) ?? `${newDocId}-p${page.pageNumber}-para`;
        const remappedLinkedCardId = para.linkedCardId
          ? cardIdMap.get(para.linkedCardId) ?? para.linkedCardId
          : undefined;

        const remappedAnnotations: TextSpanAnnotation[] = para.annotations.map((ann) => {
          const newAnnId = generateSafeEntityId('ann', annCounter++);
          restoredAnnotationCount += 1;
          newAnnotationRecords.push({
            id: newAnnId,
            ownerId: userId,
            projectId,
            documentId: newDocId,
            pageNumber: page.pageNumber,
            paragraphId: newParaId,
            paragraphNumber: para.number,
            recordKind: 'span',
            style: ann.style,
            color: ann.color,
            start: ann.start,
            end: ann.end,
            rects: ann.rects,
            selectedText: ann.selectedText,
            bookmarked: Boolean(para.bookmarked),
            linkedCardId: remappedLinkedCardId,
            linkedLabel: para.linkedLabel,
            createdAt: now,
            updatedAt: now,
            syncStatus: 'local_only',
          });
          return { ...ann, id: newAnnId };
        });

        if (para.bookmarked || remappedLinkedCardId) {
          if (para.bookmarked) restoredBookmarkCount += 1;
          newAnnotationRecords.push({
            id: generateSafeEntityId('bm', annCounter++),
            ownerId: userId,
            projectId,
            documentId: newDocId,
            pageNumber: page.pageNumber,
            paragraphId: newParaId,
            paragraphNumber: para.number,
            recordKind: 'bookmark',
            bookmarked: Boolean(para.bookmarked),
            linkedCardId: remappedLinkedCardId,
            linkedLabel: para.linkedLabel,
            createdAt: now,
            updatedAt: now,
            syncStatus: 'local_only',
          });
        }

        return {
          ...para,
          id: newParaId,
          linkedCardId: remappedLinkedCardId,
          annotations: remappedAnnotations,
        };
      }),
    }));

    for (const stroke of doc.strokes) {
      newPdfStrokeRecords.push({
        id: generateSafeEntityId('pstroke', pdfStrokeCounter++),
        ownerId: userId,
        projectId,
        documentId: newDocId,
        pageNumber: stroke.pageNumber,
        color: stroke.color,
        points: stroke.points,
        createdAt: now,
        updatedAt: now,
        syncStatus: 'local_only',
      });
    }

    // Strictly assigns current authenticated user as owner, strips ALL foreign Drive IDs,
    // and marks restored documents as `local_only`.
    newDocRecords.push({
      id: newDocId,
      projectId,
      ownerId: userId,
      filename: doc.filename || safeFilename,
      icon: doc.icon,
      ...(storagePath ? { storagePath } : {}),
      fileSize: decodedBin ? decodedBin.bytes.byteLength : doc.fileSize,
      mimeType: 'application/pdf',
      uploadStatus: 'local_only',
      uploadedAt: doc.uploadedAt ?? now,
      lastModifiedAt: now,
      totalPages: doc.totalPages,
      currentPage: doc.currentPage,
      isClosed: doc.isClosed,
      pages: remappedPages,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'local_only',
    });
  }

  // Remap per-PDF canvases, cards, and links
  let linkCounter = 0;
  for (const [oldDocId, canvas] of Object.entries(backup.canvasesByDocId)) {
    const newDocId = docIdMap.get(oldDocId);
    if (!newDocId) continue;
    const newCanvasId = createDocumentCanvasId(newDocId);
    const validNewCardIds = new Set<string>();

    for (const card of canvas.cards) {
      const newCardId = cardIdMap.get(card.id) ?? generateSafeEntityId('card', cardCounter++);
      validNewCardIds.add(newCardId);

      const remappedJumpTarget = card.jumpTarget
        ? {
            docId: docIdMap.get(card.jumpTarget.docId) ?? newDocId,
            pageNumber: card.jumpTarget.pageNumber,
            paragraphId:
              paraIdMap.get(`${card.jumpTarget.docId}::${card.jumpTarget.paragraphId}`) ??
              card.jumpTarget.paragraphId,
            label: card.jumpTarget.label,
          }
        : undefined;

      newCanvasCardRecords.push({
        ...card,
        id: newCardId,
        documentId: newDocId,
        canvasId: newCanvasId,
        projectId,
        ownerId: userId,
        jumpTarget: remappedJumpTarget,
        updatedAt: now,
        syncStatus: 'local_only',
      });
    }

    for (const link of canvas.links) {
      const fromCardId = cardIdMap.get(link.fromCardId);
      const toCardId = cardIdMap.get(link.toCardId);
      if (!fromCardId || !toCardId || !validNewCardIds.has(fromCardId) || !validNewCardIds.has(toCardId)) {
        continue;
      }
      newCanvasLinkRecords.push({
        ...link,
        id: generateSafeEntityId('link', linkCounter++),
        documentId: newDocId,
        canvasId: newCanvasId,
        projectId,
        ownerId: userId,
        fromCardId,
        toCardId,
        updatedAt: now,
        syncStatus: 'local_only',
      });
    }

    const remappedSelectedCardId =
      canvas.selectedCardId && cardIdMap.has(canvas.selectedCardId)
        ? cardIdMap.get(canvas.selectedCardId)!
        : null;

    newCanvasRecords.push({
      canvasId: newCanvasId,
      documentId: newDocId,
      projectId,
      ownerId: userId,
      viewport: normalizeCanvasViewport(canvas.viewport),
      selectedCardId: remappedSelectedCardId,
      preferences: canvas.preferences ?? {
        showGridDots: backup.project.settings.showGridDots,
        backgroundTone: 'default',
      },
      updatedAt: now,
      syncStatus: 'local_only',
    });
  }

  // Remap canvas strokes
  let cStrokeCounter = 0;
  for (const stroke of backup.canvasStrokes) {
    const newDocId = docIdMap.get(stroke.documentId);
    if (!newDocId) continue;
    newCanvasStrokeRecords.push({
      id: generateSafeEntityId('cstroke', cStrokeCounter++),
      canvasId: createDocumentCanvasId(newDocId),
      documentId: newDocId,
      projectId,
      ownerId: userId,
      color: stroke.color,
      width: stroke.width,
      opacity: stroke.opacity,
      tool: stroke.tool,
      points: stroke.points,
      createdAt: stroke.createdAt || now,
      updatedAt: now,
      syncStatus: 'local_only',
    });
  }

  // Remap PDF edit sessions
  for (const session of backup.pdfEditSessions) {
    const newDocId = docIdMap.get(session.docId);
    if (!newDocId) continue;
    newEditSessionRecords.push({
      recordKey: `${userId}::${newDocId}`,
      docId: newDocId,
      ownerId: userId,
      edits: session.edits,
      ocrBlocksByPage: session.ocrBlocksByPage,
      scannedPages: session.scannedPages,
      lastSavedAt: session.lastSavedAt,
      version: session.version,
      updatedAt: now,
      syncStatus: 'local_only',
    });
  }

  const firstOpenRestoredDoc = newDocRecords.find((d) => !d.isClosed) ?? newDocRecords[0] ?? null;

  onProgress?.({
    phase: 'committing',
    percent: 78,
    message: 'Saving restored documents and canvases atomically into local database...',
  });

  // Step C: Atomic Dexie transaction — preserves ALL existing user records and rolls back cleanly on any failure
  await db.transaction(
    'rw',
    [
      db.projects,
      db.documents,
      db.pdfBlobs,
      db.canvases,
      db.canvasCards,
      db.canvasLinks,
      db.canvasStrokes,
      db.pdfAnnotations,
      db.pdfStrokes,
      db.pdfEditSessions,
      db.migrationMetadata,
    ],
    async () => {
      const existingProject = await db.projects.get(projectId);
      const nextProject: DbProjectRecord = existingProject
        ? {
            ...existingProject,
            activeDocId:
              existingProject.activeDocId ||
              (backup.project.activeDocId && docIdMap.get(backup.project.activeDocId)) ||
              firstOpenRestoredDoc?.id ||
              '',
            updatedAt: now,
            syncStatus: 'local_only',
          }
        : {
            id: projectId,
            ownerId: userId,
            title: backup.project.title,
            court: backup.project.court,
            activeDocId:
              (backup.project.activeDocId && docIdMap.get(backup.project.activeDocId)) ||
              firstOpenRestoredDoc?.id ||
              '',
            settings: backup.project.settings,
            legacySharedCanvas: backup.project.legacySharedCanvas,
            createdAt: now,
            updatedAt: now,
            syncStatus: 'local_only',
          };

      await db.projects.put(nextProject);
      if (newDocRecords.length > 0) await db.documents.bulkPut(newDocRecords);
      if (newPdfBlobRecords.length > 0) await db.pdfBlobs.bulkPut(newPdfBlobRecords);
      if (newCanvasRecords.length > 0) await db.canvases.bulkPut(newCanvasRecords);
      if (newCanvasCardRecords.length > 0) await db.canvasCards.bulkPut(newCanvasCardRecords);
      if (newCanvasLinkRecords.length > 0) await db.canvasLinks.bulkPut(newCanvasLinkRecords);
      if (newCanvasStrokeRecords.length > 0) await db.canvasStrokes.bulkPut(newCanvasStrokeRecords);
      if (newAnnotationRecords.length > 0) await db.pdfAnnotations.bulkPut(newAnnotationRecords);
      if (newPdfStrokeRecords.length > 0) await db.pdfStrokes.bulkPut(newPdfStrokeRecords);
      if (newEditSessionRecords.length > 0) await db.pdfEditSessions.bulkPut(newEditSessionRecords);

      const markerRecord: DbMigrationMetadataRecord = {
        id: restoreMarkerId,
        ownerId: userId,
        sourceKey: `workspace_backup_v${backup.version}`,
        migrationVersion: backup.version,
        status: 'completed',
        attemptCount: 1,
        startedAt: now,
        updatedAt: now,
        completedAt: now,
      };
      await db.migrationMetadata.put(markerRecord);

      if (_testInjectFailureAfterWrite) {
        throw new Error('Simulated restore transaction failure for rollback verification.');
      }
    }
  );

  if (newPdfBlobRecords.length > 0) {
    void requestPersistentBrowserStorage();
  }

  onProgress?.({
    phase: 'complete',
    percent: 100,
    message: `Restored ${newDocRecords.length} document${
      newDocRecords.length === 1 ? '' : 's'
    } and ${newCanvasRecords.length} canvas${newCanvasRecords.length === 1 ? '' : 'es'}.`,
  });

  return {
    backupId: backup.backupId,
    projectId,
    restoredDocumentCount: newDocRecords.length,
    restoredCanvasCount: newCanvasRecords.length,
    restoredCardCount: newCanvasCardRecords.length,
    restoredLinkCount: newCanvasLinkRecords.length,
    restoredAnnotationCount,
    restoredBookmarkCount,
    restoredPdfStrokeCount: newPdfStrokeRecords.length,
    restoredCanvasStrokeCount: newCanvasStrokeRecords.length,
    restoredEditSessionCount: newEditSessionRecords.length,
    restoredPdfBinaryCount: newPdfBlobRecords.length,
    docIdMap: Object.fromEntries(docIdMap.entries()),
    firstRestoredDocId: firstOpenRestoredDoc?.id ?? null,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 4. Structured Markdown Legal Research Summary Export
// ---------------------------------------------------------------------------

function formatCardLabel(card: CanvasCard): string {
  if (card.title?.trim()) return card.title.trim();
  if (card.badgeText?.trim() && card.categoryLabel?.trim()) {
    return `${card.badgeText.trim()} (${card.categoryLabel.trim()})`;
  }
  if (card.badgeText?.trim()) return card.badgeText.trim();
  if (card.body?.trim()) {
    const snippet = card.body.trim().replace(/\s+/g, ' ');
    return snippet.length > 48 ? `${snippet.slice(0, 45)}...` : snippet;
  }
  return card.id;
}

function appendCanvasCardsAndLinksMarkdown(
  lines: string[],
  cards: CanvasCard[],
  links: CanvasLink[]
): void {
  if (cards.length > 0) {
    lines.push('#### Research Canvas Cards & Notes');
    lines.push('');
    for (const card of cards) {
      if (card.type === 'excerpt') {
        const headingParts = [card.badgeText || 'Excerpt', card.categoryLabel]
          .filter(Boolean)
          .join(' — ');
        lines.push(`##### ${headingParts}`);
        if (card.body?.trim()) {
          lines.push(`> ${card.body.trim().replace(/\n/g, '\n> ')}`);
        }
        const refParts: string[] = [];
        if (card.jumpTarget) {
          refParts.push(`Page ${card.jumpTarget.pageNumber} (${card.jumpTarget.label})`);
        }
        if (card.footerMeta?.trim()) {
          refParts.push(card.footerMeta.trim());
        }
        if (refParts.length > 0) {
          lines.push(`*Reference: ${refParts.join(' · ')}*`);
        }
        lines.push('');
      } else if (card.type === 'sticky') {
        lines.push(`##### Note: ${card.title?.trim() || 'Research Note'}`);
        if (card.body?.trim()) {
          lines.push(card.body.trim());
        }
        lines.push('');
      } else if (card.type === 'editable_note') {
        lines.push(`##### ${card.title?.trim() || 'Written Submissions'}`);
        for (const bullet of card.bullets ?? []) {
          if (bullet.trim()) lines.push(`- ${bullet.trim()}`);
        }
        lines.push('');
      }
    }
  }

  if (links.length > 0) {
    const cardById = new Map<string, CanvasCard>();
    for (const card of cards) cardById.set(card.id, card);
    lines.push('#### Canvas Links & Citations');
    lines.push('');
    for (const link of links) {
      const fromCard = cardById.get(link.fromCardId);
      const toCard = cardById.get(link.toCardId);
      const fromLabel = fromCard ? formatCardLabel(fromCard) : link.fromCardId;
      const toLabel = toCard ? formatCardLabel(toCard) : link.toCardId;
      const styleLabel = link.dashed ? 'related to' : 'linked to';
      lines.push(`- **${fromLabel}** → *${styleLabel}* → **${toLabel}**`);
    }
    lines.push('');
  }
}

export function buildLegalResearchMarkdown(
  matter: MatterWorkspace,
  options?: { exportedAt?: string }
): string {
  const lines: string[] = [];
  const exportedDate = (options?.exportedAt ?? new Date().toISOString()).slice(0, 10);
  const allDocs: LegalDocument[] = [...matter.documents, ...(matter.closedDocuments ?? [])];
  const docNameById = new Map<string, string>();
  for (const doc of allDocs) docNameById.set(doc.id, doc.filename);

  // Aggregate summary statistics
  let totalHighlights = 0;
  let totalBookmarks = 0;
  for (const doc of allDocs) {
    for (const page of doc.pages ?? []) {
      for (const para of page.paragraphs ?? []) {
        totalHighlights += (para.annotations ?? []).length;
        if (para.bookmarked) totalBookmarks += 1;
      }
    }
  }

  const canvasEntries = Object.entries(matter.canvasesByDocId ?? {});
  let totalCards = 0;
  let totalLinks = 0;
  for (const [, canvas] of canvasEntries) {
    if (!canvas) continue;
    totalCards += canvas.cards.length;
    totalLinks += canvas.links.length;
  }

  lines.push(`# ${matter.title || 'Legal Research Summary'}`);
  if (matter.court?.trim()) {
    lines.push(`**Court / Forum:** ${matter.court.trim()}`);
  }
  lines.push(`**Exported:** ${exportedDate}`);
  lines.push(
    `**Summary:** ${allDocs.length} ${allDocs.length === 1 ? 'Document' : 'Documents'} · ${totalHighlights} ${
      totalHighlights === 1 ? 'Highlight/Annotation' : 'Highlights/Annotations'
    } · ${totalBookmarks} ${totalBookmarks === 1 ? 'Bookmark' : 'Bookmarks'} · ${totalCards} Canvas ${
      totalCards === 1 ? 'Card' : 'Cards'
    } · ${totalLinks} ${totalLinks === 1 ? 'Link' : 'Links'}`
  );
  lines.push('');

  lines.push('## Authorities & PDF Documents');
  lines.push('');
  if (allDocs.length === 0) {
    lines.push('_No PDF documents have been added to this workspace yet._');
    lines.push('');
  } else {
    for (const doc of allDocs) {
      const canvas = matter.canvasesByDocId?.[doc.id];
      const docCardCount = canvas?.cards.length ?? 0;
      const docLinkCount = canvas?.links.length ?? 0;
      lines.push(
        `- **${doc.filename}** — ${doc.totalPages} ${
          doc.totalPages === 1 ? 'page' : 'pages'
        } (${docCardCount} canvas ${docCardCount === 1 ? 'card' : 'cards'}, ${docLinkCount} ${
          docLinkCount === 1 ? 'link' : 'links'
        })`
      );
    }
    lines.push('');
  }

  lines.push('## Detailed Legal Research by Document');
  lines.push('');

  const handledDocIds = new Set<string>();

  for (const doc of allDocs) {
    handledDocIds.add(doc.id);
    const canvas: DocumentCanvasState | undefined = matter.canvasesByDocId?.[doc.id];
    const docHighlights: Array<{
      pageNumber: number;
      paraNumber: string;
      style: AnnotationStyle;
      color: AnnotationColor;
      excerpt: string;
    }> = [];
    const docBookmarks: Array<{
      pageNumber: number;
      paraNumber: string;
      text: string;
    }> = [];

    for (const page of doc.pages ?? []) {
      for (const para of page.paragraphs ?? []) {
        if (para.bookmarked) {
          docBookmarks.push({
            pageNumber: page.pageNumber,
            paraNumber: para.number,
            text: para.text.trim(),
          });
        }
        for (const ann of para.annotations ?? []) {
          const snippet =
            ann.selectedText?.trim() ||
            para.text.slice(ann.start, ann.end).trim() ||
            para.text.trim();
          if (snippet) {
            docHighlights.push({
              pageNumber: page.pageNumber,
              paraNumber: para.number,
              style: ann.style,
              color: ann.color,
              excerpt: snippet,
            });
          }
        }
      }
    }

    const hasCanvasItems = Boolean(
      canvas && (canvas.cards.length > 0 || canvas.links.length > 0)
    );
    const hasFindings =
      docHighlights.length > 0 || docBookmarks.length > 0 || hasCanvasItems;

    lines.push(`### ${doc.filename}`);
    lines.push('');

    if (!hasFindings) {
      lines.push('_No highlights, bookmarks, or canvas notes recorded for this document yet._');
      lines.push('');
      continue;
    }

    if (docHighlights.length > 0) {
      lines.push('#### Highlights & Text Annotations');
      lines.push('');
      for (const item of docHighlights) {
        const label =
          item.style === 'highlight'
            ? 'Highlight'
            : item.style === 'underline'
            ? 'Underline'
            : 'Strikeout';
        lines.push(
          `- **[Page ${item.pageNumber}, Para ${item.paraNumber} · ${label} (${item.color})]** "${item.excerpt.replace(
            /\s+/g,
            ' '
          )}"`
        );
      }
      lines.push('');
    }

    if (docBookmarks.length > 0) {
      lines.push('#### Bookmarked Passages');
      lines.push('');
      for (const bm of docBookmarks) {
        lines.push(
          `- **Page ${bm.pageNumber}, Para ${bm.paraNumber}:** ${bm.text.replace(/\s+/g, ' ')}`
        );
      }
      lines.push('');
    }

    if (canvas && (canvas.cards.length > 0 || canvas.links.length > 0)) {
      appendCanvasCardsAndLinksMarkdown(lines, canvas.cards, canvas.links);
    }
  }

  // Include any retained/archived canvases whose parent PDF was previously deleted
  for (const [docId, canvas] of canvasEntries) {
    if (handledDocIds.has(docId) || !canvas) continue;
    if (canvas.cards.length === 0 && canvas.links.length === 0) continue;
    const heading = docNameById.get(docId) ?? `Archived Canvas (${docId})`;
    lines.push(`### ${heading}`);
    lines.push('');
    appendCanvasCardsAndLinksMarkdown(lines, canvas.cards, canvas.links);
  }

  if (
    matter.legacySharedCanvas &&
    (matter.legacySharedCanvas.cards.length > 0 || matter.legacySharedCanvas.links.length > 0)
  ) {
    lines.push('### Preserved Legacy Notes');
    lines.push('');
    appendCanvasCardsAndLinksMarkdown(
      lines,
      matter.legacySharedCanvas.cards,
      matter.legacySharedCanvas.links
    );
  }

  return lines.join('\n').trimEnd() + '\n';
}
