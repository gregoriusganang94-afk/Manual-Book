import { useCallback, useEffect, useState } from 'react';
import { testConnection } from '../lib/firebase';
import {
  type AppAccount,
  ensureAdminBootstrapped,
  signInWithCredentials,
  subscribeAccounts,
} from '../services/authAccounts';
import { resetCloudSyncCache } from '../services/cloudSync';

export type CloudConnectionState = 'connecting' | 'connected' | 'offline' | 'error';

export interface CloudAuthState {
  account: AppAccount | null;
  isAdmin: boolean;
  connectionState: CloudConnectionState;
  isSigningIn: boolean;
  authError: string | null;
  accounts: AppAccount[];
  signIn: (username: string, password: string) => Promise<boolean>;
  signOut: () => void;
  clearAuthError: () => void;
  refreshAccount: (updated: AppAccount) => void;
}

export function useCloudAuth(): CloudAuthState {
  const [account, setAccount] = useState<AppAccount | null>(null);
  const [connectionState, setConnectionState] = useState<CloudConnectionState>('connecting');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<AppAccount[]>([]);

  // Automatically connect to Firestore and ensure default admin exists on startup
  useEffect(() => {
    let cancelled = false;

    async function connectCloud() {
      if (!navigator.onLine) {
        if (!cancelled) setConnectionState('offline');
        return;
      }
      if (!cancelled) setConnectionState('connecting');
      try {
        const reachable = await testConnection();
        if (!reachable) {
          if (!cancelled) setConnectionState('offline');
          return;
        }
        await ensureAdminBootstrapped();
        if (!cancelled) setConnectionState('connected');
      } catch {
        if (!cancelled) {
          setConnectionState(navigator.onLine ? 'error' : 'offline');
        }
      }
    }

    void connectCloud();

    const onOnline = () => {
      void connectCloud();
    };
    const onOffline = () => {
      setConnectionState('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Subscribe live account list only when signed in as Admin
  useEffect(() => {
    if (!account || account.role !== 'admin') {
      setAccounts([]);
      return;
    }

    const unsub = subscribeAccounts(
      (list) => {
        setAccounts(list);
        // Keep active admin's metadata in sync (and force logout if deactivated)
        const self = list.find((a) => a.accountKey === account.accountKey);
        if (self) {
          if (!self.active) {
            setAccount(null);
            resetCloudSyncCache();
            setAuthError('Akun Anda telah dinonaktifkan.');
          } else {
            setAccount((prev) =>
              prev &&
              (prev.displayName !== self.displayName ||
                prev.role !== self.role ||
                prev.isDefaultAdmin !== self.isDefaultAdmin)
                ? self
                : prev
            );
          }
        }
      },
      () => {
        // Keep app running even if transient listener error occurs
      }
    );

    return () => unsub();
  }, [account?.accountKey, account?.role]);

  const signIn = useCallback(async (username: string, password: string): Promise<boolean> => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const result = await signInWithCredentials(username, password);
      if (result.error || !result.account) {
        setAuthError(result.error || 'Gagal masuk.');
        return false;
      }
      setConnectionState('connected');
      setAccount(result.account);
      return true;
    } catch {
      setAuthError('Gagal terhubung ke cloud. Periksa koneksi internet Anda.');
      return false;
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signOut = useCallback(() => {
    setAccount(null);
    setAccounts([]);
    setAuthError(null);
    resetCloudSyncCache();
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const refreshAccount = useCallback((updated: AppAccount) => {
    setAccount((prev) =>
      prev && prev.accountKey === updated.accountKey ? updated : prev
    );
  }, []);

  return {
    account,
    isAdmin: account?.role === 'admin',
    connectionState,
    isSigningIn,
    authError,
    accounts,
    signIn,
    signOut,
    clearAuthError,
    refreshAccount,
  };
}
