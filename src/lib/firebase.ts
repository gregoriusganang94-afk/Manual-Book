import { initializeApp } from 'firebase/app';
import { doc, getDocFromServer, initializeFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Auto-detect long polling so mobile carriers, proxies, and restricted Wi-Fi
// networks do not falsely drop into "the client is offline" state.
export const db = initializeFirestore(
  app,
  { experimentalAutoDetectLongPolling: true },
  firebaseConfig.firestoreDatabaseId
);
export const storage = getStorage(app);

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export type CloudErrorKind = 'offline' | 'permission' | 'quota' | 'timeout' | 'other';

export interface CloudConnectionCheckResult {
  ok: boolean;
  kind?: CloudErrorKind;
  message?: string;
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  activeUsername?: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: activeUsername ?? null,
      email: null,
      emailVerified: null,
      isAnonymous: null,
      tenantId: null,
      providerInfo: [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function extractRawErrorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (typeof parsed?.error === 'string' && parsed.error) {
      return parsed.error;
    }
  } catch {
    // not JSON-wrapped
  }
  return raw;
}

export function isQuotaExceededError(error: unknown): boolean {
  const msg = extractRawErrorText(error).toLowerCase();
  return msg.includes('quota exceeded') || msg.includes('resource-exhausted');
}

export function classifyCloudError(error: unknown): CloudErrorKind {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'offline';
  }
  const msg = extractRawErrorText(error).toLowerCase();
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '').toLowerCase()
      : '';

  if (msg.includes('quota exceeded') || msg.includes('resource-exhausted') || code.includes('resource-exhausted')) {
    return 'quota';
  }
  if (msg.includes('permission_denied') || msg.includes('permission-denied') || msg.includes('missing or insufficient permissions') || code.includes('permission-denied')) {
    return 'permission';
  }
  if (msg.includes('__cloud_timeout__') || msg.includes('deadline-exceeded') || msg.includes('timeout')) {
    return 'timeout';
  }
  if (
    msg.includes('the client is offline') ||
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('offline') ||
    code.includes('unavailable')
  ) {
    return 'offline';
  }
  return 'other';
}

export function getCloudErrorMessage(error: unknown): string {
  const kind = classifyCloudError(error);
  switch (kind) {
    case 'offline':
      return typeof navigator !== 'undefined' && !navigator.onLine
        ? 'Perangkat sedang offline. Aktifkan Wi-Fi atau data seluler lalu coba lagi.'
        : 'Server cloud tidak dapat dijangkau. Periksa sinyal, VPN, DNS pribadi, atau jaringan Anda.';
    case 'timeout':
      return 'Koneksi ke server cloud terlalu lama. Coba lagi saat sinyal lebih stabil.';
    case 'quota':
      return 'Kuota harian layanan cloud tercapai. Coba lagi beberapa saat lagi.';
    case 'permission':
      return 'Izin akses ke server cloud ditolak. Periksa aturan akses database.';
    default:
      return 'Terjadi gangguan pada layanan cloud. Silakan coba lagi.';
  }
}

let connectionTested = false;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('__cloud_timeout__'));
    }, ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function testConnection(force = false): Promise<CloudConnectionCheckResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    connectionTested = false;
    return {
      ok: false,
      kind: 'offline',
      message: 'Perangkat sedang offline. Aktifkan Wi-Fi atau data seluler lalu coba lagi.',
    };
  }
  if (connectionTested && !force) {
    return { ok: true };
  }
  connectionTested = true;
  try {
    await withTimeout(getDocFromServer(doc(db, 'accounts', 'acc_admin')), 10000);
    return { ok: true };
  } catch (error) {
    connectionTested = false;
    const kind = classifyCloudError(error);
    if (kind === 'permission') {
      // Server responded with a permission decision, so network reachability is confirmed
      connectionTested = true;
      return { ok: true };
    }
    return {
      ok: false,
      kind,
      message: getCloudErrorMessage(error),
    };
  }
}
