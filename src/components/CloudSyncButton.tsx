import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudOff,
  Loader2,
  LogOut,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  X,
  Users,
  Shield,
  User as UserIcon,
  KeyRound,
} from 'lucide-react';
import type { AppAccount } from '../services/authAccounts';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface CloudSyncProps {
  account: AppAccount;
  isAdmin: boolean;
  syncStatus: CloudSyncStatus;
  lastSyncedAt: number | null;
  syncNote: string | null;
  cloudDocCount: number;
  cloudAnnCount: number;
  storageUnavailable: boolean;
  onSignOut: () => void;
  onSyncNow: () => void;
  onOpenAccountManager: () => void;
}

function formatSyncTime(ts: number | null): string {
  if (!ts) return 'Belum sinkron';
  try {
    return new Date(ts).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Baru saja';
  }
}

export function CloudSyncButton({
  account,
  isAdmin,
  syncStatus,
  lastSyncedAt,
  syncNote,
  cloudDocCount,
  cloudAnnCount,
  storageUnavailable,
  onSignOut,
  onSyncNow,
  onOpenAccountManager,
}: CloudSyncProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const badgeClass =
    syncStatus === 'error'
      ? 'bg-red-500'
      : syncStatus === 'offline'
      ? 'bg-amber-500'
      : syncStatus === 'syncing'
      ? 'bg-blue-500'
      : 'bg-emerald-500';

  const buttonTitle =
    syncStatus === 'syncing'
      ? 'Menyinkronkan otomatis ke Cloud...'
      : syncStatus === 'error'
      ? 'Sinkronisasi Cloud bermasalah'
      : syncStatus === 'offline'
      ? 'Mode offline'
      : `Akun ${account.username} · Tersinkron otomatis`;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={buttonTitle}
        aria-label={buttonTitle}
        className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
          open
            ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60'
            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        {syncStatus === 'syncing' ? (
          <Loader2 className="w-5 h-5 animate-spin" strokeWidth={2.1} />
        ) : syncStatus === 'offline' ? (
          <CloudOff className="w-5 h-5" strokeWidth={2.1} />
        ) : (
          <Cloud className="w-5 h-5" strokeWidth={2.1} />
        )}
        <span
          aria-hidden="true"
          className={`absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-[#131924] ${badgeClass}`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Akun dan Sinkronisasi Cloud"
          className="fixed left-1/2 -translate-x-1/2 top-[calc(4.25rem+env(safe-area-inset-top))] z-50 w-[calc(100vw-1.5rem)] max-w-[22.5rem] rounded-2xl bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                  isAdmin
                    ? 'bg-blue-700 text-white'
                    : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-100'
                }`}
              >
                {isAdmin ? <Shield className="w-4 h-4" /> : <UserIcon className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {account.displayName}
                </h2>
                <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400 truncate font-mono">
                  @{account.username} · {isAdmin ? 'Admin' : 'Anggota'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Tutup panel akun"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!isAdmin && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2 text-[0.6875rem] text-slate-600 dark:text-slate-300 leading-relaxed">
              Akses anggota: lihat file tersedia, unggah file baru yang belum ada, dan tambah anotasi baru.
            </div>
          )}

          {isAdmin && account.isDefaultAdmin && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-3 py-2 text-[0.6875rem] text-amber-800 dark:text-amber-300 leading-snug">
              <KeyRound className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>Segera ganti password bawaan admin lewat menu <strong>Kelola Akun</strong>.</span>
            </div>
          )}

          {/* Status summary */}
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 py-2 px-2">
              <p className="text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {cloudDocCount}
              </p>
              <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400">
                File Cloud
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 py-2 px-2">
              <p className="text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {cloudAnnCount}
              </p>
              <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400">
                Anotasi Cloud
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[0.72rem] px-1">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
              {syncStatus === 'syncing' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              ) : syncStatus === 'error' ? (
                <AlertCircle className="w-3.5 h-3.5 text-red-500" />
              ) : syncStatus === 'offline' ? (
                <CloudOff className="w-3.5 h-3.5 text-amber-500" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>
                {syncNote ||
                  (syncStatus === 'syncing'
                    ? 'Menyinkronkan...'
                    : syncStatus === 'offline'
                    ? 'Mode offline'
                    : syncStatus === 'error'
                    ? 'Gagal sinkron'
                    : 'Sinkron otomatis aktif')}
              </span>
            </span>
            <span className="font-mono text-[0.656rem] text-slate-400 tabular-nums shrink-0">
              {formatSyncTime(lastSyncedAt)}
            </span>
          </div>

          {storageUnavailable && isAdmin && (
            <div className="rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 px-3 py-2 text-[0.6875rem] text-blue-900 dark:text-blue-200 leading-relaxed">
              Isi file hingga <strong>8,7 MB</strong> disimpan otomatis lewat database cloud agar dapat dibuka semua akun. Untuk file lebih besar, aktifkan <strong>Firebase Storage</strong> di konsol cloud.
            </div>
          )}

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenAccountManager();
              }}
              className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <Users className="w-4 h-4" />
              <span>Kelola Akun Pengguna</span>
            </button>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={onSyncNow}
              disabled={syncStatus === 'syncing'}
              className="flex-1 h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
              <span>Sinkronkan</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
              className="h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
