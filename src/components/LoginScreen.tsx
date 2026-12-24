import { useState, type FormEvent } from 'react';
import {
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  Lock,
  User,
  Sun,
  Moon,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import type { CloudConnectionState } from '../hooks/useCloudAuth';

interface LoginScreenProps {
  connectionState: CloudConnectionState;
  connectionNote?: string | null;
  isSigningIn: boolean;
  authError: string | null;
  isDark: boolean;
  appVersion: string;
  onToggleDark: () => void;
  onSignIn: (username: string, password: string) => Promise<boolean>;
  onClearError: () => void;
  onRetryConnection?: () => void;
}

export function LoginScreen({
  connectionState,
  connectionNote,
  isSigningIn,
  authError,
  isDark,
  appVersion,
  onToggleDark,
  onSignIn,
  onClearError,
  onRetryConnection,
}: LoginScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void onSignIn(username, password);
  };

  const isDeviceOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  const cloudLabel =
    connectionState === 'connected'
      ? 'Terhubung otomatis ke Cloud'
      : connectionState === 'connecting'
      ? 'Menyambungkan ke Cloud...'
      : connectionState === 'offline'
      ? isDeviceOffline
        ? 'Tidak ada koneksi internet'
        : 'Server Cloud belum terjangkau'
      : 'Gangguan koneksi Cloud';

  const cloudDotClass =
    connectionState === 'connected'
      ? 'bg-emerald-500'
      : connectionState === 'connecting'
      ? 'bg-blue-500 animate-pulse'
      : connectionState === 'offline'
      ? 'bg-amber-500'
      : 'bg-red-500';

  const showConnectionBanner =
    (connectionState === 'offline' || connectionState === 'error') &&
    Boolean(connectionNote);

  return (
    <div className="fixed inset-0 w-full h-full flex flex-col drafting-surface text-slate-900 dark:text-slate-100 overflow-y-auto pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      {/* Minimal top row */}
      <div className="shrink-0 flex items-center justify-between px-4 py-3">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 min-w-0">
          {connectionState === 'offline' ? (
            <CloudOff className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          ) : connectionState === 'connecting' ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
          ) : (
            <Cloud className="w-4 h-4 shrink-0 text-blue-700 dark:text-blue-400" />
          )}
          <span className={`w-2 h-2 rounded-full shrink-0 ${cloudDotClass}`} aria-hidden="true" />
          <span className="truncate">{cloudLabel}</span>
        </div>

        <button
          type="button"
          onClick={onToggleDark}
          title={isDark ? 'Mode terang' : 'Mode gelap'}
          aria-label={isDark ? 'Mode terang' : 'Mode gelap'}
          className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-white/85 dark:bg-[#131924]/85 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#131924] transition-colors cursor-pointer"
        >
          {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
        </button>
      </div>

      {/* Centered login card */}
      <main className="flex-1 flex items-center justify-center px-4 py-6">
        <div className="w-full max-w-[23rem] rounded-2xl bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-800 shadow-xl p-6 space-y-5">
          <div className="flex flex-col items-center text-center space-y-2.5">
            <img
              src="/icon.svg"
              alt="SkemaMesin"
              className="w-14 h-14 rounded-2xl shadow-sm"
            />
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                SkemaMesin
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Penampil Wiring Diagram &amp; Manual Mesin
              </p>
            </div>
          </div>

          {showConnectionBanner && (
            <div
              role="status"
              className={`rounded-xl border px-3 py-2.5 space-y-2 ${
                connectionState === 'offline'
                  ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
                  : 'bg-red-50 dark:bg-red-950/35 border-red-200 dark:border-red-900/60 text-red-800 dark:text-red-200'
              }`}
            >
              <div className="flex items-start gap-2 text-xs leading-snug">
                {connectionState === 'offline' ? (
                  <CloudOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                )}
                <span>{connectionNote}</span>
              </div>
              {onRetryConnection && (
                <button
                  type="button"
                  onClick={onRetryConnection}
                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-white dark:bg-slate-900/80 border border-current/20 text-xs font-semibold hover:bg-white/80 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Coba Lagi</span>
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="login-username"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Username
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-username"
                  type="text"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (authError) onClearError();
                  }}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="username"
                  spellCheck={false}
                  placeholder="Masukkan username"
                  disabled={isSigningIn}
                  className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/35 focus:border-blue-600 disabled:opacity-60"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (authError) onClearError();
                  }}
                  autoComplete="current-password"
                  placeholder="Masukkan password"
                  disabled={isSigningIn}
                  className="w-full h-11 pl-10 pr-11 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/35 focus:border-blue-600 disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute right-1 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {authError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2.5 text-xs text-red-700 dark:text-red-300 leading-snug"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSigningIn || !username.trim() || !password}
              className="w-full h-12 mt-1 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 hover:bg-blue-800 active:bg-blue-900 disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
            >
              {isSigningIn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              <span>{isSigningIn ? 'Memverifikasi...' : 'Masuk'}</span>
            </button>
          </form>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-center space-y-1">
            <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400 leading-relaxed">
              Masuk dengan akun yang dibuat oleh Admin. Data file dan anotasi disinkronkan otomatis ke cloud.
            </p>
            <p className="font-mono text-[0.656rem] text-slate-400 dark:text-slate-500 tabular-nums">
              v{appVersion}
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
