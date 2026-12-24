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
  FileUp,
  FileWarning,
  Loader2,
  ZoomIn,
  ZoomOut,
  RotateCw,
  GripHorizontal,
  GripVertical,
  PanelLeftOpen,
  PanelRightOpen,
  Cloud,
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
  getEffectiveRotation: () => number;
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
  showLeftSidebar: boolean;
  showRightPanel: boolean;
  isSpacePressed: boolean;
  hasPrevFile: boolean;
  hasNextFile: boolean;
  canEditExisting?: boolean;
  canDeleteExisting?: boolean;
  cloudFileCount?: number;
  onZoomChange: (zoom: number) => void;
  onPageChange: (page: number) => void;
  onPrevFile: () => void;
  onNextFile: () => void;
  onCreateAnnotation: (ann: Omit<Annotation, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onSelectAnnotation: (id: string | null) => void;
  onUpdateAnnotation: (id: string, patch: Partial<Annotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onOpenFile: () => void;
  onOpenFileList?: () => void;
  onResetToolToSelect: () => void;
  onToggleLeftSidebar: () => void;
  onToggleRightPanel: () => void;
  onCloseMinimap: () => void;
  onRotate: () => void;
}

type FitMode = 'page' | 'width';

const MINIMAP_POS_KEY = 'skemamesin_minimap_pos_v1';
const ZOOMBAR_POS_KEY = 'skemamesin_zoombar_pos_v1';

function loadSavedPos(key: string): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function savePos(key: string, pos: { x: number; y: number } | null) {
  try {
    if (!pos) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(pos));
  } catch {
    // ignore storage errors
  }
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
      showLeftSidebar,
      showRightPanel,
      isSpacePressed,
      hasPrevFile,
      hasNextFile,
      canEditExisting = false,
      canDeleteExisting = false,
      cloudFileCount = 0,
      onZoomChange,
      onPageChange,
      onPrevFile,
      onNextFile,
      onCreateAnnotation,
      onSelectAnnotation,
      onUpdateAnnotation,
      onDeleteAnnotation,
      onOpenFile,
      onOpenFileList,
      onToggleLeftSidebar,
      onToggleRightPanel,
      onCloseMinimap,
      onRotate,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
    const pdfRenderCancelRef = useRef<(() => void) | null>(null);
    const minimapElRef = useRef<HTMLDivElement>(null);
    const zoomBarElRef = useRef<HTMLDivElement>(null);

    const [sheetSize, setSheetSize] = useState<{ width: number; height: number }>({
      width: 1200,
      height: 900,
    });
    const [zoom, setZoom] = useState(0.75);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [fitMode, setFitMode] = useState<FitMode>('width');
    const [isPanning, setIsPanning] = useState(false);
    const [isInteracting, setIsInteracting] = useState(false);
    const [draft, setDraft] = useState<DraftState | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [pdfMinimapUrl, setPdfMinimapUrl] = useState<string | null>(null);
    const [pageInput, setPageInput] = useState(String(activePage));
    const [containerSize, setContainerSize] = useState({
      width: 412,
      height: 815,
    });

    // Draggable overlay positions (null = default corner/center position)
    const [minimapPos, setMinimapPos] = useState<{ x: number; y: number } | null>(() =>
      loadSavedPos(MINIMAP_POS_KEY)
    );
    const [zoomBarPos, setZoomBarPos] = useState<{ x: number; y: number } | null>(() =>
      loadSavedPos(ZOOMBAR_POS_KEY)
    );
    const widgetDragRef = useRef<{
      target: 'minimap' | 'zoombar';
      startClientX: number;
      startClientY: number;
      startX: number;
      startY: number;
      width: number;
      height: number;
    } | null>(null);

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
    const fitModeRef = useRef<FitMode>(fitMode);
    const zoomRef = useRef(zoom);
    const panRef = useRef(pan);

    useEffect(() => {
      rotationRef.current = rotation;
    }, [rotation]);

    useEffect(() => {
      fitModeRef.current = fitMode;
    }, [fitMode]);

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

    // Observe viewport container size + mobile visualViewport / orientation changes
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const update = () => {
        setContainerSize({ width: el.clientWidth, height: el.clientHeight });
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      const vv = window.visualViewport;
      vv?.addEventListener('resize', update);
      window.addEventListener('orientationchange', update);
      return () => {
        ro.disconnect();
        vv?.removeEventListener('resize', update);
        window.removeEventListener('orientationchange', update);
      };
    }, []);

    // Smart portrait phone view: auto-rotate landscape diagrams 90° so they fill portrait phones upright
    const isPortraitViewport = containerSize.width < containerSize.height;
    const isLandscapeSheet = sheetSize.width > sheetSize.height * 1.08;
    const isAutoRotatedForPortrait = isPortraitViewport && isLandscapeSheet;
    const effectiveRotation = (((rotation + (isAutoRotatedForPortrait ? 90 : 0)) % 360) + 360) % 360;
    const effRotRef = useRef(effectiveRotation);
    useEffect(() => {
      effRotRef.current = effectiveRotation;
    }, [effectiveRotation]);

    // Compute rotated dimensions
    const rotNorm = effectiveRotation;
    const isSwapped = rotNorm === 90 || rotNorm === 270;
    const rotatedW = isSwapped ? sheetSize.height : sheetSize.width;
    const rotatedH = isSwapped ? sheetSize.width : sheetSize.height;

    const getEffectiveRotForSheet = useCallback((sW: number, sH: number, userRot: number) => {
      const el = containerRef.current;
      const vW = el?.clientWidth ?? containerSize.width;
      const vH = el?.clientHeight ?? containerSize.height;
      const isPort = vW < vH;
      const isLand = sW > sH * 1.08;
      return (((userRot + (isPort && isLand ? 90 : 0)) % 360) + 360) % 360;
    }, [containerSize.width, containerSize.height]);

    const calcFitZoom = useCallback(
      (sW: number, sH: number, rot: number, mode: FitMode = 'page') => {
        const el = containerRef.current;
        if (!el) return 0.7;
        const rNorm = ((rot % 360) + 360) % 360;
        const swap = rNorm === 90 || rNorm === 270;
        const effW = swap ? sH : sW;
        const effH = swap ? sW : sH;
        if (mode === 'width') {
          const padX = 12;
          const availW = Math.max(160, el.clientWidth - padX);
          return Math.max(0.15, Math.min(2.2, availW / effW));
        }
        const padX = 16;
        const padY = 112;
        const availW = Math.max(160, el.clientWidth - padX);
        const availH = Math.max(160, el.clientHeight - padY);
        const raw = Math.min(availW / effW, availH / effH);
        return Math.max(0.15, Math.min(2.0, raw));
      },
      []
    );

    const calcFitPan = useCallback(
      (sW: number, sH: number, rot: number, targetZoom: number, mode: FitMode) => {
        if (mode !== 'width') return { x: 0, y: 0 };
        const el = containerRef.current;
        if (!el) return { x: 0, y: 0 };
        const rNorm = ((rot % 360) + 360) % 360;
        const swap = rNorm === 90 || rNorm === 270;
        const effH = (swap ? sW : sH) * targetZoom;
        const viewH = el.clientHeight;
        if (effH <= viewH - 16) return { x: 0, y: 0 };
        const topPad = 10;
        return { x: 0, y: (effH - viewH) / 2 + topPad };
      },
      []
    );

    const clampPan = useCallback(
      (
        nextPan: { x: number; y: number },
        targetZoom: number,
        sW = sheetSize.width,
        sH = sheetSize.height,
        rot = effRotRef.current
      ) => {
        const el = containerRef.current;
        if (!el) return { x: 0, y: 0 };
        const rNorm = ((rot % 360) + 360) % 360;
        const swap = rNorm === 90 || rNorm === 270;
        const effW = (swap ? sH : sW) * targetZoom;
        const effH = (swap ? sW : sH) * targetZoom;
        const viewW = el.clientWidth;
        const viewH = el.clientHeight;
        // If sheet fits comfortably inside viewport, lock axis centered so it never drifts away
        const maxPanX = effW <= viewW - 12 ? 0 : (effW - viewW) / 2 + 40;
        const maxPanY = effH <= viewH - 12 ? 0 : (effH - viewH) / 2 + 64;
        return {
          x: Math.max(-maxPanX, Math.min(maxPanX, nextPan.x)),
          y: Math.max(-maxPanY, Math.min(maxPanY, nextPan.y)),
        };
      },
      [sheetSize.width, sheetSize.height]
    );

    const fitPageZoom = calcFitZoom(sheetSize.width, sheetSize.height, rotNorm, 'page');
    const fitWidthZoom = calcFitZoom(sheetSize.width, sheetSize.height, rotNorm, 'width');
    const isNearFitPage = Math.abs(zoom - fitPageZoom) < 0.04;
    const isNearFitWidth = Math.abs(zoom - fitWidthZoom) < 0.04;

    const applyFit = useCallback(
      (mode: FitMode) => {
        setIsInteracting(false);
        setFitMode(mode);
        const effR = effRotRef.current;
        const nextZ = calcFitZoom(sheetSize.width, sheetSize.height, effR, mode);
        const nextPan = calcFitPan(sheetSize.width, sheetSize.height, effR, nextZ, mode);
        setZoom(nextZ);
        setPan(clampPan(nextPan, nextZ, sheetSize.width, sheetSize.height, effR));
      },
      [calcFitZoom, calcFitPan, clampPan, sheetSize.width, sheetSize.height]
    );

    const fitView = useCallback(() => {
      applyFit('page');
    }, [applyFit]);

    const cycleFitModeMobile = useCallback(() => {
      if (isNearFitWidth && Math.abs(fitWidthZoom - fitPageZoom) > 0.05) {
        applyFit('page');
      } else {
        applyFit('width');
      }
    }, [applyFit, fitPageZoom, fitWidthZoom, isNearFitWidth]);

    const reset100 = useCallback(() => {
      setIsInteracting(false);
      setZoom(1);
      setPan((prev) => clampPan(prev, 1));
    }, [clampPan]);

    const zoomBy = useCallback(
      (factor: number) => {
        setIsInteracting(false);
        const minZ = Math.min(0.15, calcFitZoom(sheetSize.width, sheetSize.height, effRotRef.current, 'page'));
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
      [calcFitZoom, clampPan, sheetSize.width, sheetSize.height]
    );

    const focusPoint = useCallback(
      (point: NormalizedPoint, minZoom?: number) => {
        setIsInteracting(false);
        const targetZoom = Math.max(zoomRef.current, minZoom ?? 1.25);
        const dx = (point.x - 0.5) * sheetSize.width;
        const dy = (point.y - 0.5) * sheetSize.height;
        const rad = (effRotRef.current * Math.PI) / 180;
        const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
        const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
        setZoom(targetZoom);
        setPan(clampPan({ x: -rx * targetZoom, y: -ry * targetZoom }, targetZoom));
      },
      [clampPan, sheetSize.width, sheetSize.height]
    );

    // Clamp draggable overlay widgets inside viewport bounds
    const clampWidgetPos = useCallback(
      (x: number, y: number, w: number, h: number) => {
        const margin = 8;
        const maxX = Math.max(margin, containerSize.width - w - margin);
        const maxY = Math.max(margin, containerSize.height - h - margin);
        return {
          x: Math.round(Math.max(margin, Math.min(maxX, x))),
          y: Math.round(Math.max(margin, Math.min(maxY, y))),
        };
      },
      [containerSize.width, containerSize.height]
    );

    // Re-clamp pan and dragged widgets whenever container resizes or user rotates sheet
    useEffect(() => {
      setPan((prev) => clampPan(prev, zoomRef.current));
      setMinimapPos((prev) => {
        if (!prev || !minimapElRef.current) return prev;
        return clampWidgetPos(
          prev.x,
          prev.y,
          minimapElRef.current.offsetWidth || 128,
          minimapElRef.current.offsetHeight || 128
        );
      });
      setZoomBarPos((prev) => {
        if (!prev || !zoomBarElRef.current) return prev;
        return clampWidgetPos(
          prev.x,
          prev.y,
          zoomBarElRef.current.offsetWidth || 210,
          zoomBarElRef.current.offsetHeight || 46
        );
      });
    }, [containerSize.width, containerSize.height, effectiveRotation, clampPan, clampWidgetPos]);

    // Refit smoothly when user taps manual Rotate
    const prevUserRotationRef = useRef(rotation);
    useEffect(() => {
      if (prevUserRotationRef.current === rotation) return;
      prevUserRotationRef.current = rotation;
      const effR = getEffectiveRotForSheet(sheetSize.width, sheetSize.height, rotation);
      const mode = fitModeRef.current;
      const nextZ = calcFitZoom(sheetSize.width, sheetSize.height, effR, mode);
      const nextPan = calcFitPan(sheetSize.width, sheetSize.height, effR, nextZ, mode);
      setZoom(nextZ);
      setPan(clampPan(nextPan, nextZ, sheetSize.width, sheetSize.height, effR));
    }, [rotation, sheetSize.width, sheetSize.height, getEffectiveRotForSheet, calcFitZoom, calcFitPan, clampPan]);

    const startWidgetDrag = (
      target: 'minimap' | 'zoombar',
      e: React.PointerEvent<HTMLElement>
    ) => {
      e.stopPropagation();
      e.preventDefault();
      const widgetEl = target === 'minimap' ? minimapElRef.current : zoomBarElRef.current;
      const containerEl = containerRef.current;
      if (!widgetEl || !containerEl) return;
      const wRect = widgetEl.getBoundingClientRect();
      const cRect = containerEl.getBoundingClientRect();
      widgetDragRef.current = {
        target,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: wRect.left - cRect.left,
        startY: wRect.top - cRect.top,
        width: wRect.width,
        height: wRect.height,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    };

    const moveWidgetDrag = (e: React.PointerEvent<HTMLElement>) => {
      const drag = widgetDragRef.current;
      if (!drag) return;
      e.stopPropagation();
      const next = clampWidgetPos(
        drag.startX + (e.clientX - drag.startClientX),
        drag.startY + (e.clientY - drag.startClientY),
        drag.width,
        drag.height
      );
      if (drag.target === 'minimap') setMinimapPos(next);
      else setZoomBarPos(next);
    };

    const endWidgetDrag = (e: React.PointerEvent<HTMLElement>) => {
      const drag = widgetDragRef.current;
      if (!drag) return;
      e.stopPropagation();
      const next = clampWidgetPos(
        drag.startX + (e.clientX - drag.startClientX),
        drag.startY + (e.clientY - drag.startClientY),
        drag.width,
        drag.height
      );
      if (drag.target === 'minimap') {
        setMinimapPos(next);
        savePos(MINIMAP_POS_KEY, next);
      } else {
        setZoomBarPos(next);
        savePos(ZOOMBAR_POS_KEY, next);
      }
      widgetDragRef.current = null;
    };

    useImperativeHandle(
      ref,
      () => ({
        getSourceElement: () => {
          if (!activeDoc) return null;
          return activeDoc.kind === 'pdf' ? pdfCanvasRef.current : imgRef.current;
        },
        getEffectiveRotation: () => effRotRef.current,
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
            const effR = getEffectiveRotForSheet(displayW, displayH, rotationRef.current);
            const mode = fitModeRef.current;
            const nextZ = calcFitZoom(displayW, displayH, effR, mode);
            const nextPan = calcFitPan(displayW, displayH, effR, nextZ, mode);
            setZoom(nextZ);
            setPan(clampPan(nextPan, nextZ, displayW, displayH, effR));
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
    }, [activeDoc, activePage, calcFitZoom, calcFitPan, clampPan, getEffectiveRotForSheet]);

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
        const effR = getEffectiveRotForSheet(w, h, rotationRef.current);
        const mode = fitModeRef.current;
        const nextZ = calcFitZoom(w, h, effR, mode);
        const nextPan = calcFitPan(w, h, effR, nextZ, mode);
        setZoom(nextZ);
        setPan(clampPan(nextPan, nextZ, w, h, effR));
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
      const minZ = Math.min(0.15, calcFitZoom(sheetSize.width, sheetSize.height, effRotRef.current, 'page'));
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
      const currentFit = calcFitZoom(sheetSize.width, sheetSize.height, effRotRef.current, 'page');
      const currentZoom = zoomRef.current;
      if (currentZoom > currentFit * 1.35) {
        applyFit('page');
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
        const minZ = Math.min(0.15, calcFitZoom(sheetSize.width, sheetSize.height, effRotRef.current, 'page'));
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

    // Minimap math (compact on mobile so it stays out of the way)
    const minimapSrc = activeDoc?.kind === 'pdf' ? pdfMinimapUrl : activeDoc?.url;
    const miniBoxSize = Math.round(Math.min(340, Math.max(140, containerSize.width * 0.3)));
    const miniScale = miniBoxSize / Math.max(rotatedW, rotatedH);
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
      setPan(clampPan({ x: targetPanX, y: targetPanY }, zoom));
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
        <div className="flex-1 drafting-surface flex items-center justify-center p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <div className="w-full max-w-[22.5rem] rounded-3xl bg-white/95 dark:bg-[#131924]/95 border border-slate-200/90 dark:border-slate-800 shadow-[0_12px_36px_rgba(15,23,42,0.06)] dark:shadow-[0_12px_36px_rgba(0,0,0,0.45)] px-6 py-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/70 flex items-center justify-center mx-auto mb-5">
              <FileUp className="w-8 h-8 text-blue-700 dark:text-blue-400" />
            </div>
            <h3 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Buka Wiring Diagram atau Manual
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              {cloudFileCount > 0
                ? `Tersedia ${cloudFileCount} file di Cloud yang siap dibuka, atau pilih file PDF/foto baru dari perangkat Anda.`
                : 'Pilih file PDF atau foto skema mesin dari perangkat Anda untuk mulai membaca, zoom, dan memberi anotasi.'}
            </p>
            {cloudFileCount > 0 && onOpenFileList && (
              <button
                type="button"
                onClick={onOpenFileList}
                className="mt-6 w-full h-12 inline-flex items-center justify-center gap-2.5 px-6 rounded-xl bg-blue-700 hover:bg-blue-800 active:bg-blue-900 text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
              >
                <Cloud className="w-5 h-5" />
                <span>Lihat File di Cloud ({cloudFileCount})</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenFile}
              className={`${
                cloudFileCount > 0 && onOpenFileList
                  ? 'mt-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100'
                  : 'mt-6 bg-blue-700 hover:bg-blue-800 active:bg-blue-900 text-white'
              } w-full h-12 inline-flex items-center justify-center gap-2.5 px-6 rounded-xl text-sm font-semibold shadow-sm transition-colors cursor-pointer`}
            >
              <FileUp className="w-5 h-5" />
              Open File
            </button>
            <p className="mt-4 text-xs font-medium text-slate-400 dark:text-slate-500">
              PDF multi-halaman &middot; JPG &middot; PNG &middot; WEBP
            </p>
            <p className="mt-1 text-xs text-slate-400/90 dark:text-slate-500/90">
              File terakhir otomatis tersimpan di HP Anda.
            </p>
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
            className="absolute top-3 left-3 w-[290px] max-w-[calc(100%-24px)] bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-3.5 z-20"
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
                {canEditExisting ? (
                  <input
                    type="text"
                    value={selectedAnn.title}
                    onChange={(e) => onUpdateAnnotation(selectedAnn.id, { title: e.target.value })}
                    aria-label="Judul anotasi"
                    className="w-full mt-1 text-[13.5px] font-semibold text-slate-900 dark:text-slate-50 bg-transparent border-b border-transparent focus:border-blue-500 focus:outline-none"
                  />
                ) : (
                  <p className="w-full mt-1 text-[13.5px] font-semibold text-slate-900 dark:text-slate-50">
                    {selectedAnn.title || 'Catatan tanpa judul'}
                  </p>
                )}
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

            {canEditExisting ? (
              <>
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
                  {canDeleteExisting ? (
                    <button
                      type="button"
                      onClick={() => onDeleteAnnotation(selectedAnn.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      Hapus
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectAnnotation(null)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Selesai
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="mt-2 space-y-1.5">
                {selectedAnn.note && (
                  <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {selectedAnn.note}
                  </p>
                )}
                <p className="text-[10.5px] text-slate-400 dark:text-slate-500 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                  {selectedAnn.createdBy ? `Ditambahkan oleh @${selectedAnn.createdBy} · ` : ''}
                  Mode baca
                </p>
              </div>
            )}
          </div>
        )}

        {/* Active tool subtle helper text */}
        {activeTool !== 'select' && (
          <div
            data-ui-overlay="true"
            className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-slate-900/85 text-white text-xs font-medium pointer-events-none whitespace-nowrap max-w-[calc(100%-24px)] truncate z-10"
          >
            {activeTool === 'pin' && 'Ketuk diagram untuk menaruh pin'}
            {activeTool === 'rect' && 'Seret untuk membuat kotak sorotan'}
            {activeTool === 'arrow' && 'Seret dari titik ke komponen tujuan'}
            {activeTool === 'line' && 'Seret untuk menggambar garis bantu'}
            {activeTool === 'pen' && 'Seret bebas untuk mencoret diagram'}
          </div>
        )}

        {/* Edge Reopen Tabs when Sidebars are Closed */}
        {!showLeftSidebar && (
          <button
            type="button"
            data-ui-overlay="true"
            onClick={onToggleLeftSidebar}
            title="Buka panel file & daftar isi"
            aria-label="Buka panel file"
            className="absolute left-[env(safe-area-inset-left)] top-1/2 -translate-y-1/2 z-20 flex items-center justify-center w-9 h-16 rounded-r-xl bg-white/95 dark:bg-[#131924]/95 border border-l-0 border-slate-200 dark:border-slate-700 text-slate-600 hover:text-blue-700 dark:text-slate-300 dark:hover:text-blue-400 shadow-md active:scale-95 transition-all cursor-pointer"
          >
            <PanelLeftOpen className="w-5 h-5" strokeWidth={2.2} />
          </button>
        )}
        {!showRightPanel && (
          <button
            type="button"
            data-ui-overlay="true"
            onClick={onToggleRightPanel}
            title="Buka panel anotasi"
            aria-label="Buka panel anotasi"
            className="absolute right-[env(safe-area-inset-right)] top-1/2 -translate-y-1/2 z-20 flex items-center justify-center w-9 h-16 rounded-l-xl bg-white/95 dark:bg-[#131924]/95 border border-r-0 border-slate-200 dark:border-slate-700 text-slate-600 hover:text-blue-700 dark:text-slate-300 dark:hover:text-blue-400 shadow-md active:scale-95 transition-all cursor-pointer"
          >
            <PanelRightOpen className="w-5 h-5" strokeWidth={2.2} />
          </button>
        )}

        {/* Draggable Mobile-Friendly Floating Zoom & Portrait Bar */}
        <div
          ref={zoomBarElRef}
          data-ui-overlay="true"
          style={
            zoomBarPos
              ? { left: zoomBarPos.x, top: zoomBarPos.y }
              : undefined
          }
          className={`absolute z-20 flex items-center gap-0.5 pl-1 pr-1.5 py-1.5 rounded-2xl bg-white/96 dark:bg-[#131924]/96 border border-slate-200 dark:border-slate-700 shadow-xl backdrop-blur-xs ${
            zoomBarPos ? '' : 'bottom-[calc(4.9rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2'
          }`}
        >
          <div
            onPointerDown={(e) => startWidgetDrag('zoombar', e)}
            onPointerMove={moveWidgetDrag}
            onPointerUp={endWidgetDrag}
            onPointerCancel={endWidgetDrag}
            title="Geser bar zoom"
            aria-label="Geser posisi bar zoom"
            className="w-7 h-11 min-[400px]:w-8 min-[400px]:h-12 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 cursor-grab active:cursor-grabbing touch-none"
          >
            <GripVertical className="w-5 h-5" />
          </div>
          <button
            type="button"
            onClick={() => zoomBy(1 / 1.35)}
            aria-label="Perkecil"
            className="w-11 h-11 min-[400px]:w-12 min-[400px]:h-12 rounded-xl flex items-center justify-center text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors cursor-pointer"
          >
            <ZoomOut className="w-6 h-6" strokeWidth={2.2} />
          </button>
          <button
            type="button"
            onClick={cycleFitModeMobile}
            title={isNearFitWidth ? 'Ubah ke pas seluruh halaman' : 'Ubah ke pas lebar layar'}
            className={`min-w-[4.25rem] h-11 min-[400px]:h-12 px-2.5 rounded-xl text-sm font-bold tabular-nums whitespace-nowrap transition-colors cursor-pointer ${
              isNearFitWidth || isNearFitPage
                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                : 'text-slate-900 dark:text-slate-50 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700'
            }`}
          >
            {isNearFitWidth
              ? 'Lebar'
              : isNearFitPage
                ? 'Pas'
                : `${Math.round(zoom * 100)}%`}
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1.35)}
            aria-label="Perbesar"
            className="w-11 h-11 min-[400px]:w-12 min-[400px]:h-12 rounded-xl flex items-center justify-center text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors cursor-pointer"
          >
            <ZoomIn className="w-6 h-6" strokeWidth={2.2} />
          </button>
          <div className="w-px h-7 bg-slate-200 dark:bg-slate-700 mx-0.5" />
          <button
            type="button"
            onClick={onRotate}
            title={isAutoRotatedForPortrait ? 'Diputar otomatis untuk potrait · ketuk untuk putar 90°' : 'Putar 90°'}
            aria-label="Putar halaman 90 derajat"
            className={`w-11 h-11 min-[400px]:w-12 min-[400px]:h-12 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              isAutoRotatedForPortrait
                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700'
            }`}
          >
            <RotateCw className="w-5 h-5" strokeWidth={2.2} />
          </button>
        </div>

        {/* Bottom-center Navigation Capsule (File Prev/Next + PDF Pages) */}
        <div
          data-ui-overlay="true"
          className="absolute bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 flex items-center gap-0.5 px-1.5 py-1.5 rounded-2xl bg-white/96 dark:bg-[#131924]/96 border border-slate-200 dark:border-slate-700 shadow-lg backdrop-blur-xs text-sm text-slate-800 dark:text-slate-100 z-20"
        >
          <button
            type="button"
            onClick={onPrevFile}
            disabled={!hasPrevFile}
            title="File sebelumnya ([)"
            aria-label="File sebelumnya"
            className="w-10 h-11 min-[400px]:w-11 min-[400px]:h-11 rounded-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6" strokeWidth={2.25} />
          </button>

          {activeDoc.kind === 'pdf' && activeDoc.pageCount > 1 && (
            <>
              <div className="w-px h-7 bg-slate-200 dark:bg-slate-700 mx-0.5" />
              <button
                type="button"
                onClick={() => onPageChange(Math.max(1, activePage - 1))}
                disabled={activePage <= 1}
                aria-label="Halaman sebelumnya"
                className="w-10 h-11 min-[400px]:w-11 min-[400px]:h-11 rounded-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 disabled:opacity-30 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-6 h-6" strokeWidth={2.25} />
              </button>
              <form onSubmit={submitPageJump} className="flex items-center gap-1.5 px-1">
                <input
                  type="text"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={submitPageJump}
                  aria-label="Nomor halaman"
                  className="w-12 h-9 text-center font-mono text-sm font-semibold tabular-nums rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
                />
                <span className="font-mono text-sm font-medium text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                  / {activeDoc.pageCount}
                </span>
              </form>
              <button
                type="button"
                onClick={() => onPageChange(Math.min(activeDoc.pageCount, activePage + 1))}
                disabled={activePage >= activeDoc.pageCount}
                aria-label="Halaman berikutnya"
                className="w-10 h-11 min-[400px]:w-11 min-[400px]:h-11 rounded-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 disabled:opacity-30 transition-colors cursor-pointer"
              >
                <ChevronRight className="w-6 h-6" strokeWidth={2.25} />
              </button>
            </>
          )}

          <div className="w-px h-7 bg-slate-200 dark:bg-slate-700 mx-0.5" />
          <button
            type="button"
            onClick={onNextFile}
            disabled={!hasNextFile}
            title="File berikutnya (])"
            aria-label="File berikutnya"
            className="w-10 h-11 min-[400px]:w-11 min-[400px]:h-11 rounded-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronRight className="w-6 h-6" strokeWidth={2.25} />
          </button>
        </div>

        {/* Draggable & Closeable Mini View (Minimap) */}
        {showMinimap && minimapSrc && (
          <div
            ref={minimapElRef}
            data-ui-overlay="true"
            style={
              minimapPos
                ? { left: minimapPos.x, top: minimapPos.y }
                : undefined
            }
            className={`absolute p-1.5 rounded-2xl bg-white/95 dark:bg-[#131924]/95 border border-slate-200 dark:border-slate-700 shadow-xl z-20 ${
              minimapPos ? '' : 'top-3 right-[calc(0.75rem+env(safe-area-inset-right))]'
            }`}
          >
            {/* Drag handle header */}
            <div className="flex items-center justify-between gap-1.5 px-1 pb-1.5">
              <div
                onPointerDown={(e) => startWidgetDrag('minimap', e)}
                onPointerMove={moveWidgetDrag}
                onPointerUp={endWidgetDrag}
                onPointerCancel={endWidgetDrag}
                title="Geser posisi mini view"
                aria-label="Geser posisi mini view"
                className="flex-1 flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-grab active:cursor-grabbing touch-none select-none py-0.5"
              >
                <GripHorizontal className="w-4 h-4 shrink-0" />
                <span className="truncate">Mini View</span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseMinimap();
                }}
                title="Tutup mini view"
                aria-label="Tutup mini view"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              onClick={handleMinimapClick}
              title="Ketuk untuk lompat ke area ini"
              className="relative overflow-hidden rounded bg-slate-100 dark:bg-slate-900 cursor-pointer"
              style={{ width: miniW, height: miniH }}
            >
              <img
                src={minimapSrc}
                alt="Peta mini dokumen"
                referrerPolicy="no-referrer"
                draggable={false}
                className="absolute left-1/2 top-1/2 max-w-none pointer-events-none"
                style={{
                  width: sheetSize.width * miniScale,
                  height: sheetSize.height * miniScale,
                  transform: `translate(-50%, -50%) rotate(${rotNorm}deg)`,
                }}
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
