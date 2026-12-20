import { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ScanSearch,
  Loader2,
  Square,
  MapPin,
  Check,
  AlertCircle,
  StopCircle,
} from 'lucide-react';
import {
  Annotation,
  AnnotationCategory,
  CATEGORY_META,
  DocFile,
} from '../types/doc';
import { findKeywordMatchesInPdf, KeywordMatch } from '../utils/pdfHelper';

interface AutoAnnotateModalProps {
  isOpen: boolean;
  activeDoc: DocFile | null;
  activePage: number;
  existingAnnotations: Annotation[];
  onClose: () => void;
  onApplyAnnotations: (
    items: Omit<Annotation, 'id' | 'createdAt' | 'updatedAt'>[],
    firstMatch?: { page: number; x: number; y: number }
  ) => void;
}

const PRESET_KEYWORDS = ['Q1', 'K1', 'F1', '24VDC', '400V', 'E-STOP', 'SENSOR', 'ERROR'];
const CATEGORIES: AnnotationCategory[] = ['warning', 'danger', 'info', 'ok'];

export function AutoAnnotateModal({
  isOpen,
  activeDoc,
  activePage,
  existingAnnotations,
  onClose,
  onApplyAnnotations,
}: AutoAnnotateModalProps) {
  const [keywordInput, setKeywordInput] = useState('');
  const [scope, setScope] = useState<'page' | 'all'>('page');
  const [shape, setShape] = useState<'rect' | 'pin'>('rect');
  const [category, setCategory] = useState<AnnotationCategory>('warning');
  const [customNote, setCustomNote] = useState('');
  const [wholeWord, setWholeWord] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; found: number } | null>(null);
  const [matches, setMatches] = useState<KeywordMatch[] | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cancelRef = useRef(false);

  // Reset scan state when opened on a different doc or closed
  useEffect(() => {
    if (!isOpen) {
      cancelRef.current = true;
      setIsScanning(false);
      return;
    }
    setErrorMsg(null);
    setProgress(null);
  }, [isOpen, activeDoc?.id]);

  const parsedKeywords = useMemo(
    () =>
      Array.from(
        new Set(
          keywordInput
            .split(/[,\n;]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ),
    [keywordInput]
  );

  // Check if a match already has a near-identical annotation on that page
  const isDuplicateMatch = (m: KeywordMatch) => {
    const targetX = shape === 'pin' ? m.x + m.w / 2 : m.x;
    const targetY = shape === 'pin' ? m.y + m.h / 2 : m.y;
    return existingAnnotations.some(
      (a) =>
        a.page === m.page &&
        Math.abs((a.x ?? -1) - targetX) < 0.018 &&
        Math.abs((a.y ?? -1) - targetY) < 0.018 &&
        (a.code ?? '').toLowerCase() === m.keyword.toLowerCase()
    );
  };

  const handleTogglePreset = (kw: string) => {
    setMatches(null);
    if (parsedKeywords.some((k) => k.toLowerCase() === kw.toLowerCase())) {
      setKeywordInput(parsedKeywords.filter((k) => k.toLowerCase() !== kw.toLowerCase()).join(', '));
    } else {
      setKeywordInput([...parsedKeywords, kw].join(', '));
    }
  };

  const handleScan = async () => {
    if (!activeDoc || activeDoc.kind !== 'pdf' || parsedKeywords.length === 0) return;

    cancelRef.current = false;
    setIsScanning(true);
    setErrorMsg(null);
    setMatches(null);
    setSelectedIndices(new Set());

    const pageNumbers =
      scope === 'page'
        ? [activePage]
        : Array.from({ length: activeDoc.pageCount }, (_, i) => i + 1);

    setProgress({ current: 0, total: pageNumbers.length, found: 0 });

    try {
      const found = await findKeywordMatchesInPdf({
        docId: activeDoc.id,
        url: activeDoc.url,
        keywords: parsedKeywords,
        pageNumbers,
        wholeWord,
        caseSensitive,
        maxMatches: 80,
        onProgress: (current, total, count) => {
          if (!cancelRef.current) {
            setProgress({ current, total, found: count });
          }
        },
        shouldCancel: () => cancelRef.current,
      });

      setMatches(found);
      const initialSelected = new Set<number>();
      found.forEach((m, idx) => {
        if (!isDuplicateMatch(m)) {
          initialSelected.add(idx);
        }
      });
      setSelectedIndices(initialSelected);
    } catch {
      setErrorMsg('Gagal memindai teks PDF. Pastikan dokumen tidak rusak atau terkunci.');
    } finally {
      setIsScanning(false);
    }
  };

  const handleStopScan = () => {
    cancelRef.current = true;
  };

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (!matches) return;
    if (selectedIndices.size === matches.length) {
      setSelectedIndices(new Set());
    } else {
      setSelectedIndices(new Set(matches.map((_, i) => i)));
    }
  };

  const handleApply = () => {
    if (!activeDoc || !matches || selectedIndices.size === 0) return;

    const meta = CATEGORY_META[category];
    const picked = matches.filter((_, idx) => selectedIndices.has(idx));
    const newItems: Omit<Annotation, 'id' | 'createdAt' | 'updatedAt'>[] = picked.map((m) => {
      const noteText = customNote.trim()
        ? `${customNote.trim()}\nKonteks: "${m.snippet}"`
        : `Ditemukan otomatis dari kata kunci "${m.keyword}".\nKonteks: "${m.snippet}"`;

      if (shape === 'pin') {
        return {
          docId: activeDoc.id,
          page: m.page,
          shape: 'pin',
          category,
          color: meta.color,
          code: m.matchedText,
          title: `Temuan: ${m.keyword}`,
          note: noteText,
          x: m.x + m.w / 2,
          y: m.y + m.h / 2,
        };
      }
      return {
        docId: activeDoc.id,
        page: m.page,
        shape: 'rect',
        category,
        color: meta.color,
        code: m.matchedText,
        title: `Auto: ${m.keyword}`,
        note: noteText,
        x: m.x,
        y: m.y,
        w: m.w,
        h: m.h,
      };
    });

    const first = picked[0];
    onApplyAnnotations(
      newItems,
      first ? { page: first.page, x: first.x + first.w / 2, y: first.y + first.h / 2 } : undefined
    );
    onClose();
  };

  if (!isOpen) return null;

  const isPdf = activeDoc?.kind === 'pdf';
  const progressPct = progress && progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <div
      className="absolute inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-0"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isScanning) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auto-annotate-title"
        className="w-full max-h-[calc(100%-12px-env(safe-area-inset-top))] flex flex-col bg-white dark:bg-[#131924] rounded-t-2xl border border-b-0 border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
              <ScanSearch className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="auto-annotate-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate"
              >
                Anotasi Otomatis (Kata Kunci)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {activeDoc ? `${activeDoc.name} · Hal ${activePage}` : 'Pilih dokumen terlebih dahulu'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup menu anotasi otomatis"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {!isPdf ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                <p className="font-semibold">Khusus Dokumen PDF Berteks</p>
                <p className="mt-1 opacity-90">
                  File foto (JPG/PNG) tidak memiliki lapisan teks yang bisa dipindai otomatis. Buka file PDF manual atau wiring diagram untuk menandai kata kunci secara otomatis.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Keyword input */}
              <div>
                <label
                  htmlFor="auto-kw-input"
                  className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
                >
                  Kata kunci / kode komponen
                </label>
                <input
                  id="auto-kw-input"
                  type="text"
                  value={keywordInput}
                  onChange={(e) => {
                    setKeywordInput(e.target.value);
                    setMatches(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && parsedKeywords.length > 0 && !isScanning) {
                      e.preventDefault();
                      handleScan();
                    }
                  }}
                  placeholder="Contoh: Q1, K1, 24VDC, E-STOP"
                  className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Pisahkan beberapa kata kunci dengan tanda koma (,). Pencarian berjalan langsung offline di perangkat.
                </p>

                {/* Quick preset chips */}
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {PRESET_KEYWORDS.map((kw) => {
                    const active = parsedKeywords.some((k) => k.toLowerCase() === kw.toLowerCase());
                    return (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => handleTogglePreset(kw)}
                        className={`px-2 py-1 text-[11px] font-mono rounded-md border transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {kw}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scope & Shape */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="block text-[11.5px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Cakupan Halaman
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 dark:bg-slate-900/80 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setScope('page');
                        setMatches(null);
                      }}
                      className={`py-1.5 px-1.5 text-[11.5px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        scope === 'page'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Hal {activePage}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setScope('all');
                        setMatches(null);
                      }}
                      className={`py-1.5 px-1.5 text-[11.5px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        scope === 'all'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Semua ({activeDoc.pageCount})
                    </button>
                  </div>
                </div>

                <div>
                  <span className="block text-[11.5px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Bentuk Penanda
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 dark:bg-slate-900/80 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setShape('rect')}
                      className={`py-1.5 px-1.5 text-[11.5px] font-medium rounded-md inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                        shape === 'rect'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Square className="w-3 h-3" />
                      Kotak
                    </button>
                    <button
                      type="button"
                      onClick={() => setShape('pin')}
                      className={`py-1.5 px-1.5 text-[11.5px] font-medium rounded-md inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                        shape === 'pin'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <MapPin className="w-3 h-3" />
                      Pin
                    </button>
                  </div>
                </div>
              </div>

              {/* Category color */}
              <div>
                <span className="block text-[11.5px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Kategori Warna
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {CATEGORIES.map((cat) => {
                    const meta = CATEGORY_META[cat];
                    const active = category === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'border-slate-900 dark:border-slate-100 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-50'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span>
                          {cat === 'info' ? 'Info' : cat === 'warning' ? 'Cek' : cat === 'danger' ? 'Bahaya' : 'OK'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional custom note */}
              <div>
                <label
                  htmlFor="auto-note-input"
                  className="block text-[11.5px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Catatan tambahan (opsional)
                </label>
                <input
                  id="auto-note-input"
                  type="text"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="Contoh: Periksa kekencangan terminal & tegangan"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                />
              </div>

              {/* Matching options */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wholeWord}
                    onChange={(e) => {
                      setWholeWord(e.target.checked);
                      setMatches(null);
                    }}
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600"
                  />
                  <span>Kata utuh saja</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => {
                      setCaseSensitive(e.target.checked);
                      setMatches(null);
                    }}
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600"
                  />
                  <span>Peka huruf besar/kecil</span>
                </label>
              </div>

              {/* Scan Progress */}
              {isScanning && progress && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/30 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 font-medium text-blue-800 dark:text-blue-200 tabular-nums">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Memindai hal {progress.current}/{progress.total} ({progress.found} ditemukan)
                    </span>
                    <button
                      type="button"
                      onClick={handleStopScan}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      Hentikan
                    </button>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-blue-200/70 dark:bg-blue-900/60 overflow-hidden">
                    <div
                      className="h-full bg-blue-700 dark:bg-blue-400 transition-all duration-150"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Error */}
              {errorMsg && (
                <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {errorMsg}
                </div>
              )}

              {/* Results Preview */}
              {matches !== null && !isScanning && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                      {matches.length === 0
                        ? 'Tidak ada kecocokan ditemukan'
                        : `${matches.length} lokasi ditemukan${matches.length >= 80 ? ' (maks 80)' : ''}`}
                    </span>
                    {matches.length > 0 && (
                      <button
                        type="button"
                        onClick={toggleSelectAll}
                        className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {selectedIndices.size === matches.length ? 'Kosongkan' : 'Pilih semua'}
                      </button>
                    )}
                  </div>

                  {matches.length > 0 && (
                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {matches.map((m, idx) => {
                        const checked = selectedIndices.has(idx);
                        const duplicate = isDuplicateMatch(m);
                        return (
                          <button
                            key={`${m.page}-${m.keyword}-${idx}`}
                            type="button"
                            onClick={() => toggleIndex(idx)}
                            className={`w-full text-left px-3 py-2 flex items-start gap-2.5 transition-colors cursor-pointer ${
                              checked
                                ? 'bg-blue-50/40 dark:bg-blue-950/20'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                checked
                                  ? 'bg-blue-700 border-blue-700 text-white'
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                  {m.matchedText}
                                </span>
                                <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                  Hal {m.page}
                                </span>
                                {duplicate && (
                                  <span className="text-[10px] text-amber-700 dark:text-amber-400">
                                    sudah ditandai
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {m.snippet}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Tutup
          </button>

          {isPdf && (
            <>
              <button
                type="button"
                onClick={handleScan}
                disabled={isScanning || parsedKeywords.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {isScanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanSearch className="w-3.5 h-3.5" />
                )}
                <span>{matches !== null ? 'Pindai Ulang' : 'Cari Kata Kunci'}</span>
              </button>

              {matches !== null && matches.length > 0 && (
                <button
                  type="button"
                  onClick={handleApply}
                  disabled={selectedIndices.size === 0 || isScanning}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer tabular-nums"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Tambahkan {selectedIndices.size} Anotasi</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
