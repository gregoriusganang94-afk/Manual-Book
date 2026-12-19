import { useMemo, useState } from 'react';
import {
  Search,
  FileText,
  Image as ImageIcon,
  Folder,
  FolderOpen,
  RotateCcw,
  Upload,
  Bookmark,
  PanelLeftClose,
} from 'lucide-react';
import { DocFile, FileFilter, formatBytes } from '../types/doc';

interface FolderSidebarProps {
  folderName: string;
  files: DocFile[];
  activeDoc: DocFile | null;
  activePage: number;
  annotationCountByDoc: Record<string, number>;
  annotationCountByPage: Record<number, number>;
  isSampleFolder: boolean;
  onSelectDoc: (docId: string) => void;
  onJumpToPage: (page: number) => void;
  onOpenFolder: () => void;
  onResetSample: () => void;
  onClose?: () => void;
}

export function FolderSidebar({
  folderName,
  files,
  activeDoc,
  activePage,
  annotationCountByDoc,
  annotationCountByPage,
  isSampleFolder,
  onSelectDoc,
  onJumpToPage,
  onOpenFolder,
  onResetSample,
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

  const groupedFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = files.filter((f) => {
      if (filter !== 'all' && f.kind !== filter) return false;
      if (q && !f.name.toLowerCase().includes(q) && !f.subfolder.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const groups = new Map<string, DocFile[]>();
    for (const f of filtered) {
      const key = f.subfolder || 'Folder Utama';
      const list = groups.get(key) ?? [];
      list.push(f);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [files, filter, query]);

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
    <aside className="w-[86vw] max-w-[300px] lg:w-[278px] lg:max-w-none shrink-0 bg-white dark:bg-[#131924] border-r border-slate-200 dark:border-slate-800 flex flex-col h-full overflow-hidden shadow-xl lg:shadow-none">
      {/* Header */}
      <div className="px-4 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800/80">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate">
              {folderName}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {files.length} file
              {activeDoc?.kind === 'pdf' && (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  {activeDoc.pageCount} halaman
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {!isSampleFolder && (
              <button
                type="button"
                onClick={onResetSample}
                title="Kembali ke file DryStar 2000"
                aria-label="Kembali ke file DryStar 2000"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                title="Tutup panel file ke samping"
                aria-label="Tutup panel file"
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Switcher when PDF has bookmarks/TOC */}
        {hasBookmarks && (
          <div className="grid grid-cols-2 gap-1 p-1 mt-3 bg-slate-100 dark:bg-slate-900/80 rounded-lg">
            <button
              type="button"
              onClick={() => setSidebarTab('toc')}
              className={`py-1.5 px-2 text-[11.5px] font-medium rounded-md transition-colors cursor-pointer ${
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
              className={`py-1.5 px-2 text-[11.5px] font-medium rounded-md transition-colors cursor-pointer tabular-nums ${
                activeMode === 'files'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              File ({files.length})
            </button>
          </div>
        )}

        {/* Search input */}
        <div className="relative mt-2.5">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          {activeMode === 'toc' ? (
            <input
              type="text"
              value={tocQuery}
              onChange={(e) => setTocQuery(e.target.value)}
              placeholder="Cari bab, wiring, atau hal..."
              aria-label="Cari daftar isi PDF"
              className="w-full pl-8 pr-3 py-1.5 text-[12.5px] bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
            />
          ) : (
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari file atau subfolder..."
              aria-label="Cari file dalam folder"
              className="w-full pl-8 pr-3 py-1.5 text-[12.5px] bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
            />
          )}
        </div>

        {/* File type segmented filter (only in files mode when multiple files exist) */}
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
                  className={`py-1 px-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap truncate tabular-nums cursor-pointer ${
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
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {activeMode === 'toc' ? (
          groupedBookmarks.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <p className="text-[13px] font-medium text-slate-600 dark:text-slate-300">
                Tidak ada bagian cocok
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                Coba kata seperti &quot;wiring&quot;, &quot;1601&quot;, atau &quot;hosing&quot;.
              </p>
            </div>
          ) : (
            groupedBookmarks.map(([group, items]) => (
              <div key={group}>
                <div className="flex items-center gap-1.5 px-2 mb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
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
                        <span className="text-[12px] font-medium truncate leading-snug">
                          {item.label}
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0 tabular-nums font-mono text-[10.5px]">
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
        ) : groupedFiles.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-[13px] font-medium text-slate-600 dark:text-slate-300">
              Tidak ada file cocok
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
              Ubah kata kunci pencarian atau pilih filter lain.
            </p>
          </div>
        ) : (
          groupedFiles.map(([groupName, groupFiles]) => (
            <div key={groupName}>
              <div className="flex items-center gap-1.5 px-2 mb-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <Folder className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                <span className="truncate">{groupName}</span>
                <span className="ml-auto font-mono font-normal tabular-nums text-slate-400">
                  {groupFiles.length}
                </span>
              </div>

              <div className="space-y-1">
                {groupFiles.map((file) => {
                  const isActive = file.id === activeDoc?.id;
                  const annCount = annotationCountByDoc[file.id] ?? 0;
                  const thumbSrc = file.kind === 'image' ? file.url : file.thumbnailUrl;

                  return (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => onSelectDoc(file.id)}
                      className={`w-full flex items-center gap-2.5 p-2 rounded-lg text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-950 dark:text-blue-50 ring-1 ring-blue-200 dark:ring-blue-800/70'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="w-11 h-9 rounded-md overflow-hidden shrink-0 bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center">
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
                        <div className="text-[12.5px] font-medium truncate leading-snug">
                          {file.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate tabular-nums">
                          {file.kind === 'pdf' ? `PDF · ${file.pageCount} hal` : 'Foto'}
                          <span className="mx-1" aria-hidden="true">·</span>
                          {formatBytes(file.sizeBytes)}
                          {annCount > 0 && (
                            <>
                              <span className="mx-1" aria-hidden="true">·</span>
                              <span className={isActive ? 'text-blue-700 dark:text-blue-300 font-medium' : 'text-slate-600 dark:text-slate-300'}>
                                {annCount} catatan
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer drop zone CTA */}
      <div className="p-3 border-t border-slate-100 dark:border-slate-800/80">
        <button
          type="button"
          onClick={onOpenFolder}
          className="w-full flex flex-col items-center justify-center gap-1 py-3 px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 hover:bg-blue-50/60 dark:hover:bg-blue-950/30 hover:border-blue-400 dark:hover:border-blue-700 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
            <Upload className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
            <span>Buka Folder Lokal</span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
            <FolderOpen className="w-3 h-3" />
            Seret PDF &amp; foto ke layar
          </span>
        </button>
      </div>
    </aside>
  );
}
