import { useState, type FormEvent } from 'react';
import {
  X,
  UserPlus,
  Pencil,
  Trash2,
  Shield,
  User as UserIcon,
  Loader2,
  AlertCircle,
  Check,
  KeyRound,
} from 'lucide-react';
import {
  type AccountRole,
  type AppAccount,
  createAccount,
  deleteAccount,
  updateAccount,
} from '../services/authAccounts';

interface AccountManagerModalProps {
  open: boolean;
  currentAccount: AppAccount;
  accounts: AppAccount[];
  onClose: () => void;
  onNotify: (message: string) => void;
}

type FormMode =
  | { kind: 'idle' }
  | { kind: 'create' }
  | { kind: 'edit'; target: AppAccount };

export function AccountManagerModal({
  open,
  currentAccount,
  accounts,
  onClose,
  onNotify,
}: AccountManagerModalProps) {
  const [formMode, setFormMode] = useState<FormMode>({ kind: 'idle' });
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<AccountRole>('user');
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  if (!open) return null;

  const activeAdminCount = accounts.filter((a) => a.role === 'admin' && a.active).length;

  const openCreate = () => {
    setFormMode({ kind: 'create' });
    setUsername('');
    setDisplayName('');
    setRole('user');
    setPassword('');
    setActive(true);
    setFormError(null);
    setConfirmDeleteKey(null);
  };

  const openEdit = (target: AppAccount) => {
    setFormMode({ kind: 'edit', target });
    setUsername(target.username);
    setDisplayName(target.displayName);
    setRole(target.role);
    setPassword('');
    setActive(target.active);
    setFormError(null);
    setConfirmDeleteKey(null);
  };

  const closeForm = () => {
    setFormMode({ kind: 'idle' });
    setFormError(null);
    setPassword('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      if (formMode.kind === 'create') {
        const res = await createAccount({
          username,
          displayName,
          role,
          password,
          active,
          actorUsername: currentAccount.username,
        });
        if (res.error) {
          setFormError(res.error);
          return;
        }
        onNotify(`Akun "@${username.trim().toLowerCase()}" ditambahkan`);
        closeForm();
      } else if (formMode.kind === 'edit') {
        const target = formMode.target;
        const isLastActiveAdmin =
          target.role === 'admin' && target.active && activeAdminCount <= 1;
        if (isLastActiveAdmin && (role !== 'admin' || !active)) {
          setFormError('Minimal harus ada 1 akun Admin yang aktif.');
          return;
        }
        if (target.accountKey === currentAccount.accountKey && !active) {
          setFormError('Tidak dapat menonaktifkan akun yang sedang dipakai.');
          return;
        }
        const res = await updateAccount({
          accountKey: target.accountKey,
          targetUsername: target.username,
          displayName,
          role,
          active,
          newPassword: password.trim() ? password : undefined,
          actorUsername: currentAccount.username,
        });
        if (res.error) {
          setFormError(res.error);
          return;
        }
        onNotify(`Akun "@${target.username}" diperbarui`);
        closeForm();
      }
    } catch {
      setFormError('Gagal menyimpan ke cloud. Coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (target: AppAccount) => {
    if (target.username === 'admin') {
      onNotify('Akun admin utama tidak dapat dihapus');
      return;
    }
    if (target.accountKey === currentAccount.accountKey) {
      onNotify('Tidak dapat menghapus akun yang sedang dipakai');
      return;
    }
    setBusy(true);
    try {
      const res = await deleteAccount(
        target.accountKey,
        target.username,
        currentAccount.username
      );
      if (res.error) {
        onNotify(res.error);
        return;
      }
      setConfirmDeleteKey(null);
      if (formMode.kind === 'edit' && formMode.target.accountKey === target.accountKey) {
        closeForm();
      }
      onNotify(`Akun "@${target.username}" dihapus`);
    } catch {
      onNotify('Gagal menghapus akun dari cloud');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kelola Akun Pengguna"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[28rem] max-h-full flex flex-col rounded-2xl bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              Kelola Akun ({accounts.length})
            </h2>
            <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400">
              Admin akses penuh · Anggota baca, upload baru &amp; tambah anotasi
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup kelola akun"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {currentAccount.isDefaultAdmin && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300 leading-snug">
              <KeyRound className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Akun <strong>admin</strong> masih memakai sandi bawaan. Segera ubah password melalui tombol Edit di bawah.
              </span>
            </div>
          )}

          {formMode.kind !== 'idle' ? (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/40 dark:bg-blue-950/20 p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  {formMode.kind === 'create'
                    ? 'Tambah Akun Baru'
                    : `Edit Akun @${formMode.target.username}`}
                </h3>
                <button
                  type="button"
                  onClick={closeForm}
                  className="text-[0.6875rem] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Batal
                </button>
              </div>

              {formMode.kind === 'create' && (
                <div className="space-y-1">
                  <label className="block text-[0.6875rem] font-semibold text-slate-700 dark:text-slate-300">
                    Username
                  </label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value.toLowerCase())}
                    autoCapitalize="none"
                    autoCorrect="off"
                    placeholder="contoh: teknisi1"
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                    required
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-semibold text-slate-700 dark:text-slate-300">
                  Nama Tampilan
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="contoh: Budi - Teknisi"
                  className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[0.6875rem] font-semibold text-slate-700 dark:text-slate-300">
                    Hak Akses
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value === 'admin' ? 'admin' : 'user')}
                    disabled={
                      formMode.kind === 'edit' && formMode.target.username === 'admin'
                    }
                    className="w-full h-10 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30 disabled:opacity-60"
                  >
                    <option value="user">Anggota (Terbatas)</option>
                    <option value="admin">Admin (Penuh)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[0.6875rem] font-semibold text-slate-700 dark:text-slate-300">
                    Status Akun
                  </label>
                  <button
                    type="button"
                    disabled={
                      formMode.kind === 'edit' &&
                      formMode.target.accountKey === currentAccount.accountKey
                    }
                    onClick={() => setActive((v) => !v)}
                    className={`w-full h-10 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                      active
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {active ? 'Aktif' : 'Nonaktif'}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-semibold text-slate-700 dark:text-slate-300">
                  {formMode.kind === 'create'
                    ? 'Password (disarankan 8+ karakter)'
                    : 'Password Baru (kosongkan jika tidak diubah)'}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder={
                    formMode.kind === 'create'
                      ? 'Minimal 4 karakter'
                      : 'Kosongkan bila tetap'
                  }
                  required={formMode.kind === 'create'}
                  className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
              </div>

              {formError && (
                <div className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-2.5 py-2 text-[0.7rem] text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>{formMode.kind === 'create' ? 'Simpan Akun Baru' : 'Simpan Perubahan'}</span>
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={openCreate}
              className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Tambah Akun Pengguna</span>
            </button>
          )}

          {/* Account list */}
          <div className="space-y-2">
            {accounts.map((acc) => {
              const isSelf = acc.accountKey === currentAccount.accountKey;
              const isRootAdmin = acc.username === 'admin';
              const confirmingDelete = confirmDeleteKey === acc.accountKey;
              return (
                <div
                  key={acc.accountKey}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                          acc.role === 'admin'
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {acc.role === 'admin' ? (
                          <Shield className="w-4 h-4" />
                        ) : (
                          <UserIcon className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {acc.displayName}
                          {isSelf && (
                            <span className="ml-1.5 text-[0.65rem] font-medium text-blue-600 dark:text-blue-400">
                              (Anda)
                            </span>
                          )}
                        </p>
                        <p className="text-[0.6875rem] text-slate-500 dark:text-slate-400 truncate font-mono">
                          @{acc.username} · {acc.role === 'admin' ? 'Admin' : 'Anggota'}
                          {!acc.active ? ' · Nonaktif' : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(acc)}
                        title={`Edit @${acc.username}`}
                        aria-label={`Edit ${acc.username}`}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {!isRootAdmin && !isSelf && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteKey(confirmingDelete ? null : acc.accountKey)
                          }
                          title={`Hapus @${acc.username}`}
                          aria-label={`Hapus ${acc.username}`}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {confirmingDelete && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                      <span className="text-[0.6875rem] text-red-600 dark:text-red-400 font-medium">
                        Hapus akun @{acc.username}?
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteKey(null)}
                          className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[0.6875rem] font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(acc)}
                          className="h-7 px-2.5 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-[0.6875rem] font-semibold cursor-pointer"
                        >
                          Hapus
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
