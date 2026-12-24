import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, ArrowUpCircle, X, Loader2 } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { FolderSidebar } from './components/FolderSidebar';
import { CanvasToolbar } from './components/CanvasToolbar';
import { DocumentViewport, DocumentViewportHandle } from './components/DocumentViewport';
import { InspectorPanel } from './components/InspectorPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AutoAnnotateModal } from './components/AutoAnnotateModal';
import { LoginScreen } from './components/LoginScreen';
import { AccountManagerModal } from './components/AccountManagerModal';
import { useAppUpdate } from './hooks/useAppUpdate';
import { useCloudAuth } from './hooks/useCloudAuth';
import type { CloudSyncStatus } from './components/CloudSyncButton';
import {
  Annotation,
  AnnotationCategory,
  AnnotationTool,
  DocFile,
  getAnnotationFocusPoint,
} from './types/doc';
import { evictPdfDocument, getPdfMetadata } from './utils/pdfHelper';
import { exportAnnotatedPng } from './utils/exportPng';
import {
  deleteStoredFile,
  getAllStoredFiles,
  loadLastSession,
  saveLastSessionSync,
  saveStoredFile,
  updateStoredFileMeta,
} from './utils/fileStorage';
import {
  CloudDocumentMeta,
  createAnnotationInCloud,
  deleteAnnotationFromCloud,
  deleteDocumentFromCloud,
  downloadFileBlobFromCloud,
  loadCloudAnnotations,
  loadCloudDocuments,
  subscribeCloudAnnotations,
  subscribeCloudDocuments,
  syncDocumentMetaToCloud,
  updateAnnotationInCloud,
  uploadFileBlobToCloud,
} from './services/cloudSync';
import { isQuotaExceededError } from './lib/firebase';

const STORAGE_KEY_ANNOTATIONS = 'skemamesin_annotations_v2';
const STORAGE_KEY_THEME = 'skemamesin_theme_v1';
const LEGACY_SAMPLE_DOC_ID = 'user-drystar-2000-pdf';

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

function makeDocId(fileName: string, sizeBytes: number): string {
  return `local:${fileName}:${sizeBytes}`;
}

function loadInitialAnnotations(): Annotation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ANNOTATIONS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (a) => a && typeof a === 'object' && a.docId !== LEGACY_SAMPLE_DOC_ID
        );
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return [];
}

