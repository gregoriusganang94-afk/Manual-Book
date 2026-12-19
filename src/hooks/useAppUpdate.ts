import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'updating'
  | 'offline'
  | 'error';

export interface AppVersionInfo {
  version: string;
  buildId: string;
  builtAt: string;
}

const CURRENT_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.4.0';
const CURRENT_BUILD_ID: string =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'local';
const CURRENT_BUILT_AT: string =
  typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '';

const AUTO_CHECK_INTERVAL_MS = 3 * 60 * 1000;

let swInitialized = false;
let sharedRegistration: ServiceWorkerRegistration | null = null;
let sharedUpdateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;

function isNewerRemote(remote: AppVersionInfo): boolean {
  if (!remote || !remote.buildId) return false;
  if (CURRENT_BUILD_ID === 'local') return false;
  return remote.buildId !== CURRENT_BUILD_ID || remote.version !== CURRENT_VERSION;
}

export function formatIndonesianDateTime(iso: string | null): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortTime(ts: number | null): string {
  if (!ts) return '-';
  return new Date(ts).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function useAppUpdate() {
  const [status, setStatus] = useState<UpdateStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle'
  );
  const [remoteInfo, setRemoteInfo] = useState<AppVersionInfo | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState<string>('');
  const lastAutoCheckRef = useRef<number>(0);
  const checkingRef = useRef<boolean>(false);

  const checkForUpdate = useCallback(async (isSilent = false) => {
    if (checkingRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatus('offline');
      setStatusNote('Tidak ada koneksi internet untuk memeriksa update.');
      return;
    }

    checkingRef.current = true;
    if (!isSilent) {
      setStatus('checking');
      setStatusNote('Memeriksa versi terbaru...');
    }

    try {
      // 1) Ask active Service Worker to check for a newer script
      if (sharedRegistration) {
        try {
          await sharedRegistration.update();
        } catch {
          // ignore SW update check error in restricted environments
        }
      } else if ('serviceWorker' in navigator) {
        try {
          const existing = await navigator.serviceWorker.getRegistration();
          if (existing) {
            sharedRegistration = existing;
            await existing.update();
          }
        } catch {
          // ignore
        }
      }

      // 2) Fetch uncached version.json to verify live deployed build
      let foundNewVersion = false;
      let fetched: AppVersionInfo | null = null;
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
      });

      if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          fetched = (await res.json()) as AppVersionInfo;
          setRemoteInfo(fetched);
          if (isNewerRemote(fetched)) {
            foundNewVersion = true;
          }
        }
      } else if (!isSilent) {
        throw new Error(`HTTP ${res.status}`);
      }

      // 3) Check if a waiting Service Worker is already staged
      const hasWaitingSW = Boolean(sharedRegistration?.waiting);
      const now = Date.now();
      setLastCheckedAt(now);
      lastAutoCheckRef.current = now;

      if (foundNewVersion || hasWaitingSW) {
        setStatus('update-available');
        setStatusNote(
          fetched
            ? `Versi baru v${fetched.version} (Build ${fetched.buildId}) siap dipasang.`
            : 'Pembaruan aplikasi siap dipasang.'
        );
      } else {
        setStatus('up-to-date');
        setStatusNote('Aplikasi sudah menggunakan versi terbaru.');
      }
    } catch {
      if (!isSilent) {
        setStatus('error');
        setStatusNote('Gagal menghubungi server. Coba lagi atau gunakan muat ulang paksa.');
      }
    } finally {
      checkingRef.current = false;
    }
  }, []);

  // Register Service Worker once & hook into update lifecycle events
  useEffect(() => {
    if (!swInitialized && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      swInitialized = true;
      sharedUpdateSW = registerSW({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          if (registration) {
            sharedRegistration = registration;
            if (registration.waiting) {
              setStatus('update-available');
              setStatusNote('Pembaruan aplikasi siap dipasang.');
            }
          }
        },
        onNeedRefresh() {
          setStatus('update-available');
          setStatusNote('Pembaruan aplikasi siap dipasang.');
        },
        onRegisterError() {
          // Non-fatal in preview or restricted webviews
        },
      });
    }

    const onOnline = () => {
      setStatus((prev) => (prev === 'offline' ? 'idle' : prev));
      checkForUpdate(true);
    };
    const onOffline = () => {
      setStatus('offline');
      setStatusNote('Mode offline aktif.');
    };
    const onVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastAutoCheckRef.current > AUTO_CHECK_INTERVAL_MS
      ) {
        checkForUpdate(true);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);

    // Initial quiet check right after mount
    const initTimer = window.setTimeout(() => {
      checkForUpdate(true);
    }, 1500);

    return () => {
      window.clearTimeout(initTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkForUpdate]);

  // Apply staged update cleanly (keeps PDF manual cache & localStorage annotations safe)
  const applyUpdate = useCallback(async () => {
    setStatus('updating');
    setStatusNote('Memasang pembaruan terbaru...');

    try {
      if (sharedUpdateSW) {
        await sharedUpdateSW(false);
      }
      if (sharedRegistration?.waiting) {
        sharedRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => !k.includes('pdf-manuals-cache'))
            .map((k) => caches.delete(k))
        );
      }
    } catch {
      // proceed to reload anyway
    }

    window.setTimeout(() => {
      window.location.reload();
    }, 180);
  }, []);

  // Nuclear cache reset when a phone's PWA cache gets stuck (does NOT touch localStorage annotations)
  const forceClearCacheAndReload = useCallback(async () => {
    setStatus('updating');
    setStatusNote('Membersihkan cache aplikasi & memuat ulang...');

    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // ignore and force reload
    }

    const url = new URL(window.location.href);
    url.searchParams.set('v', String(Date.now()));
    window.location.replace(url.toString());
  }, []);

  return {
    currentVersion: CURRENT_VERSION,
    currentBuildId: CURRENT_BUILD_ID,
    currentBuiltAt: CURRENT_BUILT_AT,
    remoteInfo,
    status,
    statusNote,
    lastCheckedAt,
    checkForUpdate: () => checkForUpdate(false),
    applyUpdate,
    forceClearCacheAndReload,
  };
}
