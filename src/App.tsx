import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, ArrowUpCircle, X } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { FolderSidebar } from './components/FolderSidebar';
import { CanvasToolbar } from './components/CanvasToolbar';
import { DocumentViewport, DocumentViewportHandle } from './components/DocumentViewport';
import { InspectorPanel } from './components/InspectorPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AutoAnnotateModal } from './components/AutoAnnotateModal';
import { useAppUpdate } from './hooks/useAppUpdate';
import {
  SAMPLE_ANNOTATIONS,
  SAMPLE_FILES,
  SAMPLE_FOLDER_NAME,
} from './data/sampleFiles';
import {
  Annotation,
  AnnotationCategory,
  AnnotationTool,
  DocFile,
  getAnnotationFocusPoint,
} from './types/doc';
import { evictPdfDocument, getPdfMetadata } from './utils/pdfHelper';
import { exportAnnotatedPng } from './utils/exportPng';

const STORAGE_KEY_ANNOTATIONS = 'skemamesin_annotations_v2';
const STORAGE_KEY_THEME = 'skemamesin_theme_v1';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;
const PDF_EXT_RE = /\.pdf$/i;

function isSupportedFile(file: File): boolean {
  return (
    file.type === 'application/pdf' ||
    file.type.startsWith('image/') ||
    PDF_EXT_RE.test(file.name) ||
    IMAGE_EXT_RE.test(file.name)
  );
}

function getKind(file: File): 'pdf' | 'image' {
  return file.type === 'application/pdf' || PDF_EXT_RE.test(file.name) ? 'pdf' : 'image';
}

function makeDocId(relativePath: string, sizeBytes: number): string {
  return `local:${relativePath}:${sizeBytes}`;
}

function loadInitialAnnotations(): Annotation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ANNOTATIONS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore corrupted storage
  }
  return SAMPLE_ANNOTATIONS;
}

