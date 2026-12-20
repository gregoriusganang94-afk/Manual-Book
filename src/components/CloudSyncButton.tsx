import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudOff,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface CloudSyncProps {
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  syncStatus: CloudSyncStatus;
  lastSyncedAt: number | null;
  syncNote: string | null;
  cloudDocCount: number;
  cloudAnnCount: number;
  storageUnavailable: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncNow: () => void;
}

function formatSyncTime(ts: number | null): string {
  if (!ts) return 'Belum disinkronkan';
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
  user,
  authReady,
  isSigningIn,
  authError,
  syncStatus,
  lastSyncedAt,
  syncNote,
  cloudDocCount,
  cloudAnnCount,
  storageUnavailable,
  onSignIn,
  onSignOut,
  onSyncNow,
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

  const isBusy = isSigningIn || syncStatus === 'syncing' || !authReady;
  const isSignedIn = Boolean(user);

  const badgeClass = !isSignedIn
    ? null
    : syncStatus === 'error'
    ? 'bg-red-500'
    : syncStatus === 'offline'
    ? 'bg-amber-500'
    : syncStatus === 'syncing'
    ? 'bg-blue-500'
    : 'bg-emerald-500';

  const buttonTitle = !isSignedIn
    ? 'Hubungkan ke Cloud'
    : syncStatus === 'syncing'
    ? 'Menyinkronkan ke Cloud...'
    : syncStatus === 'error'
    ? 'Sinkronisasi Cloud bermasalah'
    : 'Terhubung ke Cloud';

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={buttonTitle}
        aria-label={buttonTitle}
        className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
          open || isSignedIn
            ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60'
            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        {isBusy && isSignedIn ? (
          <Loader2 className="w-5 h-5 animate-spin" strokeWidth={2.1} />
        ) : syncStatus === 'offline' && isSignedIn ? (
          <CloudOff className="w-5 h-5" strokeWidth={2.1} />
        ) : (
          <Cloud className="w-5 h-5" strokeWidth={2.1} />
        )}
        {badgeClass && (
          <span
            aria-hidden="true"
            className={`absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-[#131924] ${badgeClass}`}
          />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Status Sinkronisasi Cloud"
          className="fixed left-1/2 -translate-x-1/2 top-[calc(4.25rem+env(safe-area-inset-top))] z-50 w-[calc(100vw-1.5rem)] max-w-[22.5rem] rounded-2xl bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-blue-50 dark:bg-blue-950/60 flex items-center justify-center shrink-0">
                <Cloud className="w-4 h-4 text-blue-700 dark:text-blue-400" strokeWidth={2.2} />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  Sinkronisasi Cloud
                </h2>
                <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400 truncate">
                  {isSignedIn ? 'Akun Google terhubung' : 'Mode lokal (belum login)'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Tutup panel cloud"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!isSignedIn ? (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Masuk dengan Google agar <strong>anotasi</strong>, <strong>halaman terakhir</strong>, dan <strong>daftar file</strong> otomatis tersimpan di cloud dan sinkron antar perangkat. File tetap bisa dibuka offline di perangkat.
              </p>

              {authError && (
                <div className="flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2 text-[0.72rem] text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={onSignIn}
                disabled={isSigningIn || !authReady}
                className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 hover:bg-blue-800 active:bg-blue-900 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {isSigningIn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>{isSigningIn ? 'Menghubungkan...' : 'Masuk dengan Google'}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Account card */}
              <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800">
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-blue-700 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {(user?.displayName || user?.email || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {user?.displayName || 'Akun Google'}
                  </p>
                  <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400 truncate">
                    {user?.email}
                  </p>
                </div>
              </div>

              {/* Status summary */}
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 py-2 px-2">
                  <p className="text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {cloudDocCount}
                  </p>
                  <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400">
                    Daftar File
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
                        : 'Tersinkron ke cloud')}
                  </span>
                </span>
                <span className="font-mono text-[0.656rem] text-slate-400 tabular-nums shrink-0">
                  {formatSyncTime(lastSyncedAt)}
                </span>
              </div>

              {storageUnavailable && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-3 py-2 text-[0.6875rem] text-amber-800 dark:text-amber-300 leading-relaxed">
                  Anotasi, halaman terakhir, dan daftar file sudah sinkron ke cloud. Untuk ikut mencadangkan isi file PDF/foto besar lintas HP, aktifkan <strong>Firebase Storage</strong> pada proyek cloud Anda.
                </div>
              )}

              {authError && (
                <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2 text-[0.6875rem] text-red-700 dark:text-red-300">
                  {authError}
                </div>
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
      )}
    </div>
  );
}
