import path from 'path';
import mammoth from 'mammoth';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const IMAGE_MARGIN = 24;
const DOC_MARGIN = 48;
const MAX_PAGES = 2000;

export interface ConvertedPdfResult {
  originalName: string;
  mimeType: 'application/pdf';
  buffer: Buffer;
  pages: number;
  converted: boolean;
  sourceType: 'pdf' | 'image' | 'docx';
}

function toPdfFileName(originalName: string): string {
  const base = path.basename(originalName).replace(/[\r\n\t\0]/g, '').trim();
  const ext = path.extname(base);
  const stem = (ext ? base.slice(0, -ext.length) : base).trim() || 'document';
  const candidate = `${stem}.pdf`;
  return candidate.length <= 120 ? candidate : `${stem.slice(0, 116)}.pdf`;
}

function isPdf(fileName: string, mimeType: string): boolean {
  return mimeType.toLowerCase() === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');
}

function isImage(fileName: string, mimeType: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    mimeType.toLowerCase().startsWith('image/') ||
    /\.(jpe?g|png|webp)$/.test(lower)
  );
}

function isDocx(fileName: string, mimeType: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith('.docx') ||
    mimeType.toLowerCase() ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
}

function isLegacyDoc(fileName: string, mimeType: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.doc') || mimeType.toLowerCase() === 'application/msword';
}

export async function countPdfPagesStrict(buffer: Buffer): Promise<number> {
  if (buffer.length < 5 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error('Unreadable or invalid PDF file. Please upload a valid PDF.');
  }
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    const count = doc.getPageCount();
    if (!Number.isFinite(count) || count < 1 || count > MAX_PAGES) {
      throw new Error(`PDF page count must be between 1 and ${MAX_PAGES} pages.`);
    }
    return count;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes(`between 1 and ${MAX_PAGES}`)) {
      throw err;
    }
    throw new Error(
      'Unreadable, corrupted, or password-protected PDF file. Please upload a valid, unlocked PDF.'
    );
  }
}

async function convertImageToPdf(
  originalName: string,
  buffer: Buffer
): Promise<ConvertedPdfResult> {
  let jpegBuffer: Buffer;
  let width: number;
  let height: number;

  try {
    // Auto-rotate from EXIF (common on phone photos), flatten transparency to white, encode crisp JPEG
    const rendered = await sharp(buffer)
      .rotate()
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 92 })
      .toBuffer({ resolveWithObject: true });

    jpegBuffer = rendered.data;
    width = rendered.info.width;
    height = rendered.info.height;
  } catch {
    throw new Error('Unreadable or corrupted image file. Please upload a valid JPG, PNG, or WEBP image.');
  }

  if (!width || !height) {
    throw new Error('Could not read image dimensions.');
  }

  const pdfDoc = await PDFDocument.create();
  const embedded = await pdfDoc.embedJpg(jpegBuffer);

  // Match A4 orientation to the image so prints stay large and crisp
  const isLandscape = width > height;
  const pageWidth = isLandscape ? A4_HEIGHT : A4_WIDTH;
  const pageHeight = isLandscape ? A4_WIDTH : A4_HEIGHT;

  const maxW = pageWidth - IMAGE_MARGIN * 2;
  const maxH = pageHeight - IMAGE_MARGIN * 2;
  const scale = Math.min(maxW / width, maxH / height, 100);
  const drawW = width * scale;
  const drawH = height * scale;
  const x = (pageWidth - drawW) / 2;
  const y = (pageHeight - drawH) / 2;

  const page = pdfDoc.addPage([pageWidth, pageHeight]);
  page.drawImage(embedded, { x, y, width: drawW, height: drawH });

  const outBytes = await pdfDoc.save();
  return {
    originalName: toPdfFileName(originalName),
    mimeType: 'application/pdf',
    buffer: Buffer.from(outBytes),
    pages: 1,
    converted: true,
    sourceType: 'image',
  };
}

/**
 * Normalizes common Unicode punctuation into WinAnsi-safe characters so pdf-lib's
 * standard Helvetica fonts never throw on curly quotes, dashes, or non-breaking spaces.
 */
