import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Trash2,
  X,
  FolderOpen,
  FileWarning,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  Annotation,
  AnnotationCategory,
  AnnotationTool,
  CATEGORY_META,
  DocFile,
  NormalizedPoint,
} from '../types/doc';
import { isRenderCancelledError, renderPdfPageToCanvas } from '../utils/pdfHelper';

export interface DocumentViewportHandle {
  getSourceElement: () => HTMLImageElement | HTMLCanvasElement | null;
  fitView: () => void;
  reset100: () => void;
  zoomBy: (factor: number) => void;
  focusPoint: (point: NormalizedPoint, minZoom?: number) => void;
}

interface DocumentViewportProps {
  activeDoc: DocFile | null;
  activePage: number;
  pageAnnotations: Annotation[];
  selectedAnnotationId: string | null;
  activeTool: AnnotationTool;
  activeCategory: AnnotationCategory;
  rotation: number;
  showAnnotations: boolean;
  showMinimap: boolean;
  isSpacePressed: boolean;
  hasPrevFile: boolean;
  hasNextFile: boolean;
  onZoomChange: (zoom: number) => void;
  onPageChange: (page: number) => void;
  onPrevFile: () => void;
  onNextFile: () => void;
  onCreateAnnotation: (ann: Omit<Annotation, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onSelectAnnotation: (id: string | null) => void;
  onUpdateAnnotation: (id: string, patch: Partial<Annotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onOpenFolder: () => void;
  onResetToolToSelect: () => void;
}

type DraftState =
  | { kind: 'rect'; start: NormalizedPoint; end: NormalizedPoint }
  | { kind: 'arrow'; start: NormalizedPoint; end: NormalizedPoint }
  | { kind: 'line'; start: NormalizedPoint; end: NormalizedPoint }
  | { kind: 'pen'; points: NormalizedPoint[] };

export const DocumentViewport = forwardRef<DocumentViewportHandle, DocumentViewportProps>(
  function DocumentViewport(
    {
      activeDoc,
      activePage,
      pageAnnotations,
      selectedAnnotationId,
      activeTool,
      activeCategory,
      rotation,
      showAnnotations,
      showMinimap,
      isSpacePressed,
      hasPrevFile,
      hasNextFile,
      onZoomChange,
      onPageChange,
      onPrevFile,
      onNextFile,
      onCreateAnnotation,
      onSelectAnnotation,
      onUpdateAnnotation,
      onDeleteAnnotation,
      onOpenFolder,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
    const pdfRenderCancelRef = useRef<(() => void) | null>(null);

    const [sheetSize, setSheetSize] = useState<{ width: number; height: number }>({
      width: 1200,
      height: 900,
    });
    const [zoom, setZoom] = useState(0.75);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [isPanning, setIsPanning] = useState(false);
    const [isInteracting, setIsInteracting] = useState(false);
    const [draft, setDraft] = useState<DraftState | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [pdfMinimapUrl, setPdfMinimapUrl] = useState<string | null>(null);
    const [pageInput, setPageInput] = useState(String(activePage));
    const [containerSize, setContainerSize] = useState({ width: 900, height: 650 });

    const panStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(
      null
    );
    const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
    const pinchRef = useRef<{
      startDist: number;
      startZoom: number;
      startMidX: number;
      startMidY: number;
      startPanX: number;
      startPanY: number;
    } | null>(null);
    const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
    const pointerMovedRef = useRef(false);
    const lastFittedDocRef = useRef<string | null>(null);
    const rotationRef = useRef(rotation);
    const zoomRef = useRef(zoom);
    const panRef = useRef(pan);

    useEffect(() => {
      rotationRef.current = rotation;
    }, [rotation]);

    useEffect(() => {
      zoomRef.current = zoom;
      onZoomChange(zoom);
    }, [zoom, onZoomChange]);

    useEffect(() => {
      panRef.current = pan;
    }, [pan]);

    useEffect(() => {
      setPageInput(String(activePage));
    }, [activePage]);

    // Observe viewport container size
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const update = () => {
        setContainerSize({ width: el.clientWidth, height: el.clientHeight });
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    // Compute rotated dimensions
    const rotNorm = ((rotation % 360) + 360) % 360;
    const isSwapped = rotNorm === 90 || rotNorm === 270;
    const rotatedW = isSwapped ? sheetSize.height : sheetSize.width;
    const rotatedH = isSwapped ? sheetSize.width : sheetSize.height;

    const calcFitZoom = useCallback(
      (sW: number, sH: number, rot: number) => {
        const el = containerRef.current;
        if (!el) return 0.7;
        const rNorm = ((rot % 360) + 360) % 360;
        const swap = rNorm === 90 || rNorm === 270;
        const effW = swap ? sH : sW;
        const effH = swap ? sW : sH;
        const isMobile = el.clientWidth < 640;
        const padX = isMobile ? 20 : 56;
        const padY = isMobile ? 116 : 72;
        const availW = Math.max(160, el.clientWidth - padX);
        const availH = Math.max(160, el.clientHeight - padY);
        const raw = Math.min(availW / effW, availH / effH);
        return Math.max(0.15, Math.min(2.0, raw));
      },
      []
    );

    const clampPan = useCallback(
      (nextPan: { x: number; y: number }, targetZoom: number, sW = sheetSize.width, sH = sheetSize.height, rot = rotation) => {
        const el = containerRef.current;
        if (!el) return { x: 0, y: 0 };
        const rNorm = ((rot % 360) + 360) % 360;
        const swap = rNorm === 90 || rNorm === 270;
        const effW = (swap ? sH : sW) * targetZoom;
        const effH = (swap ? sW : sH) * targetZoom;
        const viewW = el.clientWidth;
        const viewH = el.clientHeight;
        // If sheet fits comfortably inside viewport, lock axis centered so it never drifts away
        const maxPanX = effW <= viewW - 16 ? 0 : (effW - viewW) / 2 + 40;
        const maxPanY = effH <= viewH - 16 ? 0 : (effH - viewH) / 2 + 48;
        return {
          x: Math.max(-maxPanX, Math.min(maxPanX, nextPan.x)),
          y: Math.max(-maxPanY, Math.min(maxPanY, nextPan.y)),
        };
      },
      [sheetSize.width, sheetSize.height, rotation]
    );

    const fitZoom = calcFitZoom(sheetSize.width, sheetSize.height, rotation);
    const isNearFit = Math.abs(zoom - fitZoom) < 0.04;

    const fitView = useCallback(() => {
      setIsInteracting(false);
      const nextZ = calcFitZoom(sheetSize.width, sheetSize.height, rotation);
      setZoom(nextZ);
      setPan({ x: 0, y: 0 });
    }, [calcFitZoom, sheetSize.width, sheetSize.height, rotation]);

    const reset100 = useCallback(() => {
      setIsInteracting(false);
      setZoom(1);
      setPan((prev) => clampPan(prev, 1));
    }, [clampPan]);

    const zoomBy = useCallback(
      (factor: number) => {
        setIsInteracting(false);
        const minZ = Math.min(0.15, calcFitZoom(sheetSize.width, sheetSize.height, rotation));
        const prevZoom = zoomRef.current;
        const nextZoom = Math.max(minZ, Math.min(4.5, prevZoom * factor));
        const ratio = nextZoom / prevZoom;
        const nextPan = clampPan(
          { x: panRef.current.x * ratio, y: panRef.current.y * ratio },
          nextZoom
        );
        setZoom(nextZoom);
        setPan(nextPan);
      },
      [calcFitZoom, clampPan, sheetSize.width, sheetSize.height, rotation]
    );

    const focusPoint = useCallback(
      (point: NormalizedPoint, minZoom?: number) => {
        setIsInteracting(false);
        const targetZoom = Math.max(zoomRef.current, minZoom ?? 1.25);
        const dx = (point.x - 0.5) * sheetSize.width;
        const dy = (point.y - 0.5) * sheetSize.height;
        const rad = (rotNorm * Math.PI) / 180;
        const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
        const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
        setZoom(targetZoom);
        setPan(clampPan({ x: -rx * targetZoom, y: -ry * targetZoom }, targetZoom));
      },
      [clampPan, sheetSize.width, sheetSize.height, rotNorm]
    );

    // Re-clamp pan whenever container resizes or user rotates sheet
    useEffect(() => {
      setPan((prev) => clampPan(prev, zoomRef.current));
    }, [containerSize.width, containerSize.height, rotation, clampPan]);

    useImperativeHandle(
      ref,
      () => ({
        getSourceElement: () => {
          if (!activeDoc) return null;
          return activeDoc.kind === 'pdf' ? pdfCanvasRef.current : imgRef.current;
        },
        fitView,
        reset100,
        zoomBy,
        focusPoint,
      }),
      [activeDoc, fitView, reset100, zoomBy, focusPoint]
    );

    // Load PDF page whenever activeDoc or activePage changes
    useEffect(() => {
      if (!activeDoc || activeDoc.kind !== 'pdf') {
        setPdfMinimapUrl(null);
        return;
      }
      const canvas = pdfCanvasRef.current;
      if (!canvas) return;

      let cancelled = false;
      setIsLoading(true);
      setLoadError(null);

      // Cancel any prior render
      pdfRenderCancelRef.current?.();

      renderPdfPageToCanvas({
        docId: activeDoc.id,
        url: activeDoc.url,
        pageNumber: activePage,
        canvas,
        scale: 2.4,
      })
        .then((res) => {
          if (cancelled) return;
          pdfRenderCancelRef.current = res.cancel;
          const displayW = Math.max(600, res.width * 1.4);
          const displayH = Math.max(600, (displayW * res.height) / res.width);
          setSheetSize({ width: displayW, height: displayH });
          setIsLoading(false);

          try {
            setPdfMinimapUrl(canvas.toDataURL('image/jpeg', 0.55));
          } catch {
            setPdfMinimapUrl(null);
          }

          const fitKey = `${activeDoc.id}-${activePage}`;
          if (lastFittedDocRef.current !== fitKey) {
            lastFittedDocRef.current = fitKey;
            setZoom(calcFitZoom(displayW, displayH, rotationRef.current));
            setPan({ x: 0, y: 0 });
          }
        })
        .catch((err) => {
          if (cancelled || isRenderCancelledError(err)) return;
          setIsLoading(false);
          setLoadError('Gagal memuat halaman PDF. Pastikan file tidak rusak atau terkunci sandi.');
        });

      return () => {
        cancelled = true;
        pdfRenderCancelRef.current?.();
      };
    }, [activeDoc, activePage, calcFitZoom]);

    // Reset loadError when switching doc
    useEffect(() => {
      setLoadError(null);
      if (activeDoc?.kind === 'image') {
        setIsLoading(true);
      }
    }, [activeDoc?.id, activeDoc?.kind]);

    const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
      const img = e.currentTarget;
      const nw = img.naturalWidth || activeDoc?.width || 1200;
      const nh = img.naturalHeight || activeDoc?.height || 900;
      // Normalize base sheet coordinate space around ~1200px long edge for consistent annotation sizing
      const scale = Math.min(1, 1400 / Math.max(nw, nh));
      const baseW = Math.round(nw * (scale < 1 ? scale : 1));
      const baseH = Math.round(nh * (scale < 1 ? scale : 1));
      const w = Math.max(640, baseW);
      const h = Math.round((w * nh) / nw);

      setSheetSize({ width: w, height: h });
      setIsLoading(false);
      setLoadError(null);

      if (activeDoc && lastFittedDocRef.current !== activeDoc.id) {
        lastFittedDocRef.current = activeDoc.id;
        setZoom(calcFitZoom(w, h, rotation));
        setPan({ x: 0, y: 0 });
      }
    };

    const handleImageError = () => {
      setIsLoading(false);
      setLoadError('Gambar tidak dapat ditampilkan.');
    };

    // Convert client pointer coordinates -> normalized unrotated sheet coords (0..1)
    const clientToNormalized = useCallback(
      (clientX: number, clientY: number): NormalizedPoint | null => {
        const el = containerRef.current;
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;

        const dx = (clientX - cx - pan.x) / zoom;
        const dy = (clientY - cy - pan.y) / zoom;

        // Rotate back by -rotation
        const rad = (-rotNorm * Math.PI) / 180;
        const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
        const ry = dx * Math.sin(rad) + dy * Math.cos(rad);

        return {
          x: Math.max(0, Math.min(1, 0.5 + rx / sheetSize.width)),
          y: Math.max(0, Math.min(1, 0.5 + ry / sheetSize.height)),
        };
      },
      [pan.x, pan.y, zoom, rotNorm, sheetSize.width, sheetSize.height]
    );

    // Smooth wheel zoom toward cursor (clamped so image never flies away)
    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      if (!activeDoc) return;
      e.preventDefault();
      const el = containerRef.current;
      if (!el) return;

      setIsInteracting(true);
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      const mx = e.clientX - cx;
      const my = e.clientY - cy;

      const factor = Math.exp(-e.deltaY * 0.0016);
      const prevZoom = zoomRef.current;
      const minZ = Math.min(0.15, calcFitZoom(sheetSize.width, sheetSize.height, rotation));
      const nextZoom = Math.max(minZ, Math.min(4.5, prevZoom * factor));
      const ratio = nextZoom / prevZoom;
      const rawPan = {
        x: mx - (mx - panRef.current.x) * ratio,
        y: my - (my - panRef.current.y) * ratio,
      };
      setZoom(nextZoom);
      setPan(clampPan(rawPan, nextZoom));
    };

    // Helper: double-tap / double-click zoom toggle centered on tap spot
    const handleDoubleTapZoom = (clientX: number, clientY: number) => {
      const el = containerRef.current;
      if (!el) return;
      setIsInteracting(false);
      const currentFit = calcFitZoom(sheetSize.width, sheetSize.height, rotation);
      const currentZoom = zoomRef.current;
      if (currentZoom > currentFit * 1.35) {
        setZoom(currentFit);
        setPan({ x: 0, y: 0 });
        return;
      }
      const rect = el.getBoundingClientRect();
      const mx = clientX - (rect.left + rect.width / 2);
      const my = clientY - (rect.top + rect.height / 2);
      const targetZoom = Math.min(4.0, Math.max(currentFit * 2.2, 1.0));
      const ratio = targetZoom / currentZoom;
      const rawPan = {
        x: mx - (mx - panRef.current.x) * ratio,
        y: my - (my - panRef.current.y) * ratio,
      };
      setZoom(targetZoom);
      setPan(clampPan(rawPan, targetZoom));
    };

    // Begin two-finger pinch state from currently active pointers
    const startPinchFromPointers = () => {
      const el = containerRef.current;
      if (!el || activePointersRef.current.size < 2) return;
      const pts = Array.from(activePointersRef.current.values());
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2 - cx;
      const midY = (pts[0].y + pts[1].y) / 2 - cy;
      pinchRef.current = {
        startDist: dist,
        startZoom: zoomRef.current,
        startMidX: midX,
        startMidY: midY,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      };
      // Cancel any single-finger drag or accidental annotation draft
      panStartRef.current = null;
      setDraft(null);
      setIsPanning(true);
      setIsInteracting(true);
    };

    // Pointer handlers for single-finger pan, two-finger pinch zoom, and drawing annotations
    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!activeDoc) return;
      if ((e.target as HTMLElement).closest('[data-ui-overlay="true"]')) return;

      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      pointerMovedRef.current = false;

      // Second finger landed -> switch seamlessly to pinch-to-zoom regardless of active tool
      if (activePointersRef.current.size >= 2) {
        e.currentTarget.setPointerCapture(e.pointerId);
        startPinchFromPointers();
        return;
      }

      const isMiddle = e.button === 1;
      const wantPan = isMiddle || isSpacePressed || activeTool === 'select';

      if (wantPan) {
        if (e.button === 0 && activeTool === 'select' && !isSpacePressed) {
          const isAnnotationHit = (e.target as HTMLElement).closest('[data-ann-id]');
          if (!isAnnotationHit) {
            onSelectAnnotation(null);
          }
        }
        panStartRef.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          panX: panRef.current.x,
          panY: panRef.current.y,
        };
        setIsPanning(true);
        setIsInteracting(true);
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (e.button !== 0) return;

      const pt = clientToNormalized(e.clientX, e.clientY);
      if (!pt) return;

      if (activeTool === 'pin') {
        const meta = CATEGORY_META[activeCategory];
        const nextNum = pageAnnotations.filter((a) => a.shape === 'pin').length + 1;
        onCreateAnnotation({
          docId: activeDoc.id,
          page: activePage,
          shape: 'pin',
          category: activeCategory,
          color: meta.color,
          code: `P${nextNum}`,
          title: 'Catatan Baru',
          note: '',
          x: pt.x,
          y: pt.y,
        });
        activePointersRef.current.delete(e.pointerId);
        return;
      }

      e.currentTarget.setPointerCapture(e.pointerId);
      if (activeTool === 'rect') {
        setDraft({ kind: 'rect', start: pt, end: pt });
      } else if (activeTool === 'arrow') {
        setDraft({ kind: 'arrow', start: pt, end: pt });
      } else if (activeTool === 'line') {
        setDraft({ kind: 'line', start: pt, end: pt });
      } else if (activeTool === 'pen') {
        setDraft({ kind: 'pen', points: [pt] });
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // Two-finger pinch zoom + simultaneous pan centered between fingers
      if (activePointersRef.current.size >= 2 && pinchRef.current) {
        const el = containerRef.current;
        if (!el) return;
        const pts = Array.from(activePointersRef.current.values());
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) / 2 - cx;
        const midY = (pts[0].y + pts[1].y) / 2 - cy;
        const p = pinchRef.current;
        const minZ = Math.min(0.15, calcFitZoom(sheetSize.width, sheetSize.height, rotation));
        const nextZoom = Math.max(minZ, Math.min(4.5, p.startZoom * (dist / p.startDist)));
        const ratio = nextZoom / p.startZoom;
        const rawPan = {
          x: midX - (p.startMidX - p.startPanX) * ratio,
          y: midY - (p.startMidY - p.startPanY) * ratio,
        };
        pointerMovedRef.current = true;
        setZoom(nextZoom);
        setPan(clampPan(rawPan, nextZoom));
        return;
      }

      if (isPanning && panStartRef.current) {
        const dx = e.clientX - panStartRef.current.clientX;
        const dy = e.clientY - panStartRef.current.clientY;
        if (Math.hypot(dx, dy) > 5) {
          pointerMovedRef.current = true;
        }
        setPan(
          clampPan(
            {
              x: panStartRef.current.panX + dx,
              y: panStartRef.current.panY + dy,
            },
            zoomRef.current
          )
        );
        return;
      }

      if (!draft) return;
      const pt = clientToNormalized(e.clientX, e.clientY);
      if (!pt) return;

      pointerMovedRef.current = true;
      if (draft.kind === 'pen') {
        const last = draft.points[draft.points.length - 1];
        const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
        if (dist >= 0.004) {
          setDraft({ kind: 'pen', points: [...draft.points, pt] });
        }
      } else {
        setDraft({ ...draft, end: pt });
      }
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      activePointersRef.current.delete(e.pointerId);

      // If lifting from a pinch and one finger remains, smoothly re-anchor pan so image doesn't jump
      if (pinchRef.current) {
        if (activePointersRef.current.size === 1) {
          const remaining = Array.from(activePointersRef.current.values())[0];
          pinchRef.current = null;
          panStartRef.current = {
            clientX: remaining.x,
            clientY: remaining.y,
            panX: panRef.current.x,
            panY: panRef.current.y,
          };
          setIsPanning(true);
          return;
        }
        pinchRef.current = null;
      }

      // Detect crisp double-tap on empty canvas in select mode for easy mobile zoom toggle
      if (
        e.type === 'pointerup' &&
        activeTool === 'select' &&
        !pointerMovedRef.current &&
        activePointersRef.current.size === 0 &&
        !(e.target as HTMLElement).closest('[data-ann-id]') &&
        !(e.target as HTMLElement).closest('[data-ui-overlay="true"]')
      ) {
        const now = Date.now();
        const last = lastTapRef.current;
        if (last && now - last.time < 300 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30) {
          lastTapRef.current = null;
          handleDoubleTapZoom(e.clientX, e.clientY);
        } else {
          lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
        }
      }

      if (isPanning && activePointersRef.current.size === 0) {
        setIsPanning(false);
        setIsInteracting(false);
        panStartRef.current = null;
        return;
      }

      if (!draft || !activeDoc) return;

      const meta = CATEGORY_META[activeCategory];

      if (draft.kind === 'rect') {
        const x = Math.min(draft.start.x, draft.end.x);
        const y = Math.min(draft.start.y, draft.end.y);
        const w = Math.abs(draft.end.x - draft.start.x);
        const h = Math.abs(draft.end.y - draft.start.y);
        if (w > 0.015 && h > 0.015) {
          onCreateAnnotation({
            docId: activeDoc.id,
            page: activePage,
            shape: 'rect',
            category: activeCategory,
            color: meta.color,
            title: 'Area Sorotan',
            note: '',
            x,
            y,
            w,
            h,
          });
        }
      } else if (draft.kind === 'arrow' || draft.kind === 'line') {
        const dist = Math.hypot(draft.end.x - draft.start.x, draft.end.y - draft.start.y);
        if (dist > 0.015) {
          onCreateAnnotation({
            docId: activeDoc.id,
            page: activePage,
            shape: draft.kind,
            category: activeCategory,
            color: meta.color,
            title: draft.kind === 'arrow' ? 'Penunjuk' : 'Garis Ukur / Jalur',
            note: '',
            x: draft.start.x,
            y: draft.start.y,
            x2: draft.end.x,
            y2: draft.end.y,
          });
        }
      } else if (draft.kind === 'pen' && draft.points.length > 2) {
        onCreateAnnotation({
          docId: activeDoc.id,
          page: activePage,
          shape: 'pen',
          category: activeCategory,
          color: meta.color,
          title: 'Coretan Manual',
          note: '',
          points: draft.points,
        });
      }

      setDraft(null);
    };

    // Pin numbers map
    const pinNumbers = useMemo(() => {
      const map = new Map<string, number>();
      let i = 0;
      for (const a of pageAnnotations) {
        if (a.shape === 'pin') {
          i += 1;
          map.set(a.id, i);
        }
      }
      return map;
    }, [pageAnnotations]);

    const selectedAnn = useMemo(
      () => pageAnnotations.find((a) => a.id === selectedAnnotationId) ?? null,
      [pageAnnotations, selectedAnnotationId]
    );

    // Visual scaling compensation so pins and strokes stay comfortable across zoom levels
    const invZoom = 1 / Math.max(0.45, Math.min(2.6, zoom));
    const pinRadius = 15 * invZoom;
    const strokeW = 2.6 * invZoom;

    // Cursor style
    const cursorClass = isPanning
      ? 'cursor-grabbing'
      : isSpacePressed || activeTool === 'select'
        ? 'cursor-grab'
        : 'cursor-crosshair';

    // Minimap math
    const minimapSrc = activeDoc?.kind === 'pdf' ? pdfMinimapUrl : activeDoc?.url;
    const miniBoxW = 168;
    const miniScale = miniBoxW / Math.max(rotatedW, rotatedH);
    const miniW = Math.round(rotatedW * miniScale);
    const miniH = Math.round(rotatedH * miniScale);
    const viewW = Math.min(miniW, (containerSize.width / zoom) * miniScale);
    const viewH = Math.min(miniH, (containerSize.height / zoom) * miniScale);
    const viewCenterX = miniW / 2 - (pan.x / zoom) * miniScale;
    const viewCenterY = miniH / 2 - (pan.y / zoom) * miniScale;

    const handleMinimapClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;
      const targetPanX = -((clickX - miniW / 2) / miniScale) * zoom;
      const targetPanY = -((clickY - miniH / 2) / miniScale) * zoom;
      setPan({ x: targetPanX, y: targetPanY });
    };

