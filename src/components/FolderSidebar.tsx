import { useMemo, useState } from 'react';
import {
  Search,
  FileText,
  Image as ImageIcon,
  FileUp,
  Bookmark,
  PanelLeftClose,
  Trash2,
  Cloud,
  CloudDownload,
  Loader2,
} from 'lucide-react';
import { DocFile, FileFilter, formatBytes } from '../types/doc';
import type { CloudDocumentMeta } from '../services/cloudSync';

interface FolderSidebarProps {
  files: DocFile[];
  activeDoc: DocFile | null;
  activePage: number;
  annotationCountByDoc: Record<string, number>;
  annotationCountByPage: Record<number, number>;
  cloudDocs?: CloudDocumentMeta[];
  downloadingDocId?: string | null;
  isAdmin?: boolean;
  onSelectDoc: (docId: string) => void;
  onRemoveDoc: (docId: string) => void;
  onDownloadCloudDoc?: (meta: CloudDocumentMeta) => void;
  onJumpToPage: (page: number) => void;
  onOpenFile: () => void;
  onClose?: () => void;
}

export function FolderSidebar({
  files,
  activeDoc,
  activePage,
  annotationCountByDoc,
  annotationCountByPage,
  cloudDocs = [],
  downloadingDocId = null,
  isAdmin = false,
  onSelectDoc,
  onRemoveDoc,
  onDownloadCloudDoc,
  onJumpToPage,
  onOpenFile,
  onClose,
}: FolderSidebarProps) {
  const hasBookmarks = Boolean(activeDoc?.bookmarks && activeDoc.bookmarks.length > 0);
  const [sidebarTab, setSidebarTab] = useState<'toc' | 'files'>(hasBookmarks ? 'toc' : 'files');
  const [query, setQuery] = useState('');
  const [tocQuery, setTocQuery] = useState('');
  const [filter, setFilter] = useState<FileFilter>('all');

  const activeMode = hasBookmarks ? sidebarTab : 'files';

  const counts = useMemo(() => {
    const pdf = files.filter((f) => f.kind === 'pdf').length;
    const image = files.filter((f) => f.kind === 'image').length;
    return { all: files.length, pdf, image };
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((f) => {
      if (filter !== 'all' && f.kind !== filter) return false;
      if (q && !f.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [files, filter, query]);

  const localDocIds = useMemo(() => new Set(files.map((f) => f.id)), [files]);
  const cloudOnlyDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cloudDocs.filter((c) => {
      if (localDocIds.has(c.docId)) return false;
      if (filter !== 'all' && c.kind !== filter) return false;
      if (q && !c.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [cloudDocs, localDocIds, filter, query]);

  const groupedBookmarks = useMemo(() => {
    const list = activeDoc?.bookmarks ?? [];
    const q = tocQuery.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          (b) =>
            b.label.toLowerCase().includes(q) ||
            b.group.toLowerCase().includes(q) ||
            String(b.page).includes(q)
        )
      : list;

    const groups = new Map<string, typeof list>();
    for (const b of filtered) {
      const bucket = groups.get(b.group) ?? [];
      bucket.push(b);
      groups.set(b.group, bucket);
    }
    return Array.from(groups.entries());
  }, [activeDoc?.bookmarks, tocQuery]);

  return (
    <aside className="w-[84vw] max-w-[20rem] shrink-0 bg-white dark:bg-[#131924] border-r border-slate-200 dark:border-slate-800 flex flex-col h-full overflow-hidden shadow-2xl pl-[env(safe-area-inset-left)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {/* Header */}
      <div className="px-4 pt-3.5 pb-3 border-b border-slate-100 dark:border-slate-800/80">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[0.8125rem] font-semibold text-slate-900 dark:text-slate-100 truncate">
              File Tersimpan
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {files.length} file lokal
              {cloudOnlyDocs.length > 0 && (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  {cloudOnlyDocs.length} di cloud
                </>
              )}
              {activeDoc?.kind === 'pdf' && (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  {activeDoc.pageCount} halaman
                </>
              )}
            </p>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Tutup panel file"
              aria-label="Tutup panel file"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Switcher when PDF has native bookmarks/TOC */}
        {hasBookmarks && (
          <div className="grid grid-cols-2 gap-1 p-1 mt-3 bg-slate-100 dark:bg-slate-900/80 rounded-lg">
            <button
              type="button"
              onClick={() => setSidebarTab('toc')}
              className={`py-1.5 px-2 text-[0.72rem] font-medium rounded-md transition-colors cursor-pointer ${
                activeMode === 'toc'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Daftar Isi
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('files')}
              className={`py-1.5 px-2 text-[0.72rem] font-medium rounded-md transition-colors cursor-pointer tabular-nums ${
                activeMode === 'files'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              File ({files.length})
            </button>
          </div>
        )}

        {/* Search input (when there are local files, cloud files, or bookmarks) */}
        {(files.length > 0 || cloudDocs.length > 0 || (activeMode === 'toc' && hasBookmarks)) && (
          <div className="relative mt-2.5">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            {activeMode === 'toc' ? (
              <input
                type="text"
                value={tocQuery}
                onChange={(e) => setTocQuery(e.target.value)}
                placeholder="Cari bab atau halaman..."
                aria-label="Cari daftar isi PDF"
                className="w-full pl-8 pr-3 py-1.5 text-[0.78rem] bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
              />
            ) : (
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama file..."
                aria-label="Cari file tersimpan"
                className="w-full pl-8 pr-3 py-1.5 text-[0.78rem] bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
              />
            )}
          </div>
        )}

        {/* File type segmented filter */}
        {activeMode === 'files' && files.length > 1 && (
          <div className="grid grid-cols-3 gap-1 p-1 mt-2.5 bg-slate-100 dark:bg-slate-900/80 rounded-lg">
            {(
              [
                { id: 'all', label: `Semua (${counts.all})` },
                { id: 'pdf', label: `PDF (${counts.pdf})` },
                { id: 'image', label: `Foto (${counts.image})` },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`py-1 px-1.5 text-[0.6875rem] font-medium rounded-md transition-colors whitespace-nowrap truncate tabular-nums cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1.5">
        {activeMode === 'toc' ? (
          groupedBookmarks.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <p className="text-[0.8125rem] font-medium text-slate-600 dark:text-slate-300">
                Tidak ada bagian cocok
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                Coba kata kunci atau nomor halaman lain.
              </p>
            </div>
          ) : (
            groupedBookmarks.map(([group, items]) => (
              <div key={group} className="mb-3">
                <div className="flex items-center gap-1.5 px-2 mb-1 text-[0.6875rem] font-semibold text-slate-500 dark:text-slate-400">
                  <Bookmark className="w-3 h-3 shrink-0 text-slate-400" />
                  <span className="truncate">{group}</span>
                </div>
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const isCurrent = item.page === activePage;
                    const pinCount = annotationCountByPage[item.page] ?? 0;
                    return (
                      <button
                        key={`${group}-${item.page}-${item.label}`}
                        type="button"
                        onClick={() => onJumpToPage(item.page)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-100 ring-1 ring-blue-200 dark:ring-blue-800/70'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <span className="text-xs font-medium truncate leading-snug">
                          {item.label}
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0 tabular-nums font-mono text-[0.656rem]">
                          {pinCount > 0 && (
                            <span className="text-blue-700 dark:text-blue-400 font-semibold">
                              {pinCount}●
                            </span>
                          )}
                          <span className={isCurrent ? 'text-blue-700 dark:text-blue-300 font-semibold' : 'text-slate-400'}>
                            {item.page}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )
        ) : files.length === 0 && cloudOnlyDocs.length === 0 ? (
          <div className="px-3 py-10 text-center">
            <p className="text-[0.8125rem] font-medium text-slate-600 dark:text-slate-300">
              Belum ada file dibuka
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1.5 leading-relaxed">
              Tekan tombol <strong>Open File</strong> di bawah untuk membuka PDF atau foto baru. Data file tersimpan otomatis di perangkat dan disinkronkan ke cloud.
            </p>
          </div>
        ) : filteredFiles.length === 0 && cloudOnlyDocs.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-[0.8125rem] font-medium text-slate-600 dark:text-slate-300">
              Tidak ada file cocok
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
              Ubah kata kunci pencarian atau filter.
            </p>
          </div>
        ) : (
          filteredFiles.map((file) => {
            const isActive = file.id === activeDoc?.id;
            const annCount = annotationCountByDoc[file.id] ?? 0;
            const thumbSrc = file.kind === 'image' ? file.url : file.thumbnailUrl;

            return (
              <div
                key={file.id}
                className={`group flex items-center gap-2 p-2 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-950 dark:text-blue-50 ring-1 ring-blue-200 dark:ring-blue-800/70'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectDoc(file.id)}
                  className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                >
                  <div className="w-10 h-9 rounded-md overflow-hidden shrink-0 bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center">
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={file.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : file.kind === 'pdf' ? (
                      <FileText className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-slate-500" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="text-[0.78rem] font-medium truncate leading-snug">
                      {file.name}
                    </div>
                    <div className="text-[0.6875rem] text-slate-500 dark:text-slate-400 mt-0.5 truncate tabular-nums">
                      {file.kind === 'pdf' ? `PDF · ${file.pageCount} hal` : 'Foto'}
                      <span className="mx-1" aria-hidden="true">·</span>
                      {formatBytes(file.sizeBytes)}
                      {annCount > 0 && (
                        <>
                          <span className="mx-1" aria-hidden="true">·</span>
                          <span className={isActive ? 'text-blue-700 dark:text-blue-300 font-medium' : 'text-slate-600 dark:text-slate-300'}>
                            {annCount}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onRemoveDoc(file.id)}
                    title={`Hapus ${file.name} dari daftar`}
                    aria-label={`Hapus ${file.name}`}
                    className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-white/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}

        {activeMode === 'files' && cloudOnlyDocs.length > 0 && (
          <div className="pt-3 mt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5">
            <div className="flex items-center justify-between gap-2 px-2 text-[0.6875rem] font-semibold text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Cloud className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="truncate">Tersimpan di Cloud ({cloudOnlyDocs.length})</span>
              </span>
              {!isAdmin && (
                <span className="text-[0.625rem] font-medium text-slate-400 shrink-0">
                  Ketuk untuk buka
                </span>
              )}
            </div>
            {cloudOnlyDocs.map((c) => {
              const annCount = annotationCountByDoc[c.docId] ?? 0;
              const isDownloading = downloadingDocId === c.docId;
              const hasBlob = Boolean(
                c.hasCloudBlob &&
                  (c.storagePath || (c.storageBackend === 'firestore' && (c.chunkCount ?? 0) > 0))
              );
              const canOpen = Boolean(onDownloadCloudDoc);
              return (
                <button
                  key={c.docKey}
                  type="button"
                  disabled={!canOpen || isDownloading}
                  onClick={() => onDownloadCloudDoc?.(c)}
                  title={
                    hasBlob
                      ? `Buka dan baca ${c.name} dari Cloud`
                      : `Isi file ${c.name} belum tersedia di cloud`
                  }
                  className={`w-full flex items-center gap-2 p-2 rounded-lg border text-left transition-colors ${
                    hasBlob
                      ? 'border-blue-200/80 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/25 hover:bg-blue-50 dark:hover:bg-blue-950/45 cursor-pointer'
                      : 'border-dashed border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-900/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 cursor-pointer'
                  } disabled:opacity-65`}
                >
                  <div className="w-9 h-9 rounded-md shrink-0 bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center">
                    {isDownloading ? (
                      <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin" />
                    ) : (
                      <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[0.78rem] font-medium text-slate-800 dark:text-slate-200 truncate">
                      {c.name}
                    </div>
                    <div className="text-[0.656rem] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                      {c.kind === 'pdf' ? `PDF · ${c.pageCount} hal` : 'Foto'} · {formatBytes(c.sizeBytes)}
                      {annCount > 0 ? ` · ${annCount} catatan` : ''}
                    </div>
                  </div>
                  {hasBlob ? (
                    <span className="h-8 px-2.5 rounded-md bg-blue-700 text-white text-[0.6875rem] font-semibold inline-flex items-center gap-1 shrink-0">
                      {isDownloading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CloudDownload className="w-3.5 h-3.5" />
                      )}
                      <span>{isDownloading ? 'Memuat' : 'Buka'}</span>
                    </span>
                  ) : (
                    <span className="text-[0.625rem] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                      Belum siap
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Open File button (only Open File, no folder menu) */}
      <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-100 dark:border-slate-800/80">
        <button
          type="button"
          onClick={onOpenFile}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-blue-700 hover:bg-blue-800 active:bg-blue-900 text-white text-xs font-semibold transition-colors cursor-pointer"
        >
          <FileUp className="w-4 h-4" />
          <span>Open File</span>
        </button>
      </div>
    </aside>
  );
}