export default function App() {
  const [files, setFiles] = useState<DocFile[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activePage, setActivePage] = useState(1);
  const [isRestoringFile, setIsRestoringFile] = useState(true);

  const [annotations, setAnnotations] = useState<Annotation[]>(loadInitialAnnotations);
  const [historyPast, setHistoryPast] = useState<Annotation[][]>([]);
  const [historyFuture, setHistoryFuture] = useState<Annotation[][]>([]);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);

  const [activeTool, setActiveTool] = useState<AnnotationTool>('select');
  const [activeCategory, setActiveCategory] = useState<AnnotationCategory>('info');
  const [rotation, setRotation] = useState(0);
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [showMinimap, setShowMinimap] = useState(false);
  const [showLeftSidebar, setShowLeftSidebar] = useState(false);
  const [showRightPanel, setShowRightPanel] = useState(false);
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
  const cloudAuth = useCloudAuth();
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('idle');
  const [cloudLastSyncedAt, setCloudLastSyncedAt] = useState<number | null>(null);
  const [cloudSyncNote, setCloudSyncNote] = useState<string | null>(null);
  const [cloudDocs, setCloudDocs] = useState<CloudDocumentMeta[]>([]);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null);
  const [showAccountManager, setShowAccountManager] = useState(false);
  const [draftNewAnnId, setDraftNewAnnId] = useState<string | null>(null);
  const draftNewAnnIdRef = useRef<string | null>(null);
  const cloudReadyRef = useRef(false);
  const storageUnavailableRef = useRef(false);
  const backfillAttemptedRef = useRef<Set<string>>(new Set());
  const annUpdateTimersRef = useRef<Map<string, number>>(new Map());
  const annotationsRef = useRef<Annotation[]>(annotations);
  const filesRef = useRef<DocFile[]>(files);
  const cloudDocsRef = useRef<CloudDocumentMeta[]>(cloudDocs);
  const accountRef = useRef(cloudAuth.account);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    cloudDocsRef.current = cloudDocs;
  }, [cloudDocs]);

  useEffect(() => {
    accountRef.current = cloudAuth.account;
  }, [cloudAuth.account]);

  useEffect(() => {
    storageUnavailableRef.current = storageUnavailable;
  }, [storageUnavailable]);

  useEffect(() => {
    draftNewAnnIdRef.current = draftNewAnnId;
  }, [draftNewAnnId]);

  useEffect(() => {
    if (selectedAnnotationId !== draftNewAnnId) {
      setDraftNewAnnId(null);
    }
  }, [selectedAnnotationId, draftNewAnnId]);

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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileUrlsRef = useRef<Map<string, string>>(new Map());
  const toastTimerRef = useRef<number | null>(null);
  const dragCounterRef = useRef(0);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const handleZoomChange = useCallback(() => {
    // Zoom readout lives inside the floating phone zoom bar
  }, []);

  // Sync dark mode class and installed PWA status-bar theme color
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#131924' : '#FFFFFF');
    }
    const metaAppleStatus = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (metaAppleStatus) {
      metaAppleStatus.setAttribute('content', isDark ? 'black-translucent' : 'default');
    }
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
    const urlsMap = fileUrlsRef.current;
    return () => {
      urlsMap.forEach((u) => URL.revokeObjectURL(u));
      urlsMap.clear();
    };
  }, []);

  // Hydrate PDF metadata (page count + thumbnail + native bookmarks) and cache back to IndexedDB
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
          void updateStoredFileMeta(doc.id, {
            pageCount: meta.pageCount,
            width: meta.width,
            height: meta.height,
            bookmarks: meta.bookmarks,
          }).catch(() => {
            // ignore background meta sync error
          });
          const activeAccount = accountRef.current;
          if (activeAccount && cloudReadyRef.current) {
            const existingCloudDoc = cloudDocsRef.current.find((c) => c.docId === doc.id);
            if (activeAccount.role === 'admin' || !existingCloudDoc) {
              void syncDocumentMetaToCloud({
                docId: doc.id,
                name: doc.name,
                kind: doc.kind,
                mimeType: doc.mimeType,
                sizeBytes: doc.sizeBytes,
                pageCount: meta.pageCount,
                hasCloudBlob: Boolean(existingCloudDoc?.hasCloudBlob),
                storagePath: existingCloudDoc?.storagePath,
                storageBackend: existingCloudDoc?.storageBackend,
                chunkCount: existingCloudDoc?.chunkCount,
                uploadedBy: existingCloudDoc?.uploadedBy || activeAccount.username,
                lastOpenedAt: Date.now(),
              }).catch(() => {
                // handled by manual sync / status
              });
            }
          }
        })
        .catch(() => {
          // handled gracefully in viewport when opened
        });
    });
  }, []);

  // Restore saved files and last opened session on app startup
  useEffect(() => {
    let cancelled = false;

    async function restore() {
      try {
        const [storedFiles, lastSession] = await Promise.all([
          getAllStoredFiles(),
          loadLastSession(),
        ]);

        if (cancelled) return;

        if (storedFiles.length === 0) {
          setIsRestoringFile(false);
          return;
        }

        const restoredDocs: DocFile[] = storedFiles.map((rec) => {
          const url = URL.createObjectURL(rec.blob);
          fileUrlsRef.current.set(rec.id, url);
          const fileObj = new File([rec.blob], rec.name, {
            type: rec.mimeType,
            lastModified: rec.lastOpenedAt || Date.now(),
          });
          return {
            id: rec.id,
            name: rec.name,
            relativePath: rec.name,
            subfolder: '',
            kind: rec.kind,
            mimeType: rec.mimeType,
            sizeBytes: rec.sizeBytes,
            url,
            pageCount: rec.pageCount || 1,
            width: rec.width,
            height: rec.height,
            bookmarks: rec.bookmarks,
            file: fileObj,
          };
        });

        setFiles(restoredDocs);

        const matchedDoc =
          (lastSession?.activeDocId &&
            restoredDocs.find((d) => d.id === lastSession.activeDocId)) ||
          restoredDocs[0];

        if (matchedDoc) {
          const targetPage =
            lastSession?.activeDocId === matchedDoc.id && lastSession.activePage >= 1
              ? Math.min(lastSession.activePage, Math.max(1, matchedDoc.pageCount || 1))
              : 1;
          const targetRot =
            lastSession?.activeDocId === matchedDoc.id && typeof lastSession.rotation === 'number'
              ? lastSession.rotation
              : 0;
          setActiveDocId(matchedDoc.id);
          setActivePage(targetPage);
          setRotation(targetRot);
        }

        hydratePdfMetadata(restoredDocs);
      } catch {
        // leave app cleanly in empty state if storage unavailable
      } finally {
        if (!cancelled) {
          setIsRestoringFile(false);
        }
      }
    }

    void restore();

    return () => {
      cancelled = true;
    };
  }, [hydratePdfMetadata]);

  // Persist last opened file, page, and rotation locally on this device
  useEffect(() => {
    if (isRestoringFile) return;
    saveLastSessionSync({
      activeDocId,
      activePage,
      rotation,
      updatedAt: Date.now(),
    });
  }, [activeDocId, activePage, rotation, isRestoringFile]);

  // Automatic shared cloud sync (all accounts share cloud documents & annotations)
  const runCloudSync = useCallback(
    async (notify = false) => {
      const activeAccount = accountRef.current;
      if (!activeAccount) return;
      if (!navigator.onLine) {
        setCloudSyncStatus('offline');
        setCloudSyncNote('Menunggu koneksi internet');
        return;
      }

      setCloudSyncStatus('syncing');
      setCloudSyncNote('Menyinkronkan data...');

      try {
        const [remoteAnns, remoteDocs] = await Promise.all([
          loadCloudAnnotations(),
          loadCloudDocuments(),
        ]);

        // Merge annotations (last-write-wins by updatedAt)
        const remoteAnnMap = new Map(remoteAnns.map((a) => [a.id, a]));
        const localAnns = annotationsRef.current;
        const mergedMap = new Map<string, Annotation>();
        const toPushCreate: Annotation[] = [];
        const toPushUpdate: Annotation[] = [];

        for (const remote of remoteAnns) {
          mergedMap.set(remote.id, remote);
        }
        for (const local of localAnns) {
          const remote = remoteAnnMap.get(local.id);
          if (!remote) {
            mergedMap.set(local.id, local);
            toPushCreate.push(local);
          } else if (activeAccount.role === 'admin' && local.updatedAt > remote.updatedAt) {
            mergedMap.set(local.id, local);
            toPushUpdate.push(local);
          }
        }

        setAnnotations(Array.from(mergedMap.values()));

        for (const a of toPushCreate.slice(0, 100)) {
          await createAnnotationInCloud(a, activeAccount.username);
        }
        if (activeAccount.role === 'admin') {
          for (const a of toPushUpdate.slice(0, 50)) {
            await updateAnnotationInCloud(a, 'meta', activeAccount.username);
          }
        }

        // Push local-only documents AND backfill binaries for existing metadata-only cloud docs
        const remoteDocMap = new Map(remoteDocs.map((d) => [d.docId, d]));
        for (const f of filesRef.current) {
          const existingRemote = remoteDocMap.get(f.id);
          if (!existingRemote) {
            let storagePath: string | undefined;
            let storageBackend: CloudDocumentMeta['storageBackend'];
            let chunkCount: number | undefined;
            let hasCloudBlob = false;
            if (f.file) {
              const up = await uploadFileBlobToCloud(
                f.id,
                f.file,
                f.mimeType,
                storageUnavailableRef.current
              );
              if (up.storageUnavailable && !storageUnavailableRef.current) {
                storageUnavailableRef.current = true;
                setStorageUnavailable(true);
              }
              if (up.storagePath) {
                storagePath = up.storagePath;
                storageBackend = up.storageBackend;
                chunkCount = up.chunkCount;
                hasCloudBlob = true;
              }
            }
            const docKey = await syncDocumentMetaToCloud({
              docId: f.id,
              name: f.name,
              kind: f.kind,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              pageCount: f.pageCount || 1,
              hasCloudBlob,
              storagePath,
              storageBackend,
              chunkCount,
              uploadedBy: activeAccount.username,
              lastOpenedAt: Date.now(),
            });
            remoteDocMap.set(f.id, {
              docKey,
              docId: f.id,
              name: f.name,
              kind: f.kind,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              pageCount: f.pageCount || 1,
              hasCloudBlob,
              storagePath,
              storageBackend,
              chunkCount,
              uploadedBy: activeAccount.username,
              lastOpenedAt: Date.now(),
            });
          } else if (
            !existingRemote.hasCloudBlob &&
            f.file &&
            !backfillAttemptedRef.current.has(f.id)
          ) {
            backfillAttemptedRef.current.add(f.id);
            const up = await uploadFileBlobToCloud(
              f.id,
              f.file,
              f.mimeType,
              storageUnavailableRef.current
            );
            if (up.storageUnavailable && !storageUnavailableRef.current) {
              storageUnavailableRef.current = true;
              setStorageUnavailable(true);
            }
            if (up.storagePath) {
              await syncDocumentMetaToCloud({
                docId: existingRemote.docId,
                name: existingRemote.name || f.name,
                kind: existingRemote.kind,
                mimeType: existingRemote.mimeType,
                sizeBytes: f.sizeBytes || existingRemote.sizeBytes,
                pageCount: f.pageCount || existingRemote.pageCount || 1,
                hasCloudBlob: true,
                storagePath: up.storagePath,
                storageBackend: up.storageBackend,
                chunkCount: up.chunkCount,
                uploadedBy: existingRemote.uploadedBy,
                lastOpenedAt: Date.now(),
              });
              remoteDocMap.set(f.id, {
                ...existingRemote,
                hasCloudBlob: true,
                storagePath: up.storagePath,
                storageBackend: up.storageBackend,
                chunkCount: up.chunkCount,
              });
            }
          }
        }

        setCloudDocs(
          Array.from(remoteDocMap.values()).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
        );
        cloudReadyRef.current = true;
        setCloudLastSyncedAt(Date.now());
        setCloudSyncStatus('synced');
        setCloudSyncNote(null);
        if (notify) showToast('Sinkronisasi cloud selesai');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isQuotaExceededError(err)) {
          setCloudSyncNote('Kuota harian cloud tercapai');
          if (notify) showToast('Kuota harian cloud tercapai');
        } else if (msg.toLowerCase().includes('permission') || msg.includes('PERMISSION_DENIED')) {
          setCloudSyncNote('Izin akses cloud ditolak');
          if (notify) showToast('Izin akses cloud ditolak');
        } else if (!navigator.onLine || msg.toLowerCase().includes('offline')) {
          setCloudSyncNote('Menunggu koneksi internet');
          if (notify) showToast('Mode offline: menunggu internet');
        } else {
          setCloudSyncNote('Gagal terhubung ke cloud');
          if (notify) showToast('Gagal menyinkronkan ke cloud');
        }
        setCloudSyncStatus('error');
      }
    },
    [showToast]
  );

  // Connect live Firestore listeners automatically once logged in
  useEffect(() => {
    const activeAccount = cloudAuth.account;
    if (!activeAccount) {
      cloudReadyRef.current = false;
      setCloudDocs([]);
      setCloudSyncStatus('idle');
      setCloudSyncNote(null);
      setShowAccountManager(false);
      return;
    }

    let unsubAnns: (() => void) | undefined;
    let unsubDocs: (() => void) | undefined;
    let cancelled = false;

    void (async () => {
      await runCloudSync(false);
      if (cancelled) return;

      unsubAnns = subscribeCloudAnnotations(
        (remoteAnns) => {
          setAnnotations((prev) => {
            const byId = new Map<string, Annotation>();
            for (const item of remoteAnns) byId.set(item.id, item);
            // Keep any freshly created local item not yet confirmed by snapshot
            for (const local of prev) {
              if (!byId.has(local.id) && Date.now() - local.updatedAt < 5000) {
                byId.set(local.id, local);
              }
            }
            return Array.from(byId.values());
          });
          setCloudLastSyncedAt(Date.now());
          setCloudSyncStatus('synced');
        },
        (err) => {
          if (isQuotaExceededError(err)) {
            setCloudSyncNote('Kuota harian cloud tercapai');
          }
          setCloudSyncStatus('error');
        }
      );

      unsubDocs = subscribeCloudDocuments(
        (docs) => {
          setCloudDocs(docs);
        },
        (err) => {
          if (isQuotaExceededError(err)) {
            setCloudSyncNote('Kuota harian cloud tercapai');
          }
          setCloudSyncStatus('error');
        }
      );
    })();

    return () => {
      cancelled = true;
      unsubAnns?.();
      unsubDocs?.();
    };
  }, [cloudAuth.account?.accountKey, runCloudSync]);

  // Clear pending debounced annotation timers on unmount
  useEffect(() => {
    const timers = annUpdateTimersRef.current;
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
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

  // Open one or more local files; non-admins can only upload files that do not already exist
  const ingestFiles = useCallback(
    (rawFiles: File[]) => {
      const supported = rawFiles
        .filter(isSupportedFile)
        .sort((a, b) => a.name.localeCompare(b.name, 'id'));

      if (supported.length === 0) {
        showToast('Pilih file PDF atau foto yang didukung.');
        return;
      }

      const activeAccount = accountRef.current;
      const isAdminUser = activeAccount?.role === 'admin';
      const now = Date.now();
      const existingById = new Map(files.map((f) => [f.id, f]));
      const cloudById = new Map(cloudDocsRef.current.map((c) => [c.docId, c]));
      const cloudByNameLower = new Set(
        cloudDocsRef.current.map((c) => c.name.trim().toLowerCase())
      );
      const newlyAdded: DocFile[] = [];
      let firstDocId: string | null = null;
      let skippedDuplicateCount = 0;
      let storageErrorShown = false;

      supported.forEach((file, idx) => {
        const id = makeDocId(file.name, file.size);
        const alreadyLocal = existingById.has(id);
        const alreadyInCloud =
          cloudById.has(id) || cloudByNameLower.has(file.name.trim().toLowerCase());

        if (alreadyLocal) {
          if (idx === 0) firstDocId = id;
          void updateStoredFileMeta(id, { lastOpenedAt: now }).catch(() => {
            // ignore
          });
          return;
        }

        if (!isAdminUser && alreadyInCloud) {
          skippedDuplicateCount += 1;
          const matchingCloud =
            cloudById.get(id) ??
            cloudDocsRef.current.find(
              (c) => c.name.trim().toLowerCase() === file.name.trim().toLowerCase()
            );
          if (matchingCloud && existingById.has(matchingCloud.docId)) {
            if (idx === 0) firstDocId = matchingCloud.docId;
            return;
          }
          // Not yet local: save locally for reading & persist across restarts WITHOUT overwriting cloud
          const targetId = matchingCloud?.docId ?? id;
          const url = URL.createObjectURL(file);
          fileUrlsRef.current.set(targetId, url);
          const kind = getKind(file);
          const mimeType = file.type || (kind === 'pdf' ? 'application/pdf' : 'image/jpeg');
          const readOnlyDoc: DocFile = {
            id: targetId,
            name: file.name,
            relativePath: file.name,
            subfolder: '',
            kind,
            mimeType,
            sizeBytes: file.size,
            url,
            pageCount: matchingCloud?.pageCount || 1,
            file,
          };
          void saveStoredFile({
            id: targetId,
            name: file.name,
            kind,
            mimeType,
            sizeBytes: file.size,
            pageCount: matchingCloud?.pageCount || 1,
            blob: file,
            lastOpenedAt: now + idx,
          }).catch(() => {
            // keep open in memory if device storage full
          });
          if (idx === 0) firstDocId = readOnlyDoc.id;
          newlyAdded.push(readOnlyDoc);
          return;
        }

        if (idx === 0) firstDocId = id;

        const url = URL.createObjectURL(file);
        fileUrlsRef.current.set(id, url);
        const kind = getKind(file);
        const mimeType = file.type || (kind === 'pdf' ? 'application/pdf' : 'image/jpeg');

        const doc: DocFile = {
          id,
          name: file.name,
          relativePath: file.name,
          subfolder: '',
          kind,
          mimeType,
          sizeBytes: file.size,
          url,
          pageCount: 1,
          file,
        };
        newlyAdded.push(doc);

        void saveStoredFile({
          id,
          name: file.name,
          kind,
          mimeType,
          sizeBytes: file.size,
          pageCount: 1,
          blob: file,
          lastOpenedAt: now + idx,
        }).catch(() => {
          if (!storageErrorShown) {
            storageErrorShown = true;
            showToast('Penyimpanan penuh: file dibuka sementara saja.');
          }
        });

        // Upload new file metadata and binary (Storage or chunked Firestore fallback) to shared cloud
        if (activeAccount && cloudReadyRef.current) {
          void (async () => {
            let storagePath: string | undefined;
            let storageBackend: CloudDocumentMeta['storageBackend'];
            let chunkCount: number | undefined;
            let hasCloudBlob = false;
            const up = await uploadFileBlobToCloud(
              id,
              file,
              mimeType,
              storageUnavailableRef.current
            );
            if (up.storageUnavailable && !storageUnavailableRef.current) {
              storageUnavailableRef.current = true;
              setStorageUnavailable(true);
            }
            if (up.storagePath) {
              storagePath = up.storagePath;
              storageBackend = up.storageBackend;
              chunkCount = up.chunkCount;
              hasCloudBlob = true;
            } else if (up.tooLargeForFallback) {
              showToast('File > 8,7 MB: dibuka lokal, hanya info yang masuk cloud');
            }
            await syncDocumentMetaToCloud({
              docId: id,
              name: file.name,
              kind,
              mimeType,
              sizeBytes: file.size,
              pageCount: 1,
              hasCloudBlob,
              storagePath,
              storageBackend,
              chunkCount,
              uploadedBy: activeAccount.username,
              lastOpenedAt: now + idx,
            });
          })().catch(() => {
            // keep local open smooth
          });
        }
      });

      if (newlyAdded.length > 0) {
        setFiles((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const unique = newlyAdded.filter((d) => !existingIds.has(d.id));
          return [...unique, ...prev];
        });
        hydratePdfMetadata(newlyAdded);
      }

      if (firstDocId) {
        setActiveDocId(firstDocId);
        setActivePage(1);
        setRotation(0);
        setSelectedAnnotationId(null);
        setShowLeftSidebar(false);
      }

      if (skippedDuplicateCount > 0 && supported.length === skippedDuplicateCount) {
        showToast('File sudah ada di cloud — dibuka mode baca & tambah anotasi');
      } else {
        showToast(
          supported.length === 1
            ? `Membuka & mengunggah "${supported[0].name}"`
            : `${supported.length} file dibuka & tersimpan`
        );
      }
    },
    [files, hydratePdfMetadata, showToast]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length > 0) {
      ingestFiles(fileList);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingOver(false);

    const droppedFiles = Array.from(e.dataTransfer.files ?? []);
    if (droppedFiles.length > 0) {
      ingestFiles(droppedFiles);
    }
  };

  const handleRemoveDoc = useCallback(
    (docId: string) => {
      const activeAccount = accountRef.current;
      if (!activeAccount || activeAccount.role !== 'admin') {
        showToast('Hanya admin yang dapat menghapus file');
        return;
      }

      const target = files.find((f) => f.id === docId);
      const url = fileUrlsRef.current.get(docId);
      if (url) {
        URL.revokeObjectURL(url);
        fileUrlsRef.current.delete(docId);
      }
      if (target?.kind === 'pdf') {
        evictPdfDocument(docId);
      }
      void deleteStoredFile(docId).catch(() => {
        // ignore delete errors
      });

      if (cloudReadyRef.current) {
        const remote = cloudDocsRef.current.find((c) => c.docId === docId);
        void deleteDocumentFromCloud(
          docId,
          remote?.storagePath,
          activeAccount.username,
          remote?.storageBackend,
          remote?.chunkCount
        ).catch(() => {
          // ignore background cloud delete error
        });
      }

      setFiles((prev) => {
        const next = prev.filter((f) => f.id !== docId);
        if (activeDocId === docId) {
          setActiveDocId(next[0]?.id ?? null);
          setActivePage(1);
          setRotation(0);
          setSelectedAnnotationId(null);
        }
        return next;
      });
      showToast('File dihapus dari daftar & cloud');
    },
    [files, activeDocId, showToast]
  );

  // Download a cloud-backed document binary (Storage or Firestore chunks) into local IndexedDB and open it
  const handleDownloadCloudDoc = useCallback(
    async (meta: CloudDocumentMeta) => {
      const hasBlob = Boolean(
        meta.hasCloudBlob &&
          (meta.storagePath ||
            (meta.storageBackend === 'firestore' && (meta.chunkCount ?? 0) > 0))
      );
      if (!hasBlob) {
        showToast(
          'Isi file belum diunggah dari perangkat pengirim. Minta Admin membuka aplikasi untuk sinkronisasi.'
        );
        return;
      }
      setDownloadingDocId(meta.docId);
      try {
        const blob = await downloadFileBlobFromCloud(meta);
        const url = URL.createObjectURL(blob);
        fileUrlsRef.current.set(meta.docId, url);
        const fileObj = new File([blob], meta.name, {
          type: meta.mimeType,
          lastModified: meta.lastOpenedAt || Date.now(),
        });
        const doc: DocFile = {
          id: meta.docId,
          name: meta.name,
          relativePath: meta.name,
          subfolder: '',
          kind: meta.kind,
          mimeType: meta.mimeType,
          sizeBytes: blob.size || meta.sizeBytes,
          url,
          pageCount: meta.pageCount || 1,
          file: fileObj,
        };
        await saveStoredFile({
          id: doc.id,
          name: doc.name,
          kind: doc.kind,
          mimeType: doc.mimeType,
          sizeBytes: doc.sizeBytes,
          pageCount: doc.pageCount,
          blob,
          lastOpenedAt: Date.now(),
        });
        setFiles((prev) => [doc, ...prev.filter((f) => f.id !== doc.id)]);
        hydratePdfMetadata([doc]);
        setActiveDocId(doc.id);
        setActivePage(1);
        setRotation(0);
        setShowLeftSidebar(false);
        showToast(`"${meta.name}" siap dibaca`);
      } catch {
        showToast('Gagal membuka isi file dari cloud. Periksa koneksi lalu coba lagi.');
      } finally {
        setDownloadingDocId(null);
      }
    },
    [hydratePdfMetadata, showToast]
  );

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
      const author = accountRef.current?.username ?? 'admin';
      const newAnn: Annotation = {
        ...input,
        id: `ann-${ts}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: ts,
        updatedAt: ts,
        createdBy: author,
        updatedBy: author,
      };
      commitAnnotations((prev) => [...prev, newAnn]);
      setDraftNewAnnId(newAnn.id);
      setSelectedAnnotationId(newAnn.id);
      setShowAnnotations(true);
      if (input.shape === 'pin') {
        setActiveTool('select');
      }
      if (accountRef.current && cloudReadyRef.current) {
        void createAnnotationInCloud(newAnn, author).catch(() => {
          setCloudSyncStatus('error');
        });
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
      const author = accountRef.current?.username ?? 'admin';
      const created: Annotation[] = items.map((item, idx) => ({
        ...item,
        id: `auto-${baseTs}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: baseTs + idx,
        updatedAt: baseTs + idx,
        createdBy: author,
        updatedBy: author,
      }));
      commitAnnotations((prev) => [...prev, ...created]);
      if (accountRef.current && cloudReadyRef.current) {
        void Promise.all(created.slice(0, 100).map((a) => createAnnotationInCloud(a, author))).catch(
          () => setCloudSyncStatus('error')
        );
      }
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
      const activeAccount = accountRef.current;
      if (!activeAccount) return;
      const isDraftNew = draftNewAnnIdRef.current === id;
      if (activeAccount.role !== 'admin' && !isDraftNew) return;

      const ts = Date.now();
      let updatedItem: Annotation | null = null;
      setAnnotations((prev) =>
        prev.map((a) => {
          if (a.id !== id) return a;
          updatedItem = { ...a, ...patch, updatedAt: ts, updatedBy: activeAccount.username };
          return updatedItem;
        })
      );

      if (cloudReadyRef.current) {
        const isGeometry =
          'x' in patch ||
          'y' in patch ||
          'w' in patch ||
          'h' in patch ||
          'x2' in patch ||
          'y2' in patch ||
          'points' in patch ||
          'page' in patch;
        const mode: 'meta' | 'geometry' = isGeometry ? 'geometry' : 'meta';
        const existingTimer = annUpdateTimersRef.current.get(id);
        if (existingTimer) window.clearTimeout(existingTimer);
        const timer = window.setTimeout(() => {
          annUpdateTimersRef.current.delete(id);
          const latest = annotationsRef.current.find((a) => a.id === id) ?? updatedItem;
          if (!latest) return;
          void updateAnnotationInCloud(latest, mode, activeAccount.username).catch(() => {
            setCloudSyncStatus('error');
          });
        }, 1000);
        annUpdateTimersRef.current.set(id, timer);
      }
    },
    []
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      const activeAccount = accountRef.current;
      if (!activeAccount || activeAccount.role !== 'admin') {
        showToast('Hanya admin yang dapat menghapus anotasi');
        return;
      }
      commitAnnotations((prev) => prev.filter((a) => a.id !== id));
      setSelectedAnnotationId((curr) => (curr === id ? null : curr));
      if (cloudReadyRef.current) {
        void deleteAnnotationFromCloud(id, activeAccount.username).catch(() => {
          setCloudSyncStatus('error');
        });
      }
    },
    [commitAnnotations, showToast]
  );

  const handleClearPageAnnotations = useCallback(() => {
    const activeAccount = accountRef.current;
    if (!activeAccount || activeAccount.role !== 'admin') {
      showToast('Hanya admin yang dapat menghapus anotasi');
      return;
    }
    if (!activeDoc) return;
    const removedIds = annotationsRef.current
      .filter((a) => a.docId === activeDoc.id && a.page === activePage)
      .map((a) => a.id);
    commitAnnotations((prev) =>
      prev.filter((a) => !(a.docId === activeDoc.id && a.page === activePage))
    );
    setSelectedAnnotationId(null);
    if (cloudReadyRef.current && removedIds.length > 0) {
      void Promise.all(
        removedIds.map((id) => deleteAnnotationFromCloud(id, activeAccount.username))
      ).catch(() => {
        setCloudSyncStatus('error');
      });
    }
    showToast('Semua anotasi di halaman ini dihapus');
  }, [activeDoc, activePage, commitAnnotations, showToast]);

  const handleUndo = useCallback(() => {
    if (accountRef.current?.role !== 'admin') return;
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((future) => [annotations, ...future.slice(0, 29)]);
      setAnnotations(previous);
      return past.slice(0, -1);
    });
  }, [annotations]);

  const handleRedo = useCallback(() => {
    if (accountRef.current?.role !== 'admin') return;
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
    setShowLeftSidebar(false);
    void updateStoredFileMeta(docId, { lastOpenedAt: Date.now() }).catch(() => {
      // ignore
    });
  }, []);

  const handleSelectAnnotationFromList = useCallback(
    (ann: Annotation, jumpTo: boolean) => {
      setSelectedAnnotationId(ann.id);
      const switchingPage = ann.page !== activePage;
      if (switchingPage) {
        setActivePage(ann.page);
      }
      setShowAnnotations(true);
      if (jumpTo) {
        setShowRightPanel(false);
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
    },
    [activePage]
  );

  const handleExportPng = useCallback(async () => {
    if (accountRef.current?.role !== 'admin') return;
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
    if (accountRef.current?.role !== 'admin') return;
    const payload = {
      app: 'SkemaMesin',
      exportedAt: new Date().toISOString(),
      annotations,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'anotasi_skemamesin.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`${annotations.length} anotasi diekspor ke JSON`);
  }, [annotations, showToast]);

  const handleImportJson = useCallback(
    async (file: File) => {
      const activeAccount = accountRef.current;
      if (!activeAccount || activeAccount.role !== 'admin') return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : parsed?.annotations;
        if (!Array.isArray(list)) {
          showToast('Format file JSON tidak valid');
          return;
        }
        const validItems: Annotation[] = list.filter(
          (a): a is Annotation => Boolean(a && typeof a.id === 'string' && typeof a.docId === 'string')
        );
        commitAnnotations((prev) => {
          const map = new Map<string, Annotation>();
          for (const a of prev) map.set(a.id, a);
          for (const a of validItems) {
            map.set(a.id, a);
          }
          return Array.from(map.values());
        });
        if (cloudReadyRef.current && validItems.length > 0) {
          void Promise.all(
            validItems.slice(0, 100).map((a) => createAnnotationInCloud(a, activeAccount.username))
          ).catch(() => {
            setCloudSyncStatus('error');
          });
        }
        showToast(`${validItems.length} anotasi berhasil diimpor`);
      } catch {
        showToast('Gagal membaca file JSON');
      }
    },
    [commitAnnotations, showToast]
  );

  // Basic shortcuts for optional external keyboard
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
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedAnnotationId &&
        accountRef.current?.role === 'admin'
      ) {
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

  // Gate main application behind front username/password login screen
  if (!cloudAuth.account) {
    return (
      <LoginScreen
        connectionState={cloudAuth.connectionState}
        connectionNote={cloudAuth.connectionNote}
        isSigningIn={cloudAuth.isSigningIn}
        authError={cloudAuth.authError}
        isDark={isDark}
        appVersion={appUpdate.currentVersion}
        onToggleDark={() => setIsDark((v) => !v)}
        onSignIn={cloudAuth.signIn}
        onClearError={cloudAuth.clearAuthError}
        onRetryConnection={cloudAuth.retryConnection}
      />
    );
  }

  return (
    <div
      className="fixed inset-0 w-full h-full flex flex-col overflow-hidden bg-[#F4F5F7] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 overscroll-none"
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
      {/* Hidden native Open File picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf,image/*"
        onChange={handleFileInputChange}
        className="hidden"
      />

      <TopBar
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
        cloudSync={{
          account: cloudAuth.account,
          isAdmin: cloudAuth.isAdmin,
          syncStatus: cloudSyncStatus,
          lastSyncedAt: cloudLastSyncedAt,
          syncNote: cloudSyncNote,
          cloudDocCount: cloudDocs.length,
          cloudAnnCount: annotations.length,
          storageUnavailable,
          onSignOut: cloudAuth.signOut,
          onSyncNow: () => void runCloudSync(true),
          onOpenAccountManager: () => setShowAccountManager(true),
        }}
        onToggleLeftSidebar={() => setShowLeftSidebar((v) => !v)}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        onToggleDark={() => setIsDark((v) => !v)}
        onOpenFile={() => fileInputRef.current?.click()}
      />

      {/* Main workspace (full-bleed edge-to-edge layout with slide-over drawers) */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {/* Drawer backdrop */}
        {(showLeftSidebar || showRightPanel) && (
          <div
            onClick={() => {
              setShowLeftSidebar(false);
              setShowRightPanel(false);
            }}
            aria-hidden="true"
            className="absolute inset-0 z-30 bg-slate-950/35 backdrop-blur-[1px] transition-opacity"
          />
        )}

        {/* Left File & TOC Drawer */}
        <div
          className={`absolute inset-y-0 left-0 z-40 h-full transition-transform duration-200 ease-out ${
            showLeftSidebar ? 'translate-x-0' : '-translate-x-full'
          } overflow-hidden shrink-0`}
          aria-hidden={!showLeftSidebar}
        >
          <FolderSidebar
            files={files}
            activeDoc={activeDoc}
            activePage={activePage}
            annotationCountByDoc={annotationCountByDoc}
            annotationCountByPage={annotationCountByPage}
            cloudDocs={cloudDocs}
            downloadingDocId={downloadingDocId}
            isAdmin={cloudAuth.isAdmin}
            onSelectDoc={handleSelectDoc}
            onRemoveDoc={handleRemoveDoc}
            onDownloadCloudDoc={(meta) => void handleDownloadCloudDoc(meta)}
            onJumpToPage={(page) => {
              setActivePage(page);
              setSelectedAnnotationId(null);
              setShowLeftSidebar(false);
            }}
            onOpenFile={() => fileInputRef.current?.click()}
            onClose={() => setShowLeftSidebar(false)}
          />
        </div>

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {activeDoc && (
            <CanvasToolbar
              activeTool={activeTool}
              activeCategory={activeCategory}
              showAnnotations={showAnnotations}
              showMinimap={showMinimap}
              isFocusMode={isFocusMode}
              canUndo={historyPast.length > 0}
              canRedo={historyFuture.length > 0}
              isAdmin={cloudAuth.isAdmin}
              onSelectTool={setActiveTool}
              onSelectCategory={setActiveCategory}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onToggleAnnotations={() => setShowAnnotations((v) => !v)}
              onRotate={() => setRotation((r) => (r + 90) % 360)}
              onToggleMinimap={() => setShowMinimap((v) => !v)}
              onToggleFocusMode={handleToggleFocusMode}
              onExportPng={handleExportPng}
              onOpenAutoAnnotate={() => setShowAutoAnnotate(true)}
            />
          )}

          {isRestoringFile ? (
            <div className="flex-1 drafting-surface flex items-center justify-center p-6">
              <div className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-700 shadow-sm text-xs font-medium text-slate-700 dark:text-slate-200">
                <Loader2 className="w-4 h-4 animate-spin text-blue-700 dark:text-blue-400" />
                <span>Memulihkan file terakhir...</span>
              </div>
            </div>
          ) : (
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
              canEditExisting={
                cloudAuth.isAdmin ||
                Boolean(selectedAnnotationId && selectedAnnotationId === draftNewAnnId)
              }
              canDeleteExisting={cloudAuth.isAdmin}
              cloudFileCount={cloudDocs.filter((c) => !files.some((f) => f.id === c.docId)).length}
              onZoomChange={handleZoomChange}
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
              onOpenFile={() => fileInputRef.current?.click()}
              onOpenFileList={() => setShowLeftSidebar(true)}
              onResetToolToSelect={() => setActiveTool('select')}
              onToggleLeftSidebar={() => setShowLeftSidebar((v) => !v)}
              onToggleRightPanel={() => setShowRightPanel((v) => !v)}
              onCloseMinimap={() => setShowMinimap(false)}
              onRotate={() => setRotation((r) => (r + 90) % 360)}
            />
          )}
        </main>

        {/* Right Annotations Drawer */}
        <div
          className={`absolute inset-y-0 right-0 z-40 h-full transition-transform duration-200 ease-out ${
            showRightPanel ? 'translate-x-0' : 'translate-x-full'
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
            isAdmin={cloudAuth.isAdmin}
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
        <div className="absolute inset-0 z-50 bg-blue-900/20 backdrop-blur-[2px] flex items-center justify-center p-6 pointer-events-none">
          <div className="bg-white dark:bg-[#131924] border-2 border-dashed border-blue-600 rounded-2xl px-6 py-7 text-center shadow-2xl max-w-[320px]">
            <FileUp className="w-9 h-9 text-blue-700 dark:text-blue-400 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Lepaskan file PDF atau foto di sini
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
          className="fixed bottom-[calc(9.25rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium shadow-xl pointer-events-none whitespace-nowrap max-w-[calc(100vw-1.5rem)] truncate"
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

      {/* Admin-only Account Manager modal */}
      {cloudAuth.isAdmin && cloudAuth.account && (
        <AccountManagerModal
          open={showAccountManager}
          currentAccount={cloudAuth.account}
          accounts={cloudAuth.accounts}
          onClose={() => setShowAccountManager(false)}
          onNotify={showToast}
        />
      )}

      {/* Non-intrusive update available banner */}
      {appUpdate.status === 'update-available' && !dismissUpdateBanner && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-[calc(4.25rem+env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 pl-3.5 pr-2 py-2 rounded-2xl bg-slate-900 dark:bg-blue-700 text-white shadow-xl border border-slate-700/80 dark:border-blue-500/60 max-w-[calc(100vw-1.5rem)]"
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