    const submitPageJump = (e: React.FormEvent) => {
      e.preventDefault();
      if (!activeDoc) return;
      const parsed = parseInt(pageInput, 10);
      if (!Number.isNaN(parsed)) {
        const clamped = Math.max(1, Math.min(activeDoc.pageCount, parsed));
        onPageChange(clamped);
        setPageInput(String(clamped));
      } else {
        setPageInput(String(activePage));
      }
    };

    if (!activeDoc) {
      return (
        <div className="flex-1 drafting-surface flex items-center justify-center p-8">
          <div className="max-w-md text-center">
            <div className="w-12 h-12 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center mx-auto mb-4">
              <FolderOpen className="w-6 h-6 text-blue-700 dark:text-blue-400" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pilih Folder Wiring Diagram atau Manual Book
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              Buka satu folder berisi file PDF dan foto langsung dari komputer Anda, atau seret file ke area ini untuk mulai membaca dan memberi anotasi.
            </p>
            <button
              type="button"
              onClick={onOpenFolder}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              Buka Folder Lokal
            </button>
          </div>
        </div>
      );
    }

    return (
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative flex-1 overflow-hidden drafting-surface select-none touch-none overscroll-none ${cursorClass}`}
      >
        {/* Transformed Sheet Stage */}
        <div
          className={`absolute left-1/2 top-1/2 will-change-transform ${
            isInteracting ? '' : 'transition-transform duration-150 ease-out'
          }`}
          style={{
            width: sheetSize.width,
            height: sheetSize.height,
            marginLeft: -sheetSize.width / 2,
            marginTop: -sheetSize.height / 2,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotNorm}deg)`,
            transformOrigin: 'center center',
          }}
        >
          {/* White drafting paper sheet */}
          <div className="relative w-full h-full bg-white shadow-[0_8px_30px_rgba(15,23,42,0.12)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.45)] ring-1 ring-slate-200/80 dark:ring-slate-700/60 overflow-hidden">
            {activeDoc.kind === 'pdf' ? (
              <canvas
                ref={pdfCanvasRef}
                className="w-full h-full block bg-white"
              />
            ) : (
              <img
                ref={imgRef}
                src={activeDoc.url}
                alt={activeDoc.name}
                referrerPolicy="no-referrer"
                onLoad={handleImageLoad}
                onError={handleImageError}
                draggable={false}
                className="w-full h-full block object-contain bg-white"
              />
            )}

            {/* Interactive SVG Annotation Layer */}
            <svg
              viewBox={`0 0 ${sheetSize.width} ${sheetSize.height}`}
              className="absolute inset-0 w-full h-full overflow-visible"
              style={{ pointerEvents: showAnnotations ? 'auto' : 'none' }}
            >
              <defs>
                {['#1D4ED8', '#D97706', '#DC2626', '#16A34A'].map((col) => (
                  <marker
                    key={col}
                    id={`arrow-${col.replace('#', '')}`}
                    markerWidth="10"
                    markerHeight="8"
                    refX="9"
                    refY="4"
                    orient="auto"
                    markerUnits="strokeWidth"
                  >
                    <path d="M0,0 L10,4 L0,8 Z" fill={col} />
                  </marker>
                ))}
              </defs>

              {/* Saved annotations */}
              {showAnnotations &&
                pageAnnotations.map((ann) => {
                  const isSelected = ann.id === selectedAnnotationId;
                  const color = ann.color || '#1D4ED8';
                  const markerId = `url(#arrow-${color.replace('#', '')})`;

                  if (ann.shape === 'rect' && ann.x != null && ann.y != null && ann.w != null && ann.h != null) {
                    const rx = ann.x * sheetSize.width;
                    const ry = ann.y * sheetSize.height;
                    const rw = ann.w * sheetSize.width;
                    const rh = ann.h * sheetSize.height;
                    const labelText = ann.code ? `${ann.code} · ${ann.title}` : ann.title;
                    const fontSize = Math.max(10, 12 * invZoom);
                    const tagW = Math.max(60, labelText.length * fontSize * 0.62 + 16 * invZoom);
                    const tagH = fontSize + 10 * invZoom;

                    return (
                      <g
                        key={ann.id}
                        data-ann-id={ann.id}
                        className="cursor-pointer"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onSelectAnnotation(ann.id);
                        }}
                      >
                        <rect
                          x={rx}
                          y={ry}
                          width={rw}
                          height={rh}
                          fill={color}
                          fillOpacity={isSelected ? 0.18 : 0.09}
                          stroke={color}
                          strokeWidth={isSelected ? strokeW * 1.45 : strokeW}
                          strokeDasharray={isSelected ? `${6 * invZoom} ${3 * invZoom}` : undefined}
                          rx={3 * invZoom}
                        />
                        <g transform={`translate(${rx}, ${Math.max(tagH + 2, ry - 4 * invZoom)})`}>
                          <rect
                            x={0}
                            y={-tagH}
                            width={tagW}
                            height={tagH}
                            rx={4 * invZoom}
                            fill={color}
                          />
                          <text
                            x={8 * invZoom}
                            y={-tagH / 2 + fontSize * 0.34}
                            fill="#FFFFFF"
                            fontSize={fontSize}
                            fontWeight="600"
                            fontFamily="Plus Jakarta Sans, sans-serif"
                          >
                            {labelText.length > 28 ? `${labelText.slice(0, 27)}…` : labelText}
                          </text>
                        </g>
                      </g>
                    );
                  }

                  if (ann.shape === 'arrow' && ann.x != null && ann.y != null && ann.x2 != null && ann.y2 != null) {
                    const x1 = ann.x * sheetSize.width;
                    const y1 = ann.y * sheetSize.height;
                    const x2 = ann.x2 * sheetSize.width;
                    const y2 = ann.y2 * sheetSize.height;
                    return (
                      <g
                        key={ann.id}
                        data-ann-id={ann.id}
                        className="cursor-pointer"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onSelectAnnotation(ann.id);
                        }}
                      >
                        {/* Invisible wide hit area */}
                        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={18 * invZoom} />
                        <line
                          x1={x1}
                          y1={y1}
                          x2={x2}
                          y2={y2}
                          stroke={color}
                          strokeWidth={isSelected ? strokeW * 1.6 : strokeW * 1.15}
                          strokeLinecap="round"
                          markerEnd={markerId}
                        />
                        {ann.code && (
                          <text
                            x={x1}
                            y={y1 - 8 * invZoom}
                            fill={color}
                            fontSize={12 * invZoom}
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {ann.code}
                          </text>
                        )}
                      </g>
                    );
                  }

                  if (ann.shape === 'line' && ann.x != null && ann.y != null && ann.x2 != null && ann.y2 != null) {
                    const x1 = ann.x * sheetSize.width;
                    const y1 = ann.y * sheetSize.height;
                    const x2 = ann.x2 * sheetSize.width;
                    const y2 = ann.y2 * sheetSize.height;
                    return (
                      <g
                        key={ann.id}
                        data-ann-id={ann.id}
                        className="cursor-pointer"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onSelectAnnotation(ann.id);
                        }}
                      >
                        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={16 * invZoom} />
                        <line
                          x1={x1}
                          y1={y1}
                          x2={x2}
                          y2={y2}
                          stroke={color}
                          strokeWidth={isSelected ? strokeW * 1.6 : strokeW * 1.15}
                          strokeLinecap="round"
                        />
                      </g>
                    );
                  }

                  if (ann.shape === 'pen' && ann.points && ann.points.length > 1) {
                    const d = ann.points
                      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x * sheetSize.width} ${p.y * sheetSize.height}`)
                      .join(' ');
                    return (
                      <g
                        key={ann.id}
                        data-ann-id={ann.id}
                        className="cursor-pointer"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onSelectAnnotation(ann.id);
                        }}
                      >
                        <path d={d} fill="none" stroke="transparent" strokeWidth={16 * invZoom} strokeLinecap="round" />
                        <path
                          d={d}
                          fill="none"
                          stroke={color}
                          strokeOpacity={0.85}
                          strokeWidth={isSelected ? strokeW * 1.8 : strokeW * 1.35}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </g>
                    );
                  }

                  if (ann.shape === 'pin' && ann.x != null && ann.y != null) {
                    const px = ann.x * sheetSize.width;
                    const py = ann.y * sheetSize.height;
                    const num = pinNumbers.get(ann.id) ?? 1;
                    const tagFont = 11.5 * invZoom;
                    const tagText = ann.code || '';

                    return (
                      <g
                        key={ann.id}
                        data-ann-id={ann.id}
                        transform={`translate(${px}, ${py}) rotate(${-rotNorm})`}
                        className="cursor-pointer"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onSelectAnnotation(ann.id);
                        }}
                      >
                        {isSelected && (
                          <circle
                            r={pinRadius * 1.48}
                            fill={color}
                            fillOpacity={0.22}
                          />
                        )}
                        <circle
                          r={pinRadius}
                          fill={color}
                          stroke="#FFFFFF"
                          strokeWidth={2.5 * invZoom}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="#FFFFFF"
                          fontSize={12.5 * invZoom}
                          fontWeight="700"
                          fontFamily="Plus Jakarta Sans, sans-serif"
                        >
                          {num}
                        </text>
                        {tagText && (
                          <g transform={`translate(${pinRadius + 5 * invZoom}, ${-10 * invZoom})`}>
                            <rect
                              x={0}
                              y={0}
                              width={tagText.length * tagFont * 0.65 + 12 * invZoom}
                              height={20 * invZoom}
                              rx={4 * invZoom}
                              fill={color}
                              fillOpacity={0.96}
                            />
                            <text
                              x={6 * invZoom}
                              y={10.5 * invZoom}
                              dominantBaseline="central"
                              fill="#FFFFFF"
                              fontSize={tagFont}
                              fontWeight="600"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {tagText}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  }

                  return null;
                })}

              {/* Active draft shape while dragging */}
              {draft && (() => {
                const col = CATEGORY_META[activeCategory].color;
                if (draft.kind === 'rect') {
                  const rx = Math.min(draft.start.x, draft.end.x) * sheetSize.width;
                  const ry = Math.min(draft.start.y, draft.end.y) * sheetSize.height;
                  const rw = Math.abs(draft.end.x - draft.start.x) * sheetSize.width;
                  const rh = Math.abs(draft.end.y - draft.start.y) * sheetSize.height;
                  return (
                    <rect
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rh}
                      fill={col}
                      fillOpacity={0.14}
                      stroke={col}
                      strokeWidth={strokeW}
                      strokeDasharray={`${5 * invZoom} ${3 * invZoom}`}
                    />
                  );
                }
                if (draft.kind === 'arrow' || draft.kind === 'line') {
                  return (
                    <line
                      x1={draft.start.x * sheetSize.width}
                      y1={draft.start.y * sheetSize.height}
                      x2={draft.end.x * sheetSize.width}
                      y2={draft.end.y * sheetSize.height}
                      stroke={col}
                      strokeWidth={strokeW * 1.2}
                      strokeLinecap="round"
                      markerEnd={draft.kind === 'arrow' ? `url(#arrow-${col.replace('#', '')})` : undefined}
                    />
                  );
                }
                if (draft.kind === 'pen' && draft.points.length > 1) {
                  const d = draft.points
                    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x * sheetSize.width} ${p.y * sheetSize.height}`)
                    .join(' ');
                  return (
                    <path
                      d={d}
                      fill="none"
                      stroke={col}
                      strokeWidth={strokeW * 1.3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  );
                }
                return null;
              })()}
            </svg>
          </div>
        </div>

        {/* Loading indicator */}
        {isLoading && (
          <div
            data-ui-overlay="true"
            className="absolute inset-0 flex items-center justify-center bg-slate-900/5 dark:bg-black/20 backdrop-blur-[1px] pointer-events-none"
          >
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm text-xs font-medium text-slate-700 dark:text-slate-200">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700 dark:text-blue-400" />
              <span>Memuat dokumen...</span>
            </div>
          </div>
        )}

        {/* Load error state */}
        {loadError && (
          <div
            data-ui-overlay="true"
            className="absolute inset-0 flex items-center justify-center p-6"
          >
            <div className="max-w-sm p-5 rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 shadow-lg text-center">
              <FileWarning className="w-7 h-7 text-red-600 mx-auto mb-2.5" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Tidak Dapat Membuka File
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                {loadError}
              </p>
            </div>
          </div>
        )}

        {/* Floating Quick Reader Card when an annotation is selected */}
        {selectedAnn && showAnnotations && (
          <div
            data-ui-overlay="true"
            className="absolute top-3.5 left-3.5 w-[290px] max-w-[calc(100%-28px)] bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-3.5 z-20"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: selectedAnn.color }}
                  />
                  <span>{CATEGORY_META[selectedAnn.category].label}</span>
                  {selectedAnn.code && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {selectedAnn.code}
                      </span>
                    </>
                  )}
                </div>
                <input
                  type="text"
                  value={selectedAnn.title}
                  onChange={(e) => onUpdateAnnotation(selectedAnn.id, { title: e.target.value })}
                  aria-label="Judul anotasi"
                  className="w-full mt-1 text-[13.5px] font-semibold text-slate-900 dark:text-slate-50 bg-transparent border-b border-transparent focus:border-blue-500 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => onSelectAnnotation(null)}
                aria-label="Tutup kartu anotasi"
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <textarea
              value={selectedAnn.note}
              onChange={(e) => onUpdateAnnotation(selectedAnn.id, { note: e.target.value })}
              rows={3}
              placeholder="Tambahkan keterangan komponen, tegangan, atau catatan pengecekan..."
              aria-label="Keterangan anotasi"
              className="w-full mt-2 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-700 dark:text-slate-200 resize-none leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/30"
            />

            <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-1">
                {(['info', 'warning', 'danger', 'ok'] as AnnotationCategory[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    title={CATEGORY_META[cat].label}
                    onClick={() =>
                      onUpdateAnnotation(selectedAnn.id, {
                        category: cat,
                        color: CATEGORY_META[cat].color,
                      })
                    }
                    className={`w-5 h-5 rounded-full border-2 transition-transform cursor-pointer ${
                      selectedAnn.category === cat
                        ? 'scale-110 border-slate-900 dark:border-white'
                        : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: CATEGORY_META[cat].color }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => onDeleteAnnotation(selectedAnn.id)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                Hapus
              </button>
            </div>
          </div>
        )}

        {/* Active tool subtle helper text */}
        {activeTool !== 'select' && (
          <div
            data-ui-overlay="true"
            className="absolute top-3 left-1/2 -translate-x-1/2 md:translate-x-0 md:top-auto md:bottom-3.5 md:left-3.5 px-3 py-1.5 rounded-lg bg-slate-900/85 text-white text-xs font-medium pointer-events-none whitespace-nowrap max-w-[calc(100%-24px)] truncate z-10"
          >
            {activeTool === 'pin' && 'Ketuk diagram untuk menaruh pin'}
            {activeTool === 'rect' && 'Seret untuk membuat kotak sorotan'}
            {activeTool === 'arrow' && 'Seret dari titik ke komponen tujuan'}
            {activeTool === 'line' && 'Seret untuk menggambar garis bantu'}
            {activeTool === 'pen' && 'Seret bebas untuk mencoret diagram'}
          </div>
        )}

        {/* Simple Mobile-Friendly Floating Zoom Bar (right above bottom nav) */}
        <div
          data-ui-overlay="true"
          className="md:hidden absolute bottom-14 left-1/2 -translate-x-1/2 flex items-center gap-0.5 px-1.5 py-1 rounded-xl bg-white/95 dark:bg-[#131924]/95 border border-slate-200 dark:border-slate-700 shadow-md z-20"
        >
          <button
            type="button"
            onClick={() => zoomBy(1 / 1.35)}
            aria-label="Perkecil"
            className="w-10 h-9 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={fitView}
            title="Pas layar"
            className={`min-w-[64px] h-9 px-2 rounded-lg text-xs font-semibold tabular-nums cursor-pointer ${
              isNearFit
                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                : 'text-slate-800 dark:text-slate-100 active:bg-slate-100 dark:active:bg-slate-800'
            }`}
          >
            {isNearFit ? 'Pas' : `${Math.round(zoom * 100)}%`}
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1.35)}
            aria-label="Perbesar"
            className="w-10 h-9 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>

        {/* Bottom-center Navigation Capsule (File Prev/Next + PDF Pages) */}
        <div
          data-ui-overlay="true"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1 px-2 py-1 rounded-lg bg-white/95 dark:bg-[#131924]/95 border border-slate-200 dark:border-slate-700 shadow-sm text-xs text-slate-700 dark:text-slate-200 z-20"
        >
          <button
            type="button"
            onClick={onPrevFile}
            disabled={!hasPrevFile}
            title="File sebelumnya ([)"
            aria-label="File sebelumnya"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">File</span>
          </button>

          {activeDoc.kind === 'pdf' && activeDoc.pageCount > 1 && (
            <>
              <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />
              <button
                type="button"
                onClick={() => onPageChange(Math.max(1, activePage - 1))}
                disabled={activePage <= 1}
                aria-label="Halaman sebelumnya"
                className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <form onSubmit={submitPageJump} className="flex items-center gap-1 px-1">
                <input
                  type="text"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={submitPageJump}
                  aria-label="Nomor halaman"
                  className="w-9 text-center font-mono text-xs tabular-nums py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
                <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  / {activeDoc.pageCount}
                </span>
              </form>
              <button
                type="button"
                onClick={() => onPageChange(Math.min(activeDoc.pageCount, activePage + 1))}
                disabled={activePage >= activeDoc.pageCount}
                aria-label="Halaman berikutnya"
                className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />
          <button
            type="button"
            onClick={onNextFile}
            disabled={!hasNextFile}
            title="File berikutnya (])"
            aria-label="File berikutnya"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
          >
            <span className="hidden sm:inline">File</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Collapsible Corner Minimap */}
        {showMinimap && minimapSrc && (
          <div
            data-ui-overlay="true"
            className="hidden sm:block absolute bottom-3.5 right-3.5 p-1.5 rounded-lg bg-white/95 dark:bg-[#131924]/95 border border-slate-200 dark:border-slate-700 shadow-md z-20"
          >
            <div
              onClick={handleMinimapClick}
              title="Klik untuk lompat ke area ini"
              className="relative overflow-hidden rounded bg-slate-100 dark:bg-slate-900 cursor-pointer"
              style={{ width: miniW, height: miniH }}
            >
              <img
                src={minimapSrc}
                alt="Peta mini dokumen"
                referrerPolicy="no-referrer"
                draggable={false}
                className="w-full h-full object-contain pointer-events-none"
                style={{ transform: `rotate(${rotNorm}deg)` }}
              />
              {/* Viewport lens indicator */}
              <div
                className="absolute border-2 border-blue-600 bg-blue-500/15 pointer-events-none rounded-[2px]"
                style={{
                  width: Math.max(12, viewW),
                  height: Math.max(12, viewH),
                  left: Math.max(0, Math.min(miniW - viewW, viewCenterX - viewW / 2)),
                  top: Math.max(0, Math.min(miniH - viewH, viewCenterY - viewH / 2)),
                }}
              />
            </div>
          </div>
        )}
      </div>
    );
  }
);
