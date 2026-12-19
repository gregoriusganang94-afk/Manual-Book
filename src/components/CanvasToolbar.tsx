import {
  MousePointer2,
  MapPin,
  Square,
  MoveUpRight,
  Minus,
  Pencil,
  Undo2,
  Redo2,
  Eye,
  EyeOff,
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCw,
  Map,
  Expand,
  Shrink,
  Download,
  ScanSearch,
} from 'lucide-react';
import { AnnotationCategory, AnnotationTool, CATEGORY_META } from '../types/doc';

interface CanvasToolbarProps {
  activeTool: AnnotationTool;
  activeCategory: AnnotationCategory;
  zoom: number;
  showAnnotations: boolean;
  showMinimap: boolean;
  isFocusMode: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onSelectTool: (tool: AnnotationTool) => void;
  onSelectCategory: (cat: AnnotationCategory) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleAnnotations: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  onReset100: () => void;
  onRotate: () => void;
  onToggleMinimap: () => void;
  onToggleFocusMode: () => void;
  onExportPng: () => void;
  onOpenAutoAnnotate: () => void;
}

const TOOLS: { id: AnnotationTool; label: string; shortcut: string; icon: typeof MousePointer2 }[] = [
  { id: 'select', label: 'Pilih / Geser', shortcut: 'V', icon: MousePointer2 },
  { id: 'pin', label: 'Pin Catatan', shortcut: 'P', icon: MapPin },
  { id: 'rect', label: 'Kotak Area', shortcut: 'R', icon: Square },
  { id: 'arrow', label: 'Panah', shortcut: 'A', icon: MoveUpRight },
  { id: 'line', label: 'Garis', shortcut: 'L', icon: Minus },
  { id: 'pen', label: 'Coret', shortcut: 'D', icon: Pencil },
];

const CATEGORIES: AnnotationCategory[] = ['info', 'warning', 'danger', 'ok'];

export function CanvasToolbar({
  activeTool,
  activeCategory,
  zoom,
  showAnnotations,
  showMinimap,
  isFocusMode,
  canUndo,
  canRedo,
  onSelectTool,
  onSelectCategory,
  onUndo,
  onRedo,
  onToggleAnnotations,
  onZoomIn,
  onZoomOut,
  onFitView,
  onReset100,
  onRotate,
  onToggleMinimap,
  onToggleFocusMode,
  onExportPng,
  onOpenAutoAnnotate,
}: CanvasToolbarProps) {
  return (
    <div className="h-12 shrink-0 bg-white dark:bg-[#131924] border-b border-slate-200 dark:border-slate-800 px-3 flex items-center justify-between gap-3 overflow-x-auto">
      {/* Left: Drawing & Annotation Tools */}
      <div className="flex items-center gap-1 shrink-0">
        {TOOLS.map((tool) => {
          const Icon = tool.icon;
          const active = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              onClick={() => onSelectTool(tool.id)}
              title={`${tool.label} (${tool.shortcut})`}
              aria-label={`${tool.label} (${tool.shortcut})`}
              className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{tool.label}</span>
            </button>
          );
        })}

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1.5 shrink-0" />

        {/* Active annotation category color selector */}
        <div className="flex items-center gap-1" role="group" aria-label="Warna penanda anotasi">
          {CATEGORIES.map((cat) => {
            const meta = CATEGORY_META[cat];
            const active = activeCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onSelectCategory(cat)}
                title={meta.label}
                aria-label={meta.label}
                className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-300 dark:ring-slate-600'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full block transition-transform ${active ? 'scale-110' : ''}`}
                  style={{ backgroundColor: meta.color }}
                />
              </button>
            );
          })}
        </div>

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1.5 shrink-0" />

        {/* Undo / Redo / Toggle Visibility */}
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title="Urungkan (Ctrl+Z)"
          aria-label="Urungkan"
          className="w-8 h-8 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          title="Ulangi (Ctrl+Y)"
          aria-label="Ulangi"
          className="w-8 h-8 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <Redo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleAnnotations}
          title={showAnnotations ? 'Sembunyikan semua anotasi' : 'Tampilkan anotasi'}
          aria-label={showAnnotations ? 'Sembunyikan semua anotasi' : 'Tampilkan anotasi'}
          className={`inline-flex items-center gap-1 px-2 h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showAnnotations
              ? 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
          }`}
        >
          {showAnnotations ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          <span className="hidden lg:inline">{showAnnotations ? 'Anotasi Aktif' : 'Disembunyikan'}</span>
        </button>
        <button
          type="button"
          onClick={onOpenAutoAnnotate}
          title="Anotasi otomatis berdasarkan kata kunci"
          aria-label="Anotasi otomatis berdasarkan kata kunci"
          className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-md text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200/80 dark:border-blue-800/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ScanSearch className="w-3.5 h-3.5" />
          <span>Otomatis</span>
        </button>
      </div>

      {/* Right: Zoom, Rotate, Minimap, Export, Focus */}
      <div className="flex items-center gap-1 shrink-0">
        <div className="hidden md:flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onZoomOut}
          title="Perkecil (-)"
          aria-label="Perkecil"
          className="w-8 h-8 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onReset100}
          title="Klik untuk skala 100%"
          className="min-w-[54px] h-8 px-1.5 rounded-md font-mono text-xs font-medium tabular-nums text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {Math.round(zoom * 100)}%
        </button>

        <button
          type="button"
          onClick={onZoomIn}
          title="Perbesar (+)"
          aria-label="Perbesar"
          className="w-8 h-8 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onFitView}
          title="Sesuaikan layar (0)"
          aria-label="Sesuaikan layar"
          className="inline-flex items-center gap-1 px-2 h-8 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Pas</span>
        </button>
        </div>

        <button
          type="button"
          onClick={onRotate}
          title="Putar 90° searah jarum jam"
          aria-label="Putar 90 derajat"
          className="w-8 h-8 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />

        <button
          type="button"
          onClick={onToggleMinimap}
          title="Tampilkan / sembunyikan peta mini"
          aria-label="Peta mini"
          className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            showMinimap
              ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
              : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Map className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onExportPng}
          title="Unduh gambar beranotasi (PNG)"
          aria-label="Unduh PNG beranotasi"
          className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-md text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Simpan PNG</span>
        </button>

        <button
          type="button"
          onClick={onToggleFocusMode}
          title={isFocusMode ? 'Keluar mode fokus' : 'Mode fokus baca layar penuh'}
          aria-label={isFocusMode ? 'Keluar mode fokus' : 'Mode fokus baca'}
          className="w-8 h-8 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {isFocusMode ? <Shrink className="w-3.5 h-3.5" /> : <Expand className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
}
