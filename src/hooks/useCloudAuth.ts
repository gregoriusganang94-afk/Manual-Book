import { useCallback, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider, testConnection } from '../lib/firebase';
import { resetCloudSyncCache } from '../services/cloudSync';

export interface CloudAuthState {
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutAccount: () => Promise<void>;
}

export function useCloudAuth(): CloudAuthState {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    void testConnection();
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        resetCloudSyncCache();
      }
    });
    return unsubscribe;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('auth/popup-closed-by-user') || msg.includes('auth/cancelled-popup-request')) {
        // user dismissed popup intentionally
      } else if (msg.includes('auth/popup-blocked')) {
        setAuthError('Popup login diblokir browser. Izinkan popup lalu coba lagi.');
      } else if (msg.includes('auth/unauthorized-domain')) {
        setAuthError('Domain aplikasi belum diizinkan di Firebase Authentication.');
      } else {
        setAuthError('Gagal masuk dengan akun Google. Periksa koneksi internet Anda.');
      }
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signOutAccount = useCallback(async () => {
    setAuthError(null);
    try {
      await signOut(auth);
      resetCloudSyncCache();
    } catch {
      setAuthError('Gagal keluar dari akun cloud.');
    }
  }, []);

  return {
    user,
    authReady,
    isSigningIn,
    authError,
    signInWithGoogle,
    signOutAccount,
  };
}
