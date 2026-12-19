import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { DocBookmark } from '../types/doc';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const docCache = new Map<string, pdfjsLib.PDFDocumentLoadingTask>();

export function getPdfDocument(docId: string, url: string): Promise<pdfjsLib.PDFDocumentProxy> {
  const existing = docCache.get(docId);
  if (existing) return existing.promise;

  const task = pdfjsLib.getDocument({
    url,
    cMapPacked: true,
  });
  docCache.set(docId, task);
  return task.promise.catch((err) => {
    docCache.delete(docId);
    throw err;
  });
}

export function evictPdfDocument(docId: string): void {
  const existing = docCache.get(docId);
  if (existing) {
    existing.destroy().catch(() => {});
    docCache.delete(docId);
  }
}

export async function getPdfMetadata(
  docId: string,
  url: string
): Promise<{
  pageCount: number;
  width: number;
  height: number;
  thumbnailUrl?: string;
  bookmarks?: DocBookmark[];
}> {
  const pdf = await getPdfDocument(docId, url);
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: 1 });

  let thumbnailUrl: string | undefined;
  try {
    const thumbScale = Math.min(180 / viewport.width, 180 / viewport.height, 0.45);
    const thumbVp = page.getViewport({ scale: thumbScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(thumbVp.width));
    canvas.height = Math.max(1, Math.round(thumbVp.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: thumbVp }).promise;
      thumbnailUrl = canvas.toDataURL('image/jpeg', 0.8);
    }
  } catch {
    thumbnailUrl = undefined;
  }

  let bookmarks: DocBookmark[] | undefined;
  try {
    const outline = await pdf.getOutline();
    if (outline && outline.length > 0) {
      const collected: DocBookmark[] = [];
      const walk = async (items: typeof outline, group: string) => {
        for (const item of items.slice(0, 60)) {
          if (item.dest) {
            try {
              const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
              if (Array.isArray(dest) && dest[0]) {
                const pageIdx = await pdf.getPageIndex(dest[0] as Parameters<typeof pdf.getPageIndex>[0]);
                collected.push({
                  group,
                  label: item.title || `Halaman ${pageIdx + 1}`,
                  page: pageIdx + 1,
                });
              }
            } catch {
              // skip invalid outline dest
            }
          }
          if (item.items && item.items.length > 0 && collected.length < 120) {
            await walk(item.items, item.title || group);
          }
        }
      };
      await walk(outline, 'Daftar Isi PDF');
      if (collected.length > 0) bookmarks = collected;
    }
  } catch {
    bookmarks = undefined;
  }

  return {
    pageCount: pdf.numPages,
    width: Math.round(viewport.width),
    height: Math.round(viewport.height),
    thumbnailUrl,
    bookmarks,
  };
}

export async function renderPdfPageToCanvas(options: {
  docId: string;
  url: string;
  pageNumber: number;
  canvas: HTMLCanvasElement;
  scale?: number;
}): Promise<{ width: number; height: number; cancel: () => void }> {
  const { docId, url, pageNumber, canvas, scale = 2.4 } = options;
  const pdf = await getPdfDocument(docId, url);
  const safePage = Math.max(1, Math.min(pdf.numPages, pageNumber));
  const page = await pdf.getPage(safePage);

  const baseVp = page.getViewport({ scale: 1 });
  // Higher max edge so dense wiring diagram BMK labels stay razor sharp when zoomed
  const maxEdge = 3200;
  const targetScale = Math.min(scale, maxEdge / Math.max(baseVp.width, baseVp.height));
  const viewport = page.getViewport({ scale: Math.max(1, targetScale) });

  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { width: baseVp.width, height: baseVp.height, cancel: () => {} };
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const renderTask = page.render({
    canvas,
    canvasContext: ctx,
    viewport,
  });

  await renderTask.promise;

  return {
    width: Math.round(baseVp.width),
    height: Math.round(baseVp.height),
    cancel: () => renderTask.cancel(),
  };
}

export function isRenderCancelledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'RenderingCancelledException';
}

export interface KeywordMatch {
  page: number;
  keyword: string;
  matchedText: string;
  snippet: string;
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
}

interface PositionedGlyphRun {
  text: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  startChar: number;
  endChar: number;
}

