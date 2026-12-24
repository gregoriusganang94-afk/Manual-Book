import { useCallback, useEffect, useRef, useState } from 'react';
import {
  classifyCloudError,
  getCloudErrorMessage,
  testConnection,
} from '../lib/firebase';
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
  connectionNote: string | null;
  isSigningIn: boolean;
  authError: string | null;
  accounts: AppAccount[];
  signIn: (username: string, password: string) => Promise<boolean>;
  signOut: () => void;
  clearAuthError: () => void;
  retryConnection: () => void;
  refreshAccount: (updated: AppAccount) => void;
}

export function useCloudAuth(): CloudAuthState {
  const [account, setAccount] = useState<AppAccount | null>(null);
  const [connectionState, setConnectionState] = useState<CloudConnectionState>('connecting');
  const [connectionNote, setConnectionNote] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<AppAccount[]>([]);
  const [retryToken, setRetryToken] = useState(0);

  const connectionStateRef = useRef<CloudConnectionState>(connectionState);
  const autoRetriedRef = useRef(false);

  useEffect(() => {
    connectionStateRef.current = connectionState;
  }, [connectionState]);

  const retryConnection = useCallback(() => {
    autoRetriedRef.current = false;
    setAuthError(null);
    setRetryToken((n) => n + 1);
  }, []);

  // Automatically connect to Firestore and ensure default admin exists on startup
  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | null = null;

    async function connectCloud(forceCheck: boolean) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!cancelled) {
          setConnectionState('offline');
          setConnectionNote(
            'Perangkat sedang offline. Aktifkan Wi-Fi atau data seluler lalu ketuk Coba Lagi.'
          );
        }
        return;
      }
      if (!cancelled) {
        setConnectionState('connecting');
        setConnectionNote(null);
      }
      try {
        const result = await testConnection(forceCheck);
        if (!result.ok) {
          if (!cancelled) {
            const nextState: CloudConnectionState =
              result.kind === 'offline' ? 'offline' : 'error';
            setConnectionState(nextState);
            setConnectionNote(
              result.message || 'Server cloud belum dapat dijangkau. Silakan coba lagi.'
            );
            // Retry once automatically after a short pause for cold mobile wake-ups
            if (!autoRetriedRef.current && navigator.onLine && result.kind !== 'quota') {
              autoRetriedRef.current = true;
              retryTimer = window.setTimeout(() => {
                if (!cancelled && navigator.onLine) {
                  void connectCloud(true);
                }
              }, 4000);
            }
          }
          return;
        }
        await ensureAdminBootstrapped();
        if (!cancelled) {
          autoRetriedRef.current = false;
          setConnectionState('connected');
          setConnectionNote(null);
        }
      } catch (err) {
        if (!cancelled) {
          const kind = classifyCloudError(err);
          setConnectionState(kind === 'offline' ? 'offline' : 'error');
          setConnectionNote(getCloudErrorMessage(err));
        }
      }
    }

    void connectCloud(retryToken > 0);

    const onOnline = () => {
      autoRetriedRef.current = false;
      void connectCloud(true);
    };
    const onOffline = () => {
      setConnectionState('offline');
      setConnectionNote(
        'Perangkat sedang offline. Aktifkan Wi-Fi atau data seluler lalu ketuk Coba Lagi.'
      );
    };
    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        (connectionStateRef.current === 'offline' || connectionStateRef.current === 'error') &&
        navigator.onLine
      ) {
        autoRetriedRef.current = false;
        void connectCloud(true);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [retryToken]);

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
      setConnectionNote(null);
      setAccount(result.account);
      return true;
    } catch (err) {
      const kind = classifyCloudError(err);
      const message = getCloudErrorMessage(err);
      setConnectionState(kind === 'offline' ? 'offline' : 'error');
      setConnectionNote(message);
      setAuthError(message);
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
    connectionNote,
    isSigningIn,
    authError,
    accounts,
    signIn,
    signOut,
    clearAuthError,
    retryConnection,
    refreshAccount,
  };
}
