import { useMemo, useRef, useState } from 'react';
import {
  Search,
  Trash2,
  Download,
  Upload,
  MapPin,
  Square,
  MoveUpRight,
  Minus,
  Pencil,
  RotateCcw,
  RefreshCw,
  ScanSearch,
  PanelRightClose,
} from 'lucide-react';
import {
  Annotation,
  AnnotationCategory,
  CATEGORY_META,
  CategoryFilter,
  DocFile,
  formatBytes,
} from '../types/doc';

interface InspectorPanelProps {
  activeDoc: DocFile | null;
  activePage: number;
  pageAnnotations: Annotation[];
  docAnnotations: Annotation[];
  selectedAnnotationId: string | null;
  allAnnotationsCount: number;
  isAdmin?: boolean;
  onSelectAnnotation: (ann: Annotation, jumpTo: boolean) => void;
  onUpdateAnnotation: (id: string, patch: Partial<Annotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onClearPageAnnotations: () => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onExportPng: () => void;
  onOpenAutoAnnotate: () => void;
  onClose?: () => void;
  appVersionInfo?: {
    currentVersion: string;
    currentBuildId: string;
    statusLabel: string;
    hasUpdate: boolean;
    isBusy: boolean;
    onCheckUpdate: () => void;
    onApplyUpdate: () => void;
  };
}

const SHAPE_LABEL: Record<Annotation['shape'], string> = {
  pin: 'Pin',
  rect: 'Kotak',
  arrow: 'Panah',
  line: 'Garis',
  pen: 'Coret',
};

const SHAPE_ICON: Record<Annotation['shape'], typeof MapPin> = {
  pin: MapPin,
  rect: Square,
  arrow: MoveUpRight,
  line: Minus,
  pen: Pencil,
};

export function InspectorPanel({
  activeDoc,
  activePage,
  pageAnnotations,
  docAnnotations,
  selectedAnnotationId,
  allAnnotationsCount,
  isAdmin = false,
  onSelectAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onClearPageAnnotations,
  onExportJson,
  onImportJson,
  onExportPng,
  onOpenAutoAnnotate,
  onClose,
  appVersionInfo,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<'annotations' | 'info'>('annotations');
  const [scope, setScope] = useState<'all' | 'page'>('all');
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<CategoryFilter>('all');
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const isMultiPage = Boolean(activeDoc && activeDoc.pageCount > 1);
  const sourceList = isMultiPage && scope === 'all' ? docAnnotations : pageAnnotations;

  // Build pin numbers per page so list matches canvas pin badges
  const pinNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    const counterByPage = new Map<number, number>();
    for (const a of docAnnotations) {
      if (a.shape === 'pin') {
        const next = (counterByPage.get(a.page) ?? 0) + 1;
        counterByPage.set(a.page, next);
        map.set(a.id, next);
      }
    }
    return map;
  }, [docAnnotations]);

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = sourceList.filter((a) => {
      if (catFilter !== 'all' && a.category !== catFilter) return false;
      if (
        q &&
        !a.title.toLowerCase().includes(q) &&
        !(a.code ?? '').toLowerCase().includes(q) &&
        !a.note.toLowerCase().includes(q) &&
        !String(a.page).includes(q)
      ) {
        return false;
      }
      return true;
    });
    return [...list].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
  }, [sourceList, query, catFilter]);

  const selectedAnn = useMemo(
    () => docAnnotations.find((a) => a.id === selectedAnnotationId) ?? null,
    [docAnnotations, selectedAnnotationId]
  );

  const handleJsonChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportJson(file);
    }
    e.target.value = '';
  };

  return (
    <aside className="w-[86vw] max-w-[21rem] shrink-0 bg-white dark:bg-[#131924] border-l border-slate-200 dark:border-slate-800 flex flex-col h-full overflow-hidden shadow-2xl pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {/* Top tab switch + close button */}
      <div className="px-3.5 pt-3 pb-2.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center gap-2">
        <div className="flex-1 grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('annotations')}
            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap cursor-pointer ${
              tab === 'annotations'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Anotasi ({docAnnotations.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('info')}
            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'info'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {isAdmin ? 'Detail & Ekspor' : 'Info File'}
          </button>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Tutup panel anotasi ke samping"
            aria-label="Tutup panel anotasi"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {tab === 'annotations' ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Scope + Search + Category filter */}
          <div className="px-4 pt-3 pb-2.5 border-b border-slate-100 dark:border-slate-800/80 space-y-2.5">
            {isMultiPage && (
              <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100/90 dark:bg-slate-900/70 rounded-md">
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`py-1 text-[0.6875rem] font-medium rounded transition-colors tabular-nums cursor-pointer ${
                    scope === 'all'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Semua Hal ({docAnnotations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setScope('page')}
                  className={`py-1 text-[0.6875rem] font-medium rounded transition-colors tabular-nums cursor-pointer ${
                    scope === 'page'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Hal {activePage} ({pageAnnotations.length})
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onOpenAutoAnnotate}
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-blue-200 dark:border-blue-800/80 bg-blue-50/90 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors cursor-pointer"
            >
              <ScanSearch className="w-3.5 h-3.5" />
              <span>Anotasi Otomatis (Kata Kunci)</span>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari kode (-Q1, 1601) atau catatan..."
                aria-label="Cari anotasi"
                className="w-full pl-8 pr-3 py-1.5 text-[0.78rem] bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'danger', label: 'Bahaya' },
                  { id: 'warning', label: 'Perhatian' },
                  { id: 'info', label: 'Info' },
                  { id: 'ok', label: 'OK' },
                ] as const
              ).map((item) => {
                const active = catFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCatFilter(item.id)}
                    className={`px-2 py-1 text-[0.6875rem] font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Annotation list */}
          <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-1.5">
            {filteredList.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <p className="text-[0.8125rem] font-medium text-slate-700 dark:text-slate-300">
                  {sourceList.length === 0
                    ? 'Belum ada anotasi'
                    : 'Tidak ada anotasi cocok'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                  {sourceList.length === 0
                    ? 'Pilih alat Pin (P), Kotak (R), Panah (A), atau Coret (D) di toolbar atas lalu klik langsung di halaman.'
                    : 'Coba ubah filter kategori atau kata kunci pencarian.'}
                </p>
              </div>
            ) : (
              filteredList.map((ann) => {
                const isSelected = ann.id === selectedAnnotationId;
                const isSamePage = ann.page === activePage;
                const meta = CATEGORY_META[ann.category];
                const pinNum = pinNumberMap.get(ann.id);
                const ShapeIcon = SHAPE_ICON[ann.shape];

                return (
                  <button
                    key={ann.id}
                    type="button"
                    onClick={() => onSelectAnnotation(ann, true)}
                    className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/40 border-blue-300 dark:border-blue-800'
                        : 'bg-white dark:bg-[#131924] border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-[0.6875rem] font-bold text-white tabular-nums mt-0.5"
                        style={{ backgroundColor: ann.color }}
                      >
                        {pinNum != null ? pinNum : <ShapeIcon className="w-3 h-3" />}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-1.5">
                          {ann.code && (
                            <span className="font-mono text-[0.6875rem] font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                              {ann.code}
                            </span>
                          )}
                          <span className="text-[0.78rem] font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {ann.title || 'Catatan tanpa judul'}
                          </span>
                        </div>
                        {ann.note && (
                          <p className="text-[0.72rem] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                            {ann.note}
                          </p>
                        )}
                        <div className="text-[0.656rem] text-slate-400 dark:text-slate-500 mt-1.5 tabular-nums">
                          {isMultiPage && (
                            <>
                              <span
                                className={
                                  isSamePage
                                    ? 'text-blue-700 dark:text-blue-400 font-semibold'
                                    : 'text-slate-600 dark:text-slate-300 font-medium'
                                }
                              >
                                Hal {ann.page}
                              </span>
                              <span className="mx-1" aria-hidden="true">·</span>
                            </>
                          )}
                          <span>{meta.label}</span>
                          <span className="mx-1" aria-hidden="true">·</span>
                          <span>{SHAPE_LABEL[ann.shape]}</span>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Inline Editor (Admin) or Read-Only View (Member) for Selected Annotation */}
          {selectedAnn && (
            <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {isAdmin ? `Edit Anotasi · Hal ${selectedAnn.page}` : `Detail Anotasi · Hal ${selectedAnn.page}`}
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onDeleteAnnotation(selectedAnn.id)}
                    title="Hapus anotasi ini"
                    aria-label="Hapus anotasi ini"
                    className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus
                  </button>
                )}
              </div>

              {isAdmin ? (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={selectedAnn.code ?? ''}
                      onChange={(e) => onUpdateAnnotation(selectedAnn.id, { code: e.target.value })}
                      placeholder="Kode"
                      aria-label="Kode komponen"
                      className="col-span-1 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                    />
                    <input
                      type="text"
                      value={selectedAnn.title}
                      onChange={(e) => onUpdateAnnotation(selectedAnn.id, { title: e.target.value })}
                      placeholder="Judul catatan"
                      aria-label="Judul catatan"
                      className="col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                    />
                  </div>

                  <div className="flex items-center gap-1">
                    {(['info', 'warning', 'danger', 'ok'] as AnnotationCategory[]).map((cat) => {
                      const meta = CATEGORY_META[cat];
                      const active = selectedAnn.category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() =>
                            onUpdateAnnotation(selectedAnn.id, { category: cat, color: meta.color })
                          }
                          className={`flex-1 py-1 text-[0.656rem] font-medium rounded-md border transition-colors cursor-pointer ${
                            active
                              ? `${meta.bgLight} ${meta.textLight} ${meta.bgDark} ${meta.textDark} border-current`
                              : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800'
                          }`}
                        >
                          {cat === 'info' ? 'Info' : cat === 'warning' ? 'Cek' : cat === 'danger' ? 'Bahaya' : 'OK'}
                        </button>
                      );
                    })}
                  </div>

                  <textarea
                    value={selectedAnn.note}
                    onChange={(e) => onUpdateAnnotation(selectedAnn.id, { note: e.target.value })}
                    rows={3}
                    placeholder="Tulis keterangan teknis, kode fault, tegangan, atau catatan pengecekan..."
                    aria-label="Isi catatan teknis"
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 resize-none leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </>
              ) : (
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    {selectedAnn.code && (
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {selectedAnn.code}
                      </span>
                    )}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {selectedAnn.title || 'Catatan tanpa judul'}
                    </span>
                  </div>
                  {selectedAnn.note && (
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {selectedAnn.note}
                    </p>
                  )}
                  <p className="text-[0.656rem] text-slate-400 dark:text-slate-500">
                    {CATEGORY_META[selectedAnn.category].label}
                    {selectedAnn.createdBy ? ` · oleh @${selectedAnn.createdBy}` : ''} · Mode baca
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Footer clear action */}
          {pageAnnotations.length > 0 && !selectedAnn && (
            <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
              <span className="text-[0.6875rem] text-slate-500 dark:text-slate-400 tabular-nums">
                Sinkron otomatis ke cloud
              </span>
              {isAdmin && (
                <button
                  type="button"
                  onClick={onClearPageAnnotations}
                  className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Hapus Hal {activePage}
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Info & Export Tab */
        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {activeDoc && (
            <div>
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2.5">
                Informasi File Aktif
              </h3>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                  <dt className="text-slate-500 dark:text-slate-400">Nama</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-medium text-right break-all">
                    {activeDoc.name}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                  <dt className="text-slate-500 dark:text-slate-400">Format</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-mono">
                    {activeDoc.kind === 'pdf' ? 'PDF' : activeDoc.mimeType.replace('image/', '').toUpperCase()}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                  <dt className="text-slate-500 dark:text-slate-400">Ukuran</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                    {formatBytes(activeDoc.sizeBytes)}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                  <dt className="text-slate-500 dark:text-slate-400">Halaman</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                    {activePage} / {activeDoc.pageCount}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-1">
                  <dt className="text-slate-500 dark:text-slate-400">Total Anotasi File</dt>
                  <dd className="text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                    {docAnnotations.length}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {/* Export / Import (Admin only) */}
          {isAdmin && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Bagikan &amp; Cadangkan Anotasi
              </h3>
              <p className="text-[0.72rem] text-slate-500 dark:text-slate-400 leading-relaxed">
                Semua catatan otomatis tersinkron ke cloud ({allAnnotationsCount} anotasi). Ekspor ke PNG untuk dibagikan atau JSON untuk cadangan.
              </p>
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={onExportPng}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh Halaman Beranotasi (PNG)
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onExportJson}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Ekspor JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Impor JSON
                  </button>
                  <input
                    ref={jsonInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleJsonChange}
                    className="hidden"
                  />
                </div>
              </div>
            </div>
          )}

          {appVersionInfo && (
            <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Versi Aplikasi
                </h3>
                <span className="font-mono text-[0.6875rem] font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                  v{appVersionInfo.currentVersion}
                </span>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p
                    className={`text-[0.72rem] font-medium truncate ${
                      appVersionInfo.hasUpdate
                        ? 'text-blue-700 dark:text-blue-400'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {appVersionInfo.statusLabel}
                  </p>
                  <p className="font-mono text-[0.625rem] text-slate-400 dark:text-slate-500 tabular-nums truncate">
                    Build {appVersionInfo.currentBuildId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={
                    appVersionInfo.hasUpdate
                      ? appVersionInfo.onApplyUpdate
                      : appVersionInfo.onCheckUpdate
                  }
                  disabled={appVersionInfo.isBusy}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[0.6875rem] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60 ${
                    appVersionInfo.hasUpdate
                      ? 'bg-blue-700 hover:bg-blue-800 text-white'
                      : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <RefreshCw className={`w-3 h-3 ${appVersionInfo.isBusy ? 'animate-spin' : ''}`} />
                  <span>{appVersionInfo.hasUpdate ? 'Perbarui' : 'Cek Update'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