interface MergedLine {
  text: string;
  runs: PositionedGlyphRun[];
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildLinesFromTextItems(
  items: unknown[],
  viewportTransform: number[]
): MergedLine[] {
  interface RawBox {
    str: string;
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
    yMid: number;
    height: number;
  }

  const boxes: RawBox[] = [];

  for (const raw of items) {
    const item = raw as {
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
    };
    if (!item.str || !item.str.trim() || !Array.isArray(item.transform)) continue;

    // Transform baseline origin from PDF space -> viewport space (top-left origin)
    const tx = pdfjsLib.Util.transform(viewportTransform, item.transform);
    const x0 = tx[4];
    const yBaseline = tx[5];
    const fontHeight = Math.max(
      Math.abs(item.height ?? 0),
      Math.hypot(tx[2], tx[3]),
      Math.hypot(tx[0], tx[1]) * 0.65,
      6
    );
    const itemWidth = Math.max(
      Math.abs(item.width ?? 0),
      item.str.length * fontHeight * 0.45
    );

    // Handle vertical/rotated text gently by bounding around origin
    const angle = Math.atan2(tx[1], tx[0]);
    let xMin: number;
    let xMax: number;
    let yMin: number;
    let yMax: number;

    if (Math.abs(Math.sin(angle)) > 0.7) {
      // Roughly vertical text (e.g. rotated wiring label)
      const dirY = Math.sin(angle) >= 0 ? 1 : -1;
      const yEnd = yBaseline + dirY * itemWidth;
      xMin = x0 - fontHeight * 0.85;
      xMax = x0 + fontHeight * 0.25;
      yMin = Math.min(yBaseline, yEnd);
      yMax = Math.max(yBaseline, yEnd);
    } else {
      xMin = x0;
      xMax = x0 + itemWidth;
      yMin = yBaseline - fontHeight * 0.9;
      yMax = yBaseline + fontHeight * 0.22;
    }

    boxes.push({
      str: item.str,
      xMin,
      xMax,
      yMin,
      yMax,
      yMid: (yMin + yMax) / 2,
      height: Math.max(4, yMax - yMin),
    });
  }

  // Sort top-to-bottom, left-to-right
  boxes.sort((a, b) => {
    const tol = Math.min(a.height, b.height) * 0.45;
    if (Math.abs(a.yMid - b.yMid) > tol) return a.yMid - b.yMid;
    return a.xMin - b.xMin;
  });

  // Group boxes on the same visual line with tight horizontal spacing
  const lineGroups: RawBox[][] = [];
  for (const box of boxes) {
    let placed = false;
    for (let i = lineGroups.length - 1; i >= Math.max(0, lineGroups.length - 6); i--) {
      const grp = lineGroups[i];
      const last = grp[grp.length - 1];
      const yTol = Math.max(last.height, box.height) * 0.55;
      const xGap = box.xMin - last.xMax;
      if (Math.abs(box.yMid - last.yMid) <= yTol && xGap > -last.height && xGap < last.height * 2.4) {
        grp.push(box);
        placed = true;
        break;
      }
    }
    if (!placed) {
      lineGroups.push([box]);
    }
  }

  return lineGroups.map((grp) => {
    let text = '';
    const runs: PositionedGlyphRun[] = [];
    let prev: RawBox | null = null;

    for (const box of grp) {
      if (prev) {
        const gap = box.xMin - prev.xMax;
        if (gap > Math.max(prev.height, box.height) * 0.22) {
          text += ' ';
        }
      }
      const startChar = text.length;
      text += box.str;
      const endChar = text.length;
      runs.push({
        text: box.str,
        xMin: box.xMin,
        xMax: box.xMax,
        yMin: box.yMin,
        yMax: box.yMax,
        startChar,
        endChar,
      });
      prev = box;
    }

    return { text, runs };
  });
}

export async function findKeywordMatchesInPdf(options: {
  docId: string;
  url: string;
  keywords: string[];
  pageNumbers: number[];
  caseSensitive?: boolean;
  wholeWord?: boolean;
  maxMatches?: number;
  onProgress?: (current: number, total: number, found: number) => void;
  shouldCancel?: () => boolean;
}): Promise<KeywordMatch[]> {
  const {
    docId,
    url,
    keywords,
    pageNumbers,
    caseSensitive = false,
    wholeWord = false,
    maxMatches = 80,
    onProgress,
    shouldCancel,
  } = options;

  const cleanKeywords = Array.from(
    new Set(keywords.map((k) => k.trim()).filter((k) => k.length > 0))
  );
  if (cleanKeywords.length === 0 || pageNumbers.length === 0) return [];

  const pdf = await getPdfDocument(docId, url);
  const results: KeywordMatch[] = [];
  const flags = caseSensitive ? 'g' : 'gi';
  const matchers = cleanKeywords.map((kw) => {
    const escaped = escapeRegExp(kw);
    const pattern = wholeWord
      ? `(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`
      : escaped;
    return { kw, re: new RegExp(pattern, flags) };
  });

  const total = pageNumbers.length;

  for (let idx = 0; idx < total; idx++) {
    if (shouldCancel?.()) break;
    if (results.length >= maxMatches) break;

    const pNum = Math.max(1, Math.min(pdf.numPages, pageNumbers[idx]));
    const page = await pdf.getPage(pNum);
    const viewport = page.getViewport({ scale: 1 });
    const vpW = Math.max(1, viewport.width);
    const vpH = Math.max(1, viewport.height);

    const textContent = await page.getTextContent();
    const lines = buildLinesFromTextItems(textContent.items, viewport.transform);

    for (const line of lines) {
      if (results.length >= maxMatches) break;

      for (const { kw, re } of matchers) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(line.text)) !== null) {
          if (results.length >= maxMatches) break;
          const mStart = m.index;
          const mEnd = mStart + m[0].length;

          // Compute exact sub-box spanning only the matched characters
          let xMin = Infinity;
          let xMax = -Infinity;
          let yMin = Infinity;
          let yMax = -Infinity;

          for (const run of line.runs) {
            if (run.endChar <= mStart || run.startChar >= mEnd) continue;
            const runLen = Math.max(1, run.endChar - run.startChar);
            const localStart = Math.max(0, mStart - run.startChar);
            const localEnd = Math.min(runLen, mEnd - run.startChar);
            const runW = run.xMax - run.xMin;
            const sx = run.xMin + (localStart / runLen) * runW;
            const ex = run.xMin + (localEnd / runLen) * runW;

            xMin = Math.min(xMin, sx);
            xMax = Math.max(xMax, ex);
            yMin = Math.min(yMin, run.yMin);
            yMax = Math.max(yMax, run.yMax);
          }

          if (!Number.isFinite(xMin) || !Number.isFinite(yMin)) continue;

          // Add subtle padding around the word so box/pin breathes nicely on wiring sheets
          const padX = Math.max(3, (xMax - xMin) * 0.14);
          const padY = Math.max(3, (yMax - yMin) * 0.25);
          const nx = Math.max(0, Math.min(0.98, (xMin - padX) / vpW));
          const ny = Math.max(0, Math.min(0.98, (yMin - padY) / vpH));
          const nw = Math.max(0.018, Math.min(1 - nx, (xMax - xMin + padX * 2) / vpW));
          const nh = Math.max(0.014, Math.min(1 - ny, (yMax - yMin + padY * 2) / vpH));

          // Avoid duplicate overlapping hits for same keyword
          const dup = results.some(
            (r) =>
              r.page === pNum &&
              r.keyword.toLowerCase() === kw.toLowerCase() &&
              Math.abs(r.x - nx) < 0.015 &&
              Math.abs(r.y - ny) < 0.015
          );
          if (dup) continue;

          const ctxStart = Math.max(0, mStart - 28);
          const ctxEnd = Math.min(line.text.length, mEnd + 42);
          const rawSnippet = line.text.slice(ctxStart, ctxEnd).trim();
          const snippet = `${ctxStart > 0 ? '…' : ''}${rawSnippet}${ctxEnd < line.text.length ? '…' : ''}`;

          results.push({
            page: pNum,
            keyword: kw,
            matchedText: m[0],
            snippet,
            x: nx,
            y: ny,
            w: nw,
            h: nh,
          });
        }
      }
    }

    onProgress?.(idx + 1, total, results.length);
  }

  return results;
}
