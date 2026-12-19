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
