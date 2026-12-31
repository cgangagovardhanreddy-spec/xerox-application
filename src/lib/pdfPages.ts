export interface PageDetectionResult {
  pages: number | null;
  sourceLabel: string;
}

export async function detectDocumentPages(file: File): Promise<PageDetectionResult> {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();

  if (type.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/.test(name)) {
    return {
      pages: 1,
      sourceLabel: 'Image file · 1 page detected',
    };
  }

  if (type === 'application/pdf' || name.endsWith('.pdf')) {
    try {
      const buffer = await file.arrayBuffer();
      const pages = countPdfPagesFromBytes(new Uint8Array(buffer));
      if (pages && pages > 0) {
        return {
          pages,
          sourceLabel: 'Auto-detected from PDF',
        };
      }
      return {
        pages: null,
        sourceLabel: 'PDF attached · Verify page count',
      };
    } catch {
      return {
        pages: null,
        sourceLabel: 'PDF attached · Verify page count',
      };
    }
  }

  return {
    pages: null,
    sourceLabel: 'Document attached · Enter page count',
  };
}

function countPdfPagesFromBytes(bytes: Uint8Array): number | null {
  const decoder = new TextDecoder('latin1');
  const text = decoder.decode(bytes);

  // Primary: match individual /Type /Page dictionaries (not /Type /Pages)
  const pageMatches = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  const directCount = pageMatches ? pageMatches.length : 0;

  // Secondary: check /Pages tree /Count values (max usually equals total pages)
  let maxCount = 0;
  const pagesDictRegex = /\/Type\s*\/Pages\b[\s\S]{0,400}?\/Count\s+(\d+)/g;
  let match: RegExpExecArray | null = null;
  while ((match = pagesDictRegex.exec(text)) !== null) {
    const num = parseInt(match[1], 10);
    if (!Number.isNaN(num) && num > maxCount && num < 50000) {
      maxCount = num;
    }
  }

  // Prefer maxCount from root /Pages dictionary if directCount misses compressed object streams
  if (maxCount > 0 && directCount > 0) {
    return Math.max(directCount, maxCount);
  }
  if (maxCount > 0) {
    return maxCount;
  }
  if (directCount > 0) {
    return directCount;
  }

  // Fallback for linearized PDFs that declare /N before page objects
  const linearizedMatch = text.match(/\/Linearized\b[\s\S]{0,200}?\/N\s+(\d+)/);
  if (linearizedMatch) {
    const n = parseInt(linearizedMatch[1], 10);
    if (!Number.isNaN(n) && n > 0 && n < 50000) {
      return n;
    }
  }

  return null;
}

export function formatFileSize(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
