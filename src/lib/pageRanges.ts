export type FilePrintMode = 'all' | 'custom';
export type FileColorMode = 'bw' | 'color' | 'mixed';

export interface ParsedPageRange {
  pages: number[];
  count: number;
  normalized: string;
  error?: string;
}

/**
 * Parses a human-friendly page range string such as "1-5, 8, 11-13" against totalPages.
 * Deduplicates and sorts ascending.
 */
export function parsePageRange(raw: string, totalPages: number): ParsedPageRange {
  const safeTotal = Math.max(1, Math.floor(totalPages || 1));
  const cleaned = raw.trim();
  if (!cleaned || cleaned.toLowerCase() === 'all') {
    const pages = Array.from({ length: safeTotal }, (_, i) => i + 1);
    return { pages, count: safeTotal, normalized: 'all' };
  }

  const pageSet = new Set<number>();
  const parts = cleaned.split(',');

  for (const part of parts) {
    const token = part.trim();
    if (!token) continue;

    if (token.includes('-')) {
      const bounds = token.split('-').map((s) => s.trim());
      if (bounds.length !== 2 || !/^\d+$/.test(bounds[0]) || !/^\d+$/.test(bounds[1])) {
        return {
          pages: [],
          count: 0,
          normalized: '',
          error: `Invalid page range "${token}". Use format like 1-5, 8, 10-12.`,
        };
      }
      const start = parseInt(bounds[0], 10);
      const end = parseInt(bounds[1], 10);
      if (start < 1 || end < 1 || start > safeTotal || end > safeTotal) {
        return {
          pages: [],
          count: 0,
          normalized: '',
          error: `Pages in "${token}" must be between 1 and ${safeTotal}.`,
        };
      }
      if (start > end) {
        return {
          pages: [],
          count: 0,
          normalized: '',
          error: `Invalid range "${token}": start page must be ≤ end page.`,
        };
      }
      for (let p = start; p <= end; p += 1) {
        pageSet.add(p);
      }
    } else {
      if (!/^\d+$/.test(token)) {
        return {
          pages: [],
          count: 0,
          normalized: '',
          error: `Invalid page number "${token}". Use numbers like 1, 3, 5-8.`,
        };
      }
      const num = parseInt(token, 10);
      if (num < 1 || num > safeTotal) {
        return {
          pages: [],
          count: 0,
          normalized: '',
          error: `Page ${num} is out of range (1–${safeTotal}).`,
        };
      }
      pageSet.add(num);
    }
  }

  if (pageSet.size === 0) {
    return {
      pages: [],
      count: 0,
      normalized: '',
      error: 'Enter at least one valid page number (e.g., 1-3, 5).',
    };
  }

  const sorted = Array.from(pageSet).sort((a, b) => a - b);
  return {
    pages: sorted,
    count: sorted.length,
    normalized: formatPageNumbersCompact(sorted),
  };
}

/**
 * Formats a sorted list of page numbers compactly, e.g. [1,2,3,5,7,8] -> "1-3, 5, 7-8".
 */
export function formatPageNumbersCompact(sortedPages: number[]): string {
  if (sortedPages.length === 0) return '';
  const ranges: string[] = [];
  let start = sortedPages[0];
  let prev = sortedPages[0];

  for (let i = 1; i < sortedPages.length; i += 1) {
    const curr = sortedPages[i];
    if (curr === prev + 1) {
      prev = curr;
      continue;
    }
    ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = curr;
    prev = curr;
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join(', ');
}

export interface FilePageBreakdown {
  selectedPages: number[];
  selectedCount: number;
  normalizedPageRange: string;
  colorPages: number[];
  colorCount: number;
  normalizedColorPages: string;
  bwPages: number[];
  bwCount: number;
  error?: string;
}

/**
 * Computes exact selected, color, and B&W page counts for a single PDF.
 */
export function resolveFilePageBreakdown(params: {
  totalPages: number;
  printMode: FilePrintMode;
  pageRange: string;
  colorMode: FileColorMode;
  colorPagesSpec: string;
}): FilePageBreakdown {
  const safeTotal = Math.max(1, Math.floor(params.totalPages || 1));
  const selected =
    params.printMode === 'all'
      ? parsePageRange('all', safeTotal)
      : parsePageRange(params.pageRange, safeTotal);

  if (selected.error) {
    return {
      selectedPages: [],
      selectedCount: 0,
      normalizedPageRange: '',
      colorPages: [],
      colorCount: 0,
      normalizedColorPages: '',
      bwPages: [],
      bwCount: 0,
      error: selected.error,
    };
  }

  if (params.colorMode === 'bw') {
    return {
      selectedPages: selected.pages,
      selectedCount: selected.count,
      normalizedPageRange: selected.normalized,
      colorPages: [],
      colorCount: 0,
      normalizedColorPages: '',
      bwPages: selected.pages,
      bwCount: selected.count,
    };
  }

  if (params.colorMode === 'color') {
    return {
      selectedPages: selected.pages,
      selectedCount: selected.count,
      normalizedPageRange: selected.normalized,
      colorPages: selected.pages,
      colorCount: selected.count,
      normalizedColorPages: selected.normalized,
      bwPages: [],
      bwCount: 0,
    };
  }

  // Mixed: customer specifies which pages should be printed in color; the rest are B&W
  const colorSpec = params.colorPagesSpec.trim();
  if (!colorSpec) {
    return {
      selectedPages: selected.pages,
      selectedCount: selected.count,
      normalizedPageRange: selected.normalized,
      colorPages: [],
      colorCount: 0,
      normalizedColorPages: '',
      bwPages: selected.pages,
      bwCount: selected.count,
    };
  }

  const parsedColor = parsePageRange(colorSpec, safeTotal);
  if (parsedColor.error) {
    return {
      selectedPages: selected.pages,
      selectedCount: selected.count,
      normalizedPageRange: selected.normalized,
      colorPages: [],
      colorCount: 0,
      normalizedColorPages: '',
      bwPages: [],
      bwCount: 0,
      error: `Color pages: ${parsedColor.error}`,
    };
  }

  const selectedSet = new Set(selected.pages);
  const colorPages = parsedColor.pages.filter((p) => selectedSet.has(p));
  const colorSet = new Set(colorPages);
  const bwPages = selected.pages.filter((p) => !colorSet.has(p));

  return {
    selectedPages: selected.pages,
    selectedCount: selected.count,
    normalizedPageRange: selected.normalized,
    colorPages,
    colorCount: colorPages.length,
    normalizedColorPages: formatPageNumbersCompact(colorPages),
    bwPages,
    bwCount: bwPages.length,
  };
}
