import type { PDFDocument, PDFFont, PDFPage, StandardFonts as StandardFontsEnum } from 'pdf-lib';
import {
  buildEditedPdfFilename,
  containsDevanagari,
  PdfEditFontFamily,
  PdfTextEditOperation,
} from '../../types/pdfEditor';

type PdfLibModule = typeof import('pdf-lib');

export type PdfExportProgressCallback = (percent: number, message: string) => void;

export type FontBytesLoader = (fontFileName: string) => Promise<Uint8Array>;

const fontBytesCache = new Map<string, Uint8Array>();

async function defaultBrowserFontLoader(fontFileName: string): Promise<Uint8Array> {
  const cached = fontBytesCache.get(fontFileName);
  if (cached) return cached;

  const response = await fetch(`/fonts/${fontFileName}`);
  if (!response.ok) {
    throw new Error(`Unable to load embedded font asset /fonts/${fontFileName} (HTTP ${response.status}).`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  fontBytesCache.set(fontFileName, bytes);
  return bytes;
}

function parseHexColor(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || '#111827').trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) {
    return { r: 0.067, g: 0.094, b: 0.153 };
  }
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

function resolveFontFileName(
  StandardFonts: PdfLibModule['StandardFonts'],
  fontFamily: PdfEditFontFamily,
  bold: boolean,
  italic: boolean,
  text: string
): { fileName: string; fallbackStandard: StandardFontsEnum } {
  const needsDevanagari =
    containsDevanagari(text) ||
    fontFamily === 'noto_sans_devanagari' ||
    fontFamily === 'noto_serif_devanagari';

  if (needsDevanagari) {
    if (fontFamily === 'serif' || fontFamily === 'noto_serif_devanagari') {
      return {
        fileName: bold ? 'NotoSerifDevanagari-Bold.ttf' : 'NotoSerifDevanagari-Regular.ttf',
        fallbackStandard: bold ? StandardFonts.TimesRomanBold : StandardFonts.TimesRoman,
      };
    }
    return {
      fileName: bold ? 'NotoSansDevanagari-Bold.ttf' : 'NotoSansDevanagari-Regular.ttf',
      fallbackStandard: bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica,
    };
  }

  if (fontFamily === 'serif') {
    const fileName =
      bold && italic
        ? 'LiberationSerif-BoldItalic.ttf'
        : bold
        ? 'LiberationSerif-Bold.ttf'
        : italic
        ? 'LiberationSerif-Italic.ttf'
        : 'LiberationSerif-Regular.ttf';
    const fallbackStandard =
      bold && italic
        ? StandardFonts.TimesRomanBoldItalic
        : bold
        ? StandardFonts.TimesRomanBold
        : italic
        ? StandardFonts.TimesRomanItalic
        : StandardFonts.TimesRoman;
    return { fileName, fallbackStandard };
  }

  if (fontFamily === 'mono') {
    return {
      fileName: bold ? 'LiberationMono-Bold.ttf' : 'LiberationMono-Regular.ttf',
      fallbackStandard: bold ? StandardFonts.CourierBold : StandardFonts.Courier,
    };
  }

  // Default Latin Sans-Serif
  const fileName =
    bold && italic
      ? 'LiberationSans-BoldItalic.ttf'
      : bold
      ? 'LiberationSans-Bold.ttf'
      : italic
      ? 'LiberationSans-Italic.ttf'
      : 'LiberationSans-Regular.ttf';
  const fallbackStandard =
    bold && italic
      ? StandardFonts.HelveticaBoldOblique
      : bold
      ? StandardFonts.HelveticaBold
      : italic
      ? StandardFonts.HelveticaOblique
      : StandardFonts.Helvetica;
  return { fileName, fallbackStandard };
}

function measureTextWidthSafe(font: PDFFont, text: string, fontSize: number): number {
  if (!text) return 0;
  try {
    return font.widthOfTextAtSize(text, fontSize);
  } catch {
    return text.length * fontSize * 0.55;
  }
}

function splitGraphemes(text: string): string[] {
  if (!text) return [];
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      return Array.from(segmenter.segment(text), (entry) => entry.segment);
    } catch {
      // Fallback below
    }
  }
  return Array.from(text);
}

