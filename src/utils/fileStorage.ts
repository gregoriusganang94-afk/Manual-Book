import { DocBookmark, FileKind } from '../types/doc';

const DB_NAME = 'skemamesin_files_db_v1';
const DB_VERSION = 1;
const STORE_FILES = 'files';
const STORE_META = 'meta';
const LAST_SESSION_KEY = 'last_session';

export interface StoredFileRecord {
  id: string;
  name: string;
  kind: FileKind;
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  width?: number;
  height?: number;
  bookmarks?: DocBookmark[];
  blob: Blob;
  lastOpenedAt: number;
}

export interface StoredSessionState {
  activeDocId: string | null;
  activePage: number;
  rotation: number;
  updatedAt: number;
}

const SESSION_LS_KEY = 'skemamesin_last_session_v1';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia di browser ini.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Gagal membuka penyimpanan lokal.'));
  });
}

export async function saveStoredFile(record: StoredFileRecord): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Gagal menyimpan file ke perangkat.'));
    };
  });
}

export async function updateStoredFileMeta(
  id: string,
  patch: Partial<Pick<StoredFileRecord, 'pageCount' | 'width' | 'height' | 'bookmarks' | 'lastOpenedAt'>>
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const store = tx.objectStore(STORE_FILES);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredFileRecord | undefined;
      if (!existing) return;
      store.put({ ...existing, ...patch });
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Gagal memperbarui metadata file.'));
    };
  });
}

export async function getAllStoredFiles(): Promise<StoredFileRecord[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readonly');
    const req = tx.objectStore(STORE_FILES).getAll();
    req.onsuccess = () => {
      const list = (req.result as StoredFileRecord[]) ?? [];
      list.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
      db.close();
      resolve(list);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Gagal memuat file tersimpan.'));
    };
  });
}

export async function deleteStoredFile(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Gagal menghapus file tersimpan.'));
    };
  });
}

export function saveLastSessionSync(session: StoredSessionState): void {
  try {
    localStorage.setItem(SESSION_LS_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
  void openDB()
    .then((db) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({ key: LAST_SESSION_KEY, ...session });
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    })
    .catch(() => {
      // ignore IndexedDB background error
    });
}

export async function loadLastSession(): Promise<StoredSessionState | null> {
  try {
    const raw = localStorage.getItem(SESSION_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredSessionState;
      if (parsed && typeof parsed.activePage === 'number') {
        return parsed;
      }
    }
  } catch {
    // fall through to IndexedDB
  }

  try {
    const db = await openDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(LAST_SESSION_KEY);
      req.onsuccess = () => {
        db.close();
        const res = req.result as (StoredSessionState & { key: string }) | undefined;
        if (res) {
          resolve({
            activeDocId: res.activeDocId ?? null,
            activePage: typeof res.activePage === 'number' ? res.activePage : 1,
            rotation: typeof res.rotation === 'number' ? res.rotation : 0,
            updatedAt: res.updatedAt ?? 0,
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}