function sanitizeWinAnsiText(input: string): string {
  const replaced = input
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014\u2015]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2022\u2023\u25E6\u2043]/g, '- ')
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\t/g, '    ');

  let out = '';
  for (const ch of replaced) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 10 || (code >= 32 && code <= 126) || (code >= 160 && code <= 255)) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}

function wrapTextToLines(
  text: string,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  fontSize: number,
  maxWidth: number
): string[] {
  const result: string[] = [];
  const paragraphs = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  for (const paragraph of paragraphs) {
    const trimmedEnd = paragraph.replace(/\s+$/, '');
    if (!trimmedEnd.trim()) {
      result.push('');
      continue;
    }

    const words = trimmedEnd.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        currentLine = candidate;
        continue;
      }

      if (currentLine) {
        result.push(currentLine);
        currentLine = '';
      }

      // Break very long single tokens (e.g. URLs) across lines
      if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
        currentLine = word;
      } else {
        let chunk = '';
        for (const char of word) {
          const next = chunk + char;
          if (font.widthOfTextAtSize(next, fontSize) > maxWidth && chunk) {
            result.push(chunk);
            chunk = char;
          } else {
            chunk = next;
          }
        }
        currentLine = chunk;
      }
    }

    if (currentLine) {
      result.push(currentLine);
    }
  }

  return result;
}

async function convertDocxToPdf(
  originalName: string,
  buffer: Buffer
): Promise<ConvertedPdfResult> {
  let rawText = '';
  try {
    const extracted = await mammoth.extractRawText({ buffer });
    rawText = extracted.value || '';
  } catch {
    throw new Error('Unreadable or corrupted DOCX file. Please upload a valid DOCX or PDF.');
  }

  const safeText = sanitizeWinAnsiText(rawText).trim();
  if (!safeText) {
    throw new Error('This Word document appears to be empty or contains no readable text.');
  }

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontSize = 11;
  const lineHeight = 15.5;
  const contentWidth = A4_WIDTH - DOC_MARGIN * 2;
  const lines = wrapTextToLines(safeText, font, fontSize, contentWidth);

  let page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
  let cursorY = A4_HEIGHT - DOC_MARGIN;

  for (const line of lines) {
    if (cursorY < DOC_MARGIN) {
      if (pdfDoc.getPageCount() >= MAX_PAGES) {
        throw new Error(`Converted document exceeds the ${MAX_PAGES}-page limit.`);
      }
      page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
      cursorY = A4_HEIGHT - DOC_MARGIN;
    }

    if (line.length > 0) {
      page.drawText(line, {
        x: DOC_MARGIN,
        y: cursorY,
        size: fontSize,
        font,
        color: rgb(0.12, 0.1, 0.09),
      });
    }
    cursorY -= lineHeight;
  }

  const outBytes = await pdfDoc.save();
  const pages = pdfDoc.getPageCount();

  return {
    originalName: toPdfFileName(originalName),
    mimeType: 'application/pdf',
    buffer: Buffer.from(outBytes),
    pages,
    converted: true,
    sourceType: 'docx',
  };
}

export async function convertUploadToPdf(params: {
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<ConvertedPdfResult> {
  if (isPdf(params.originalName, params.mimeType)) {
    const pages = await countPdfPagesStrict(params.buffer);
    return {
      originalName: toPdfFileName(params.originalName),
      mimeType: 'application/pdf',
      buffer: params.buffer,
      pages,
      converted: false,
      sourceType: 'pdf',
    };
  }

  if (isImage(params.originalName, params.mimeType)) {
    return convertImageToPdf(params.originalName, params.buffer);
  }

  if (isDocx(params.originalName, params.mimeType)) {
    return convertDocxToPdf(params.originalName, params.buffer);
  }

  if (isLegacyDoc(params.originalName, params.mimeType)) {
    throw new Error(
      'Legacy .doc files cannot be converted automatically. Please save as .docx or .pdf and upload again.'
    );
  }

  throw new Error('Only PDF, DOCX, JPG, PNG, and WEBP files are supported.');
}
