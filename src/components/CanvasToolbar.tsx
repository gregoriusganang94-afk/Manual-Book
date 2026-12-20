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
  onRotate: () => void;
  onToggleMinimap: () => void;
  onToggleFocusMode: () => void;
  onExportPng: () => void;
  onOpenAutoAnnotate: () => void;
}

const TOOLS: { id: AnnotationTool; label: string; icon: typeof MousePointer2 }[] = [
  { id: 'select', label: 'Pilih / Geser', icon: MousePointer2 },
  { id: 'pin', label: 'Pin Catatan', icon: MapPin },
  { id: 'rect', label: 'Kotak Area', icon: Square },
  { id: 'arrow', label: 'Panah', icon: MoveUpRight },
  { id: 'line', label: 'Garis', icon: Minus },
  { id: 'pen', label: 'Coret', icon: Pencil },
];

const CATEGORIES: AnnotationCategory[] = ['info', 'warning', 'danger', 'ok'];

export function CanvasToolbar({
  activeTool,
  activeCategory,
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
  onRotate,
  onToggleMinimap,
  onToggleFocusMode,
  onExportPng,
  onOpenAutoAnnotate,
}: CanvasToolbarProps) {
  return (
    <div className="shrink-0 bg-white dark:bg-[#131924] border-b border-slate-200/90 dark:border-slate-800 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      {/* Row 1: Annotation tools + category colors + Auto button (all visible, zero clipping) */}
      <div className="h-[46px] px-1.5 min-[400px]:px-2 flex items-center justify-between gap-1">
        <div className="flex items-center gap-0.5 shrink-0">
          {TOOLS.map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onSelectTool(tool.id)}
                title={tool.label}
                aria-label={tool.label}
                className={`w-7 min-[400px]:w-8 h-8 rounded-lg flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  active
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-[15px] h-[15px]" />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-0.5 min-[400px]:gap-1 shrink-0">
          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 shrink-0 mr-0.5" />

          {/* Category color dots */}
          <div className="flex items-center gap-0 shrink-0" role="group" aria-label="Warna penanda anotasi">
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
                  className={`w-[22px] min-[400px]:w-6 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-300 dark:ring-slate-600'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className={`w-3 h-3 rounded-full block transition-transform ${active ? 'scale-115' : ''}`}
                    style={{ backgroundColor: meta.color }}
                  />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onOpenAutoAnnotate}
            title="Anotasi otomatis kata kunci"
            aria-label="Anotasi otomatis kata kunci"
            className="inline-flex items-center gap-1 px-2 min-[400px]:px-2.5 h-8 rounded-lg text-[11px] min-[400px]:text-[11.5px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200/80 dark:border-blue-800/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer ml-0.5"
          >
            <ScanSearch className="w-3.5 h-3.5 shrink-0" />
            <span>Auto</span>
          </button>
        </div>
      </div>

      {/* Row 2: Secondary actions evenly spaced for comfortable thumb reach */}
      <div className="h-[38px] px-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-1 bg-slate-50/60 dark:bg-[#10151f]/60">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Urungkan"
            aria-label="Urungkan"
            className="w-9 h-7 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Ulangi"
            aria-label="Ulangi"
            className="w-9 h-7 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0" />
          <button
            type="button"
            onClick={onToggleAnnotations}
            title={showAnnotations ? 'Sembunyikan anotasi' : 'Tampilkan anotasi'}
            aria-label={showAnnotations ? 'Sembunyikan anotasi' : 'Tampilkan anotasi'}
            className={`w-9 h-7 rounded-lg flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
              showAnnotations
                ? 'text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800'
                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
            }`}
          >
            {showAnnotations ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onRotate}
            title="Putar 90°"
            aria-label="Putar 90 derajat"
            className="w-9 h-7 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleMinimap}
            title="Mini View"
            aria-label="Peta mini"
            className={`w-9 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              showMinimap
                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
            }`}
          >
            <Map className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onExportPng}
            title="Unduh PNG beranotasi"
            aria-label="Unduh PNG beranotasi"
            className="w-9 h-7 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleFocusMode}
            title={isFocusMode ? 'Keluar mode fokus' : 'Mode fokus baca'}
            aria-label={isFocusMode ? 'Keluar mode fokus' : 'Mode fokus baca'}
            className="w-9 h-7 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {isFocusMode ? <Shrink className="w-3.5 h-3.5" /> : <Expand className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
}