function wrapTextToWidth(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safeMaxWidth = Math.max(24, maxWidth);
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }

    const words = para.split(/(\s+)/).filter((part) => part.length > 0);
    let currentLine = '';

    for (const token of words) {
      const candidate = currentLine ? `${currentLine}${token}` : token.trimStart();
      if (!candidate) continue;

      if (measureTextWidthSafe(font, candidate, fontSize) <= safeMaxWidth) {
        currentLine = candidate;
      } else if (currentLine.trim()) {
        lines.push(currentLine.trimEnd());
        const nextWord = token.trimStart();
        if (measureTextWidthSafe(font, nextWord, fontSize) <= safeMaxWidth) {
          currentLine = nextWord;
        } else {
          // Hard-wrap single ultra-long token without splitting Devanagari grapheme clusters
          let chunk = '';
          for (const ch of splitGraphemes(nextWord)) {
            if (chunk && measureTextWidthSafe(font, chunk + ch, fontSize) > safeMaxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          currentLine = chunk;
        }
      } else {
        // Hard-wrap when first word itself exceeds width
        let chunk = '';
        for (const ch of splitGraphemes(candidate)) {
          if (chunk && measureTextWidthSafe(font, chunk + ch, fontSize) > safeMaxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        currentLine = chunk;
      }
    }

    if (currentLine.length > 0) {
      lines.push(currentLine.trimEnd());
    }
  }

  return lines.length > 0 ? lines : [''];
}

function drawEditOnPdfPage(
  page: PDFPage,
  edit: PdfTextEditOperation,
  font: PDFFont,
  rgb: PdfLibModule['rgb']
): void {
  // Align with PDF.js visible viewport (CropBox when defined, otherwise MediaBox)
  const cropBox = page.getCropBox();
  const fallbackSize = page.getSize();
  const originX = Number.isFinite(cropBox.x) ? cropBox.x : 0;
  const originY = Number.isFinite(cropBox.y) ? cropBox.y : 0;
  const pageWidth = cropBox.width > 0 ? cropBox.width : fallbackSize.width;
  const pageHeight = cropBox.height > 0 ? cropBox.height : fallbackSize.height;

  const bg = parseHexColor(edit.backgroundColor || '#FFFFFF');
  const textColor = parseHexColor(edit.color || '#111827');

  // 1. Mask original text region cleanly for replace, ocr_replace, and delete edits
  if (edit.kind === 'replace' || edit.kind === 'delete' || edit.kind === 'ocr_replace') {
    const rectsToMask =
      edit.maskRects && edit.maskRects.length > 0
        ? edit.maskRects
        : [{ x: edit.x, y: edit.y, width: edit.width, height: edit.height }];

    for (const r of rectsToMask) {
      const padX = 1.5;
      const padY = 1.5;
      const localRectX = Math.max(0, r.x * pageWidth - padX);
      const rectW = Math.min(pageWidth - localRectX, r.width * pageWidth + padX * 2);
      const rectH = Math.max(4, r.height * pageHeight + padY * 2);
      const localRectY = Math.max(0, pageHeight - (r.y + r.height) * pageHeight - padY);

      page.drawRectangle({
        x: originX + localRectX,
        y: originY + localRectY,
        width: rectW,
        height: rectH,
        color: rgb(bg.r, bg.g, bg.b),
        borderWidth: 0,
      });
    }
  }

  if (edit.kind === 'delete' || !edit.text.trim()) {
    return;
  }

  // 2. Render formatted, wrapped Unicode text in exact CropBox-aligned PDF coordinates
  const fontSize = Math.max(6, Math.min(72, edit.fontSize || 12));
  const lineHeightMultiplier = Math.max(1.05, Math.min(2.2, edit.lineHeight || 1.25));
  const lineStep = fontSize * lineHeightMultiplier;

  const localBoxX = Math.max(4, edit.x * pageWidth);
  const boxX = originX + localBoxX;
  const boxWidth = Math.max(36, Math.min(pageWidth - localBoxX - 4, edit.width * pageWidth));
  const topPdfY = originY + pageHeight - edit.y * pageHeight;

  const lines = wrapTextToWidth(edit.text, font, fontSize, boxWidth);

  // Baseline for first line starts ~0.85 * fontSize below top edge of text box
  let currentBaselineY = topPdfY - fontSize * 0.85;

  for (const line of lines) {
    if (currentBaselineY < originY + 6) break;

    const lineWidth = measureTextWidthSafe(font, line, fontSize);
    let drawX = boxX;
    if (edit.align === 'center') {
      drawX = boxX + Math.max(0, (boxWidth - lineWidth) / 2);
    } else if (edit.align === 'right') {
      drawX = boxX + Math.max(0, boxWidth - lineWidth);
    }

    if (line.length > 0) {
      page.drawText(line, {
        x: drawX,
        y: currentBaselineY,
        size: fontSize,
        font,
        color: rgb(textColor.r, textColor.g, textColor.b),
      });

      if (edit.underline) {
        const underlineY = Math.max(
          originY + 2,
          currentBaselineY - Math.max(1.2, fontSize * 0.12)
        );
        page.drawLine({
          start: { x: drawX, y: underlineY },
          end: { x: drawX + lineWidth, y: underlineY },
          thickness: Math.max(0.6, fontSize * 0.06),
          color: rgb(textColor.r, textColor.g, textColor.b),
        });
      }
    }

    currentBaselineY -= lineStep;
  }
}

export interface ExportEditedPdfResult {
  bytes: Uint8Array;
  blob: Blob;
  filename: string;
  pageCount: number;
  appliedEditCount: number;
  embeddedFonts: string[];
}

/**
 * Generates a real, standards-compliant edited PDF from the original PDF binary + user edit operations.
 * Preserves all original pages, vector content, images, tables, charts, and exact page dimensions.
 * Never flattens or screenshots unrelated pages and never modifies the original PDF Blob.
 */
export async function exportEditedPdf(
  originalPdfSource: Blob | Uint8Array,
  originalFilename: string,
  edits: PdfTextEditOperation[],
  options?: {
    onProgress?: PdfExportProgressCallback;
    fontLoader?: FontBytesLoader;
  }
): Promise<ExportEditedPdfResult> {
  const onProgress = options?.onProgress;
  const fontLoader = options?.fontLoader ?? defaultBrowserFontLoader;

  onProgress?.(4, 'Loading PDF export engine...');
  const { getPdfExportEngine } = await import('./pdfExportEngine');
  const { PDFDocument, rgb, StandardFonts, fontkit } = getPdfExportEngine();

  onProgress?.(8, 'Reading original PDF document...');

  const originalBytes =
    originalPdfSource instanceof Uint8Array
      ? originalPdfSource
      : new Uint8Array(await originalPdfSource.arrayBuffer());

  if (originalBytes.byteLength === 0) {
    throw new Error('Original PDF file is empty and cannot be exported.');
  }

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(originalBytes, {
      updateMetadata: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/encrypt|password/i.test(msg)) {
      throw new Error(
        'This PDF is encrypted or password-protected and cannot be modified until unlocked.'
      );
    }
    throw new Error(`Unable to load original PDF for export: ${msg}`);
  }

  pdfDoc.registerFontkit(fontkit);

  const pages = pdfDoc.getPages();
  const embeddedFontCache = new Map<string, PDFFont>();
  const embeddedFontsUsed: string[] = [];

  // Group edits by page number so untouched pages remain 100% unmodified
  const editsByPage = new Map<number, PdfTextEditOperation[]>();
  for (const edit of edits) {
    if (edit.pageNumber < 1 || edit.pageNumber > pages.length) continue;
    const list = editsByPage.get(edit.pageNumber) ?? [];
    list.push(edit);
    editsByPage.set(edit.pageNumber, list);
  }

  const totalEditsToApply = Array.from(editsByPage.values()).reduce(
    (sum, list) => sum + list.length,
    0
  );

  onProgress?.(22, 'Embedding Unicode fonts (Marathi, Hindi, English)...');

  // Pre-embed required TTF fonts once per unique font file
  const getOrEmbedFont = async (edit: PdfTextEditOperation): Promise<PDFFont> => {
    const resolved = resolveFontFileName(
      StandardFonts,
      edit.fontFamily,
      edit.bold,
      edit.italic,
      edit.text
    );
    const existing = embeddedFontCache.get(resolved.fileName);
    if (existing) return existing;

    try {
      const fontBytes = await fontLoader(resolved.fileName);
      const embedded = await pdfDoc.embedFont(fontBytes, { subset: true });
      embeddedFontCache.set(resolved.fileName, embedded);
      embeddedFontsUsed.push(resolved.fileName);
      return embedded;
    } catch (err) {
      if (containsDevanagari(edit.text)) {
        throw new Error(
          `Failed to embed Devanagari font (${resolved.fileName}) required for Marathi/Hindi text: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      const fallback = await pdfDoc.embedFont(resolved.fallbackStandard);
      embeddedFontCache.set(resolved.fileName, fallback);
      embeddedFontsUsed.push(resolved.fallbackStandard);
      return fallback;
    }
  };

  let processed = 0;
  for (const [pageNumber, pageEdits] of editsByPage.entries()) {
    const page = pages[pageNumber - 1];
    for (const edit of pageEdits) {
      const font =
        edit.kind === 'delete'
          ? await pdfDoc.embedFont(StandardFonts.Helvetica)
          : await getOrEmbedFont(edit);
      drawEditOnPdfPage(page, edit, font, rgb);
      processed++;
      const pct =
        totalEditsToApply > 0 ? 25 + Math.round((processed / totalEditsToApply) * 55) : 75;
      onProgress?.(pct, `Applying edits on page ${pageNumber} (${processed}/${totalEditsToApply})...`);
    }
  }

  onProgress?.(88, 'Serializing edited PDF file...');

  pdfDoc.setProducer('Lawyer Text PDF Editor (pdf-lib + fontkit)');
  pdfDoc.setModificationDate(new Date());

  const outputBytes = await pdfDoc.save({ useObjectStreams: true });
  const blobCopy = new Uint8Array(outputBytes.byteLength);
  blobCopy.set(outputBytes);
  const blob = new Blob([blobCopy], { type: 'application/pdf' });

  onProgress?.(100, 'Edited PDF ready.');

  return {
    bytes: outputBytes,
    blob,
    filename: buildEditedPdfFilename(originalFilename),
    pageCount: pages.length,
    appliedEditCount: processed,
    embeddedFonts: embeddedFontsUsed,
  };
}

/**
 * Triggers a clean browser download for an exported PDF Blob and revokes the temporary object URL.
 */
export function triggerPdfBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
