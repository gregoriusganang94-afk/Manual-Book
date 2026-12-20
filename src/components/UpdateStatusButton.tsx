import { useEffect, useRef, useState } from 'react';
import {
  RefreshCw,
  CheckCircle2,
  ArrowUpCircle,
  WifiOff,
  AlertCircle,
  X,
  RotateCcw,
} from 'lucide-react';
import {
  AppVersionInfo,
  UpdateStatus,
  formatIndonesianDateTime,
  formatShortTime,
} from '../hooks/useAppUpdate';

interface UpdateStatusButtonProps {
  currentVersion: string;
  currentBuildId: string;
  currentBuiltAt: string;
  remoteInfo: AppVersionInfo | null;
  status: UpdateStatus;
  statusNote: string;
  lastCheckedAt: number | null;
  onCheckUpdate: () => void;
  onApplyUpdate: () => void;
  onForceResetCache: () => void;
}

export function UpdateStatusButton({
  currentVersion,
  currentBuildId,
  currentBuiltAt,
  remoteInfo,
  status,
  statusNote,
  lastCheckedAt,
  onCheckUpdate,
  onApplyUpdate,
  onForceResetCache,
}: UpdateStatusButtonProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const isBusy = status === 'checking' || status === 'updating';
  const hasUpdate = status === 'update-available';

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const statusMeta = (() => {
    switch (status) {
      case 'update-available':
        return {
          label: remoteInfo ? `Update tersedia: v${remoteInfo.version}` : 'Update tersedia',
          className:
            'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800/80 text-blue-800 dark:text-blue-200',
          Icon: ArrowUpCircle,
          iconClass: 'text-blue-600 dark:text-blue-400',
        };
      case 'up-to-date':
        return {
          label: 'Versi terbaru',
          className:
            'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200',
          Icon: CheckCircle2,
          iconClass: 'text-emerald-600 dark:text-emerald-400',
        };
      case 'checking':
        return {
          label: 'Memeriksa update...',
          className:
            'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200',
          Icon: RefreshCw,
          iconClass: 'text-blue-600 dark:text-blue-400 animate-spin',
        };
      case 'updating':
        return {
          label: 'Memperbarui aplikasi...',
          className:
            'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800/80 text-blue-800 dark:text-blue-200',
          Icon: RefreshCw,
          iconClass: 'text-blue-600 dark:text-blue-400 animate-spin',
        };
      case 'offline':
        return {
          label: 'Mode offline',
          className:
            'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/80 text-amber-800 dark:text-amber-200',
          Icon: WifiOff,
          iconClass: 'text-amber-600 dark:text-amber-400',
        };
      case 'error':
        return {
          label: 'Gagal memeriksa update',
          className:
            'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800/80 text-red-800 dark:text-red-200',
          Icon: AlertCircle,
          iconClass: 'text-red-600 dark:text-red-400',
        };
      default:
        return {
          label: 'Siap memeriksa update',
          className:
            'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200',
          Icon: CheckCircle2,
          iconClass: 'text-slate-400 dark:text-slate-500',
        };
    }
  })();

  const StatusIcon = statusMeta.Icon;

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Cek update (v${currentVersion})`}
        aria-label={`Cek update aplikasi, versi saat ini ${currentVersion}`}
        aria-expanded={open}
        className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
          hasUpdate
            ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60'
            : open
              ? 'text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        <RefreshCw className={`w-5 h-5 ${isBusy ? 'animate-spin' : ''}`} strokeWidth={2.1} />
        {hasUpdate && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-blue-600 ring-2 ring-white dark:ring-[#131924]"
          />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Status versi dan pembaruan aplikasi"
          className="fixed top-[calc(4.25rem+env(safe-area-inset-top))] left-1/2 -translate-x-1/2 w-[calc(100vw-1.5rem)] max-w-[22.5rem] rounded-2xl bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-700 shadow-2xl z-50 p-4 space-y-3"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-50">
              Versi &amp; Update Aplikasi
            </h3>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Tutup panel update"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Current Version Details */}
          <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-2.5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Versi saat ini</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                v{currentVersion}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Build ID</span>
              <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums">
                {currentBuildId}
              </span>
            </div>
            {currentBuiltAt && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Rilis</span>
                <span className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  {formatIndonesianDateTime(currentBuiltAt)}
                </span>
              </div>
            )}
            {lastCheckedAt && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400">Terakhir dicek</span>
                <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  {formatShortTime(lastCheckedAt)}
                </span>
              </div>
            )}
          </div>

          {/* Live Status Box */}
          <div className={`rounded-lg border p-2.5 flex items-start gap-2 text-xs ${statusMeta.className}`}>
            <StatusIcon className={`w-4 h-4 shrink-0 mt-0.5 ${statusMeta.iconClass}`} />
            <div className="min-w-0">
              <p className="font-semibold leading-snug">{statusMeta.label}</p>
              {statusNote && (
                <p className="text-[11px] opacity-85 mt-0.5 leading-relaxed">{statusNote}</p>
              )}
            </div>
          </div>

          {/* Primary Action */}
          <div className="space-y-1.5">
            {hasUpdate ? (
              <button
                type="button"
                onClick={onApplyUpdate}
                disabled={isBusy}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <ArrowUpCircle className="w-3.5 h-3.5" />
                <span>Perbarui Sekarang</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onCheckUpdate}
                disabled={isBusy}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 text-white dark:text-slate-900 text-xs font-semibold transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                <span>{isBusy ? 'Memeriksa...' : 'Cek Update Sekarang'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onForceResetCache}
              disabled={isBusy}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-600 dark:text-slate-300 text-[11.5px] font-medium transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Bersihkan Cache &amp; Muat Ulang</span>
            </button>
            <p className="text-[10.5px] text-center text-slate-400 dark:text-slate-500">
              Catatan &amp; anotasi Anda tetap tersimpan aman.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