export default function App() {
  const [folderName, setFolderName] = useState(SAMPLE_FOLDER_NAME);
  const [files, setFiles] = useState<DocFile[]>(SAMPLE_FILES);
  const [isSampleFolder, setIsSampleFolder] = useState(true);
  const [activeDocId, setActiveDocId] = useState<string | null>(SAMPLE_FILES[0]?.id ?? null);
  const [activePage, setActivePage] = useState(146);

  const [annotations, setAnnotations] = useState<Annotation[]>(loadInitialAnnotations);
  const [historyPast, setHistoryPast] = useState<Annotation[][]>([]);
  const [historyFuture, setHistoryFuture] = useState<Annotation[][]>([]);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);

  const [activeTool, setActiveTool] = useState<AnnotationTool>('select');
  const [activeCategory, setActiveCategory] = useState<AnnotationCategory>('info');
  const [zoom, setZoom] = useState(0.75);
  const [rotation, setRotation] = useState(0);
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [showMinimap, setShowMinimap] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [showLeftSidebar, setShowLeftSidebar] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [showRightPanel, setShowRightPanel] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_THEME) === 'dark';
    } catch {
      return false;
    }
  });
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [showAutoAnnotate, setShowAutoAnnotate] = useState(false);
  const [dismissUpdateBanner, setDismissUpdateBanner] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const appUpdate = useAppUpdate();

  useEffect(() => {
    if (appUpdate.status === 'update-available') {
      setDismissUpdateBanner(false);
    }
  }, [appUpdate.status, appUpdate.remoteInfo?.buildId]);

  const updateStatusLabel = (() => {
    switch (appUpdate.status) {
      case 'update-available':
        return appUpdate.remoteInfo
          ? `Update v${appUpdate.remoteInfo.version} tersedia`
          : 'Update tersedia';
      case 'up-to-date':
        return 'Versi terbaru';
      case 'checking':
        return 'Memeriksa update...';
      case 'updating':
        return 'Memperbarui...';
      case 'offline':
        return 'Mode offline';
      case 'error':
        return 'Gagal memeriksa';
      default:
        return 'Siap diperiksa';
    }
  })();

  const viewportRef = useRef<DocumentViewportHandle>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const createdUrlsRef = useRef<string[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const dragCounterRef = useRef(0);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  // Sync dark mode class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem(STORAGE_KEY_THEME, isDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  // Persist annotations to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ANNOTATIONS, JSON.stringify(annotations));
    } catch {
      // ignore quota errors
    }
  }, [annotations]);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      createdUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const activeDoc = useMemo(
    () => files.find((f) => f.id === activeDocId) ?? null,
    [files, activeDocId]
  );

  const activeIndex = useMemo(
    () => files.findIndex((f) => f.id === activeDocId),
    [files, activeDocId]
  );

  const docAnnotations = useMemo(
    () => (activeDoc ? annotations.filter((a) => a.docId === activeDoc.id) : []),
    [annotations, activeDoc]
  );

  const pageAnnotations = useMemo(
    () => docAnnotations.filter((a) => a.page === activePage),
    [docAnnotations, activePage]
  );

  const annotationCountByDoc = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const a of annotations) {
      counts[a.docId] = (counts[a.docId] ?? 0) + 1;
    }
    return counts;
  }, [annotations]);

  const annotationCountByPage = useMemo(() => {
    const counts: Record<number, number> = {};
    if (!activeDoc) return counts;
    for (const a of annotations) {
      if (a.docId === activeDoc.id) {
        counts[a.page] = (counts[a.page] ?? 0) + 1;
      }
    }
    return counts;
  }, [annotations, activeDoc]);

  // Load PDF metadata (page count + thumbnail + native bookmarks) asynchronously
  const hydratePdfMetadata = useCallback((docs: DocFile[]) => {
    docs.forEach((doc) => {
      if (doc.kind !== 'pdf') return;
      getPdfMetadata(doc.id, doc.url)
        .then((meta) => {
          setFiles((prev) =>
            prev.map((item) =>
              item.id === doc.id
                ? {
                    ...item,
                    pageCount: meta.pageCount,
                    width: meta.width,
                    height: meta.height,
                    thumbnailUrl: meta.thumbnailUrl,
                    bookmarks:
                      item.bookmarks && item.bookmarks.length > 0
                        ? item.bookmarks
                        : meta.bookmarks,
                  }
                : item
            )
          );
        })
        .catch(() => {
          // handled gracefully in viewport when opened
        });
    });
  }, []);

  // Hydrate initial cover thumbnail for the embedded DryStar 2000 PDF
  useEffect(() => {
    hydratePdfMetadata(SAMPLE_FILES);
  }, [hydratePdfMetadata]);

  // Process a batch of local files (either replacing folder or appending files)
  const ingestFiles = useCallback(
    (rawEntries: { file: File; relativePath: string }[], replaceFolder: boolean, explicitFolderName?: string) => {
      const supported = rawEntries
        .filter((e) => isSupportedFile(e.file))
        .sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'id'));

      if (supported.length === 0) {
        showToast('Tidak ditemukan file PDF atau foto yang didukung.');
        return;
      }

      if (replaceFolder) {
        // Revoke previous object URLs and clear cached PDF proxies
        createdUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
        createdUrlsRef.current = [];
        files.forEach((f) => {
          if (f.kind === 'pdf') evictPdfDocument(f.id);
        });
      }

      // Infer top-level folder name from webkitRelativePath if replacing
      let nextFolderName = explicitFolderName || folderName;
      if (replaceFolder) {
        const firstPath = supported[0].relativePath;
        const slashIdx = firstPath.indexOf('/');
        nextFolderName = explicitFolderName || (slashIdx > 0 ? firstPath.slice(0, slashIdx) : 'Folder Lokal');
      }

      const newDocs: DocFile[] = supported.map(({ file, relativePath }) => {
        const url = URL.createObjectURL(file);
        createdUrlsRef.current.push(url);

        const parts = relativePath.split('/').filter(Boolean);
        // Drop root folder name when folder picker gives "Root/Sub/file.pdf"
        const innerParts = parts.length > 1 && replaceFolder ? parts.slice(1) : parts;
        const subfolder = innerParts.length > 1 ? innerParts.slice(0, -1).join(' / ') : '';

        return {
          id: makeDocId(relativePath, file.size),
          name: file.name,
          relativePath,
          subfolder,
          kind: getKind(file),
          mimeType: file.type || (PDF_EXT_RE.test(file.name) ? 'application/pdf' : 'image/jpeg'),
          sizeBytes: file.size,
          url,
          pageCount: 1,
          file,
        };
      });

      if (replaceFolder || isSampleFolder) {
        setFolderName(replaceFolder ? nextFolderName : 'File Pilihan');
        setFiles(newDocs);
        setIsSampleFolder(false);
        setActiveDocId(newDocs[0].id);
        setActivePage(1);
        setRotation(0);
        setSelectedAnnotationId(null);
      } else {
        // Append deduplicated by id
        setFiles((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const unique = newDocs.filter((d) => !existingIds.has(d.id));
          return [...prev, ...unique];
        });
        setActiveDocId(newDocs[0].id);
        setActivePage(1);
        setRotation(0);
        setSelectedAnnotationId(null);
      }

      hydratePdfMetadata(newDocs);
      showToast(
        `${newDocs.length} file dimuat${replaceFolder ? ` dari "${nextFolderName}"` : ''}`
      );
    },
    [files, folderName, isSampleFolder, hydratePdfMetadata, showToast]
  );

  const handleFolderInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length > 0) {
      const entries = fileList.map((file) => ({
        file,
        relativePath: file.webkitRelativePath || file.name,
      }));
      ingestFiles(entries, true);
    }
    e.target.value = '';
  };

  const handleFilesInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length > 0) {
      const entries = fileList.map((file) => ({
        file,
        relativePath: file.name,
      }));
      ingestFiles(entries, false);
    }
    e.target.value = '';
  };

  // Recursive Drag & Drop handler (supports dropping entire folder!)
  const readEntryRecursively = async (
    entry: FileSystemEntry,
    prefix = ''
  ): Promise<{ file: File; relativePath: string }[]> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      return new Promise((resolve) => {
        fileEntry.file(
          (file) => resolve([{ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name }]),
          () => resolve([])
        );
      });
    }
    if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const allEntries: FileSystemEntry[] = [];
      const readBatch = (): Promise<FileSystemEntry[]> =>
        new Promise((resolve) => {
          reader.readEntries(
            (batch) => resolve(batch),
            () => resolve([])
          );
        });
      let batch = await readBatch();
      while (batch.length > 0) {
        allEntries.push(...batch);
        batch = await readBatch();
      }
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      const nested = await Promise.all(allEntries.map((child) => readEntryRecursively(child, nextPrefix)));
      return nested.flat();
    }
    return [];
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingOver(false);

    const items = Array.from(e.dataTransfer.items ?? []);
    let hasDirectory = false;
    const collected: { file: File; relativePath: string }[] = [];

    if (items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
      const entries = items
        .map((item) => item.webkitGetAsEntry())
        .filter((ent): ent is FileSystemEntry => ent !== null);

      hasDirectory = entries.some((ent) => ent.isDirectory);
      const results = await Promise.all(entries.map((ent) => readEntryRecursively(ent)));
      collected.push(...results.flat());
    } else {
      const droppedFiles = Array.from(e.dataTransfer.files ?? []);
      collected.push(...droppedFiles.map((file) => ({ file, relativePath: file.name })));
    }

    if (collected.length > 0) {
      ingestFiles(collected, hasDirectory);
    }
  };

  const handleResetSample = () => {
    createdUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    createdUrlsRef.current = [];
    files.forEach((f) => {
      if (f.kind === 'pdf') evictPdfDocument(f.id);
    });
    setFolderName(SAMPLE_FOLDER_NAME);
    setFiles(SAMPLE_FILES);
    setIsSampleFolder(true);
    setActiveDocId(SAMPLE_FILES[0].id);
    setActivePage(146);
    setRotation(0);
    setSelectedAnnotationId(null);
    hydratePdfMetadata(SAMPLE_FILES);
    showToast('Kembali ke manual DryStar 2000');
  };

  // Mutation helper with Undo/Redo
  const commitAnnotations = useCallback(
    (updater: (prev: Annotation[]) => Annotation[]) => {
      setAnnotations((prev) => {
        const next = updater(prev);
        setHistoryPast((past) => [...past.slice(-29), prev]);
        setHistoryFuture([]);
        return next;
      });
    },
    []
  );

  const handleCreateAnnotation = useCallback(
    (input: Omit<Annotation, 'id' | 'createdAt' | 'updatedAt'>) => {
      const ts = Date.now();
      const newAnn: Annotation = {
        ...input,
        id: `ann-${ts}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: ts,
        updatedAt: ts,
      };
      commitAnnotations((prev) => [...prev, newAnn]);
      setSelectedAnnotationId(newAnn.id);
      setShowAnnotations(true);
      if (input.shape === 'pin') {
        setActiveTool('select');
      }
    },
    [commitAnnotations]
  );

  const handleApplyAutoAnnotations = useCallback(
    (
      items: Omit<Annotation, 'id' | 'createdAt' | 'updatedAt'>[],
      firstMatch?: { page: number; x: number; y: number }
    ) => {
      if (items.length === 0) return;
      const baseTs = Date.now();
      const created: Annotation[] = items.map((item, idx) => ({
        ...item,
        id: `auto-${baseTs}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: baseTs + idx,
        updatedAt: baseTs + idx,
      }));
      commitAnnotations((prev) => [...prev, ...created]);
      setShowAnnotations(true);
      setSelectedAnnotationId(created[0].id);
      setActiveTool('select');
      if (firstMatch) {
        const switchingPage = firstMatch.page !== activePage;
        if (switchingPage) {
          setActivePage(firstMatch.page);
          window.setTimeout(() => {
            viewportRef.current?.focusPoint({ x: firstMatch.x, y: firstMatch.y }, 1.1);
          }, 320);
        } else {
          requestAnimationFrame(() => {
            viewportRef.current?.focusPoint({ x: firstMatch.x, y: firstMatch.y }, 1.1);
          });
        }
      }
      showToast(`${created.length} anotasi otomatis ditambahkan`);
    },
    [activePage, commitAnnotations, showToast]
  );

  const handleUpdateAnnotation = useCallback(
    (id: string, patch: Partial<Annotation>) => {
      setAnnotations((prev) =>
        prev.map((a) => (a.id === id ? { ...a, ...patch, updatedAt: Date.now() } : a))
      );
    },
    []
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      commitAnnotations((prev) => prev.filter((a) => a.id !== id));
      setSelectedAnnotationId((curr) => (curr === id ? null : curr));
    },
    [commitAnnotations]
  );

  const handleClearPageAnnotations = useCallback(() => {
    if (!activeDoc) return;
    commitAnnotations((prev) =>
      prev.filter((a) => !(a.docId === activeDoc.id && a.page === activePage))
    );
    setSelectedAnnotationId(null);
    showToast('Semua anotasi di halaman ini dihapus');
  }, [activeDoc, activePage, commitAnnotations, showToast]);

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((future) => [annotations, ...future.slice(0, 29)]);
      setAnnotations(previous);
      return past.slice(0, -1);
    });
  }, [annotations]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setHistoryPast((past) => [...past.slice(-29), annotations]);
      setAnnotations(next);
      return future.slice(1);
    });
  }, [annotations]);

  const handleSelectDoc = useCallback((docId: string) => {
    setActiveDocId(docId);
    setActivePage(1);
    setRotation(0);
    setSelectedAnnotationId(null);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setShowLeftSidebar(false);
    }
  }, []);

  const handleSelectAnnotationFromList = useCallback((ann: Annotation, jumpTo: boolean) => {
    setSelectedAnnotationId(ann.id);
    const switchingPage = ann.page !== activePage;
    if (switchingPage) {
      setActivePage(ann.page);
    }
    setShowAnnotations(true);
    if (jumpTo && typeof window !== 'undefined' && window.innerWidth < 1024) {
      setShowRightPanel(false);
    }
    if (jumpTo) {
      const pt = getAnnotationFocusPoint(ann);
      if (switchingPage) {
        window.setTimeout(() => {
          viewportRef.current?.focusPoint(pt, 1.05);
        }, 280);
      } else {
        requestAnimationFrame(() => {
          viewportRef.current?.focusPoint(pt, 1.15);
        });
      }
    }
  }, [activePage]);

  const handleExportPng = useCallback(async () => {
    const sourceEl = viewportRef.current?.getSourceElement();
    if (!activeDoc || !sourceEl) {
      showToast('Dokumen belum siap diekspor');
      return;
    }
    try {
      await exportAnnotatedPng({
        sourceEl,
        filename: activeDoc.name,
        page: activePage,
        rotation: viewportRef.current?.getEffectiveRotation() ?? rotation,
        annotations: pageAnnotations,
        showAnnotations,
      });
      showToast('Gambar PNG beranotasi berhasil diunduh');
    } catch {
      showToast('Gagal mengekspor gambar PNG');
    }
  }, [activeDoc, activePage, rotation, pageAnnotations, showAnnotations, showToast]);

  const handleExportJson = useCallback(() => {
    const payload = {
      app: 'SkemaMesin',
      exportedAt: new Date().toISOString(),
      folderName,
      annotations,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `anotasi_${folderName.replace(/[^a-zA-Z0-9_-]+/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`${annotations.length} anotasi diekspor ke JSON`);
  }, [folderName, annotations, showToast]);

  const handleImportJson = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : parsed?.annotations;
        if (!Array.isArray(list)) {
          showToast('Format file JSON tidak valid');
          return;
        }
        commitAnnotations((prev) => {
          const map = new Map<string, Annotation>();
          for (const a of prev) map.set(a.id, a);
          for (const a of list) {
            if (a && typeof a.id === 'string' && typeof a.docId === 'string') {
              map.set(a.id, a);
            }
          }
          return Array.from(map.values());
        });
        showToast(`${list.length} anotasi berhasil diimpor`);
      } catch {
        showToast('Gagal membaca file JSON');
      }
    },
    [commitAnnotations, showToast]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.code === 'Space' && !isTyping) {
        e.preventDefault();
        setIsSpacePressed(true);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !isTyping) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y' && !isTyping) {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (isTyping) return;

      const k = e.key.toLowerCase();
      if (k === 'v') setActiveTool('select');
      else if (k === 'p') setActiveTool('pin');
      else if (k === 'r') setActiveTool('rect');
      else if (k === 'a') setActiveTool('arrow');
      else if (k === 'l') setActiveTool('line');
      else if (k === 'd') setActiveTool('pen');
      else if (k === '=' || k === '+') viewportRef.current?.zoomBy(1.18);
      else if (k === '-') viewportRef.current?.zoomBy(1 / 1.18);
      else if (k === '0') viewportRef.current?.fitView();
      else if (k === '[' && activeIndex > 0) handleSelectDoc(files[activeIndex - 1].id);
      else if (k === ']' && activeIndex >= 0 && activeIndex < files.length - 1)
        handleSelectDoc(files[activeIndex + 1].id);
      else if (e.key === 'Escape') {
        setSelectedAnnotationId(null);
        setActiveTool('select');
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnotationId) {
        handleDeleteAnnotation(selectedAnnotationId);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setIsSpacePressed(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    activeIndex,
    files,
    handleDeleteAnnotation,
    handleRedo,
    handleSelectDoc,
    handleUndo,
    selectedAnnotationId,
  ]);

  const isFocusMode = !showLeftSidebar && !showRightPanel;

  const handleToggleFocusMode = () => {
    if (isFocusMode) {
      setShowLeftSidebar(true);
      setShowRightPanel(true);
    } else {
      setShowLeftSidebar(false);
      setShowRightPanel(false);
    }
  };

  return (
    <div
      className="h-dvh w-screen flex flex-col overflow-hidden bg-[#F4F5F7] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
      onDragEnter={(e) => {
        e.preventDefault();
        dragCounterRef.current += 1;
        setIsDraggingOver(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        e.preventDefault();
        dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
        if (dragCounterRef.current === 0) setIsDraggingOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden native folder & file pickers */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        onChange={handleFolderInputChange}
        className="hidden"
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf,image/*"
        onChange={handleFilesInputChange}
        className="hidden"
      />

      <TopBar
        folderName={folderName}
        activeDoc={activeDoc}
        activePage={activePage}
        showLeftSidebar={showLeftSidebar}
        showRightPanel={showRightPanel}
        isDark={isDark}
        appUpdate={{
          currentVersion: appUpdate.currentVersion,
          currentBuildId: appUpdate.currentBuildId,
          currentBuiltAt: appUpdate.currentBuiltAt,
          remoteInfo: appUpdate.remoteInfo,
          status: appUpdate.status,
          statusNote: appUpdate.statusNote,
          lastCheckedAt: appUpdate.lastCheckedAt,
          onCheckUpdate: appUpdate.checkForUpdate,
          onApplyUpdate: appUpdate.applyUpdate,
          onForceResetCache: appUpdate.forceClearCacheAndReload,
        }}
        onToggleLeftSidebar={() => setShowLeftSidebar((v) => !v)}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        onToggleDark={() => setIsDark((v) => !v)}
        onOpenFolder={() => folderInputRef.current?.click()}
        onOpenFiles={() => filesInputRef.current?.click()}
      />

      {/* Main workspace split with smooth collapsible side panels / mobile slide-out drawers */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {/* Mobile backdrop when either drawer is open */}
        {(showLeftSidebar || showRightPanel) && (
          <div
            onClick={() => {
              setShowLeftSidebar(false);
              setShowRightPanel(false);
            }}
            aria-hidden="true"
            className="lg:hidden absolute inset-0 z-30 bg-slate-950/35 backdrop-blur-[1px] transition-opacity"
          />
        )}

        {/* Left File & TOC Drawer (slide-out overlay on <lg, smooth side collapse on lg+) */}
        <div
          className={`absolute inset-y-0 left-0 z-40 lg:static lg:z-auto h-full transition-all duration-200 ease-out ${
            showLeftSidebar
              ? 'translate-x-0 lg:w-[278px] lg:opacity-100'
              : '-translate-x-full lg:translate-x-0 lg:w-0 lg:opacity-0 lg:pointer-events-none'
          } overflow-hidden shrink-0`}
          aria-hidden={!showLeftSidebar}
        >
          <FolderSidebar
            folderName={folderName}
            files={files}
            activeDoc={activeDoc}
            activePage={activePage}
            annotationCountByDoc={annotationCountByDoc}
            annotationCountByPage={annotationCountByPage}
            isSampleFolder={isSampleFolder}
            onSelectDoc={handleSelectDoc}
            onJumpToPage={(page) => {
              setActivePage(page);
              setSelectedAnnotationId(null);
              if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                setShowLeftSidebar(false);
              }
            }}
            onOpenFolder={() => folderInputRef.current?.click()}
            onResetSample={handleResetSample}
            onClose={() => setShowLeftSidebar(false)}
          />
        </div>

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <CanvasToolbar
            activeTool={activeTool}
            activeCategory={activeCategory}
            zoom={zoom}
            showAnnotations={showAnnotations}
            showMinimap={showMinimap}
            isFocusMode={isFocusMode}
            canUndo={historyPast.length > 0}
            canRedo={historyFuture.length > 0}
            onSelectTool={setActiveTool}
            onSelectCategory={setActiveCategory}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onToggleAnnotations={() => setShowAnnotations((v) => !v)}
            onZoomIn={() => viewportRef.current?.zoomBy(1.18)}
            onZoomOut={() => viewportRef.current?.zoomBy(1 / 1.18)}
            onFitView={() => viewportRef.current?.fitView()}
            onReset100={() => viewportRef.current?.reset100()}
            onRotate={() => setRotation((r) => (r + 90) % 360)}
            onToggleMinimap={() => setShowMinimap((v) => !v)}
            onToggleFocusMode={handleToggleFocusMode}
            onExportPng={handleExportPng}
            onOpenAutoAnnotate={() => setShowAutoAnnotate(true)}
          />

          <DocumentViewport
            ref={viewportRef}
            activeDoc={activeDoc}
            activePage={activePage}
            pageAnnotations={pageAnnotations}
            selectedAnnotationId={selectedAnnotationId}
            activeTool={activeTool}
            activeCategory={activeCategory}
            rotation={rotation}
            showAnnotations={showAnnotations}
            showMinimap={showMinimap}
            showLeftSidebar={showLeftSidebar}
            showRightPanel={showRightPanel}
            isSpacePressed={isSpacePressed}
            hasPrevFile={activeIndex > 0}
            hasNextFile={activeIndex >= 0 && activeIndex < files.length - 1}
            onZoomChange={setZoom}
            onPageChange={(p) => {
              setActivePage(p);
              setSelectedAnnotationId(null);
            }}
            onPrevFile={() => {
              if (activeIndex > 0) handleSelectDoc(files[activeIndex - 1].id);
            }}
            onNextFile={() => {
              if (activeIndex >= 0 && activeIndex < files.length - 1) {
                handleSelectDoc(files[activeIndex + 1].id);
              }
            }}
            onCreateAnnotation={handleCreateAnnotation}
            onSelectAnnotation={setSelectedAnnotationId}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onOpenFolder={() => folderInputRef.current?.click()}
            onResetToolToSelect={() => setActiveTool('select')}
            onToggleLeftSidebar={() => setShowLeftSidebar((v) => !v)}
            onToggleRightPanel={() => setShowRightPanel((v) => !v)}
            onCloseMinimap={() => setShowMinimap(false)}
            onRotate={() => setRotation((r) => (r + 90) % 360)}
          />
        </main>

        {/* Right Annotations Drawer (slide-out overlay on <lg, smooth side collapse on lg+) */}
        <div
          className={`absolute inset-y-0 right-0 z-40 lg:static lg:z-auto h-full transition-all duration-200 ease-out ${
            showRightPanel
              ? 'translate-x-0 lg:w-[314px] lg:opacity-100'
              : 'translate-x-full lg:translate-x-0 lg:w-0 lg:opacity-0 lg:pointer-events-none'
          } overflow-hidden shrink-0`}
          aria-hidden={!showRightPanel}
        >
          <InspectorPanel
            activeDoc={activeDoc}
            activePage={activePage}
            pageAnnotations={pageAnnotations}
            docAnnotations={docAnnotations}
            selectedAnnotationId={selectedAnnotationId}
            allAnnotationsCount={annotations.length}
            onSelectAnnotation={handleSelectAnnotationFromList}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onClearPageAnnotations={handleClearPageAnnotations}
            onExportJson={handleExportJson}
            onImportJson={handleImportJson}
            onExportPng={handleExportPng}
            onOpenAutoAnnotate={() => setShowAutoAnnotate(true)}
            onClose={() => setShowRightPanel(false)}
            appVersionInfo={{
              currentVersion: appUpdate.currentVersion,
              currentBuildId: appUpdate.currentBuildId,
              statusLabel: updateStatusLabel,
              hasUpdate: appUpdate.status === 'update-available',
              isBusy: appUpdate.status === 'checking' || appUpdate.status === 'updating',
              onCheckUpdate: appUpdate.checkForUpdate,
              onApplyUpdate: appUpdate.applyUpdate,
            }}
          />
        </div>
      </div>

      {/* Drag & drop overlay */}
      {isDraggingOver && (
        <div className="fixed inset-0 z-50 bg-blue-900/20 backdrop-blur-[2px] flex items-center justify-center p-8 pointer-events-none">
          <div className="bg-white dark:bg-[#131924] border-2 border-dashed border-blue-600 rounded-2xl px-10 py-8 text-center shadow-2xl">
            <FolderOpen className="w-10 h-10 text-blue-700 dark:text-blue-400 mx-auto mb-3" />
            <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Lepaskan folder atau file di sini
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Mendukung PDF multi-halaman dan foto (JPG, PNG, WEBP, SVG)
            </p>
          </div>
        </div>
      )}

      {/* Quiet toast confirmation */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-28 md:bottom-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg pointer-events-none whitespace-nowrap"
        >
          {toast}
        </div>
      )}
      {/* Auto-annotate by keyword modal */}
      <AutoAnnotateModal
        isOpen={showAutoAnnotate}
        activeDoc={activeDoc}
        activePage={activePage}
        existingAnnotations={docAnnotations}
        onClose={() => setShowAutoAnnotate(false)}
        onApplyAnnotations={handleApplyAutoAnnotations}
      />

      {/* Non-intrusive update available banner */}
      {appUpdate.status === 'update-available' && !dismissUpdateBanner && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-[62px] left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 pl-3 pr-2 py-2 rounded-xl bg-slate-900 dark:bg-blue-700 text-white shadow-xl border border-slate-700/80 dark:border-blue-500/60 max-w-[calc(100vw-20px)]"
        >
          <ArrowUpCircle className="w-4 h-4 text-blue-400 dark:text-blue-100 shrink-0" />
          <span className="text-xs font-medium whitespace-nowrap truncate">
            {appUpdate.remoteInfo
              ? `Update tersedia (v${appUpdate.remoteInfo.version})`
              : 'Pembaruan aplikasi tersedia'}
          </span>
          <button
            type="button"
            onClick={appUpdate.applyUpdate}
            className="px-2.5 py-1 rounded-lg bg-blue-600 dark:bg-white text-white dark:text-blue-800 hover:bg-blue-500 dark:hover:bg-blue-50 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            Perbarui
          </button>
          <button
            type="button"
            onClick={() => setDismissUpdateBanner(true)}
            aria-label="Tutup pemberitahuan update"
            className="p-1 rounded-md text-slate-400 dark:text-blue-200 hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Offline indicator banner */}
      <OfflineIndicator />
    </div>
  );
}
