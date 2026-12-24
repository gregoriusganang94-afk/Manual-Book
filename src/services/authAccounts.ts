import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  getCloudErrorMessage,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';

export type AccountRole = 'admin' | 'user';

export interface AppAccount {
  accountKey: string;
  username: string;
  displayName: string;
  role: AccountRole;
  active: boolean;
  isDefaultAdmin: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

interface StoredAccountRecord extends AppAccount {
  passwordHash: string;
}

export const USERNAME_RE = /^[a-z0-9._-]+$/;
const PASSWORD_HASH_RE = /^pbkdf2\$[0-9a-f]{32}\$[0-9a-f]{64}$/;
const PBKDF2_ITERATIONS = 100000;
const BOOTSTRAP_ADMIN_KEY = 'acc_admin';
const BOOTSTRAP_ADMIN_USER = 'admin';
// Initial bootstrap password hash (PBKDF2-SHA256 with random salt, computed once on first run)
const DEFAULT_BOOTSTRAP_CREDENTIAL = 'admin';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function derivePbkdf2Hex(password: string, saltBytes: Uint8Array): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBuffer = saltBytes.buffer.slice(
    saltBytes.byteOffset,
    saltBytes.byteOffset + saltBytes.byteLength
  ) as ArrayBuffer;
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hashHex = await derivePbkdf2Hex(password, salt);
  return `pbkdf2$${bytesToHex(salt)}$${hashHex}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!PASSWORD_HASH_RE.test(storedHash)) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const salt = hexToBytes(parts[1]);
  const expectedHex = parts[2];
  const actualHex = await derivePbkdf2Hex(password, salt);
  return constantTimeEqualHex(actualHex, expectedHex);
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): string | null {
  const u = normalizeUsername(raw);
  if (u.length < 3 || u.length > 32) {
    return 'Username harus 3–32 karakter.';
  }
  if (!USERNAME_RE.test(u)) {
    return 'Username hanya boleh huruf kecil, angka, titik (.), garis bawah (_), atau strip (-).';
  }
  return null;
}

function hashStringHex(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function toAccountKey(username: string): string {
  const u = normalizeUsername(username);
  if (u === BOOTSTRAP_ADMIN_USER) return BOOTSTRAP_ADMIN_KEY;
  return `acc_${hashStringHex(u)}`.slice(0, 128);
}

function toPublicAccount(data: Record<string, unknown>, docId: string): AppAccount {
  const createdTs = data.createdAt as { toMillis?: () => number } | undefined;
  const updatedTs = data.updatedAt as { toMillis?: () => number } | undefined;
  return {
    accountKey: typeof data.accountKey === 'string' ? data.accountKey : docId,
    username: String(data.username ?? ''),
    displayName: String(data.displayName ?? data.username ?? 'Pengguna'),
    role: data.role === 'admin' ? 'admin' : 'user',
    active: data.active !== false,
    isDefaultAdmin: Boolean(data.isDefaultAdmin),
    createdAtMs: typeof createdTs?.toMillis === 'function' ? createdTs.toMillis() : 0,
    updatedAtMs: typeof updatedTs?.toMillis === 'function' ? updatedTs.toMillis() : 0,
  };
}

function toStoredRecord(data: Record<string, unknown>, docId: string): StoredAccountRecord {
  return {
    ...toPublicAccount(data, docId),
    passwordHash: String(data.passwordHash ?? ''),
  };
}

let bootstrapDone = false;

export async function ensureAdminBootstrapped(): Promise<void> {
  if (bootstrapDone) return;
  const adminRef = doc(db, 'accounts', BOOTSTRAP_ADMIN_KEY);
  try {
    const snap = await getDoc(adminRef);
    if (!snap.exists()) {
      const passwordHash = await hashPassword(DEFAULT_BOOTSTRAP_CREDENTIAL);
      await setDoc(adminRef, {
        accountKey: BOOTSTRAP_ADMIN_KEY,
        username: BOOTSTRAP_ADMIN_USER,
        displayName: 'Administrator',
        role: 'admin',
        active: true,
        passwordHash,
        isDefaultAdmin: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    bootstrapDone = true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `accounts/${BOOTSTRAP_ADMIN_KEY}`);
  }
}

export async function signInWithCredentials(
  rawUsername: string,
  password: string
): Promise<{ account: AppAccount | null; error: string | null }> {
  const username = normalizeUsername(rawUsername);
  if (!username || !password) {
    return { account: null, error: 'Masukkan username dan password.' };
  }
  if (!USERNAME_RE.test(username) || username.length < 3 || username.length > 32) {
    return { account: null, error: 'Username atau password salah.' };
  }

  try {
    await ensureAdminBootstrapped();
  } catch (err) {
    return {
      account: null,
      error: getCloudErrorMessage(err),
    };
  }

  const accountKey = toAccountKey(username);
  const path = `accounts/${accountKey}`;

  try {
    const snap = await getDoc(doc(db, 'accounts', accountKey));
    if (!snap.exists()) {
      return { account: null, error: 'Username atau password salah.' };
    }
    const record = toStoredRecord(snap.data(), snap.id);
    if (!record.active) {
      return {
        account: null,
        error: 'Akun ini dinonaktifkan oleh admin. Hubungi administrator.',
      };
    }
    const valid = await verifyPassword(password, record.passwordHash);
    if (!valid) {
      return { account: null, error: 'Username atau password salah.' };
    }
    const { passwordHash: _ignored, ...publicAccount } = record;
    void _ignored;
    return { account: publicAccount, error: null };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listAccounts(): Promise<AppAccount[]> {
  const path = 'accounts';
  try {
    const q = query(
      collection(db, 'accounts'),
      where('role', 'in', ['admin', 'user']),
      limit(200)
    );
    const snap = await getDocs(q);
    const items: AppAccount[] = [];
    snap.forEach((docSnap) => {
      items.push(toPublicAccount(docSnap.data(), docSnap.id));
    });
    items.sort((a, b) => {
      if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
      return a.username.localeCompare(b.username, 'id');
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeAccounts(
  onData: (accounts: AppAccount[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'accounts';
  const q = query(
    collection(db, 'accounts'),
    where('role', 'in', ['admin', 'user']),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AppAccount[] = [];
      snap.forEach((docSnap) => {
        items.push(toPublicAccount(docSnap.data(), docSnap.id));
      });
      items.sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        return a.username.localeCompare(b.username, 'id');
      });
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function createAccount(input: {
  username: string;
  displayName: string;
  role: AccountRole;
  password: string;
  active?: boolean;
  actorUsername: string;
}): Promise<{ account?: AppAccount; error?: string }> {
  const usernameErr = validateUsername(input.username);
  if (usernameErr) return { error: usernameErr };
  const username = normalizeUsername(input.username);
  const displayName = input.displayName.trim().slice(0, 80);
  if (!displayName) return { error: 'Nama tampilan wajib diisi.' };
  if (input.password.length < 4) return { error: 'Password minimal 4 karakter.' };

  const accountKey = toAccountKey(username);
  const path = `accounts/${accountKey}`;
  const ref = doc(db, 'accounts', accountKey);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return { error: `Username "${username}" sudah digunakan.` };
    }
    const passwordHash = await hashPassword(input.password);
    await setDoc(ref, {
      accountKey,
      username,
      displayName,
      role: input.role,
      active: input.active !== false,
      passwordHash,
      isDefaultAdmin: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      account: {
        accountKey,
        username,
        displayName,
        role: input.role,
        active: input.active !== false,
        isDefaultAdmin: false,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path, input.actorUsername);
  }
}

export async function updateAccount(input: {
  accountKey: string;
  targetUsername: string;
  displayName: string;
  role: AccountRole;
  active: boolean;
  newPassword?: string;
  actorUsername: string;
}): Promise<{ error?: string }> {
  const displayName = input.displayName.trim().slice(0, 80);
  if (!displayName) return { error: 'Nama tampilan wajib diisi.' };
  if (input.newPassword && input.newPassword.length < 4) {
    return { error: 'Password baru minimal 4 karakter.' };
  }

  const path = `accounts/${input.accountKey}`;
  const ref = doc(db, 'accounts', input.accountKey);

  try {
    if (input.newPassword) {
      const passwordHash = await hashPassword(input.newPassword);
      await updateDoc(ref, {
        displayName,
        role: input.role,
        active: input.active,
        passwordHash,
        isDefaultAdmin: false,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName,
        role: input.role,
        active: input.active,
        updatedAt: serverTimestamp(),
      });
    }
    return {};
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path, input.actorUsername);
  }
}

export async function deleteAccount(
  accountKey: string,
  targetUsername: string,
  actorUsername: string
): Promise<{ error?: string }> {
  if (normalizeUsername(targetUsername) === BOOTSTRAP_ADMIN_USER) {
    return { error: 'Akun admin utama tidak dapat dihapus.' };
  }
  const path = `accounts/${accountKey}`;
  try {
    await deleteDoc(doc(db, 'accounts', accountKey));
    return {};
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path, actorUsername);
  }
}
